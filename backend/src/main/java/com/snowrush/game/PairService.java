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
        private final long expiresAtMillis;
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
            this.player = null;
            if (old != null) {
                channelIndex.remove(old);
            }
        }

        public synchronized void clearController() {
            Channel old = this.controller;
            this.controller = null;
            if (old != null) {
                channelIndex.remove(old);
            }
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
            code = String.format("%04d", random.nextInt(10000));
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
     * 手机手柄页 URL（供 PC 端生成二维码）：
     *  - 页面地址：https(s)://<PC地址>/controller?code=<4位码>（由 Spring Boot 托管 controller/index.html）
     *  - 网关地址（wsBase 参数可选追加）：wss://<public-host>:9443/ws
     * 手机扫码打开页面后，页面会按自身 hostname 推导 wss://<hostname>:9443/ws（config.js 默认行为），
     * 因此二维码只需包含页面地址；wsBase 覆盖参数用于本地联调（?ws=same）。
     */
    public String controllerUrl(HttpServletRequest request, String code) {
        String host = gatewayProps.publicHost();
        if (host == null || host.isBlank()) {
            // 页面端口：主服务 HTTPS 8443（dev profile 时为 8080）
            host = request.getServerName() + ":" + request.getServerPort();
        }
        String scheme = request.getScheme();
        if (scheme == null || scheme.isBlank()) scheme = "https";
        return scheme + "://" + host + "/controller?code=" + code;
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

    /** 供网关层与测试观察内部状态。 */
    public Map<String, PairState> debugSessions() {
        return sessions;
    }
}
