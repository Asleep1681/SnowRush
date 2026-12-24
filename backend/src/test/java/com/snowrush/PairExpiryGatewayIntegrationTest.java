package com.snowrush;

import com.snowrush.gateway.GatewayServer;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 真实网关回归：旧单人配对码从签发起固定 10 分钟过期的缺陷。
 * 这里把 TTL 缩短到 1 秒；玩家持续 ping 超过原到期时间后，手机仍必须能用原码加入并转发输入。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "spring.datasource.url=jdbc:h2:mem:pairexpiry;MODE=MySQL;DB_CLOSE_DELAY=-1",
                "snowrush.pair.code-ttl-seconds=1",
                "snowrush.pair.heartbeat-timeout-seconds=5"
        })
class PairExpiryGatewayIntegrationTest {
    @LocalServerPort int httpPort;
    @Autowired GatewayServer gateway;
    private final RestTemplate rest = new RestTemplate();

    private static final class Client extends WebSocketClient {
        private final CopyOnWriteArrayList<String> messages = new CopyOnWriteArrayList<>();

        Client(URI uri) { super(uri); }
        @Override public void onOpen(ServerHandshake handshake) {}
        @Override public void onMessage(String msg) { messages.add(msg); }
        @Override public void onClose(int code, String reason, boolean remote) {}
        @Override public void onError(Exception ex) {}

        String await(String needle, long timeoutMs) throws InterruptedException {
            long deadline = System.currentTimeMillis() + timeoutMs;
            while (System.currentTimeMillis() < deadline) {
                for (String msg : messages) {
                    if (msg.contains(needle)) {
                        messages.remove(msg);
                        return msg;
                    }
                }
                Thread.sleep(25);
            }
            return null;
        }
    }

    @Test
    void activeHeartbeatRenewsPairingCodeBeyondOriginalFixedExpiry() throws Exception {
        ResponseEntity<Map> registered = rest.postForEntity("http://localhost:" + httpPort + "/api/auth/register",
                Map.of("username", "expiryuser", "password", "secret123"), Map.class);
        assertEquals(200, registered.getStatusCode().value());
        String token = (String) registered.getBody().get("token");
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        ResponseEntity<Map> pairedInfo = rest.exchange("http://localhost:" + httpPort + "/api/pair",
                HttpMethod.POST, new HttpEntity<>(headers), Map.class);
        String code = (String) pairedInfo.getBody().get("code");
        assertEquals(200, pairedInfo.getStatusCode().value());

        String base = "ws://localhost:" + gateway.getActualPort() + "/ws";
        Client player = new Client(URI.create(base + "?role=player&code=" + code + "&token=" + token));
        assertTrue(player.connectBlocking(5, TimeUnit.SECONDS));
        try {
            // Keep only the computer side alive with the same 5s-style heartbeat semantics,
            // accelerated to fit the 1s TTL. Total elapsed time is > 2 original TTL windows.
            long started = System.currentTimeMillis();
            for (int i = 0; i < 4; i++) {
                Thread.sleep(350);
                player.send("{\"type\":\"ping\",\"t\":" + System.currentTimeMillis() + "}");
            }
            assertTrue(System.currentTimeMillis() - started > 1100, "应已超过原始 1s 固定过期时间");

            Client phone = new Client(URI.create(base + "?role=controller&code=" + code));
            assertTrue(phone.connectBlocking(5, TimeUnit.SECONDS));
            try {
                String phonePaired = phone.await("\"type\":\"paired\"", 2000);
                assertNotNull(phonePaired, "活跃电脑端心跳续期后，手机必须仍能使用原配对码");
                assertTrue(phonePaired.contains("\"ok\":true"), phonePaired);
                assertNotNull(player.await("\"type\":\"paired\"", 2000));

                phone.send("{\"type\":\"input\",\"seq\":9,\"steer\":0.25,\"throttle\":1,\"brake\":0}");
                String input = player.await("\"type\":\"input\"", 2000);
                assertNotNull(input, "续期后的会话仍应转发手机输入");
                assertTrue(input.contains("\"seq\":9"), input);
            } finally {
                phone.closeBlocking();
            }
        } finally {
            player.closeBlocking();
        }
    }
}
