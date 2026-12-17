package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * JWT 配置：密钥（生产必须通过环境变量注入 >=32 字节）与有效期。
 */
@ConfigurationProperties(prefix = "snowrush.jwt")
public record JwtProperties(String secret, long ttlMinutes) {

    public JwtProperties {
        if (secret == null || secret.length() < 32) {
            throw new IllegalArgumentException(
                    "snowrush.jwt.secret 至少 32 字符；生产环境请用环境变量 JWT_SECRET 注入随机密钥");
        }
    }
}
