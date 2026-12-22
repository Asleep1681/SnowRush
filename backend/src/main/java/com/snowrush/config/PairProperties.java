package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 配对相关配置：配对码有效期、心跳超时，以及供手机/微信浏览器扫码直连的 LAN 入口。
 *
 * lanHttpPort / lanWsPort 仅在 HTTPS 主站启用时有意义：HTTPS 自签证书会被微信内置浏览器拒绝，
 * 所以额外开放明文 HTTP 手柄页与明文 WS 网关给同一局域网手机；PC 和管理端仍走 HTTPS/WSS。
 * 设为 0 可关闭额外入口（纯 HTTPS 部署）。
 */
@ConfigurationProperties(prefix = "snowrush.pair")
public record PairProperties(long codeTtlSeconds, long heartbeatTimeoutSeconds,
                             int lanHttpPort, int lanWsPort) {

    public PairProperties {
        if (codeTtlSeconds <= 0 || heartbeatTimeoutSeconds <= 0) {
            throw new IllegalArgumentException("snowrush.pair 的两个时长必须为正数");
        }
        if (lanHttpPort < 0 || lanHttpPort > 65_535 || lanWsPort < 0 || lanWsPort > 65_535) {
            throw new IllegalArgumentException("snowrush.pair LAN 端口必须在 0..65535");
        }
    }
}
