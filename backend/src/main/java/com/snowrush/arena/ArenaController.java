package com.snowrush.arena;

import com.snowrush.config.GatewayProperties;
import com.snowrush.config.OnboardingProperties;
import com.snowrush.gateway.GatewayServer;
import com.snowrush.game.PairService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URLEncoder;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 手机同场联机 REST 入口：无需账号，创建/加入房间后通过 Netty WSS 网关（role=arena）进入实时房间。
 * wsUrl 跟随客户端实际访问的主机；inviteBaseUrl 在电脑用 localhost 打开时改写为局域网 IPv4，供手机扫码。
 */
@RestController
@RequestMapping("/api/arena")
public class ArenaController {

    private final ArenaService arena;
    private final GatewayProperties gateway;
    private final GatewayServer gatewayServer;
    private final OnboardingProperties onboarding;

    public ArenaController(ArenaService arena, GatewayProperties gateway, GatewayServer gatewayServer,
                           OnboardingProperties onboarding) {
        this.arena = arena;
        this.gateway = gateway;
        this.gatewayServer = gatewayServer;
        this.onboarding = onboarding;
    }

    @PostMapping("/rooms")
    public Map<String, Object> create(@RequestBody(required = false) Map<String, Object> body,
                                      HttpServletRequest request) {
        String name = string(body, "name");
        String shipId = string(body, "shipId");
        int laps = integer(body, "laps", 1);
        int difficulty = integer(body, "difficulty", 0);
        String trackId = string(body, "trackId");
        Map<String, Object> result = new LinkedHashMap<>(arena.createRoom(name, laps, difficulty, trackId, shipId));
        decorateUrls(result, request);
        return result;
    }

    @PostMapping("/rooms/{code}/join")
    public Map<String, Object> join(@PathVariable String code,
                                    @RequestBody(required = false) Map<String, Object> body,
                                    HttpServletRequest request) {
        Map<String, Object> result = new LinkedHashMap<>(arena.joinRoom(code, string(body, "name"), string(body, "shipId")));
        decorateUrls(result, request);
        return result;
    }

    @GetMapping("/rooms/{code}")
    public Map<String, Object> inspect(@PathVariable String code) {
        return arena.publicRoom(code);
    }

    /**
     * 电脑竞速端为自己绑定一部手机陀螺仪手柄。手机只连接零构建 /controller
     * 手柄页接收体感输入，游戏画面始终留在电脑上。
     */
    @PostMapping("/controller-code")
    public Map<String, Object> controllerCode(@RequestBody(required = false) Map<String, Object> body,
                                              HttpServletRequest request) {
        Map<String, Object> result = new LinkedHashMap<>(arena.issueControllerCode(
                string(body, "room"), string(body, "player"), string(body, "token")));
        String controllerUrl = controllerUrl(request, String.valueOf(result.get("code")));
        result.put("controllerUrl", controllerUrl);
        String bootstrapUrl = onboardingUrl(request, controllerUrl);
        if (bootstrapUrl != null) result.put("bootstrapUrl", bootstrapUrl);
        return result;
    }

    private void decorateUrls(Map<String, Object> result, HttpServletRequest request) {
        result.put("wsUrl", gatewayWsUrl(request));
        result.put("inviteBaseUrl", inviteBaseUrl(request));
    }

    private String gatewayWsUrl(HttpServletRequest request) {
        boolean secure = request.isSecure() || "https".equalsIgnoreCase(request.getScheme());
        String scheme = secure ? "wss" : "ws";
        String host = request.getServerName();
        int port = gatewayServer.getActualPort() > 0 ? gatewayServer.getActualPort() : gateway.port();
        return scheme + "://" + authority(host, port) + "/ws";
    }

    private String inviteBaseUrl(HttpServletRequest request) {
        String host = advertisedHost(request);
        String scheme = request.isSecure() || "https".equalsIgnoreCase(request.getScheme()) ? "https" : "http";
        return scheme + "://" + authority(host, request.getServerPort()) + "/game/arena/index.html";
    }

    private String controllerUrl(HttpServletRequest request, String code) {
        String host = advertisedHost(request);
        boolean secure = request.isSecure() || "https".equalsIgnoreCase(request.getScheme());
        String pageScheme = secure ? "https" : "http";
        int pagePort = request.getServerPort() > 0 ? request.getServerPort() : (secure ? 443 : 80);
        int wsPort = gatewayServer.getActualPort() > 0 ? gatewayServer.getActualPort() : gateway.port();
        String wsUrl = (secure ? "wss" : "ws") + "://" + authority(host, wsPort) + "/ws";
        return pageScheme + "://" + authority(host, pagePort) + "/controller?code="
                + URLEncoder.encode(code, StandardCharsets.UTF_8)
                + "&ws=" + URLEncoder.encode(wsUrl, StandardCharsets.UTF_8);
    }

    /**
     * 手机首次连接的 HTTP 引导地址。证书未安装前，HTTPS 手柄页会被浏览器直接拦截；
     * 引导页只提供公开根证书下载，安装后再打开 HTTPS 手柄页。目标放在 #fragment 中，
     * 因而配对码不会出现在明文 HTTP 请求里；未启用引导端口或非 HTTPS 时不返回该字段。
     */
    private String onboardingUrl(HttpServletRequest request, String controllerUrl) {
        boolean secure = request.isSecure() || "https".equalsIgnoreCase(request.getScheme());
        if (!secure || onboarding.port() <= 0) return null;
        return onboardingUrl(advertisedHost(request), onboarding.port(), controllerUrl);
    }

    static String onboardingUrl(String host, int port, String controllerUrl) {
        try {
            URI target = URI.create(controllerUrl);
            String rawQuery = target.getRawQuery() == null ? "" : target.getRawQuery();
            String code = null;
            String ws = null;
            for (String pair : rawQuery.split("&")) {
                int eq = pair.indexOf('=');
                if (eq <= 0) continue;
                String key = pair.substring(0, eq);
                String value = pair.substring(eq + 1);
                if ("code".equals(key)) code = value;
                else if ("ws".equals(key)) ws = value;
            }
            if (code == null || ws == null || target.getPort() <= 0) {
                throw new IllegalArgumentException("controller URL missing code/ws/port");
            }
            // Keep the QR compact: the HTTP setup page rebuilds the HTTPS target
            // from these fragment fields. Nothing after '#' is sent over HTTP.
            return "http://" + authority(host, port) + "/controller/setup#code=" + code
                    + "&port=" + target.getPort() + "&ws=" + ws;
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("无法构造手机首次连接地址", e);
        }
    }

    private String advertisedHost(HttpServletRequest request) {
        String host = request.getServerName();
        if (!isPrivateIpv4(host)) {
            String configured = gateway.publicHost();
            if (configured != null && !configured.isBlank()) host = configured.trim();
            else {
                String lan = PairService.detectLanIpv4();
                if (lan != null && (isLoopback(host) || "localhost".equalsIgnoreCase(host))) host = lan;
            }
        }
        return host;
    }

    private static String authority(String host, int port) {
        String formatted = host != null && host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : String.valueOf(host);
        return (port == 80 || port == 443) ? formatted : formatted + ":" + port;
    }

    private static boolean isLoopback(String host) {
        return "127.0.0.1".equals(host) || "::1".equals(host) || "localhost".equalsIgnoreCase(host);
    }

    private static boolean isPrivateIpv4(String host) {
        if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        if (host.startsWith("127.") || host.startsWith("0.") || host.startsWith("169.254.")) return false;
        try {
            java.net.InetAddress a = java.net.InetAddress.getByName(host);
            return a instanceof java.net.Inet4Address && a.isSiteLocalAddress();
        } catch (Exception e) {
            return false;
        }
    }

    private static String string(Map<String, Object> body, String key) {
        Object v = body == null ? null : body.get(key);
        return v == null ? null : String.valueOf(v);
    }

    private static int integer(Map<String, Object> body, String key, int fallback) {
        Object v = body == null ? null : body.get(key);
        if (v instanceof Number n) return n.intValue();
        if (v != null) {
            try { return Integer.parseInt(String.valueOf(v)); } catch (Exception ignored) { }
        }
        return fallback;
    }
}
