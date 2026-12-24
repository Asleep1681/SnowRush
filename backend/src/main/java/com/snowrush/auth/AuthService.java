package com.snowrush.auth;

import com.snowrush.common.ApiException;
import com.snowrush.domain.User;
import com.snowrush.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

@Service
public class AuthService {

    private final UserRepository users;
    private final BCryptPasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthService(UserRepository users, JwtService jwtService) {
        this.users = users;
        this.passwordEncoder = new BCryptPasswordEncoder(10);
        this.jwtService = jwtService;
    }

    @Transactional
    public User register(String username, String password, String nickname) {
        if (username == null || !username.matches("[A-Za-z0-9_]{3,32}")) {
            throw ApiException.badRequest("用户名须为 3-32 位字母数字下划线");
        }
        if (password == null || password.length() < 6 || password.length() > 64) {
            throw ApiException.badRequest("密码长度须为 6-64 位");
        }
        String nick = (nickname == null || nickname.isBlank())
                ? username : nickname.trim().substring(0, Math.min(32, nickname.trim().length()));
        Optional<User> existing = users.findByUsername(username);
        if (existing.isPresent()) {
            throw ApiException.conflict("用户名已存在");
        }
        User user = new User();
        user.setUsername(username);
        user.setPasswordHash(passwordEncoder.encode(password));
        user.setNickname(nick);
        users.insert(user);
        return user;
    }

    @Transactional(readOnly = true)
    public User login(String username, String password) {
        User user = users.findByUsername(username)
                .orElseThrow(() -> ApiException.unauthorized("用户名或密码错误"));
        if (!passwordEncoder.matches(password, user.getPasswordHash())) {
            throw ApiException.unauthorized("用户名或密码错误");
        }
        if (user.isBanned()) {
            throw ApiException.forbidden("账号已被封禁");
        }
        return user;
    }

    /**
     * 从请求头解析当前用户；未认证抛 401。
     */
    public User requireUser(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header == null || !header.startsWith("Bearer ")) {
            throw ApiException.unauthorized("缺少 Bearer token");
        }
        return requireUser(header.substring(7));
    }

    public User requireUser(String token) {
        try {
            var claims = jwtService.parse(token);
            long userId = Long.parseLong(claims.getSubject());
            return requireUserById(userId);
        } catch (ApiException e) {
            // 封禁（403）/用户不存在（401）原样透出
            throw e;
        } catch (RuntimeException e) {
            // 签名错误、过期、格式非法：统一按未认证处理，避免落到 500
            throw ApiException.unauthorized("登录已失效，请重新登录");
        }
    }

    /**
     * WebSocket 网关用：按 userId 取用户。
     * 封禁用户在登录时被拒，但其已签发的 token 在有效期内仍可用——
     * 这里同步拦截，保证封禁立即生效（包括 WS 分数提交）。
     */
    public User requireUserById(long userId) {
        User user = users.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("用户不存在或 token 已失效"));
        if (user.isBanned()) {
            throw ApiException.forbidden("账号已被封禁");
        }
        return user;
    }
}
