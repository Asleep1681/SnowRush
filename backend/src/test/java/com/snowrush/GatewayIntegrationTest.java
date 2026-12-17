package com.snowrush;

import com.snowrush.gateway.GatewayServer;
import com.snowrush.game.PairService;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Netty 网关集成测试：注册 → 申请配对码 → 两端 WS 连接 → paired 通知 →
 * 输入/事件转发 → 心跳 → 分数入库应答。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.datasource.url=jdbc:h2:mem:gatewaydb;MODE=MySQL;DB_CLOSE_DELAY=-1")
class GatewayIntegrationTest {

    @LocalServerPort
    int httpPort;
    @Autowired
    GatewayServer gateway;
    @Autowired
    PairService pairService;

    private final RestTemplate rest = quietRest();

    private String registerAndLogin(String username) {
        ResponseEntity<Map> resp = rest.postForEntity(
                "http://localhost:" + httpPort + "/api/auth/register",
                Map.of("username", username, "password", "secret123"), Map.class);
        assertEquals(200, resp.getStatusCode().value());
        return (String) resp.getBody().get("token");
    }

    private String requestPair(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        ResponseEntity<Map> resp = rest.exchange(
                "http://localhost:" + httpPort + "/api/pair",
                HttpMethod.POST, new HttpEntity<>(headers), Map.class);
        assertEquals(200, resp.getStatusCode().value());
        return (String) resp.getBody().get("code");
    }

    private TestClient connect(String role, String code, String token) throws Exception {
        String uri = "ws://localhost:" + gateway.getActualPort() + "/ws?role=" + role
                + "&code=" + code + (token == null ? "" : "&token=" + token);
        TestClient client = new TestClient(URI.create(uri));
        assertTrue(client.connectBlocking(5, TimeUnit.SECONDS), "WS 连接超时");
        return client;
    }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
            public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
            public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
        });
        return t;
    }

    @Test
    void pairInputForwardingAndScoreAck() throws Exception {
        String token = registerAndLogin("gwuser1");
        String code = requestPair(token);

        TestClient player = connect("player", code, token);
        TestClient controller = connect("controller", code, null);

        // 双方就绪 → paired（发往两端，各消费一次避免残留）
        String paired = player.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(controller.nextMessage(5, TimeUnit.SECONDS));
        assertNotNull(paired, "玩家应收到 paired 通知");
        assertTrue(paired.contains("\"type\":\"paired\""));
        assertTrue(paired.contains("\"ok\":true"));

        // 输入转发
        controller.send("{\"type\":\"input\",\"seq\":1,\"steer\":-0.35,\"tuck\":0.0,\"brake\":0.0,\"jump\":false,\"pause\":false}");
        String input = player.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(input);
        assertTrue(input.contains("\"steer\":-0.35"));

        // 事件转发
        controller.send("{\"type\":\"event\",\"event\":\"restart\"}");
        String event = player.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(event);
        assertTrue(event.contains("\"event\":\"restart\""));

        // 心跳
        controller.send("{\"type\":\"ping\",\"t\":123}");
        String pong = controller.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(pong);
        assertTrue(pong.contains("\"type\":\"pong\""));
        assertTrue(pong.contains("\"t\":123"));

        // 分数提交入库
        player.send("{\"type\":\"score\",\"mode\":\"time\",\"score\":120,\"timeMs\":45000,\"distanceM\":800,\"coins\":12}");
        String ack = player.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(ack);
        assertTrue(ack.contains("\"type\":\"score_ack\""), "应收到 score_ack: " + ack);
        assertTrue(ack.contains("\"recordId\":"));

        player.closeBlocking();
        controller.closeBlocking();
    }

    @Test
    void invalidCodeRejected() throws Exception {
        TestClient client = connect("controller", "9999", null);
        String msg = client.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(msg);
        assertTrue(msg.contains("\"type\":\"error\""));
        client.closeBlocking();
    }

    @Test
    void playerTokenMismatchRejected() throws Exception {
        String tokenA = registerAndLogin("gwuserA");
        String tokenB = registerAndLogin("gwuserB");
        String code = requestPair(tokenB); // B 申请的码

        TestClient player = connect("player", code, tokenA); // A 的 token 连接
        // token 不匹配 → 收到 error 消息并断开，不应配对成功
        String msg = player.nextMessage(3, TimeUnit.SECONDS);
        assertNotNull(msg, "token 不匹配应返回错误消息");
        assertTrue(msg.contains("\"type\":\"error\""), "应收到 error: " + msg);
        player.closeBlocking();
    }

    @Test
    void controllerCannotSendScore() throws Exception {
        String token = registerAndLogin("gwuserC");
        String code = requestPair(token);
        TestClient player = connect("player", code, token);
        TestClient controller = connect("controller", code, null);
        player.nextMessage(5, TimeUnit.SECONDS); // paired

        // paired 消息发往两端，先消费掉手柄端的
        assertNotNull(controller.nextMessage(2, TimeUnit.SECONDS));
        controller.send("{\"type\":\"score\",\"mode\":\"time\",\"score\":1,\"timeMs\":1000,\"distanceM\":10,\"coins\":0}");
        String resp = controller.nextMessage(5, TimeUnit.SECONDS);
        assertNotNull(resp);
        assertTrue(resp.contains("\"type\":\"error\""), "手柄不应允许提交分数: " + resp);

        player.closeBlocking();
        controller.closeBlocking();
    }

    @Test
    void pairedNotificationSentOnlyOnce() throws Exception {
        // 回归：player 和 controller 各自握手完成时都会进入 bindAndPair，
        // 若不加原子保护，paired 消息会发两次。验证只收到一次。
        String token = registerAndLogin("gwuserD");
        String code = requestPair(token);
        TestClient player = connect("player", code, token);
        TestClient controller = connect("controller", code, null);

        // 消费第一条 paired
        assertNotNull(player.nextMessage(5, TimeUnit.SECONDS));
        assertNotNull(controller.nextMessage(5, TimeUnit.SECONDS));

        // 短暂等待后不应有第二条 paired
        String extra = player.nextMessage(1, TimeUnit.SECONDS);
        assertNull(extra, "不应收到重复的 paired 消息: " + extra);

        player.closeBlocking();
        controller.closeBlocking();
    }

    /** 极简 WS 客户端：线程安全收集收到的文本消息。 */
    static class TestClient extends WebSocketClient {
        private final CopyOnWriteArrayList<String> messages = new CopyOnWriteArrayList<>();

        TestClient(URI uri) {
            super(uri);
        }

        @Override
        public void onOpen(ServerHandshake hs) {}

        @Override
        public void onMessage(String msg) {
            messages.add(msg);
        }

        @Override
        public void onClose(int code, String reason, boolean remote) {}

        @Override
        public void onError(Exception e) {}

        String nextMessage(long timeout, TimeUnit unit) throws InterruptedException {
            long deadline = System.nanoTime() + unit.toNanos(timeout);
            while (System.nanoTime() < deadline) {
                if (!messages.isEmpty()) {
                    return messages.remove(0);
                }
                Thread.sleep(50);
            }
            return messages.isEmpty() ? null : messages.remove(0);
        }
    }
}
