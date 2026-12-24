package com.snowrush.game;

import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.junit.jupiter.api.Assertions.*;

/** 旧单人配对的活跃会话不能在第 10 分钟把仍在比赛的手柄通道清掉。 */
class PairServiceSessionTest {

    @Test
    void touchSlidesExpiryForwardAndNeverShortensIt() {
        Map<PairService.Channel, PairService.PairState> index = new ConcurrentHashMap<>();
        PairService.PairState state = new PairService.PairState("6941", 1L, 10_000L, index);

        assertTrue(state.isExpired(10_001L), "从未活动的等待码仍按原 TTL 到期");
        state.touch(9_000L, 600_000L);
        assertEquals(609_000L, state.expiresAtMillis());
        assertFalse(state.isExpired(608_000L));

        state.touch(5_000L, 600_000L);
        assertEquals(609_000L, state.expiresAtMillis(), "较旧的活动时间不能缩短已续期的会话");
        state.touch(20_000L, 600_000L);
        assertEquals(620_000L, state.expiresAtMillis());
        assertTrue(state.isExpired(620_001L), "双方都停止活动超过 TTL 后仍正常过期");
    }
}
