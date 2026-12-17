package com.snowrush.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.auth.AuthService;
import com.snowrush.auth.JwtService;
import com.snowrush.config.GatewayProperties;
import com.snowrush.config.PairProperties;
import com.snowrush.game.GameService;
import com.snowrush.game.PairService;
import io.netty.bootstrap.ServerBootstrap;
import io.netty.channel.Channel;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.ssl.SslContext;
import io.netty.handler.ssl.SslContextBuilder;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import javax.net.ssl.KeyManagerFactory;
import java.io.InputStream;
import java.security.KeyStore;
import java.util.concurrent.TimeUnit;

/**
 * Netty WSS 网关服务器：与 Spring Boot 同进程，端口独立（默认 9443）。
 * 生命周期随 Spring 容器启停。
 */
@Component
public class GatewayServer {

    private static final Logger log = LoggerFactory.getLogger(GatewayServer.class);

    private final GatewayProperties props;
    private final PairProperties pairProps;
    private final ObjectMapper json;
    private final PairService pairService;
    private final JwtService jwtService;
    private final AuthService authService;
    private final GameService gameService;

    private EventLoopGroup boss;
    private EventLoopGroup workers;
    private Channel serverChannel;
    /** 实际绑定端口（配置为 0 时由系统分配），供健康检查与测试使用。 */
    private volatile int actualPort;
    /** 心跳扫描调度器，随容器停关闭。 */
    private java.util.concurrent.ScheduledExecutorService scheduler;

    public int getActualPort() {
        return actualPort;
    }

    public GatewayServer(GatewayProperties props, PairProperties pairProps, ObjectMapper json,
                         PairService pairService, JwtService jwtService,
                         AuthService authService, GameService gameService) {
        this.props = props;
        this.pairProps = pairProps;
        this.json = json;
        this.pairService = pairService;
        this.jwtService = jwtService;
        this.authService = authService;
        this.gameService = gameService;
    }

    @PostConstruct
    public void start() throws Exception {
        HeartbeatTracker heartbeatTracker = new HeartbeatTracker();

        SslContext ssl = props.sslEnabled() ? buildSslContext() : null;
        if (props.sslEnabled()) {
            log.info("Netty 网关以 WSS 启动，端口 {}", props.port());
        } else {
            log.info("Netty 网关以明文 WS 启动（仅开发/测试），端口 {}", props.port());
        }
        // 端口 0 时先绑定再打真实端口日志
        boss = new NioEventLoopGroup(1);
        workers = new NioEventLoopGroup(2);
        serverChannel = new ServerBootstrap()
                .group(boss, workers)
                .channel(NioServerSocketChannel.class)
                .option(ChannelOption.SO_BACKLOG, 128)
                .childOption(ChannelOption.TCP_NODELAY, true)
                .childHandler(new GatewayInitializer(ssl, json, pairService, jwtService,
                        authService, gameService, heartbeatTracker))
                .bind(props.port())
                .sync()
                .channel();
        actualPort = serverChannel.localAddress() instanceof java.net.InetSocketAddress addr
                ? addr.getPort() : props.port();
        log.info("Netty 网关监听端口 {}", actualPort);

        // 心跳超时扫描：20 秒无消息的通道强制关闭
        scheduler = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "gateway-heartbeat-scanner");
            t.setDaemon(true);
            return t;
        });
        scheduler.scheduleAtFixedRate(() -> {
            long now = System.currentTimeMillis();
            heartbeatTracker.snapshot().forEach((ch, last) -> {
                if (now - last > pairProps.heartbeatTimeoutSeconds() * 1000 && ch.isActive()) {
                    log.info("心跳超时，关闭通道 {}", ch);
                    ch.close();
                }
            });
        }, 5, 5, TimeUnit.SECONDS);
    }

    private SslContext buildSslContext() throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (InputStream ksIn = openStream(props.keyStore())) {
            ks.load(ksIn, props.keyStorePassword().toCharArray());
        }
        KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(ks, props.keyStorePassword().toCharArray());
        return SslContextBuilder.forServer(kmf).build();
    }

    private InputStream openStream(String location) throws Exception {
        if (location != null && location.startsWith("classpath:")) {
            return getClass().getResourceAsStream(location.substring("classpath:".length()));
        }
        return java.nio.file.Files.newInputStream(java.nio.file.Path.of(location));
    }

    @PreDestroy
    public void stop() {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
        if (serverChannel != null) {
            serverChannel.close();
        }
        if (boss != null) {
            boss.shutdownGracefully();
        }
        if (workers != null) {
            workers.shutdownGracefully();
        }
        log.info("Netty 网关已停止");
    }
}
