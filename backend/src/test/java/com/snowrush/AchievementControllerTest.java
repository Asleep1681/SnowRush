package com.snowrush;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.ResponseErrorHandler;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * v7.2 REST 接口集成测试（随机端口 + H2 MySQL 模式）：
 *  - POST /api/scores：单机完赛成绩提交（登录态即可，无需 WebSocket 配对），返回名次/积分/星级；
 *  - GET  /api/achievements、GET /api/shop：星级阈值、个人最佳、星星余额与皮肤列表；
 *  - POST /api/shop/unlock：用星星兑换皮肤，错误分支走统一 {type:"error", message} 结构。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.url=jdbc:h2:mem:achapi;MODE=MySQL;DB_CLOSE_DELAY=-1")
class AchievementControllerTest {

    @LocalServerPort
    int port;

    private final RestTemplate rest = quietRest();

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private HttpHeaders auth(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        return headers;
    }

    private String register(String username) {
        ResponseEntity<Map> resp = rest.postForEntity(url("/api/auth/register"),
                Map.of("username", username, "password", "secret123", "nickname", "昵称" + username), Map.class);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        return (String) resp.getBody().get("token");
    }

    private ResponseEntity<Map> get(String path, String token) {
        return rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(auth(token)), Map.class);
    }

    private ResponseEntity<List> getList(String path, String token) {
        return rest.exchange(url(path), HttpMethod.GET, new HttpEntity<>(auth(token)), List.class);
    }

    private ResponseEntity<Map> post(String path, String token, Object body) {
        HttpHeaders headers = token == null ? new HttpHeaders() : auth(token);
        return rest.exchange(url(path), HttpMethod.POST, new HttpEntity<>(body, headers), Map.class);
    }

    private static Map<String, Object> score(String mode, long totalMs, long bestLapMs) {
        return Map.of("mode", mode, "laps", 1, "totalMs", totalMs, "bestLapMs", bestLapMs,
                "topSpeedKph", 700, "boostCount", 2, "collisions", 1);
    }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new ResponseErrorHandler() {
            public boolean hasError(ClientHttpResponse r) { return false; }
            public void handleError(ClientHttpResponse r) {}
        });
        return t;
    }

    @Test
    void scoresEndpointRequiresLogin() {
        ResponseEntity<Map> resp = post("/api/scores", null, score("sprint", 91_000, 91_000));
        assertEquals(HttpStatus.UNAUTHORIZED, resp.getStatusCode());
        assertEquals(HttpStatus.UNAUTHORIZED, get("/api/achievements", "not-a-valid-token").getStatusCode());
        assertEquals(HttpStatus.UNAUTHORIZED, post("/api/shop/unlock", null, Map.of("skinId", "overtone")).getStatusCode());
    }

    @Test
    void freshAccountHasNineProducibleStarsAndOneFreeShip() {
        String token = register("ach_api_new");
        var ach = get("/api/achievements", token);
        assertEquals(HttpStatus.OK, ach.getStatusCode());
        Map body = ach.getBody();
        assertEquals(1, body.get("trackCount"));
        assertEquals(9, body.get("totalStars"));
        assertEquals(0, body.get("earnedStars"));
        assertEquals(0, body.get("balanceStars"));
        List<Map> modes = (List<Map>) body.get("modes");
        assertEquals(3, modes.size());
        assertEquals(List.of("sprint", "circuit", "grandprix"), modes.stream().map(m -> m.get("mode")).toList());
        Map sprint = modes.get(0);
        assertEquals(0, sprint.get("stars"));
        assertNull(sprint.get("bestTotalMs"));
        assertTrue(((Number) sprint.get("threeStarMs")).longValue() < ((Number) sprint.get("twoStarMs")).longValue());

        var shop = get("/api/shop", token);
        assertEquals(HttpStatus.OK, shop.getStatusCode());
        List<Map> skins = (List<Map>) shop.getBody().get("skins");
        assertEquals(5, skins.size());
        assertEquals("feisar", skins.get(0).get("id"));
        assertEquals(true, skins.get(0).get("owned"));
        assertEquals(0, skins.get(0).get("price"));
        assertEquals("overtone", skins.get(1).get("id"));
        assertEquals(1, skins.get(1).get("price"));
        assertEquals(false, skins.get(1).get("owned"));
    }

    @Test
    void singlePlayerScoreIsPersistedRankedAndAwardsStarsWithoutGateway() {
        String token = register("ach_api_run");
        // 单圈 91s：3★（3★ 阈值 91s，含边界）
        var submit = post("/api/scores", token, score("sprint", 91_000, 91_000));
        assertEquals(HttpStatus.OK, submit.getStatusCode());
        Map body = submit.getBody();
        assertEquals(true, body.get("ok"));
        assertNotNull(body.get("recordId"));
        // 同一测试库内其它用例可能已提交更快/更慢成绩，只要求名次为合法正整数
        assertTrue(((Number) body.get("rank")).intValue() >= 1, "完赛后必有名次");
        assertEquals(91_000, body.get("bestTotalMs"));
        assertEquals(3, body.get("stars"));
        assertEquals(3, body.get("starsTotal"));
        assertEquals(3, body.get("balanceStars"));

        // 成绩已登记：个人最佳与排行榜立即可查
        var best = get("/api/best?mode=sprint", token);
        assertEquals(91_000, best.getBody().get("best"));
        var board = getList("/api/leaderboard?mode=sprint", token);
        assertEquals(HttpStatus.OK, board.getStatusCode());
        assertTrue(board.getBody().stream().anyMatch(row -> "ach_api_run".equals(((Map) row).get("username"))));

        // 成就是否同步
        var ach = get("/api/achievements", token);
        Map sprint = ((List<Map>) ach.getBody().get("modes")).stream()
                .filter(m -> "sprint".equals(m.get("mode"))).findFirst().orElseThrow();
        assertEquals(3, sprint.get("stars"));
        assertEquals(91_000, sprint.get("bestTotalMs"));
        assertEquals(3, ach.getBody().get("earnedStars"));

        // 同一赛制更慢的一场：名次不变、累计不重复加星
        var slower = post("/api/scores", token, score("sprint", 110_000, 110_000));
        assertEquals(HttpStatus.OK, slower.getStatusCode());
        assertEquals(1, slower.getBody().get("stars"));
        assertEquals(3, slower.getBody().get("starsTotal"));
        assertEquals(91_000, slower.getBody().get("bestTotalMs"));
    }

    @Test
    void invalidScoreBodyReturnsUnifiedError() {
        String token = register("ach_api_bad");
        // 完赛时间过短
        var tooFast = post("/api/scores", token, score("sprint", 1_000, 1_000));
        assertEquals(HttpStatus.BAD_REQUEST, tooFast.getStatusCode());
        assertEquals("error", tooFast.getBody().get("type"));
        // 缺字段
        var missing = post("/api/scores", token, Map.of("mode", "sprint"));
        assertEquals(HttpStatus.BAD_REQUEST, missing.getStatusCode());
        // 非法赛制
        var mode = post("/api/scores", token, score("endless", 91_000, 91_000));
        assertEquals(HttpStatus.BAD_REQUEST, mode.getStatusCode());
        // 圈速矛盾
        var conflict = post("/api/scores", token, score("circuit", 100_000, 40_000));
        assertEquals(HttpStatus.BAD_REQUEST, conflict.getStatusCode());
    }

    @Test
    void shopUnlockFlowThroughRest() {
        String token = register("ach_api_shop");
        // 一场 3★ + 一场 2★ = 5 星（三圈正赛 2★ 区间：总用时取 2★ 阈值 - 1000，单圈取 1/3）
        post("/api/scores", token, score("sprint", 91_000, 91_000));
        var twoStarCircuit = 290_000L;
        var c = post("/api/scores", token, score("circuit", twoStarCircuit, twoStarCircuit / 3));
        assertEquals(HttpStatus.OK, c.getStatusCode());
        assertEquals(2, c.getBody().get("stars"));
        assertEquals(5, c.getBody().get("starsTotal"));

        // 兑换 overtone（1 星）
        var unlock = post("/api/shop/unlock", token, Map.of("skinId", "overtone"));
        assertEquals(HttpStatus.OK, unlock.getStatusCode());
        assertEquals("overtone", unlock.getBody().get("skinId"));
        assertEquals(1, unlock.getBody().get("price"));
        Map progress = (Map) unlock.getBody().get("progress");
        assertEquals(5, progress.get("earnedStars"));
        assertEquals(1, progress.get("spentStars"));
        assertEquals(4, progress.get("balanceStars"));

        // 重复兑换 → 409
        var dup = post("/api/shop/unlock", token, Map.of("skinId", "overtone"));
        assertEquals(HttpStatus.CONFLICT, dup.getStatusCode());
        assertEquals("error", dup.getBody().get("type"));

        // 免费皮肤 → 400；未知皮肤 → 404
        assertEquals(HttpStatus.BAD_REQUEST, post("/api/shop/unlock", token, Map.of("skinId", "feisar")).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, post("/api/shop/unlock", token, Map.of("skinId", "nope")).getStatusCode());

        // 兑换 xstarfighter（2 星）→ 余额 2；再兑换 ship03（3 星）→ 余额不足 400
        var xstar = post("/api/shop/unlock", token, Map.of("skinId", "xstarfighter"));
        assertEquals(HttpStatus.OK, xstar.getStatusCode());
        assertEquals(2, ((Map) xstar.getBody().get("progress")).get("balanceStars"));
        var poor = post("/api/shop/unlock", token, Map.of("skinId", "ship03"));
        assertEquals(HttpStatus.BAD_REQUEST, poor.getStatusCode());
        assertTrue(String.valueOf(poor.getBody().get("message")).contains("星星不足"));
        // /api/shop 反映最新持有状态
        var shop = get("/api/shop", token);
        List<Map> skins = (List<Map>) shop.getBody().get("skins");
        assertTrue(skins.stream().anyMatch(s -> "overtone".equals(s.get("id")) && Boolean.TRUE.equals(s.get("owned"))));
        assertTrue(skins.stream().anyMatch(s -> "xstarfighter".equals(s.get("id")) && Boolean.TRUE.equals(s.get("owned"))));
        assertTrue(skins.stream().anyMatch(s -> "ship03".equals(s.get("id")) && Boolean.FALSE.equals(s.get("owned"))));
    }
}
