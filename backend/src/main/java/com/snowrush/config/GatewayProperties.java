package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 网关（Netty WSS）配置：端口、SSL、对外通告地址。
 */
@ConfigurationProperties(prefix = "snowrush.gateway")
public record GatewayProperties(
        int port,
        boolean sslEnabled,
        String keyStore,
        String keyStorePassword,
        String publicHost
) {
    public GatewayProperties {
        if (port < 0) {
            throw new IllegalArgumentException("snowrush.gateway.port 不能为负数（0 表示随机端口）");
        }
    }
}
