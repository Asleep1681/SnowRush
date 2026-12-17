package com.snowrush;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.web.client.RestTemplate;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 账号系统：注册、登录、/api/auth/me、参数校验、重复注册。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.datasource.url=jdbc:h2:mem:authdb;MODE=MySQL;DB_CLOSE_DELAY=-1")
class AuthControllerTest {

    @LocalServerPort
    int port;

    private final RestTemplate rest = quietRest();

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private ResponseEntity<Map> register(String username, String password) {
        return rest.postForEntity(url("/api/auth/register"),
                Map.of("username", username, "password", password, "nickname", "昵称" + username),
                Map.class);
    }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
            public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
            public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
        });
        return t;
    }

    @Test
    void registerThenLoginThenMe() {
        var resp = register("alice", "secret123");
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        Map body = resp.getBody();
        assertNotNull(body);
        assertNotNull(body.get("token"));

        // 登录
        var login = rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "alice", "password", "secret123"), Map.class);
        assertEquals(HttpStatus.OK, login.getStatusCode());
        String token = (String) login.getBody().get("token");

        // /api/auth/me
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        ResponseEntity<Map> me = rest.exchange(url("/api/auth/me"),
                HttpMethod.GET, new HttpEntity<>(headers), Map.class);
        assertEquals(HttpStatus.OK, me.getStatusCode());
        assertEquals("alice", me.getBody().get("username"));
    }

    @Test
    void duplicateUsernameRejected() {
        register("bob", "secret123");
        var second = register("bob", "another456");
        assertEquals(HttpStatus.CONFLICT, second.getStatusCode());
        assertEquals("error", second.getBody().get("type"));
    }

    @Test
    void wrongPasswordRejected() {
        register("carol", "secret123");
        var resp = rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "carol", "password", "wrongpass"), Map.class);
        assertEquals(HttpStatus.UNAUTHORIZED, resp.getStatusCode());
    }

    @Test
    void invalidParamsRejected() {
        var resp = rest.postForEntity(url("/api/auth/register"),
                Map.of("username", "ab", "password", "123456"), Map.class);
        assertEquals(HttpStatus.BAD_REQUEST, resp.getStatusCode());
    }

    @Test
    void meWithoutTokenRejected() {
        ResponseEntity<Map> resp = rest.getForEntity(url("/api/auth/me"), Map.class);
        assertEquals(HttpStatus.UNAUTHORIZED, resp.getStatusCode());
    }
}
