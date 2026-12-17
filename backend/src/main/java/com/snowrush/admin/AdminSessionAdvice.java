package com.snowrush.admin;

import com.snowrush.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 管理端会话过期：页面导航（GET 或 Accept: text/html）重定向登录页；
 * 表单 POST 提交返回 JSON 错误，客户端可刷新后重新登录。
 */
@RestControllerAdvice(assignableTypes = AdminController.class)
public class AdminSessionAdvice {

    @ExceptionHandler(ApiException.class)
    public void handle(HttpServletRequest req, HttpServletResponse resp, ApiException ex)
            throws Exception {
        boolean isPageNav = "GET".equalsIgnoreCase(req.getMethod())
                || req.getHeader("Accept") != null
                    && req.getHeader("Accept").contains(MediaType.TEXT_HTML_VALUE);
        if (ex.getStatus() == 403 && isPageNav) {
            resp.sendRedirect("/admin/login");
            return;
        }
        resp.setStatus(ex.getStatus());
        resp.setContentType(MediaType.APPLICATION_JSON_VALUE);
        resp.setCharacterEncoding("UTF-8");
        resp.getWriter().write("{\"type\":\"error\",\"message\":\"" + ex.getMessage() + "\"}");
    }
}
