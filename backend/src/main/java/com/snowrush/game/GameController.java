package com.snowrush.game;

import com.snowrush.auth.AuthService;
import com.snowrush.common.ApiException;
import com.snowrush.domain.GameRecord;
import com.snowrush.domain.User;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 游戏数据接口：排行榜、个人战绩、配对码。
 */
@RestController
@RequestMapping("/api")
public class GameController {

    private final GameService gameService;
    private final PairService pairService;
    private final AuthService authService;

    public GameController(GameService gameService, PairService pairService, AuthService authService) {
        this.gameService = gameService;
        this.pairService = pairService;
        this.authService = authService;
    }

    @GetMapping("/leaderboard")
    public List<GameRecord> leaderboard(@RequestParam(required = false) String mode,
                                        @RequestParam(defaultValue = "20") int limit) {
        return gameService.leaderboard(mode, limit);
    }

    @GetMapping("/me/records")
    public List<GameRecord> myRecords(HttpServletRequest request,
                                      @RequestParam(required = false) String mode,
                                      @RequestParam(defaultValue = "20") int limit) {
        User user = authService.requireUser(request);
        return gameService.myRecords(user, mode, limit);
    }

    /**
     * 个人最佳（前端 /api/best 调用）：返回 { mode, best }。
     * time/slalom 的 best 为最小 time_ms；endless 为最大 score；无记录时 best=null。
     */
    @GetMapping("/best")
    public Map<String, Object> best(HttpServletRequest request,
                                    @RequestParam String mode) {
        User user = authService.requireUser(request);
        if (!GameService.MODES.contains(mode)) {
            throw ApiException.badRequest("非法游戏模式: " + mode);
        }
        try {
            GameRecord record = gameService.personalBest(user.getId(), mode);
            Object best = "endless".equals(mode) ? record.getScore() : record.getTimeMs();
            return Map.of("mode", mode, "best", best);
        } catch (ApiException e) {
            return Map.of("mode", mode, "best", null);
        }
    }

    /**
     * PC 登录后申请配对码：返回 4 位码与手机手柄页地址，10 分钟有效。
     */
    @PostMapping("/pair")
    public Map<String, Object> pair(HttpServletRequest request) {
        User user = authService.requireUser(request);
        String code = pairService.issueCode(user.getId());
        return Map.of(
                "code", code,
                "controllerUrl", pairService.controllerUrl(request, code),
                "expiresAt", System.currentTimeMillis() + 600_000L);
    }
}
