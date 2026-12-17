package com.snowrush;

import com.snowrush.admin.AdminService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 回归：封禁立即生效——用户被封禁后，其已签发的 token 访问受保护接口应被拒（403）。
 * 修复前 requireUser 不校验封禁状态，封禁用户的旧 token 在有效期内仍可用。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.url=jdbc:h2:mem:bannedb;MODE=MySQL;DB_CLOSE_DELAY=-1")
@ActiveProfiles("test")
class BannedUserTokenTest {

    @LocalServerPort
    int port;
    @Autowired
    AdminService adminService;

    private final RestTemplate rest = new RestTemplate(List.of(
            new org.springframework.http.converter.StringHttpMessageConverter(),
            new MappingJackson2HttpMessageConverter())) {
        {
            setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
                public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
                public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
            });
        }
    };

    @Test
    void bannedUsersExistingTokenRejected() {
        // 注册并登录
        ResponseEntity<Map> reg = rest.postForEntity(
                "http://localhost:" + port + "/api/auth/register",
                Map.of("username", "banned_user", "password", "secret123"), Map.class);
        String token = (String) reg.getBody().get("token");

        // 封禁（管理员服务直接操作，模拟封禁生效后的状态）
        @SuppressWarnings("unchecked")
        Map<String, Object> user = (Map<String, Object>) reg.getBody().get("user");
        Long userId = ((Number) user.get("id")).longValue();
        adminService.setBanned(userId, true);

        // 旧 token 访问 /api/auth/me → 应 403 而非 200
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        ResponseEntity<Map> resp = rest.exchange("http://localhost:" + port + "/api/auth/me",
                HttpMethod.GET, new HttpEntity<>(headers), Map.class);
        assertEquals(HttpStatus.FORBIDDEN, resp.getStatusCode(),
                "封禁用户的旧 token 应被拒绝，实际: " + resp.getStatusCode());
    }
}
