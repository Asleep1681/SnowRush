package com.snowrush.arena;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.common.ApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 纯内存房间单测：不启动 Spring，使用可推进时钟验证倒计时、快照、排名、发车与断线处理。
 */
class ArenaServiceTest {

    private final ObjectMapper json = new ObjectMapper();
    private final AtomicLong clock = new AtomicLong(1_000_000L);
    private ArenaService arena;

    @BeforeEach
    void setUp() {
        arena = new ArenaService(json, 3000, 5000, 60_000, clock::get);
    }

    @Test
    void createJoinValidationAndCapacity() {
        var created = arena.createRoom("  极光  飞手  ", 1, 0);
        assertEquals("极光 飞手", self(created).get("name"));
        assertEquals(true, self(created).get("isHost"));
        @SuppressWarnings("unchecked") Map<String, Object> room = (Map<String, Object>) created.get("room");
        String code = (String) room.get("code");
        assertTrue(code.matches("[A-HJ-NP-Z2-9]{6}"), code);
        assertEquals("waiting", room.get("phase"));
        assertFalse((Boolean) room.get("canStart"));
        assertNotNull(self(created).get("token"));

        var joined = arena.joinRoom(code.toLowerCase(), "二号选手");
        assertEquals(code, ((Map<?, ?>) joined.get("room")).get("code"));
        assertEquals(false, self(joined).get("isHost"));
        assertEquals(0, self(created).get("slot"));
        assertEquals(1, self(joined).get("slot"), "第二位选手应获得不同发车格位置");
        assertThrows(ApiException.class, () -> arena.joinRoom(code, "二号选手"));
        assertThrows(ApiException.class, () -> arena.joinRoom(code, "   "));
        assertThrows(ApiException.class, () -> arena.joinRoom("000000", "玩家"));
        assertThrows(ApiException.class, () -> arena.createRoom("玩家", 2, 0));
        assertThrows(ApiException.class, () -> arena.createRoom("玩家", 3, 4));
        assertThrows(ApiException.class, () -> arena.createRoom("一二三四五六七八九十一二三四", 1, 0));
        for (int i = 3; i <= ArenaService.MAX_PLAYERS; i++) arena.joinRoom(code, "选手" + i);
        assertThrows(ApiException.class, () -> arena.joinRoom(code, "第九人"));
    }

    @Test
    void sharedClockStartSnapshotsAndFinishOrder() throws Exception {
        var hostSession = arena.createRoom("Host", 1, 0);
        String code = roomCode(hostSession);
        String hostId = (String) self(hostSession).get("id"), hostToken = (String) self(hostSession).get("token");
        var guestSession = arena.joinRoom(code, "Guest");
        String guestId = (String) self(guestSession).get("id"), guestToken = (String) self(guestSession).get("token");
        FakeChannel hostCh = new FakeChannel(), guestCh = new FakeChannel();
        arena.attach(code, hostId, hostToken, hostCh);
        arena.attach(code, guestId, guestToken, guestCh);
        assertEquals("arena_hello", hostCh.nextType(1));

        arena.setPrepared(code, hostId, true); arena.setPrepared(code, guestId, true);
        arena.setReady(code, guestId, true);
        assertThrows(ApiException.class, () -> arena.startRace(code, guestId), "非房主不能发车");
        assertThrows(ApiException.class, () -> arena.startRace(code, hostId), "房主未就绪不能发车");
        arena.setReady(code, hostId, true);
        assertTrue(lastRoom(hostCh).path("room").path("canStart").asBoolean(), "所有人就绪且预热完成才可发车");

        arena.startRace(code, hostId);
        JsonNode started = hostCh.nextOfType("race_started", 1);
        assertNotNull(started);
        long startAt = started.path("startAt").asLong();
        assertEquals(clock.get() + 3000, startAt);
        arena.tick(startAt - 1);
        assertEquals("countdown", arena.publicRoom(code).get("room") instanceof Map<?, ?> m ? m.get("phase") : null);
        arena.tick(startAt);
        assertNotNull(hostCh.nextOfType("race_live", 1));
        assertEquals("racing", ((Map<?, ?>) arena.publicRoom(code).get("room")).get("phase"));

        // State from before GO is dropped; later states are clamped / whitelisted.
        clock.set(startAt + 500);
        guestCh.clear();
        arena.ingestState(code, guestId, json.readTree("{\"seq\":1,\"x\":100,\"y\":410,\"z\":-300,\"yaw\":0.5,\"roll\":0.2,\"speedKph\":9999,\"shield\":120,\"lap\":1,\"checkpoint\":99,\"token\":\"steal-me\"}"));
        JsonNode snap = guestCh.nextOfType("snapshot", 1);
        assertNotNull(snap);
        assertFalse(snap.toString().contains("steal-me"), "客户端附加字段绝不能广播");
        JsonNode gp = find(snap.path("players"), guestId);
        assertEquals(1000, gp.path("speedKph").asInt(), "速度钳制到 1000");
        assertEquals(100, gp.path("shield").asInt());
        assertEquals(3, gp.path("checkpoint").asInt(), "检查点进度钳制为 0..3");
        assertEquals(100.0, gp.path("x").asDouble());
        // Older seq ignored.
        guestCh.clear();
        arena.ingestState(code, guestId, json.readTree("{\"seq\":1,\"x\":-999}")); // throttle: force snapshot maybe dropped
        clock.addAndGet(60);
        hostCh.clear();
        arena.ingestState(code, hostId, json.readTree("{\"seq\":5,\"x\":-2200,\"y\":390,\"z\":-600,\"yaw\":0,\"roll\":0,\"speedKph\":200,\"shield\":95,\"lap\":1,\"checkpoint\":1}"));
        JsonNode snap2 = hostCh.nextOfType("snapshot", 1);
        assertNotNull(snap2);
        assertEquals(100.0, find(snap2.path("players"), guestId).path("x").asDouble(), "旧 seq 不应覆盖新状态");

        // Finish: reported time is capped by the server-observed elapsed time.
        clock.set(startAt + 26_000);
        guestCh.clear();
        arena.finish(code, guestId, json.readTree("{\"totalMs\":25500,\"bestLapMs\":25500,\"topSpeedKph\":650,\"collisions\":2,\"lapTimesMs\":[25400]}"));
        JsonNode interim = hostCh.nextOfType("snapshot", 1);
        assertNotNull(interim);
        JsonNode guestFinished = find(interim.path("players"), guestId);
        assertEquals("finished", guestFinished.path("status").asText());
        assertEquals(25500, guestFinished.path("totalMs").asLong());
        assertEquals(1, guestFinished.path("rank").asInt());
        // Host cannot claim an earlier finish than server clock permits.
        clock.set(startAt + 28_500);
        arena.finish(code, hostId, json.readTree("{\"totalMs\":30000,\"bestLapMs\":1,\"topSpeedKph\":610,\"collisions\":1}"));
        JsonNode finished = hostCh.nextOfType("race_finished", 1);
        assertNotNull(finished);
        assertEquals("Guest", finished.path("results").get(0).path("name").asText());
        assertEquals(25500, finished.path("results").get(0).path("totalMs").asLong());
        assertEquals("Host", finished.path("results").get(1).path("name").asText());
        assertEquals(28_500, finished.path("results").get(1).path("totalMs").asLong(), "以服务器 elapsed 封顶");
        assertEquals(1, finished.path("results").get(0).path("rank").asInt());
        assertEquals(2, finished.path("results").get(1).path("rank").asInt());
        assertDoesNotThrow(() -> arena.retire(code, hostId, "LATE"), "结算后的迟到 DNF 应被静默忽略");

        // Rematch is host-only and resets the lobby for a fresh race.
        assertDoesNotThrow(() -> arena.rematch(code, hostId));
        assertEquals("waiting", ((Map<?, ?>) arena.publicRoom(code).get("room")).get("phase"));
        arena.setReady(code, hostId, true); // not prepared after reset -> must NOT be ready
        assertFalse(lastRoom(guestCh).path("room").path("players").get(0).path("ready").asBoolean());
    }

    @Test
    void rejectsImplausibleFinishAndHandlesRetire() throws Exception {
        var hostSession = arena.createRoom("Host", 1, 0);
        String code = roomCode(hostSession);
        String hostId = (String) self(hostSession).get("id"), hostToken = (String) self(hostSession).get("token");
        var guestSession = arena.joinRoom(code, "Guest");
        String guestId = (String) self(guestSession).get("id"), guestToken = (String) self(guestSession).get("token");
        FakeChannel hostCh = new FakeChannel(), guestCh = new FakeChannel();
        arena.attach(code, hostId, hostToken, hostCh); arena.attach(code, guestId, guestToken, guestCh);
        arena.setPrepared(code, hostId, true); arena.setPrepared(code, guestId, true);
        arena.setReady(code, hostId, true); arena.setReady(code, guestId, true);
        arena.startRace(code, hostId);
        long startAt = ((Number) ((Map<?, ?>) arena.publicRoom(code).get("room")).get("startAt")).longValue();
        arena.tick(startAt);
        clock.set(startAt + 30_000);
        assertThrows(ApiException.class, () -> arena.finish(code, hostId, json.readTree("{\"totalMs\":999000}")));
        assertThrows(ApiException.class, () -> arena.finish(code, hostId, json.readTree("{\"totalMs\":10}")));
        arena.retire(code, guestId, "SHIELD");
        clock.set(startAt + 32_000);
        arena.finish(code, hostId, json.readTree("{\"totalMs\":31900,\"bestLapMs\":31900}"));
        JsonNode result = guestCh.nextOfType("race_finished", 1);
        assertNotNull(result);
        assertEquals("Host", result.path("results").get(0).path("name").asText());
        assertEquals("dnf", result.path("results").get(1).path("status").asText());
    }

    @Test
    void disconnectGraceHostMigrationAndReconnectToken() throws Exception {
        var hostSession = arena.createRoom("Host", 1, 0);
        String code = roomCode(hostSession);
        String hostId = (String) self(hostSession).get("id"), hostToken = (String) self(hostSession).get("token");
        var guestSession = arena.joinRoom(code, "Guest");
        String guestId = (String) self(guestSession).get("id"), guestToken = (String) self(guestSession).get("token");
        FakeChannel hostCh = new FakeChannel(), guestCh = new FakeChannel();
        arena.attach(code, hostId, hostToken, hostCh); arena.attach(code, guestId, guestToken, guestCh);

        assertThrows(ApiException.class, () -> arena.attach(code, guestId, "bad-token", new FakeChannel()));
        arena.detach(code, hostId, hostCh);
        JsonNode last = lastRoom(guestCh);
        assertNotNull(last);
        assertEquals(guestId, last.path("room").path("hostId").asText(), "房主离开后应迁移给在线选手");
        assertEquals(false, last.path("room").path("players").get(0).path("connected").asBoolean());

        arena.setPrepared(code, guestId, true); arena.setPrepared(code, guestId, true);
        // Reconnect host with correct token; old channel was detached cleanly.
        FakeChannel host2 = new FakeChannel();
        arena.attach(code, hostId, hostToken, host2);
        assertEquals("arena_hello", host2.nextType(1));
        assertEquals(guestId, lastRoom(host2).path("room").path("hostId").asText(), "重连不会抢回已迁移的房主");

        arena.setPrepared(code, guestId, true); arena.setPrepared(code, hostId, true);
        arena.setReady(code, guestId, true); arena.setReady(code, hostId, true);
        arena.startRace(code, guestId);
        long startAt = clock.get() + 3000;
        arena.tick(startAt);
        clock.set(startAt + 1000);
        arena.detach(code, guestId, guestCh);
        arena.tick(startAt + 1000 + 4999);
        JsonNode inspected = json.valueToTree(arena.publicRoom(code));
        assertEquals("racing", find(inspected.path("room").path("players"), guestId).path("status").asText());
        host2.clear();
        arena.tick(startAt + 1000 + 5000);
        JsonNode snap = host2.nextOfType("snapshot", 1);
        assertNotNull(snap);
        // guest is now DNF; host is the only active racer
        boolean found = false;
        for (JsonNode p : snap.path("players")) {
            if (guestId.equals(p.path("id").asText())) {
                assertEquals("dnf", p.path("status").asText());
                assertEquals("DISCONNECTED", p.path("finishReason").asText());
                found = true;
            }
        }
        assertTrue(found);
    }

    @Test
    void leaveRematchAndIdleCleanup() {
        var hostSession = arena.createRoom("Solo", 3, 1);
        String code = roomCode(hostSession);
        String id = (String) self(hostSession).get("id"), token = (String) self(hostSession).get("token");
        FakeChannel ch = new FakeChannel();
        arena.attach(code, id, token, ch);
        assertEquals(1, arena.roomCount());
        arena.leave(code, id);
        assertEquals(0, arena.roomCount(), "最后一名选手主动退出后房间移除");
        assertTrue(ch.closed);
        var again = arena.createRoom("Leaver", 1, 0);
        String code2 = roomCode(again);
        String id2 = (String) self(again).get("id");
        clock.addAndGet(3 * 60 * 60 * 1000L);
        arena.tick(clock.get());
        assertEquals(0, arena.roomCount(), "长时间空置/超龄房间会被清理");
        assertNotNull(code2);
    }

    private static Map<?, ?> self(Map<String, Object> session) { return (Map<?, ?>) session.get("player"); }
    private static String roomCode(Map<String, Object> session) { return (String) ((Map<?, ?>) session.get("room")).get("code"); }
    private static JsonNode lastRoom(FakeChannel ch) throws InterruptedException { return ch.lastOfType("room_state"); }
    private static JsonNode find(JsonNode array, String id) {
        for (JsonNode n : array) if (id.equals(n.path("id").asText())) return n;
        return jsonMissing();
    }
    private static JsonNode jsonMissing() { return new ObjectMapper().missingNode(); }

    static class FakeChannel implements ArenaService.ClientChannel {
        final BlockingQueue<String> texts = new LinkedBlockingQueue<>();
        final ObjectMapper mapper = new ObjectMapper();
        volatile boolean closed;
        @Override public void sendText(String text) { texts.add(text); }
        @Override public void close() { closed = true; }
        void clear() { texts.clear(); }
        String nextType(long seconds) throws InterruptedException {
            String s = texts.poll(seconds, TimeUnit.SECONDS);
            return s == null ? null : read(s).path("type").asText();
        }
        JsonNode nextOfType(String type, long seconds) throws InterruptedException {
            long deadline = System.currentTimeMillis() + seconds * 1000;
            while (System.currentTimeMillis() < deadline) {
                String s = texts.poll(100, TimeUnit.MILLISECONDS);
                if (s == null) continue;
                JsonNode n = read(s);
                if (type.equals(n.path("type").asText())) return n;
            }
            return null;
        }
        JsonNode lastOfType(String type) throws InterruptedException {
            // All sends are synchronous, so after the current call the newest
            // matching room_state is already queued.
            JsonNode last = null;
            String s;
            while ((s = texts.poll()) != null) {
                JsonNode n = read(s);
                if (type.equals(n.path("type").asText())) last = n;
            }
            return last;
        }
        private JsonNode read(String s) {
            try { return mapper.readTree(s); }
            catch (Exception e) { throw new IllegalStateException(e); }
        }
    }
}
