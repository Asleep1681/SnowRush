package com.snowrush.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.arena.ArenaService;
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
    private final ArenaService arenaService;

    private EventLoopGroup boss;
    private EventLoopGroup workers;
    private Channel serverChannel;
    /** HTTPS 部署时可选的明文 LAN 网关（供微信扫码打开的 HTTP 手柄页连接）。 */
    private Channel lanServerChannel;
    /** 实际绑定端口（配置为 0 时由系统分配），供健康检查与测试使用。 */
    private volatile int actualPort;
    private volatile int actualLanPort;
    /** 心跳扫描调度器，随容器停关闭。 */
    private java.util.concurrent.ScheduledExecutorService scheduler;

    public int getActualPort() {
        return actualPort;
    }

    public int getActualLanPort() {
        return actualLanPort;
    }

    public GatewayServer(GatewayProperties props, PairProperties pairProps, ObjectMapper json,
                         PairService pairService, JwtService jwtService,
                         AuthService authService, GameService gameService,
                         ArenaService arenaService) {
        this.props = props;
        this.pairProps = pairProps;
        this.json = json;
        this.pairService = pairService;
        this.jwtService = jwtService;
        this.authService = authService;
        this.gameService = gameService;
        this.arenaService = arenaService;
    }

    @PostConstruct
    public void start() throws Exception {
        HeartbeatTracker heartbeatTracker = new HeartbeatTracker();

        SslContext ssl = props.sslEnabled() ? buildSslContext() : null;
        boss = new NioEventLoopGroup(1);
        workers = new NioEventLoopGroup(2);
        serverChannel = bind(props.port(), ssl, json, pairService, jwtService,
                authService, gameService, arenaService, heartbeatTracker);
        actualPort = serverChannel.localAddress() instanceof java.net.InetSocketAddress addr
                ? addr.getPort() : props.port();
        if (props.sslEnabled()) {
            log.info("Netty 网关以 WSS 启动，端口 {}", actualPort);
        } else {
            log.info("Netty 网关以明文 WS 启动（仅开发/测试），端口 {}", actualPort);
        }

        // HTTPS 主网关 + 明文 LAN 网关同时存在：微信扫码打开的 HTTP 手柄页使用后者，
        // PC 玩家仍连接 WSS 主网关。两者共享 PairService 与心跳表。
        if (props.sslEnabled() && pairProps.lanWsPort() > 0 && pairProps.lanWsPort() != props.port()) {
            lanServerChannel = bind(pairProps.lanWsPort(), null, json, pairService, jwtService,
                    authService, gameService, arenaService, heartbeatTracker);
            actualLanPort = lanServerChannel.localAddress() instanceof java.net.InetSocketAddress addr
                    ? addr.getPort() : pairProps.lanWsPort();
            log.info("手机 LAN 明文 WS 入口启动，端口 {}", actualLanPort);
        }
        log.info("Netty 网关监听端口 {}", actualPort);

        // 心跳超时扫描：默认 45 秒无消息才强制关闭（见 snowrush.pair.heartbeat-timeout-seconds）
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

    private Channel bind(int port, SslContext ssl, ObjectMapper json, PairService pairService,
                         JwtService jwtService, AuthService authService, GameService gameService,
                         ArenaService arenaService,
                         HeartbeatTracker heartbeatTracker) throws InterruptedException {
        return new ServerBootstrap()
                .group(boss, workers)
                .channel(NioServerSocketChannel.class)
                .option(ChannelOption.SO_BACKLOG, 128)
                .childOption(ChannelOption.TCP_NODELAY, true)
                .childHandler(new GatewayInitializer(ssl, json, pairService, jwtService,
                        authService, gameService, arenaService, heartbeatTracker))
                .bind(port)
                .sync()
                .channel();
    }

    private SslContext buildSslContext() throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (InputStream ksIn = openStream(props.keyStore())) {
            ks.load(ksIn, props.keyStorePassword().toCharArray());
        }
        // Review fix: pass the RSA private key + chain explicitly. With Netty 4.1.135/JDK 17.0.2 the
        // forServer(KeyManagerFactory) path produced a server context whose TLS handshake ended in
        // "No available authentication scheme"; explicit key material handshakes correctly.
        String alias = "snowrush";
        if (!ks.isKeyEntry(alias)) {
            // 兼容用户自行导入的其他别名：只接受同时带证书链的私钥条目。
            for (String candidate : java.util.Collections.list(ks.aliases())) {
                if (ks.getCertificateChain(candidate) != null && ks.getKey(candidate, props.keyStorePassword().toCharArray()) != null) {
                    alias = candidate;
                    break;
                }
            }
        }
        java.security.Key key = ks.getKey(alias, props.keyStorePassword().toCharArray());
        java.security.cert.Certificate[] chain = ks.getCertificateChain(alias);
        if (key instanceof java.security.PrivateKey && chain != null && chain.length > 0) {
            java.security.cert.X509Certificate[] certs = new java.security.cert.X509Certificate[chain.length];
            for (int i = 0; i < chain.length; i++) certs[i] = (java.security.cert.X509Certificate) chain[i];
            log.info("WSS 证书别名 {}，证书链长度 {}，私钥算法 {}", alias, certs.length, key.getAlgorithm());
            return SslContextBuilder.forServer((java.security.PrivateKey) key, certs).build();
        }
        throw new IllegalStateException("keystore 中未找到可用于 TLS 的私钥条目: " + props.keyStore());
    }

    private InputStream openStream(String location) throws Exception {
        if (location != null && location.startsWith("classpath:")) {
            String resource = location.substring("classpath:".length());
            // Review fix: Class.getResourceAsStream without a leading slash is package-relative,
            // so "classpath:keystore.p12" silently resolved to null and produced an empty KeyStore
            // (TLS then failed with "No available authentication scheme"). Never accept a null stream.
            if (!resource.startsWith("/")) resource = "/" + resource;
            InputStream in = getClass().getResourceAsStream(resource);
            if (in == null) throw new java.io.FileNotFoundException("classpath 资源不存在: " + location);
            return in;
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
        if (lanServerChannel != null) {
            lanServerChannel.close();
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
