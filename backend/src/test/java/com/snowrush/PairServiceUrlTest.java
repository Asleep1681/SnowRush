package com.snowrush;

import com.snowrush.config.GatewayProperties;
import com.snowrush.config.PairProperties;
import com.snowrush.game.PairService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

/** 微信扫码 URL：不能是 localhost，自签 HTTPS 主站要改用 LAN 明文入口，并显式给出网关。 */
class PairServiceUrlTest {

    private static PairService service(boolean gatewaySsl, int lanHttp, int gatewayPort, int lanWs, String publicHost) {
        PairProperties pair = new PairProperties(600, 20, lanHttp, lanWs);
        GatewayProperties gateway = new GatewayProperties(gatewayPort, gatewaySsl, null, null, publicHost);
        return new PairService(pair, gateway);
    }

    private static MockHttpServletRequest request(String scheme, String host, int port) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setScheme(scheme);
        req.setSecure("https".equals(scheme));
        req.setServerName(host);
        req.setServerPort(port);
        return req;
    }

    private static String query(String url, String name) {
        String value = url.substring(url.indexOf("?") + 1);
        for (String pair : value.split("&")) {
            String[] kv = pair.split("=", 2);
            if (kv[0].equals(name)) return URLDecoder.decode(kv[1], StandardCharsets.UTF_8);
        }
        return null;
    }

    @Test
    void httpsMainAdvertisesWechatFriendlyLanHttpAndPlainWs() {
        PairService pair = service(true, 8081, 9443, 9444, "192.168.31.20");
        String url = pair.controllerUrl(request("https", "localhost", 8443), "1234");
        assertTrue(url.startsWith("http://192.168.31.20:8081/controller?"), url);
        assertFalse(url.contains("localhost"), url);
        assertEquals("1234", query(url, "code"));
        assertEquals("ws://192.168.31.20:9444/ws", query(url, "ws"));
    }

    @Test
    void devHttpKeepsRequestPortAndUsesPlainGateway() {
        PairService pair = service(false, 0, 9443, 0, "192.168.137.1");
        String url = pair.controllerUrl(request("http", "localhost", 8080), "0042");
        assertTrue(url.startsWith("http://192.168.137.1:8080/controller?"), url);
        assertEquals("0042", query(url, "code"));
        assertEquals("ws://192.168.137.1:9443/ws", query(url, "ws"));
    }

    @Test
    void httpsFallbackUsesWssWhenLanEntrancesDisabled() {
        PairService pair = service(true, 0, 9443, 0, "game.example.test");
        String url = pair.controllerUrl(request("https", "localhost", 8443), "4321");
        assertTrue(url.startsWith("https://game.example.test:8443/controller?"), url);
        assertEquals("wss://game.example.test:9443/ws", query(url, "ws"));
    }

    @Test
    void privateLanRequestHostIsPreservedWithoutOverride() {
        PairService pair = service(false, 0, 9443, 0, null);
        String url = pair.controllerUrl(request("http", "192.168.50.8", 8080), "9876");
        assertTrue(url.startsWith("http://192.168.50.8:8080/controller?"), url);
        assertEquals("ws://192.168.50.8:9443/ws", query(url, "ws"));
    }

    @Test
    void detachedDetectionNeverReturnsLoopbackLiteral() {
        String detected = PairService.detectLanIpv4();
        if (detected != null) {
            assertFalse(detected.startsWith("127."), "绝不能把回环地址放进二维码: " + detected);
            assertFalse(detected.startsWith("169.254."), "链路本地地址不适合手机访问: " + detected);
        }
    }
}
