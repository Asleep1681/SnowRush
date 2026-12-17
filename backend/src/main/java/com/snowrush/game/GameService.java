package com.snowrush.game;

import com.snowrush.common.ApiException;
import com.snowrush.domain.GameRecord;
import com.snowrush.domain.User;
import com.snowrush.repository.GameRecordRepository;
import com.snowrush.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Set;

/**
 * 游戏数据：分数提交（校验+入库+积分累加）、个人战绩、排行榜。
 */
@Service
public class GameService {

    public static final Set<String> MODES = Set.of("time", "endless", "slalom");

    private final GameRecordRepository records;
    private final UserRepository users;

    public GameService(GameRecordRepository records, UserRepository users) {
        this.records = records;
        this.users = users;
    }

    /**
     * 校验并入库一局成绩，同时把 score 累加到用户积分。
     * 排行榜最佳值：time/slalom 用 time_ms，endless 用 score。
     */
    @Transactional
    public SubmitResult submitScore(User user, String mode, int score, long timeMs,
                                   int distanceM, int coins) {
        if (!MODES.contains(mode)) {
            throw ApiException.badRequest("非法游戏模式: " + mode);
        }
        if (score < 0 || score > 1_000_000) {
            throw ApiException.badRequest("score 须在 0..1000000");
        }
        if (timeMs < 0 || timeMs > 3_600_000L) {
            throw ApiException.badRequest("timeMs 须在 0..3600000");
        }
        if (distanceM < 0 || distanceM > 100_000) {
            throw ApiException.badRequest("distanceM 须在 0..100000");
        }
        if (coins < 0 || coins > 100_000) {
            throw ApiException.badRequest("coins 须在 0..100000");
        }

        GameRecord record = new GameRecord();
        record.setUserId(user.getId());
        record.setMode(mode);
        record.setScore(score);
        record.setTimeMs(timeMs);
        record.setDistanceM(distanceM);
        record.setCoins(coins);
        records.insert(record);

        // 每条记录的 score 都累加到积分（提示词约定）
        users.addPoints(user.getId(), score);

        GameRecord best = personalBest(user.getId(), mode);
        int rank = rankOf(user.getId(), mode, best);
        return new SubmitResult(record.getId(), best.getScore(), best.getTimeMs(), rank);
    }

    public List<GameRecord> myRecords(User user, String mode, int limit) {
        return records.findByUser(user.getId(), mode, limit);
    }

    public List<GameRecord> leaderboard(String mode, int limit) {
        if (mode != null && !MODES.contains(mode)) {
            throw ApiException.badRequest("非法游戏模式: " + mode);
        }
        int safeLimit = Math.max(1, Math.min(limit, 100));
        return records.leaderboard(mode == null ? "time" : mode, safeLimit);
    }

    /** 用户某模式的个人最佳记录（time/slalom 取 time_ms 最小，endless 取 score 最大）。 */
    public GameRecord personalBest(Long userId, String mode) {
        return records.leaderboard(mode, Integer.MAX_VALUE).stream()
                .filter(r -> r.getUserId().equals(userId))
                .findFirst()
                .orElseThrow(() -> ApiException.notFound("尚无该模式记录"));
    }

    /** 用户在指定模式排行榜中的名次（1 起）。 */
    public int rankOf(Long userId, String mode, GameRecord best) {
        List<GameRecord> board = records.leaderboard(mode, Integer.MAX_VALUE);
        int rank = 0;
        for (int i = 0; i < board.size(); i++) {
            if (board.get(i).getUserId().equals(userId)) {
                rank = i + 1;
                break;
            }
        }
        return rank;
    }

    public record SubmitResult(long recordId, int bestScore, long bestTimeMs, int rank) {}
}
