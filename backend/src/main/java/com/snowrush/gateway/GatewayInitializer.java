package com.snowrush.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.arena.ArenaService;
import com.snowrush.auth.AuthService;
import com.snowrush.auth.JwtService;
import com.snowrush.game.GameService;
import com.snowrush.game.PairService;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.ChannelPipeline;
import io.netty.channel.socket.SocketChannel;
import io.netty.handler.codec.http.HttpObjectAggregator;
import io.netty.handler.codec.http.HttpServerCodec;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolHandler;
import io.netty.handler.codec.http.QueryStringDecoder;
import io.netty.handler.ssl.SslContext;
import io.netty.util.AttributeKey;

import java.net.URI;
import java.util.List;
import java.util.Map;

/**
 * Netty 管道：HTTP 解码 → WS 握手 → 业务 Handler。
 * 握手前的 HttpRequest 里捕获查询参数（role/token/code），存入 Channel 属性。
 */
public class GatewayInitializer extends ChannelInitializer<SocketChannel> {

    public static final AttributeKey<Map<String, List<String>>> QUERY_PARAMS =
            AttributeKey.valueOf("snowrush.queryParams");

    private final SslContext sslContext;
    private final ObjectMapper json;
    private final PairService pairService;
    private final JwtService jwtService;
    private final AuthService authService;
    private final GameService gameService;
    private final ArenaService arenaService;
    private final HeartbeatTracker heartbeatTracker;

    public GatewayInitializer(SslContext sslContext, ObjectMapper json, PairService pairService,
                             JwtService jwtService, AuthService authService, GameService gameService,
                             ArenaService arenaService,
                             HeartbeatTracker heartbeatTracker) {
        this.sslContext = sslContext;
        this.json = json;
        this.pairService = pairService;
        this.jwtService = jwtService;
        this.authService = authService;
        this.gameService = gameService;
        this.arenaService = arenaService;
        this.heartbeatTracker = heartbeatTracker;
    }

    @Override
    protected void initChannel(SocketChannel ch) {
        ChannelPipeline p = ch.pipeline();
        if (sslContext != null) {
            p.addLast(sslContext.newHandler(ch.alloc()));
        }
        p.addLast(new HttpServerCodec());
        p.addLast(new HttpObjectAggregator(64 * 1024));
        // 在 WS 握手前截获 HttpRequest，保存查询参数；
        // Netty 的 WebSocketServerProtocolHandler 按整段 URI 匹配路径，
        // 带查询串会握手失败，因此剥掉查询部分再放行。
        p.addLast(new io.netty.channel.ChannelInboundHandlerAdapter() {
            @Override
            public void channelRead(io.netty.channel.ChannelHandlerContext ctx, Object msg) {
                if (msg instanceof io.netty.handler.codec.http.HttpRequest req) {
                    try {
                        URI uri = URI.create(req.uri());
                        ch.attr(QUERY_PARAMS).set(new QueryStringDecoder(uri).parameters());
                        if (msg instanceof io.netty.handler.codec.http.FullHttpRequest full
                                && uri.getRawQuery() != null) {
                            full.setUri(uri.getPath());
                        }
                    } catch (Exception ignored) {
                        ch.attr(QUERY_PARAMS).set(Map.of());
                    }
                }
                ctx.fireChannelRead(msg);
            }
        });
        p.addLast(new WebSocketServerProtocolHandler("/ws"));
        // 每通道独立 Handler 实例（Netty 要求非 @Sharable handler 每通道一个）
        p.addLast(new GatewayHandler(json, pairService, jwtService, authService,
                gameService, arenaService, heartbeatTracker));
    }
}
