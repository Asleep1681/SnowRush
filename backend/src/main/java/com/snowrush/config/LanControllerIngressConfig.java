package com.snowrush.config;

import org.apache.catalina.connector.Connector;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 为微信内置浏览器增加明文 HTTP 手柄入口。
 *
 * HTTPS 主站默认使用自签证书，手机微信扫码打开时会直接拦截证书错误。
 * 因此在主站启用 SSL 且 snowrush.pair.lan-http-port > 0 时，给同一个 Tomcat 增加一个
 * 明文监听端口，并在过滤器层限制该端口只能访问 /controller 静态页；
 * API、管理端、PC 游戏页仍只走 HTTPS 主站。开发 profile 主站已是 HTTP，无需此入口。
 */
@Configuration
public class LanControllerIngressConfig {

    @Bean
    public WebServerFactoryCustomizer<TomcatServletWebServerFactory> lanControllerConnector(
            PairProperties pairProperties,
            @Value("${server.ssl.enabled:false}") boolean sslEnabled) {
        return factory -> {
            int port = pairProperties.lanHttpPort();
            if (!sslEnabled || port <= 0) return;
            Connector connector = new Connector("org.apache.coyote.http11.Http11NioProtocol");
            connector.setPort(port);
            connector.setScheme("http");
            connector.setSecure(false);
            factory.addAdditionalTomcatConnectors(connector);
        };
    }

    @Bean
    public FilterRegistrationBean<OncePerRequestFilter> lanControllerOnlyFilter(PairProperties pairProperties) {
        FilterRegistrationBean<OncePerRequestFilter> registration = new FilterRegistrationBean<>();
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
        registration.setFilter(new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(jakarta.servlet.http.HttpServletRequest request,
                                            jakarta.servlet.http.HttpServletResponse response,
                                            jakarta.servlet.FilterChain filterChain)
                    throws java.io.IOException, jakarta.servlet.ServletException {
                int lanPort = pairProperties.lanHttpPort();
                String path = request.getRequestURI();
                boolean controllerPath = "/controller".equals(path) || path.startsWith("/controller/");
                if (lanPort > 0 && request.getLocalPort() == lanPort && !controllerPath) {
                    response.sendError(404);
                    return;
                }
                filterChain.doFilter(request, response);
            }
        });
        return registration;
    }
}
