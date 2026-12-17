package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 配对相关配置：配对码有效期与心跳超时。
 */
@ConfigurationProperties(prefix = "snowrush.pair")
public record PairProperties(long codeTtlSeconds, long heartbeatTimeoutSeconds) {

    public PairProperties {
        if (codeTtlSeconds <= 0 || heartbeatTimeoutSeconds <= 0) {
            throw new IllegalArgumentException("snowrush.pair 的两个时长必须为正数");
        }
    }
}
