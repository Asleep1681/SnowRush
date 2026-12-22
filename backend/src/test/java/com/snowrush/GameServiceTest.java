package com.snowrush;

import com.snowrush.domain.RaceRecord;
import com.snowrush.domain.User;
import com.snowrush.game.GameService;
import com.snowrush.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * HexGL 竞速排行榜规则：各赛制均按完赛总用时升序，每用户只取个人最佳一次。
 * 同时验证服务端按赛制确定圈数、遥测合理性校验与积分发放。
 */
@ActiveProfiles("test")
@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:gamedb;MODE=MySQL;DB_CLOSE_DELAY=-1")
@Transactional
class GameServiceTest {

    @Autowired
    GameService gameService;
    @Autowired
    UserRepository users;

    private long registerUser(String name) {
        User u = new User();
        u.setUsername(name);
        u.setPasswordHash("x");
        u.setNickname(name);
        users.insert(u);
        return u.getId();
    }

    private void submit(long userId, String mode, long totalMs, long bestLapMs) {
        User user = users.findById(userId).orElseThrow();
        gameService.submitScore(user, mode, totalMs, bestLapMs, 720, 3, 1);
    }

    @Test
    void circuitOrdersByAscendingTotalTime() {
        long alice = registerUser("alice_t");
        long bob = registerUser("bob_t");
        long carol = registerUser("carol_t");

        // alice: 210s, 190s（最佳 190s）；bob: 195s；carol: 220s
        submit(alice, "circuit", 210_000, 68_000);
        submit(bob, "circuit", 195_000, 63_000);
        submit(alice, "circuit", 190_000, 61_500);
        submit(carol, "circuit", 220_000, 72_000);

        List<RaceRecord> board = gameService.leaderboard("circuit", 10);
        assertEquals(3, board.size(), "每用户只取最佳一次");
        assertEquals(alice, board.get(0).getUserId());
        assertEquals(190_000, board.get(0).getTotalMs());
        assertEquals(bob, board.get(1).getUserId());
        assertEquals(carol, board.get(2).getUserId());
        assertEquals(3, board.get(0).getLaps(), "圈数由服务端按赛制写入");
    }

    @Test
    void sprintIsSingleLapAndRanksFastestFirst() {
        long alice = registerUser("alice_s");
        long bob = registerUser("bob_s");
        submit(alice, "sprint", 62_500, 62_500);
        submit(bob, "sprint", 59_800, 59_800);
        List<RaceRecord> board = gameService.leaderboard("sprint", 10);
        assertEquals(bob, board.get(0).getUserId());
        assertEquals(alice, board.get(1).getUserId());
        assertEquals(1, board.get(0).getLaps());
    }

    @Test
    void grandprixHasItsOwnLeaderboardAndTieBreaksByBestLap() {
        long alice = registerUser("alice_g");
        long bob = registerUser("bob_g");
        submit(alice, "grandprix", 181_000, 60_300);
        submit(bob, "grandprix", 181_000, 60_100);
        List<RaceRecord> board = gameService.leaderboard("grandprix", 10);
        assertEquals(2, board.size());
        assertEquals(bob, board.get(0).getUserId(), "总用时相同则最快单圈更快者在前");
        assertTrue(gameService.leaderboard("circuit", 10).isEmpty(), "赛制榜单互不混合");
    }

    @Test
    void defaultLeaderboardUsesCircuit() {
        long u = registerUser("default_g");
        submit(u, "circuit", 201_000, 66_000);
        assertEquals(1, gameService.leaderboard(null, 10).size());
    }

    @Test
    void invalidModeRejected() {
        long u = registerUser("dave_x");
        User user = users.findById(u).orElseThrow();
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "endless", 60_000, 59_000, 720, 3, 1));
        assertThrows(RuntimeException.class, () -> gameService.leaderboard("time", 10));
    }

    @Test
    void implausibleTelemetryRejected() {
        User user = users.findById(registerUser("eve_x")).orElseThrow();
        // 旧滑雪字段不再被接受为成绩
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "time", 45_000, 45_000, 720, 0, 0));
        // 完赛时间过短 / 圈速大于总用时 / 最快圈*圈数 > 总用时
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "sprint", 1_000, 1_000, 720, 0, 0));
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "sprint", 60_000, 61_000, 720, 0, 0));
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "circuit", 150_000, 60_000, 720, 0, 0));
        // 极速 / 计数越界
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "circuit", 200_000, 61_000, 0, 0, 0));
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "circuit", 200_000, 61_000, 720, -1, 0));
        assertThrows(RuntimeException.class,
                () -> gameService.submitScore(user, "circuit", 200_000, 61_000, 720, 0, -1));
    }

    @Test
    void pointsAreCalculatedByPerformanceAndAdded() {
        long u = registerUser("frank");
        User user = users.findById(u).orElseThrow();
        // sprint: 基础 150 + (80000-70000)/1000*2 = +20，3 次碰撞? 这里传 2 次 => -10
        var result = gameService.submitScore(user, "sprint", 70_000, 70_000, 690, 3, 2);
        assertEquals(160, result.pointsAwarded());
        User after = users.findById(u).orElseThrow();
        assertEquals(160, after.getPoints());
        RaceRecord best = gameService.personalBest(u, "sprint");
        assertEquals(70_000, best.getTotalMs());
        assertEquals(1, result.rank());
        assertEquals(70_000, result.bestTotalMs());
    }

    @Test
    void collisionsReducePointsButNeverBelowZero() {
        var rule = GameService.MODES.get("grandprix");
        int fastClean = GameService.pointsFor(rule, 170_000, 0);
        int fastDirty = GameService.pointsFor(rule, 170_000, 410);
        assertTrue(fastClean > fastDirty);
        assertTrue(GameService.pointsFor(rule, 3_500_000, 500) >= 0);
    }
}
