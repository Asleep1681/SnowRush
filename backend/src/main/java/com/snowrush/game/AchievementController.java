package com.snowrush.game;

import com.snowrush.auth.AuthService;
import com.snowrush.common.ApiException;
import com.snowrush.domain.User;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 单机成就星星与皮肤商店接口（v7.2）。
 *  - GET  /api/achievements  三场赛制星级、阈值、个人最佳与星星余额
 *  - GET  /api/shop          皮肤列表（价格 / 免费 / 已拥有）与余额
 *  - POST /api/shop/unlock   用成就星星兑换皮肤
 */
@RestController
@RequestMapping("/api")
public class AchievementController {

    private final AchievementService achievements;
    private final AuthService authService;

    public AchievementController(AchievementService achievements, AuthService authService) {
        this.achievements = achievements;
        this.authService = authService;
    }

    @GetMapping("/achievements")
    public AchievementService.Progress achievements(HttpServletRequest request) {
        User user = authService.requireUser(request);
        return achievements.progress(user.getId());
    }

    @GetMapping("/shop")
    public AchievementService.Progress shop(HttpServletRequest request) {
        User user = authService.requireUser(request);
        return achievements.progress(user.getId());
    }

    @PostMapping("/shop/unlock")
    public Map<String, Object> unlock(HttpServletRequest request, @RequestBody(required = false) Map<String, Object> body) {
        User user = authService.requireUser(request);
        Object raw = body == null ? null : body.get("skinId");
        if (raw == null || String.valueOf(raw).isBlank()) {
            throw ApiException.badRequest("缺少 skinId");
        }
        AchievementService.UnlockResult result = achievements.unlockSkin(user.getId(), String.valueOf(raw));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("skinId", result.skinId());
        out.put("name", result.name());
        out.put("price", result.price());
        out.put("progress", result.progress());
        return out;
    }
}
