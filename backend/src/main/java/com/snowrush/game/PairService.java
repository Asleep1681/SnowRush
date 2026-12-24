package com.snowrush.game;

import com.snowrush.auth.JwtService;
import com.snowrush.config.GatewayProperties;
import com.snowrush.config.PairProperties;
import com.snowrush.domain.User;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 配对码管理（内存态）：生成 4 位码、10 分钟过期、双方通道绑定。
 *
 * 并发安全：code -> PairState 用 ConcurrentHashMap；PairState 内部对 player/controller
 * 通道的替换用 synchronized 保证原子性，避免同码重连时出现双通道。
 */
@Service
public class PairService {

    private static final Logger log = LoggerFactory.getLogger(PairService.class);

    private final Map<String, PairState> sessions = new ConcurrentHashMap<>();
    /** 反向索引：通道 -> 配对会话。输入转发按通道直查，避免每条消息 O(N) 扫描全部会话。 */
    private final Map<Channel, PairState> channelIndex = new ConcurrentHashMap<>();
    private final Random random = new Random();
    private final PairProperties props;
    private final GatewayProperties gatewayProps;

    public PairService(PairProperties props, GatewayProperties gatewayProps) {
        this.props = props;
        this.gatewayProps = gatewayProps;
    }

    /** 配对会话状态：player/controller 通道的替换用 synchronized 保证原子性。 */
    public static final class PairState {
        private final String code;
        private final long userId;
        private volatile long expiresAtMillis;
        private final Map<Channel, PairState> channelIndex;
        private Channel player;
        private Channel controller;
        private boolean pairedSent;

        PairState(String code, long userId, long expiresAtMillis,
                  Map<Channel, PairState> channelIndex) {
            this.code = code;
            this.userId = userId;
            this.expiresAtMillis = expiresAtMillis;
            this.channelIndex = channelIndex;
        }

        public String code() { return code; }
        public long userId() { return userId; }
        public long expiresAtMillis() { return expiresAtMillis; }
        public Channel player() { return player; }
        public Channel controller() { return controller; }

        public synchronized PairState bindPlayer(Channel ch) {
            Channel old = this.player;
            if (old != ch) this.pairedSent = false;
            this.player = ch;
            if (old != null) {
                channelIndex.remove(old);
            }
            if (ch != null) {
                channelIndex.put(ch, this);
            }
            return this;
        }

        public synchronized PairState bindController(Channel ch) {
            Channel old = this.controller;
            if (old != ch) this.pairedSent = false;
            this.controller = ch;
            if (old != null) {
                channelIndex.remove(old);
            }
            if (ch != null) {
                channelIndex.put(ch, this);
            }
            return this;
        }

        public synchronized void clearPlayer() {
            Channel old = this.player;
            if (old != null) this.pairedSent = false;
            this.player = null;
            if (old != null) {
                channelIndex.remove(old);
            }
        }

        public synchronized void clearController() {
            Channel old = this.controller;
            if (old != null) this.pairedSent = false;
            this.controller = null;
            if (old != null) {
                channelIndex.remove(old);
            }
        }

        /**
         * 活跃会话滑动续期：只要手柄或电脑端仍在收发输入/心跳，就不能在开局
         * 10 分钟后把正在比赛的双人通道清理掉。只有双方都停止活动超过 TTL
         * （或从未完成配对的等待码到期）才由 lookup/evictExpired 回收。
         */
        public synchronized void touch(long now, long ttlMs) {
            long renewed = now + Math.max(1000L, ttlMs);
            if (renewed > expiresAtMillis) expiresAtMillis = renewed;
        }

        public boolean isExpired(long now) {
            return now > expiresAtMillis;
        }

        /** 原子地「检查两端就绪并标记已通知」——保证 paired 消息只发一次。 */
        public synchronized boolean tryNotifyPaired() {
            if (player != null && controller != null && !pairedSent) {
                pairedSent = true;
                return true;
            }
            return false;
        }
    }

    /** 网关通道句柄：由 Netty 层实现并注入回调。 */
    public interface Channel {
        void sendText(String text);
        void close();
    }

    /**
     * 为 PC 玩家生成 4 位配对码，10 分钟有效。
     */
    public String issueCode(long userId) {
        String code;
        int tries = 0;
        do {
            // 5000–9999 留给旧 PC 单人模式；Arena 电脑竞速的手柄码使用 1000–4999，
            // 两个码段不重叠，网关据 code 即可把同一手机手柄页路由到正确链路。
            code = String.format("%04d", 5000 + random.nextInt(5000));
            tries++;
        } while (sessions.containsKey(code) && tries < 100);
        long now = System.currentTimeMillis();
        sessions.put(code, new PairState(code, userId,
                now + props.codeTtlSeconds() * 1000, channelIndex));
        log.info("生成配对码 {}（用户 {}）", code, userId);
        return code;
    }

    public PairState lookup(String code) {
        PairState state = sessions.get(code);
        if (state == null) {
            return null;
        }
        if (state.isExpired(System.currentTimeMillis())) {
            // 与 evictExpired 保持一致：清理通道索引避免悬空引用
            state.clearPlayer();
            state.clearController();
            sessions.remove(code, state);
            return null;
        }
        return state;
    }

    public void remove(String code) {
        PairState state = sessions.remove(code);
        if (state != null) {
            state.clearPlayer();
            state.clearController();
        }
    }

    /**
     * 手机手柄页 URL（供 PC/微信扫码）。不能把 PC 请求里的 localhost 写进二维码：
     *  - 主机：显式 publicHost 优先；请求 Host 是私网 IPv4 则沿用；否则枚举本机 LAN IPv4。
     *  - HTTPS 主站默认使用同证书的 HTTPS 页面 + WSS 网关（手机陀螺仪需要安全上下文）。
     *  - 仅当显式配置正 lanHttpPort/lanWsPort 时，才为旧内置浏览器提供额外的明文 LAN 入口。
     *  - HTTP 调试主站：沿用请求端口，WS 使用明文网关端口。
     *  - 同时显式带上 ws=...，不依赖浏览器对默认端口的推导。
     */
    public String controllerUrl(HttpServletRequest request, String code) {
        String host = advertisedHost(request.getServerName());
        boolean secureRequest = request.isSecure() || "https".equalsIgnoreCase(request.getScheme());
        boolean useLanHttp = secureRequest && props.lanHttpPort() > 0 && props.lanWsPort() > 0;
        String pageScheme;
        int pagePort;
        String wsScheme;
        int wsPort;
        if (useLanHttp) {
            pageScheme = "http";
            pagePort = props.lanHttpPort();
            wsScheme = "ws";
            wsPort = props.lanWsPort();
        } else if (!secureRequest) {
            pageScheme = "http";
            pagePort = request.getServerPort() > 0 ? request.getServerPort() : 80;
            if (gatewayProps.sslEnabled() && props.lanWsPort() > 0) {
                wsScheme = "ws";
                wsPort = props.lanWsPort();
            } else {
                wsScheme = gatewayProps.sslEnabled() ? "wss" : "ws";
                wsPort = gatewayProps.port();
            }
        } else {
            // 未启用明文 LAN 入口时退回 HTTPS/WSS（要求手机信任证书）。
            pageScheme = "https";
            pagePort = request.getServerPort() > 0 ? request.getServerPort() : 443;
            wsScheme = "wss";
            wsPort = gatewayProps.port();
        }
        String pageAuthority = authority(host, pagePort);
        String wsUrl = wsScheme + "://" + authority(host, wsPort) + "/ws";
        return pageScheme + "://" + pageAuthority + "/controller?code=" + code
                + "&ws=" + URLEncoder.encode(wsUrl, StandardCharsets.UTF_8);
    }

    private String advertisedHost(String requestHost) {
        String configured = gatewayProps.publicHost();
        if (configured != null && !configured.isBlank()) return configured.trim();
        if (isPrivateIpv4Literal(requestHost)) return requestHost;
        String lan = detectLanIpv4();
        if (lan != null) return lan;
        log.warn("未检测到局域网 IPv4，也无 GATEWAY_PUBLIC_HOST 覆盖；二维码主机将回退为 {}", requestHost);
        return requestHost == null || requestHost.isBlank() ? "127.0.0.1" : requestHost;
    }

    private static String authority(String host, int port) {
        String formatted = host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host;
        boolean defaultPort = (port == 80) || (port == 443);
        return defaultPort ? formatted : formatted + ":" + port;
    }

    private static boolean isPrivateIpv4Literal(String host) {
        if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        try {
            InetAddress addr = InetAddress.getByName(host);
            return addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 枚举可被同一局域网手机访问的本机 IPv4。优先 Wi-Fi/普通以太网与 192.168/10/172.16 私网，
     * 排除 loopback、链路本地、点对点 VPN；Docker/虚拟网卡降权。检测失败返回 null。
     */
    public static String detectLanIpv4() {
        String best = null;
        int bestScore = Integer.MIN_VALUE;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint()) continue;
                String name = (ni.getName() + " " + ni.getDisplayName()).toLowerCase(Locale.ROOT);
                int nameScore = 0;
                if (name.contains("wlan") || name.contains("wifi") || name.contains("wi-fi") || name.contains("wireless")) nameScore += 30;
                else if (name.contains("ethernet") || name.contains("以太网") || name.contains("eth") || name.contains("en")) nameScore += 18;
                if (name.contains("docker") || name.contains("vmware") || name.contains("vbox") || name.contains("virtual")
                        || name.contains("veth") || name.contains("hyper-v") || name.contains("wsl") || name.contains("loopback")) nameScore -= 35;
                for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    int score = nameScore;
                    if (addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip.startsWith("192.168.")) score += 70;
                        else if (ip.startsWith("10.")) score += 55;
                        else score += 50;
                    }
                    if (score > bestScore) {
                        bestScore = score;
                        best = addr.getHostAddress();
                    }
                }
            }
        } catch (Exception e) {
            log.warn("枚举局域网地址失败: {}", e.getMessage());
        }
        return best;
    }

    /** 周期性清理过期配对码（防止内存泄漏）；同步清空通道索引避免悬空引用。 */
    @Scheduled(fixedDelay = 30_000)
    public void evictExpired() {
        long now = System.currentTimeMillis();
        sessions.entrySet().removeIf(e -> {
            if (e.getValue().isExpired(now)) {
                e.getValue().clearPlayer();
                e.getValue().clearController();
                return true;
            }
            return false;
        });
    }

    public PairState lookupByChannel(Channel ch) {
        return channelIndex.get(ch);
    }

    /** 任意来自已绑定通道的消息（心跳/输入/事件/遥测）都为该次配对滑动续期。 */
    public void touch(Channel ch) {
        PairState state = ch == null ? null : channelIndex.get(ch);
        if (state != null) state.touch(System.currentTimeMillis(), props.codeTtlSeconds() * 1000L);
    }

    /** 供网关层与测试观察内部状态。 */
    public Map<String, PairState> debugSessions() {
        return sessions;
    }
}
