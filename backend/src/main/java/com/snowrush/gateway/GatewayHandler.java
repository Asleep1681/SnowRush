package com.snowrush.gateway;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.auth.AuthService;
import com.snowrush.auth.JwtService;
import com.snowrush.game.GameService;
import com.snowrush.game.PairService;
import io.netty.channel.Channel;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.handler.codec.http.websocketx.TextWebSocketFrame;
import io.netty.handler.codec.http.websocketx.WebSocketFrame;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolHandler;
import io.netty.util.AttributeKey;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;

/**
 * WebSocket 业务 Handler：连接鉴权、配对绑定、输入/事件转发、心跳、超时清理、分数入库。
 *
 * 线程模型：Netty 每个连接一个 EventLoop 线程；配对状态由 PairService 的
 * synchronized 方法保护；每个通道的活动时间戳用 ConcurrentHashMap 跟踪，
 * 由 GatewayServer 的定时任务统一扫描关闭。
 */
public class GatewayHandler extends SimpleChannelInboundHandler<WebSocketFrame> {

    private static final Logger log = LoggerFactory.getLogger(GatewayHandler.class);
    private static final AttributeKey<String> ROLE = AttributeKey.valueOf("snowrush.role");

    private final ObjectMapper json;
    private final PairService pairService;
    private final JwtService jwtService;
    private final AuthService authService;
    private final GameService gameService;
    private final HeartbeatTracker heartbeatTracker;

    public GatewayHandler(ObjectMapper json, PairService pairService, JwtService jwtService,
                          AuthService authService, GameService gameService,
                          HeartbeatTracker heartbeatTracker) {
        this.json = json;
        this.pairService = pairService;
        this.jwtService = jwtService;
        this.authService = authService;
        this.gameService = gameService;
        this.heartbeatTracker = heartbeatTracker;
    }

    @Override
    public void userEventTriggered(ChannelHandlerContext ctx, Object evt) {
        // WebSocket 握手完成后才进行配对绑定（channelActive 时握手尚未完成，发帧会失败）
        if (evt instanceof WebSocketServerProtocolHandler.HandshakeComplete) {
            bindAndPair(ctx.channel());
        } else {
            ctx.fireUserEventTriggered(evt);
        }
    }

    private void bindAndPair(Channel ch) {
        Map<String, java.util.List<String>> params =
                ch.attr(GatewayInitializer.QUERY_PARAMS).get();
        Map<String, String> q = flatten(params);
        String role = q.get("role");
        ch.attr(ROLE).set(role);

        String code = q.get("code");
        PairService.PairState state = (code == null) ? null : pairService.lookup(code);
        if (state == null) {
            sendErrorAndClose(ch, "配对码无效或已过期");
            return;
        }

        if ("player".equals(role)) {
            String token = q.get("token");
            if (token == null) {
                sendErrorAndClose(ch, "缺少 token");
                return;
            }
            long userId;
            try {
                userId = Long.parseLong(jwtService.parse(token).getSubject());
            } catch (Exception e) {
                sendErrorAndClose(ch, "token 无效或已过期");
                return;
            }
            if (userId != state.userId()) {
                sendErrorAndClose(ch, "配对码与用户不匹配");
                return;
            }
            state.bindPlayer(new ChannelImpl(ch));
            log.info("玩家通道已绑定配对码 {}", code);
        } else if ("controller".equals(role)) {
            state.bindController(new ChannelImpl(ch));
            log.info("手柄通道已绑定配对码 {}", code);
        } else {
            sendErrorAndClose(ch, "role 必须为 player 或 controller");
            return;
        }

        // 双方就绪后通知两端——用 AtomicBoolean 保证只发一次
        // （player 和 controller 各自握手完成时都会进入此方法，
        //   若不加锁会重复发送 paired 消息）
        if (state.tryNotifyPaired()) {
            String paired = toJson(Map.of("type", "paired", "ok", true, "code", code));
            PairService.Channel player = state.player();
            PairService.Channel controller = state.controller();
            if (player != null) {
                player.sendText(paired);
            }
            if (controller != null) {
                controller.sendText(paired);
            }
            log.info("配对码 {} 双方就绪", code);
        }
    }

    @Override
    public void channelActive(ChannelHandlerContext ctx) {
        // 握手在 channelActive 之后完成，绑定逻辑移到 userEventTriggered(HandshakeComplete)
        ctx.fireChannelActive();
    }

    @Override
    protected void channelRead0(ChannelHandlerContext ctx, WebSocketFrame frame) {
        Channel ch = ctx.channel();
        if (!(frame instanceof TextWebSocketFrame text)) {
            return;
        }
        heartbeatTracker.touch(ch);
        String payload = text.text();
        try {
            JsonNode node = json.readTree(payload);
            String type = node.path("type").asText("");

            String role = ch.attr(ROLE).get();
            if ("controller".equals(role)) {
                switch (type) {
                    case "input" -> forwardInput(ch, node);
                    case "event" -> forwardEvent(ch, node);
                    case "ping" -> sendText(ch, toJson(
                            Map.of("type", "pong", "t", node.path("t").asLong())));
                    default -> sendError(ch, "手柄仅可发送 input/event/ping");
                }
            } else if ("player".equals(role)) {
                switch (type) {
                    case "ping" -> sendText(ch, toJson(
                            Map.of("type", "pong", "t", node.path("t").asLong())));
                    case "score" -> handleScore(ch, node);
                    default -> sendError(ch, "玩家仅可发送 ping/score");
                }
            } else {
                sendError(ch, "未识别的连接角色");
            }
        } catch (Exception e) {
            log.warn("处理消息失败: {}", e.getMessage());
            sendError(ch, "消息格式错误");
        }
    }

    /** 输入转发到同配对码的 PC 通道（30Hz 量级，直接透传；按通道反向索引 O(1) 直查）。 */
    private void forwardInput(Channel ch, JsonNode node) {
        PairService.PairState state = pairService.lookupByChannel(new ChannelImpl(ch));
        if (state == null) {
            sendError(ch, "未配对");
            return;
        }
        PairService.Channel player = state.player();
        if (player == null) {
            sendError(ch, "玩家未在线");
            return;
        }
        player.sendText(node.toString());
    }

    private void forwardEvent(Channel ch, JsonNode node) {
        PairService.PairState state = pairService.lookupByChannel(new ChannelImpl(ch));
        if (state == null) {
            sendError(ch, "未配对");
            return;
        }
        PairService.Channel player = state.player();
        if (player == null) {
            sendError(ch, "玩家未在线");
            return;
        }
        player.sendText(node.toString());
    }

    /** 玩家提交分数：校验 → 入库 → 应答 recordId/best/rank。 */
    private void handleScore(Channel ch, JsonNode node) {
        PairService.PairState state = pairService.lookupByChannel(new ChannelImpl(ch));
        if (state == null) {
            sendError(ch, "未配对");
            return;
        }
        try {
            String token = firstQueryParam(ch, "token");
            if (token == null) {
                sendError(ch, "缺少 token");
                return;
            }
            long userId = Long.parseLong(jwtService.parse(token).getSubject());
            var user = authService.requireUserById(userId);
            String mode = node.path("mode").asText(null);
            int score = node.path("score").asInt(-1);
            long timeMs = node.path("timeMs").asLong(-1);
            int distanceM = node.path("distanceM").asInt(-1);
            int coins = node.path("coins").asInt(-1);

            var result = gameService.submitScore(user, mode, score, timeMs, distanceM, coins);
            sendText(ch, toJson(Map.of(
                    "type", "score_ack",
                    "recordId", result.recordId(),
                    "best", "time".equals(mode) || "slalom".equals(mode)
                            ? result.bestTimeMs() : result.bestScore(),
                    "rank", result.rank())));
        } catch (com.snowrush.common.ApiException e) {
            sendError(ch, e.getMessage());
        } catch (Exception e) {
            log.warn("分数提交失败: {}", e.getMessage());
            sendError(ch, "分数提交失败");
        }
    }

    @Override
    public void channelInactive(ChannelHandlerContext ctx) {
        Channel ch = ctx.channel();
        heartbeatTracker.remove(ch);
        // O(1) 解绑：反向索引直查，再清空该会话中的本通道
        PairService.PairState state = pairService.lookupByChannel(new ChannelImpl(ch));
        if (state != null) {
            if (new ChannelImpl(ch).equals(state.player())) {
                state.clearPlayer();
            }
            if (new ChannelImpl(ch).equals(state.controller())) {
                state.clearController();
            }
        }
        log.info("通道断开: {}", ch);
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext ctx, Throwable cause) {
        log.error("网关通道异常", cause);
        ctx.close();
    }

    // ---------- 辅助 ----------

    private String firstQueryParam(Channel ch, String name) {
        Map<String, java.util.List<String>> params = ch.attr(GatewayInitializer.QUERY_PARAMS).get();
        Map<String, String> q = flatten(params);
        return q.get(name);
    }

    private static Map<String, String> flatten(Map<String, java.util.List<String>> params) {
        Map<String, String> out = new java.util.HashMap<>();
        if (params != null) {
            params.forEach((k, v) -> {
                if (v != null && !v.isEmpty()) {
                    out.put(k, v.get(0));
                }
            });
        }
        return out;
    }

    private String toJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("JSON 序列化失败", e);
        }
    }

    private void sendText(Channel ch, String text) {
        ch.writeAndFlush(new TextWebSocketFrame(text));
    }

    private void sendError(Channel ch, String message) {
        sendText(ch, toJson(Map.of("type", "error", "message", message)));
    }

    private void sendErrorAndClose(Channel ch, String message) {
        sendError(ch, message);
        ch.close();
    }

    /** 包装 Netty Channel 为 PairService.Channel 接口。 */
    private record ChannelImpl(Channel channel) implements PairService.Channel {
        @Override
        public void sendText(String text) {
            channel.writeAndFlush(new TextWebSocketFrame(text));
        }

        @Override
        public void close() {
            channel.close();
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof ChannelImpl other && other.channel.equals(channel);
        }

        @Override
        public int hashCode() {
            return channel.hashCode();
        }
    }
}
