package com.snowrush.game;

import com.snowrush.auth.AuthService;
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
