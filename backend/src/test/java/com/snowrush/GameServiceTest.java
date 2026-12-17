package com.snowrush;

import com.snowrush.domain.GameRecord;
import com.snowrush.domain.User;
import com.snowrush.game.GameService;
import com.snowrush.repository.GameRecordRepository;
import com.snowrush.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 排行榜排序规则：time/slalom 按 time_ms 升序、endless 按 score 降序；每用户只取个人最佳一次。
 */
@ActiveProfiles("test")
@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:gamedb;MODE=MySQL;DB_CLOSE_DELAY=-1")
class GameServiceTest {

    @Autowired
    GameService gameService;
    @Autowired
    UserRepository users;
    @Autowired
    GameRecordRepository records;

    private long registerUser(String name) {
        User u = new User();
        u.setUsername(name);
        u.setPasswordHash("x");
        u.setNickname(name);
        users.insert(u);
        return u.getId();
    }

    @Test
    void timeModeOrdersByAscendingTime() {
        long alice = registerUser("alice_t");
        long bob = registerUser("bob_t");
        long carol = registerUser("carol_t");

        // alice: 100s, 90s（最佳 90s）；bob: 95s；carol: 120s
        submit(alice, "time", 90, 90_000);
        submit(bob, "time", 95, 95_000);
        submit(alice, "time", 100, 100_000);
        submit(carol, "time", 120, 120_000);

        List<GameRecord> board = gameService.leaderboard("time", 10);
        assertEquals(3, board.size(), "每用户只取最佳一次");
        assertEquals(alice, board.get(0).getUserId());   // 90s 最佳
        assertEquals(bob, board.get(1).getUserId());    // 95s
        assertEquals(carol, board.get(2).getUserId());  // 120s
    }

    @Test
    void endlessModeOrdersByDescendingScore() {
        long alice = registerUser("alice_e");
        long bob = registerUser("bob_e");

        submit(alice, "endless", 500, 60_000);
        submit(bob, "endless", 800, 70_000);
        submit(alice, "endless", 300, 80_000); // 较差一局不应上榜

        List<GameRecord> board = gameService.leaderboard("endless", 10);
        assertEquals(2, board.size());
        assertEquals(bob, board.get(0).getUserId());  // 800 分最高
        assertEquals(alice, board.get(1).getUserId());
        assertEquals(500, board.get(1).getScore());  // 取个人最佳 500 而非 300
    }

    @Test
    void slalomOrdersByAscendingTime() {
        long alice = registerUser("alice_s");
        long bob = registerUser("bob_s");
        submit(alice, "slalom", 200, 70_000);
        submit(bob, "slalom", 150, 65_000);
        List<GameRecord> board = gameService.leaderboard("slalom", 10);
        assertEquals(bob, board.get(0).getUserId());
        assertEquals(alice, board.get(1).getUserId());
    }

    @Test
    void invalidModeRejected() {
        long u = registerUser("dave_x");
        User user = users.findById(u).orElseThrow();
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "pvp", 10, 1000, 100, 1));
    }

    @Test
    void invalidScoreRangeRejected() {
        long u = registerUser("eve_x");
        User user = users.findById(u).orElseThrow();
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "time", -5, 1000, 100, 1));
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "time", 10, -1, 100, 1));
    }

    @Test
    void scoreAccumulatesPoints() {
        long u = registerUser("frank");
        User user = users.findById(u).orElseThrow();
        gameService.submitScore(user, "time", 120, 60_000, 800, 12);
        User after = users.findById(u).orElseThrow();
        assertEquals(120, after.getPoints());
    }

    private void submit(long userId, String mode, int score, long timeMs) {
        User user = users.findById(userId).orElseThrow();
        gameService.submitScore(user, mode, score, timeMs, 800, 12);
    }
}
