package com.snowrush;

import com.snowrush.common.ApiException;
import com.snowrush.domain.User;
import com.snowrush.game.AchievementService;
import com.snowrush.game.GameService;
import com.snowrush.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * v7.2 成就星星与皮肤商店规则测试：
 *  - 三场赛制各自 1/2/3 星阈值边界（0 星 / 1 星 / 2 星 / 3 星）；
 *  - 星星由个人最佳派生，成绩变快只加星、不重复计数；
 *  - 星星总产出按地图数动态计算（1 图 9 星），皮肤定价 = 基准价 × 地图数，总价 = 总产出的 8/9；
 *  - 兑换校验：免费皮肤不可兑换、重复兑换冲突、余额不足拒绝、未知皮肤 404。
 */
@ActiveProfiles("test")
@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:achdb;MODE=MySQL;DB_CLOSE_DELAY=-1")
@Transactional
class AchievementShopTest {

    @Autowired
    GameService gameService;
    @Autowired
    AchievementService achievements;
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

    private User user(long id) {
        return users.findById(id).orElseThrow();
    }

    @Test
    void starRulesCoverExactlyTheThreeModesAndThresholdsAreOrdered() {
        assertEquals(GameService.MODES.keySet(), AchievementService.STAR_RULES.keySet(),
                "每个赛制都必须有三星阈值，且不得出现未知赛制");
        for (Map.Entry<String, AchievementService.StarRule> e : AchievementService.STAR_RULES.entrySet()) {
            var r = e.getValue();
            assertTrue(r.threeStarMs() < r.twoStarMs() && r.twoStarMs() < r.oneStarMs(),
                    e.getKey() + " 阈值须满足 3★ < 2★ < 1★");
        }
        // 阈值合理性锚点：v7.2 赛道 600 km/h 理论单圈 ≈ 89.2 s，自动驾驶实测 87.8–92.9 s
        var sprint = AchievementService.STAR_RULES.get("sprint");
        assertTrue(sprint.threeStarMs() >= 89_000 && sprint.threeStarMs() <= 95_000,
                "单圈 3★ 阈值应落在理论极限与实测区间附近");
        var circuit = AchievementService.STAR_RULES.get("circuit");
        assertTrue(circuit.threeStarMs() >= 3 * 89_000 && circuit.threeStarMs() <= 3 * 95_000,
                "三圈 3★ 阈值应约为单圈 3★ 的 3 倍");
    }

    @Test
    void starBoundariesAreInclusiveOnEachTier() {
        for (Map.Entry<String, AchievementService.StarRule> e : AchievementService.STAR_RULES.entrySet()) {
            String mode = e.getKey();
            var r = e.getValue();
            assertThrows(ApiException.class, () -> achievements.starsFor("endless", 60_000),
                    "未知赛制不得评星");
            // 三档阈值均为「≤ 即可得该档」
            assertEquals(3, achievements.starsFor(mode, r.oneStarMs() - (r.oneStarMs() - r.threeStarMs())), mode);
            assertEquals(3, achievements.starsFor(mode, r.threeStarMs()), mode + " 恰好 3★ 阈值 = 3 星");
            assertEquals(2, achievements.starsFor(mode, r.threeStarMs() + 1), mode + " 慢 1ms 掉到 2 星");
            assertEquals(2, achievements.starsFor(mode, r.twoStarMs()), mode + " 恰好 2★ 阈值 = 2 星");
            assertEquals(1, achievements.starsFor(mode, r.twoStarMs() + 1), mode + " 慢 1ms 掉到 1 星");
            assertEquals(1, achievements.starsFor(mode, r.oneStarMs()), mode + " 恰好 1★ 阈值 = 1 星");
            assertEquals(0, achievements.starsFor(mode, r.oneStarMs() + 1), mode + " 超过 1★ 阈值 = 0 星");
        }
    }

    @Test
    void totalStarsScaleWithTrackCountAndPricesKeepEightNinthsRatio() {
        assertEquals(1, achievements.trackCount());
        assertEquals(9, achievements.maxStarsPerTrack(), "3 赛制 × 3 星");
        assertEquals(9, achievements.totalStars(), "当前 1 张地图总产出 9 星");

        // 皮肤目录：feisar 免费，其余 4 艘基准价 1/2/2/3，合计 8 = 总产出的 8/9
        assertEquals(5, AchievementService.SKINS.size());
        assertEquals(0, achievements.priceOf("feisar"));
        int baseSum = 0;
        for (var def : AchievementService.SKINS.values()) {
            baseSum += def.basePrice() * achievements.trackCount();
            if (def.basePrice() == 0) assertTrue(def.id().equals(AchievementService.FREE_SKIN));
        }
        assertEquals(8, baseSum, "4 艘收费皮肤总价 8 星，留 1 星余量");
        assertTrue(baseSum < achievements.totalStars());
        // 按地图数动态缩放：5 张图（上线 4 张新图后）→ 总产出 45，价格 ×5
        int scaledTotal = 5 * achievements.maxStarsPerTrack();
        int scaledPriceSum = 0;
        for (var def : AchievementService.SKINS.values()) scaledPriceSum += def.basePrice() * 5;
        assertEquals(45, scaledTotal);
        assertEquals(40, scaledPriceSum);
        assertEquals(scaledTotal - 5, scaledPriceSum, "恒留 1 星/地图 余量");
    }

    @Test
    void newUserHasZeroStarsAndOnlyTheFreeShip() {
        var progress = achievements.progress(registerUser("ach_new"));
        assertEquals(0, progress.earnedStars());
        assertEquals(0, progress.balanceStars());
        assertEquals(3, progress.modes().size());
        assertTrue(progress.modes().stream().allMatch(m -> m.stars() == 0 && m.bestTotalMs() == null));
        var feisar = progress.skins().stream().filter(s -> s.id().equals("feisar")).findFirst().orElseThrow();
        assertTrue(feisar.free() && feisar.owned() && feisar.price() == 0);
        assertTrue(progress.skins().stream().filter(s -> !s.id().equals("feisar")).noneMatch(s -> s.owned() || s.free()));
    }

    @Test
    void earnedStarsComeFromPersonalBestAndNeverDoubleCount() {
        long uid = registerUser("ach_best");
        User u = user(uid);
        var sprint = AchievementService.STAR_RULES.get("sprint");

        // 慢于 1★ 阈值：完成但 0 星
        var slow = gameService.submitScore(u, "sprint", sprint.oneStarMs() + 5_000, sprint.oneStarMs() + 5_000, 600, 0, 0);
        assertEquals(0, slow.stars());
        assertEquals(0, slow.starsTotal());
        assertEquals(0, slow.balanceStars());

        // 2★ 区间
        long twoStarTime = sprint.twoStarMs() - 100;
        var two = gameService.submitScore(u, "sprint", twoStarTime, twoStarTime, 640, 2, 0);
        assertEquals(2, two.stars());
        assertEquals(2, two.starsTotal());
        assertEquals(2, two.balanceStars());

        // 更慢的一场不会降低已获得星星
        var worse = gameService.submitScore(u, "sprint", sprint.oneStarMs() - 1, sprint.oneStarMs() - 1, 610, 0, 0);
        assertEquals(1, worse.stars());
        assertEquals(2, worse.starsTotal(), "累计仍取个人最佳对应的 2 星");

        // 更快的一场升到 3 星：累计 3 而不是 2+3
        long threeStarTime = sprint.threeStarMs() - 1_000;
        var three = gameService.submitScore(u, "sprint", threeStarTime, threeStarTime, 680, 3, 0);
        assertEquals(3, three.stars());
        assertEquals(3, three.starsTotal(), "星星由个人最佳派生，不重复累计");
        assertEquals(threeStarTime, three.bestTotalMs());

        // 另一赛制独立评星并累加
        var circuit = AchievementService.STAR_RULES.get("circuit");
        long lap = circuit.twoStarMs() / 3 - 100;
        var c = gameService.submitScore(u, "circuit", lap * 3, lap, 660, 5, 0);
        assertEquals(2, c.stars());
        assertEquals(5, c.starsTotal(), "sprint 3 星 + circuit 2 星");
        assertEquals(5, achievements.progress(uid).earnedStars());
    }

    @Test
    void unlockDeductsStarsAndEnforcesChecks() {
        long uid = registerUser("ach_shop");
        User u = user(uid);
        // 通过三场比赛赚满 9 星（全部 3★）
        for (String mode : AchievementService.STAR_RULES.keySet()) {
            long t = AchievementService.STAR_RULES.get(mode).threeStarMs() - 2_000;
            gameService.submitScore(u, mode, t, mode.equals("sprint") ? t : t / 3, 690, 4, 0);
        }
        var full = achievements.progress(uid);
        assertEquals(9, full.earnedStars());
        assertEquals(9, full.balanceStars());

        // 免费皮肤不可兑换
        ApiException free = assertThrows(ApiException.class, () -> achievements.unlockSkin(uid, "feisar"));
        assertEquals(400, free.getStatus());
        // 未知皮肤
        ApiException unknown = assertThrows(ApiException.class, () -> achievements.unlockSkin(uid, "ghost-ship"));
        assertEquals(404, unknown.getStatus());

        // 正常兑换 overtone（1 星）
        var r1 = achievements.unlockSkin(uid, "Overtone");
        assertEquals("overtone", r1.skinId());
        assertEquals(1, r1.price());
        assertEquals(8, r1.progress().balanceStars());
        assertEquals(1, r1.progress().spentStars());
        assertEquals(9, r1.progress().earnedStars());
        assertTrue(r1.progress().skins().stream().anyMatch(s -> s.id().equals("overtone") && s.owned()));

        // 重复兑换冲突
        ApiException dup = assertThrows(ApiException.class, () -> achievements.unlockSkin(uid, "overtone"));
        assertEquals(409, dup.getStatus());

        // 再把 1/2/2/3 全部买下：花费 8，剩 1
        achievements.unlockSkin(uid, "xstarfighter");
        achievements.unlockSkin(uid, "fighter");
        var last = achievements.unlockSkin(uid, "ship03");
        assertEquals(3, last.price());
        assertEquals(8, last.progress().spentStars());
        assertEquals(1, last.progress().balanceStars());
        assertTrue(last.progress().skins().stream().allMatch(s -> s.owned()));
    }

    @Test
    void insufficientStarsRejectedWithoutSideEffects() {
        long uid = registerUser("ach_poor");
        User u = user(uid);
        var sprint = AchievementService.STAR_RULES.get("sprint");
        // 只拿到 1 星
        gameService.submitScore(u, "sprint", sprint.oneStarMs() - 100, sprint.oneStarMs() - 100, 600, 0, 0);
        ApiException poor = assertThrows(ApiException.class, () -> achievements.unlockSkin(uid, "xstarfighter"));
        assertEquals(400, poor.getStatus());
        assertTrue(poor.getMessage().contains("星星不足"), "错误信息应说明所需与可用星星");
        var after = achievements.progress(uid);
        assertEquals(0, after.spentStars(), "失败兑换不得扣星");
        assertEquals(1, after.balanceStars());
        assertTrue(after.skins().stream().filter(s -> s.id().equals("xstarfighter")).noneMatch(s -> s.owned()));
    }
}
