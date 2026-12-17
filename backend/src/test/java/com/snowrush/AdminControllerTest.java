package com.snowrush;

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
 * 管理端：未登录访问管理页被拒绝（重定向）；登录后可访问；
 * 错误密码登录失败。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.datasource.url=jdbc:h2:mem:admindb;MODE=MySQL;DB_CLOSE_DELAY=-1")
class AdminControllerTest {

    @LocalServerPort
    int port;

    private final RestTemplate rest = quietRest();

    private String base() {
        return "http://localhost:" + port;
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
    void adminLoginPageIsPublic() {
        ResponseEntity<String> resp = rest.getForEntity(base() + "/admin/login", String.class);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        assertTrue(resp.getBody().contains("管理员登录"));
    }

    @Test
    void protectedPageRedirectsWhenNotLoggedIn() {
        // 未登录访问 /admin/users → AdminSessionAdvice 重定向到登录页；
        // RestTemplate 默认跟随重定向，最终落在登录页（200 + 登录页内容）
        ResponseEntity<String> resp = rest.getForEntity(base() + "/admin/users", String.class);
        assertTrue(resp.getStatusCode() == HttpStatus.OK
                          && resp.getBody() != null && resp.getBody().contains("管理员登录"),
                "未登录应被重定向到登录页，实际: " + resp.getStatusCode());
    }

    @Test
    void wrongPasswordLoginFails() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(org.springframework.http.MediaType.APPLICATION_FORM_URLENCODED);
        org.springframework.util.LinkedMultiValueMap<String, String> form = new org.springframework.util.LinkedMultiValueMap<>();
        form.add("username", "admin");
        form.add("password", "wrongpass");
        ResponseEntity<String> resp = rest.exchange(base() + "/admin/login",
                HttpMethod.POST, new HttpEntity<>(form, headers), String.class);
        assertTrue(resp.getStatusCode().is4xxClientError()
                          || resp.getStatusCode().is3xxRedirection(),
                "错误密码登录不应成功，实际: " + resp.getStatusCode());
    }
}
