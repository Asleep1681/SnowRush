package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 配对相关配置：配对码有效期、心跳超时，以及供手机/微信浏览器扫码直连的 LAN 入口。
 *
 * lanHttpPort / lanWsPort 为可选的旧内置浏览器明文兼容入口，默认均为 0（纯 HTTPS/WSS）：
 * 手机方向传感器只在安全上下文开放，因此配对 URL 默认必须走 HTTPS 页面与 WSS 网关。
 * 仅当显式设置两个正端口时才额外开放明文 HTTP 手柄页与 WS。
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
