package com.snowrush;

import com.snowrush.game.AchievementService;
import com.snowrush.game.GameService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 星星总产出按地图数量动态计算：模拟上线 4 张新地图后 TRACK_COUNT=5。
 * 总产出 = 地图数 × 3 赛制 × 3 星 = 45；皮肤价格 = 基准价 × 地图数（1→5, 2→10, 2→10, 3→15）；
 * 总价 40 = 45 - 5（仍保留 1 星/地图 余量）。
 */
@ActiveProfiles("test")
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:achscale;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "snowrush.achievements.track-count=5"
})
class AchievementScalingTest {

    @Autowired
    AchievementService achievements;
    @Autowired
    GameService gameService;

    @Test
    void fiveTracksProduce45StarsAndPricesScaleByTrackCount() {
        assertEquals(5, achievements.trackCount());
        assertEquals(9, achievements.maxStarsPerTrack());
        assertEquals(45, achievements.totalStars());
        assertEquals(AchievementService.SKINS.size(), 5, "皮肤数量不随地图数变化");
        // 免费皮肤仍为 0
        assertEquals(0, achievements.priceOf("feisar"));
        // 基准价 1/2/2/3 × 5
        assertEquals(5, achievements.priceOf("overtone"));
        assertEquals(10, achievements.priceOf("xstarfighter"));
        assertEquals(10, achievements.priceOf("fighter"));
        assertEquals(15, achievements.priceOf("ship03"));
        assertEquals(45 - 5, achievements.priceOf("overtone") + achievements.priceOf("xstarfighter")
                + achievements.priceOf("fighter") + achievements.priceOf("ship03"));
        // 三场赛制与阈值不受地图数影响
        assertEquals(3, achievements.progress(999_999L).modes().size());
        assertEquals(GameService.MODES.keySet(), AchievementService.STAR_RULES.keySet());
    }
}
