package com.snowrush.arena;

import org.junit.jupiter.api.Test;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

/** 热点首次连接：二维码先走明文引导页，配对码只放在不会被发送到服务器的 fragment 中。 */
class ArenaOnboardingUrlTest {

    @Test
    void onboardingUrlPointsAtHttpSetupAndKeepsHttpsTargetInFragment() {
        String target = "https://10.43.226.174:8443/controller?code=2345"
                + "&ws=wss%3A%2F%2F10.43.226.174%3A9443%2Fws";
        String url = ArenaController.onboardingUrl("10.43.226.174", 8088, target);
        assertTrue(url.startsWith("http://10.43.226.174:8088/controller/setup#code=2345&port=8443&ws="), url);
        assertEquals("http://10.43.226.174:8088/controller/setup#code=2345&port=8443&ws="
                + "wss%3A%2F%2F10.43.226.174%3A9443%2Fws", url);
        assertFalse(url.substring(0, url.indexOf('#')).contains("2345"), "明文 HTTP 请求行中不能出现配对码");
        assertFalse(url.contains("wss://"), "尚未安装根证书时二维码不能直接指向自签 WSS");
        String fragment = url.substring(url.indexOf('#') + 1);
        String decoded = URLDecoder.decode(fragment, StandardCharsets.UTF_8);
        assertTrue(decoded.contains("ws=wss://10.43.226.174:9443/ws"), decoded);
    }

    @Test
    void onboardingUrlNeedsNoTrailingSlashHacks() {
        String url = ArenaController.onboardingUrl("192.168.43.20", 8088,
                "https://192.168.43.20:8443/controller?code=1234&ws=wss%3A%2F%2F192.168.43.20%3A9443%2Fws");
        assertTrue(url.startsWith("http://192.168.43.20:8088/controller/setup#code=1234&port=8443&ws="), url);
    }
}
