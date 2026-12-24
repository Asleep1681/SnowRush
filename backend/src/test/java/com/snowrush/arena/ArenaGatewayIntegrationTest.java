package com.snowrush.arena;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.gateway.GatewayServer;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 真实 Spring REST + Netty WSS 端到端：两台手机无需账号，创建/加入房间 → 预热/就绪 → 同钟发车 →
 * 双向位置快照 → 先后冲线结算 → 房主发起下一局。仅 countdown 属性缩短，避免测试等待 6.5 秒。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "spring.datasource.url=jdbc:h2:mem:arenagateway;MODE=MySQL;DB_CLOSE_DELAY=-1",
                "snowrush.arena.countdown-ms=300",
                "snowrush.arena.disconnect-grace-ms=1000"
        })
class ArenaGatewayIntegrationTest {
    @LocalServerPort int httpPort;
    @Autowired GatewayServer gateway;
    private final ObjectMapper json = new ObjectMapper();
    private final RestTemplate rest = quietRest();

    @SuppressWarnings("unchecked")
    private Map<String, Object> post(String path, Map<String, Object> body) {
        ResponseEntity<Map> r = rest.postForEntity("http://localhost:" + httpPort + path, body, Map.class);
        assertEquals(200, r.getStatusCode().value(), String.valueOf(r.getBody()));
        return r.getBody();
    }

    private WsClient connect(String wsUrl, Map<String, Object> session) throws Exception {
        @SuppressWarnings("unchecked") Map<String, Object> player = (Map<String, Object>) session.get("player");
        @SuppressWarnings("unchecked") Map<String, Object> room = (Map<String, Object>) session.get("room");
        String uri = wsUrl + "?role=arena&room=" + room.get("code") + "&player=" + player.get("id") + "&token=" + player.get("token");
        WsClient c = new WsClient(URI.create(uri), json);
        assertTrue(c.connectBlocking(5, TimeUnit.SECONDS), "联机 WS 握手超时");
        return c;
    }

    @Test
    void twoPhonesRaceAndFinishWithServerAuthoritativeOrder() throws Exception {
        Map<String, Object> hostSession = post("/api/arena/rooms", Map.of("name", "Alpha", "laps", 1, "difficulty", 0));
        String wsUrl = (String) hostSession.get("wsUrl");
        assertEquals("ws://localhost:" + gateway.getActualPort() + "/ws", wsUrl);
        assertTrue(((String) hostSession.get("inviteBaseUrl")).endsWith("/game/arena/index.html"));
        @SuppressWarnings("unchecked") Map<String, Object> room = (Map<String, Object>) hostSession.get("room");
        String code = (String) room.get("code");
        Map<String, Object> guestSession = post("/api/arena/rooms/" + code + "/join", Map.of("name", "Beta"));
        WsClient host = connect(wsUrl, hostSession);
        WsClient guest = connect((String) guestSession.get("wsUrl"), guestSession);
        assertNotNull(host.await("arena_hello", 2));
        assertNotNull(guest.await("arena_hello", 2));

        host.send("{\"type\":\"prepared\",\"ready\":true}");
        host.send("{\"type\":\"ready\",\"ready\":true}");
        guest.send("{\"type\":\"prepared\",\"ready\":true}");
        guest.send("{\"type\":\"ready\",\"ready\":true}");
        JsonNode readyRoom = host.await("room_state", 2, n -> n.path("room").path("canStart").asBoolean());
        assertNotNull(readyRoom, "两端 prepared+ready 后 canStart=true");
        assertEquals(2, readyRoom.path("room").path("online").asInt());

        guest.send("{\"type\":\"start\"}");
        JsonNode forbidden = guest.await("error", 2);
        assertNotNull(forbidden);
        assertTrue(forbidden.path("message").asText().contains("房主"));

        host.send("{\"type\":\"start\"}");
        JsonNode started = host.await("race_started", 2);
        assertNotNull(started);
        long startAt = started.path("startAt").asLong();
        assertNotNull(guest.await("race_started", 2));
        assertNotNull(host.await("race_live", 2));
        assertNotNull(guest.await("race_live", 2));
        assertTrue(startAt > 0);

        host.send("{\"type\":\"state\",\"seq\":1,\"x\":-2160.5,\"y\":390.2,\"z\":-720.25,\"yaw\":0.12,\"roll\":0.04,\"speedKph\":338,\"shield\":96,\"lap\":1,\"checkpoint\":1,\"drifting\":true,\"evil\":\"drop\"}");
        guest.send("{\"type\":\"state\",\"seq\":1,\"x\":-2172.75,\"y\":390.1,\"z\":-660.5,\"yaw\":-0.05,\"roll\":0,\"speedKph\":412,\"shield\":100,\"lap\":1,\"checkpoint\":0}");
        JsonNode snap = guest.await("snapshot", 2, n -> {
            for (JsonNode p : n.path("players")) if ("Alpha".equals(p.path("name").asText()) && p.path("speedKph").asInt() == 338) return true;
            return false;
        });
        assertNotNull(snap, "Beta 应收到 Alpha 的实时位置快照");
        assertFalse(snap.toString().contains("evil"), "未知字段不得出现在广播");
        JsonNode alpha = findByName(snap.path("players"), "Alpha");
        assertEquals(-2160.5, alpha.path("x").asDouble(), 0.01);
        assertEquals(1, alpha.path("checkpoint").asInt());
        assertEquals(1, alpha.path("rank").asInt(), "已通过 CP1 的 Alpha 暂列第一");
        assertNotNull(host.await("snapshot", 2, n -> !findByName(n.path("players"), "Beta").isEmpty()), "Alpha 应收到 Beta 的实时位置");

        // Wait until the server-observed elapsed time is long enough for a valid finish.
        long wait = startAt + 2150 - System.currentTimeMillis();
        if (wait > 0) Thread.sleep(wait);
        guest.send("{\"type\":\"finish\",\"totalMs\":2100,\"bestLapMs\":2100,\"topSpeedKph\":642,\"collisions\":0,\"lapTimesMs\":[2100]}");
        JsonNode guestDone = host.await("snapshot", 2, n -> "finished".equals(findByName(n.path("players"), "Beta").path("status").asText()));
        assertNotNull(guestDone);
        assertEquals(1, findByName(guestDone.path("players"), "Beta").path("rank").asInt());
        host.send("{\"type\":\"finish\",\"totalMs\":2300,\"bestLapMs\":2300,\"topSpeedKph\":611,\"collisions\":2,\"lapTimesMs\":[2300]}");
        JsonNode finished = host.await("race_finished", 2);
        assertNotNull(finished);
        assertEquals("Beta", finished.path("results").get(0).path("name").asText());
        assertEquals("Alpha", finished.path("results").get(1).path("name").asText());
        assertEquals("finished", finished.path("room").path("phase").asText());
        assertNotNull(guest.await("race_finished", 2));

        guest.send("{\"type\":\"rematch\"}");
        assertNotNull(guest.await("error", 2));
        host.send("{\"type\":\"rematch\"}");
        JsonNode waiting = host.await("room_state", 2, n -> "waiting".equals(n.path("room").path("phase").asText()));
        assertNotNull(waiting);
        assertFalse(waiting.path("room").path("canStart").asBoolean(), "下一局需重新预热与准备");

        host.closeBlocking();
        guest.closeBlocking();
    }

    @Test
    void computerSeatsBindTheirOwnGyroControllerAndRelayOnlyInputs() throws Exception {
        Map<String, Object> hostSession = post("/api/arena/rooms", Map.of("name", "Desk-A", "laps", 1, "difficulty", 0));
        String wsUrl = (String) hostSession.get("wsUrl");
        @SuppressWarnings("unchecked") Map<String, Object> room = (Map<String, Object>) hostSession.get("room");
        String code = (String) room.get("code");
        Map<String, Object> guestSession = post("/api/arena/rooms/" + code + "/join", Map.of("name", "Desk-B"));
        WsClient hostPc = connect(wsUrl, hostSession);
        WsClient guestPc = connect(wsUrl, guestSession);
        List<WsClient> opened = new ArrayList<>(List.of(hostPc, guestPc));
        try {
            assertNotNull(hostPc.await("arena_hello", 2));
            assertNotNull(guestPc.await("arena_hello", 2));
            @SuppressWarnings("unchecked") Map<String, Object> hostSelf = (Map<String, Object>) hostSession.get("player");
            @SuppressWarnings("unchecked") Map<String, Object> guestSelf = (Map<String, Object>) guestSession.get("player");

            // Only the authenticated PC seat can request its own phone controller link.
            ResponseEntity<Map> denied = rest.postForEntity("http://localhost:" + httpPort + "/api/arena/controller-code",
                    Map.of("room", code, "player", hostSelf.get("id"), "token", guestSelf.get("token")), Map.class);
            assertEquals(403, denied.getStatusCode().value());
            Map<String, Object> pair = post("/api/arena/controller-code",
                    Map.of("room", code, "player", hostSelf.get("id"), "token", hostSelf.get("token")));
            String pairCode = (String) pair.get("code");
            String controllerUrl = (String) pair.get("controllerUrl");
            assertTrue(pairCode.matches("[1-4][0-9]{3}"), pairCode);
            assertTrue(controllerUrl.contains("/controller?code=" + pairCode), controllerUrl);
            assertTrue(controllerUrl.contains("ws%3A%2F%2F") && controllerUrl.contains("%3A" + gateway.getActualPort() + "%2Fws"),
                    "控制手柄页必须回到真实 Netty 网关端口: " + controllerUrl);

            String phoneWs = "ws://localhost:" + gateway.getActualPort() + "/ws?role=controller&code=" + pairCode;
            WsClient phone = new WsClient(URI.create(phoneWs), json);
            opened.add(phone);
            assertTrue(phone.connectBlocking(5, TimeUnit.SECONDS));
            JsonNode paired = phone.await("paired", 2);
            assertNotNull(paired, "Arena 手柄绑定成功应立即收到 paired");
            assertTrue(paired.path("ok").asBoolean());
            assertTrue(hostPc.await("controller_status", 2, n -> n.path("connected").asBoolean()).path("connected").asBoolean());

            phone.send("{\"type\":\"input\",\"seq\":1,\"steer\":0.55,\"throttle\":0.8,\"brake\":0,\"drift\":0.4,\"evil\":\"drop\"}");
            JsonNode input = hostPc.await("controller_input", 2);
            assertNotNull(input, "电脑 A 应收到自己手机手柄的体感输入");
            assertEquals(0.55, input.path("steer").asDouble(), 0.0001);
            assertEquals(0.4, input.path("drift").asDouble(), 0.0001);
            assertFalse(input.toString().contains("evil"));
            assertNull(guestPc.await("controller_input", 1), "电脑 B 不得收到电脑 A 的手柄输入");

            hostPc.send("{\"type\":\"telemetry\",\"phase\":\"racing\",\"lap\":1,\"maxLaps\":1,\"speed\":388,\"shield\":90,\"driftActive\":true,\"driftCharge\":0.6,\"impact\":true,\"impactId\":2,\"intensity\":1}");
            JsonNode readout = phone.await("race_state", 2);
            assertNotNull(readout, "手机手柄收到所绑定电脑的仪表/撞击反馈");
            assertEquals(388, readout.path("speed").asInt());
            assertTrue(readout.path("impact").asBoolean());

            phone.closeBlocking();
            JsonNode detached = hostPc.await("controller_status", 2, n -> !n.path("connected").asBoolean());
            assertNotNull(detached, "手机断开后电脑端状态应更新");

            // A transient phone disconnect may reconnect with the same valid code.
            WsClient phoneAgain = new WsClient(URI.create(phoneWs), json);
            opened.add(phoneAgain);
            assertTrue(phoneAgain.connectBlocking(5, TimeUnit.SECONDS));
            assertNotNull(phoneAgain.await("paired", 2), "同一配对码应允许手柄自动重连");
            assertNotNull(hostPc.await("controller_status", 2, n -> n.path("connected").asBoolean()));
            phoneAgain.closeBlocking();

            WsClient invalid = new WsClient(URI.create("ws://localhost:" + gateway.getActualPort() + "/ws?role=controller&code=1999"), json);
            opened.add(invalid);
            assertTrue(invalid.connectBlocking(5, TimeUnit.SECONDS));
            JsonNode invalidErr = invalid.await("error", 2);
            assertNotNull(invalidErr, "未由电脑签发的码不能绑定");
            invalid.closeBlocking();
        } finally {
            for (WsClient c : opened) {
                try { c.closeBlocking(); } catch (Exception ignored) { }
            }
        }
    }

    @Test
    void badArenaCredentialsAreRejectedAtHandshake() throws Exception {
        Map<String, Object> hostSession = post("/api/arena/rooms", Map.of("name", "Gamma"));
        @SuppressWarnings("unchecked") Map<String, Object> room = (Map<String, Object>) hostSession.get("room");
        @SuppressWarnings("unchecked") Map<String, Object> player = (Map<String, Object>) hostSession.get("player");
        String uri = hostSession.get("wsUrl") + "?role=arena&room=" + room.get("code") + "&player=" + player.get("id") + "&token=wrong";
        WsClient bad = new WsClient(URI.create(uri), json);
        assertTrue(bad.connectBlocking(5, TimeUnit.SECONDS));
        JsonNode err = bad.await("error", 2);
        assertNotNull(err);
        assertTrue(err.path("message").asText().contains("凭证"));
        bad.closeBlocking();
    }

    private static JsonNode findByName(JsonNode players, String name) {
        for (JsonNode p : players) if (name.equals(p.path("name").asText())) return p;
        return new ObjectMapper().missingNode();
    }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
            public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
            public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
        });
        return t;
    }

    static class WsClient extends WebSocketClient {
        private final BlockingQueue<String> messages = new LinkedBlockingQueue<>();
        private final ObjectMapper mapper;
        WsClient(URI uri, ObjectMapper mapper) { super(uri); this.mapper = mapper; }
        @Override public void onOpen(ServerHandshake hs) {}
        @Override public void onMessage(String msg) { messages.add(msg); }
        @Override public void onClose(int code, String reason, boolean remote) {}
        @Override public void onError(Exception e) {}
        JsonNode await(String type, long seconds) throws Exception { return await(type, seconds, n -> true); }
        JsonNode await(String type, long seconds, Predicate<JsonNode> predicate) throws Exception {
            long deadline = System.currentTimeMillis() + seconds * 1000;
            while (System.currentTimeMillis() < deadline) {
                String s = messages.poll(50, TimeUnit.MILLISECONDS);
                if (s == null) continue;
                JsonNode n = mapper.readTree(s);
                if (type.equals(n.path("type").asText()) && predicate.test(n)) return n;
            }
            return null;
        }
    }
}
