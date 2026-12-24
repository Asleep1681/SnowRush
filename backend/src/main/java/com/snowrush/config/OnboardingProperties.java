package com.snowrush.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 手机首次连接用的明文 HTTP 引导入口。
 *
 * <p>HTTPS 手柄页依赖本地根证书，但手机在安装该证书前无法正常打开 HTTPS 页面。
 * 这个独立端口只提供引导页和公开的根证书下载，不提供游戏、API、配对输入等业务；
 * 设置为 0 可关闭。</p>
 */
@ConfigurationProperties(prefix = "snowrush.onboarding")
public record OnboardingProperties(int port) {

    public OnboardingProperties {
        if (port < 0 || port > 65_535) {
            throw new IllegalArgumentException("snowrush.onboarding.port 必须在 0..65535");
        }
    }
}
