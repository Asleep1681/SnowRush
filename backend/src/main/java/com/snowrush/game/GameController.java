package com.snowrush.game;

import com.snowrush.auth.AuthService;
import com.snowrush.common.ApiException;
import com.snowrush.domain.RaceRecord;
import com.snowrush.domain.User;
import com.snowrush.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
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
    private final UserRepository userRepository;

    public GameController(GameService gameService, PairService pairService,
                          AuthService authService, UserRepository userRepository) {
        this.gameService = gameService;
        this.pairService = pairService;
        this.authService = authService;
        this.userRepository = userRepository;
    }

    @GetMapping("/leaderboard")
    public List<Map<String, Object>> leaderboard(@RequestParam(required = false) String mode,
                                                 @RequestParam(defaultValue = "20") int limit) {
        return gameService.leaderboard(mode, limit).stream().map(r -> {
            // 排行榜按契约额外带 username/nickname，避免前端只能显示 userId
            User u = userRepository.findById(r.getUserId()).orElse(null);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", r.getId());
            row.put("userId", r.getUserId());
            row.put("username", u == null ? null : u.getUsername());
            row.put("nickname", u == null ? null : u.getNickname());
            row.put("mode", r.getMode());
            row.put("totalMs", r.getTotalMs());
            row.put("bestLapMs", r.getBestLapMs());
            row.put("laps", r.getLaps());
            row.put("topSpeedKph", r.getTopSpeedKph());
            row.put("boostCount", r.getBoostCount());
            row.put("collisions", r.getCollisions());
            row.put("createdAt", r.getCreatedAt());
            return row;
        }).toList();
    }

    @GetMapping("/me/records")
    public List<RaceRecord> myRecords(HttpServletRequest request,
                                      @RequestParam(required = false) String mode,
                                      @RequestParam(defaultValue = "20") int limit) {
        User user = authService.requireUser(request);
        return gameService.myRecords(user, mode, limit);
    }

    /**
     * 个人最佳（前端 /api/best 调用）：best 为最小完赛总用时 totalMs，附最快单圈。
     * 无记录时 best / bestLapMs 均为 null，供大厅显示占位符。
     */
    @GetMapping("/best")
    public Map<String, Object> best(HttpServletRequest request,
                                    @RequestParam String mode) {
        User user = authService.requireUser(request);
        if (!GameService.MODES.containsKey(mode)) {
            throw ApiException.badRequest("非法竞速赛制: " + mode);
        }
        try {
            RaceRecord record = gameService.personalBest(user.getId(), mode);
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("mode", mode);
            result.put("best", record.getTotalMs());
            result.put("bestLapMs", record.getBestLapMs());
            result.put("laps", record.getLaps());
            return result;
        } catch (ApiException e) {
            // 暂无最佳成绩：Map.of 不接受 null 值，使用可变 Map。
            Map<String, Object> empty = new LinkedHashMap<>();
            empty.put("mode", mode);
            empty.put("best", null);
            empty.put("bestLapMs", null);
            empty.put("laps", GameService.MODES.get(mode).laps());
            return empty;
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
