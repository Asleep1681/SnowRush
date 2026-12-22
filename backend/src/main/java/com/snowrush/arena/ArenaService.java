package com.snowrush.arena;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snowrush.common.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;

/**
 * HexRush v7 同场联机竞速（内存房间）。
 *
 * <p>手机无需注册账号：房主创建 6 位房间码，其他手机输入房间码加入。服务端是房间状态、
 * 倒计时、检查点进度、完赛名次与结算的权威来源；各手机在本地运行同一份 HexGL 模拟并
 * 上报经过白名单裁剪的位置/遥测，服务端广播约 15–20 Hz 的快照供对手船、全局地图和排名
 * 使用。这里不宣称具备防作弊级服务端物理模拟——它是局域网/课程演示用的可信客户端模型。</p>
 *
 * <p>所有房间修改都在对应的 {@link Room} 监视器内完成，回调通过 Netty Channel 非阻塞写出。</p>
 */
@Service
public class ArenaService {

    private static final Logger log = LoggerFactory.getLogger(ArenaService.class);
    public static final int MAX_PLAYERS = 8;
    public static final int CHECKPOINT_COUNT = 3;
    private static final int CODE_LENGTH = 6;
    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final String[] COLORS = {
            "#39f3d2", "#59b9ff", "#ffb454", "#ff6b9e",
            "#b79aff", "#a5f36a", "#ff845e", "#f5e9c8"
    };
    private static final long SNAPSHOT_INTERVAL_MS = 50L;
    private static final long IDLE_ROOM_MS = 30 * 60 * 1000L;
    private static final long EMPTY_ROOM_GRACE_MS = 120_000L;

    private final ObjectMapper json;
    private final long countdownMs;
    private final long disconnectGraceMs;
    private final long maxRaceMs;
    private final LongSupplier clock;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    @Autowired
    public ArenaService(ObjectMapper json,
                        @Value("${snowrush.arena.countdown-ms:6500}") long countdownMs,
                        @Value("${snowrush.arena.disconnect-grace-ms:15000}") long disconnectGraceMs,
                        @Value("${snowrush.arena.max-race-ms:600000}") long maxRaceMs) {
        this(json, countdownMs, disconnectGraceMs, maxRaceMs, System::currentTimeMillis);
    }

    /** 可注入时钟的构造器，供纯 JUnit 测试推进倒计时与断线宽限。 */
    public ArenaService(ObjectMapper json, long countdownMs, long disconnectGraceMs,
                        long maxRaceMs, LongSupplier clock) {
        this.json = Objects.requireNonNull(json);
        this.countdownMs = Math.max(200L, countdownMs);
        this.disconnectGraceMs = Math.max(1000L, disconnectGraceMs);
        this.maxRaceMs = Math.max(10_000L, maxRaceMs);
        this.clock = Objects.requireNonNull(clock);
    }

    /** 网关通道的最小抽象；Netty Handler 用 Channel 包装实现。 */
    public interface ClientChannel {
        void sendText(String text);
        void close();
    }

    public enum Phase { WAITING, COUNTDOWN, RACING, FINISHED }

    static final class Player {
        final String id;
        final String name;
        final String color;
        final String token;
        ClientChannel channel;
        boolean connected;
        boolean ready;
        boolean prepared;
        long disconnectedAt;
        String status = "waiting";
        int slot = -1;
        long seq = -1;
        double x, y, z, yaw, roll;
        int speedKph, shield = 100, lap = 1, checkpoint;
        boolean drifting;
        Long totalMs, bestLapMs, topSpeedKph, collisions;
        String finishReason;
        long finishAt;
        long updatedAt;
        List<Long> lapTimesMs = List.of();

        Player(String id, String name, String color, String token) {
            this.id = id;
            this.name = name;
            this.color = color;
            this.token = token;
        }

        void resetRaceState() {
            status = "racing";
            seq = -1;
            x = y = z = yaw = roll = 0;
            speedKph = 0; shield = 100; lap = 1; checkpoint = 0; drifting = false;
            totalMs = null; bestLapMs = null; topSpeedKph = null; collisions = null;
            finishReason = null; finishAt = 0; lapTimesMs = List.of();
        }

        void resetLobbyState() {
            status = "waiting";
            seq = -1; x = y = z = yaw = roll = 0;
            speedKph = 0; shield = 100; lap = 1; checkpoint = 0; drifting = false;
            totalMs = null; bestLapMs = null; topSpeedKph = null; collisions = null;
            finishReason = null; finishAt = 0; lapTimesMs = List.of();
            ready = false;
            prepared = false;
        }
    }

    static final class Room {
        final String code;
        final int laps;
        final int difficulty;
        final long createdAt;
        long updatedAt;
        String hostId;
        Phase phase = Phase.WAITING;
        long startAt;
        String raceId;
        long lastSnapshotAt;
        long finishedAt;
        final LinkedHashMap<String, Player> players = new LinkedHashMap<>();
        List<Map<String, Object>> results = List.of();

        Room(String code, int laps, int difficulty, long createdAt) {
            this.code = code;
            this.laps = laps;
            this.difficulty = difficulty;
            this.createdAt = this.updatedAt = createdAt;
        }
    }

    // ------------------------------------------------------------------ REST

    public Map<String, Object> createRoom(String rawName, int laps, int difficulty) {
        String name = normalizeName(rawName);
        if (laps != 1 && laps != 3) throw ApiException.badRequest("圈数仅支持 1 圈冲刺或 3 圈正赛");
        if (difficulty != 0 && difficulty != 1) throw ApiException.badRequest("车辆调校仅支持 0（新秀）或 1（专业）");
        long now = clock.getAsLong();
        String code;
        int attempts = 0;
        do {
            code = randomCode();
            attempts++;
        } while (rooms.containsKey(code) && attempts < 200);
        if (rooms.containsKey(code)) throw ApiException.conflict("暂时无法分配房间，请重试");
        Room room = new Room(code, laps, difficulty, now);
        Player host = newPlayer(name, COLORS[0]);
        host.slot = 0;
        room.hostId = host.id;
        room.players.put(host.id, host);
        rooms.put(code, room);
        log.info("联机房间 {} 已创建：{}，{} 圈，调校 {}", code, name, laps, difficulty);
        return sessionPayload(room, host, now);
    }

    public Map<String, Object> joinRoom(String rawCode, String rawName) {
        String code = normalizeCode(rawCode);
        String name = normalizeName(rawName);
        Room room = requireRoom(code);
        long now = clock.getAsLong();
        synchronized (room) {
            if (room.phase != Phase.WAITING) {
                throw ApiException.conflict("比赛已开始，暂不接受新选手；请等待下一局");
            }
            if (room.players.size() >= MAX_PLAYERS) throw ApiException.conflict("房间已满（最多 8 人）");
            for (Player p : room.players.values()) {
                if (p.name.equalsIgnoreCase(name)) throw ApiException.conflict("这个昵称已被占用，请换一个");
            }
            Player player = newPlayer(name, pickColor(room));
            player.slot = firstFreeSlot(room);
            room.players.put(player.id, player);
            room.updatedAt = now;
            Map<String, Object> payload = sessionPayload(room, player, now);
            broadcastRoom(room, now);
            log.info("房间 {} 加入选手 {}（{} 人）", code, name, room.players.size());
            return payload;
        }
    }

    public Map<String, Object> publicRoom(String rawCode) {
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("serverNow", now);
            out.put("room", publicRoomView(room, now));
            return out;
        }
    }

    public int roomCount() {
        return rooms.size();
    }

    /** 网关 pong 携带的服务器时钟采样，供手机估计时钟偏移。 */
    public long serverNow() {
        return clock.getAsLong();
    }

    // -------------------------------------------------------- WebSocket lifecycle

    public void attach(String rawCode, String playerId, String token, ClientChannel channel) {
        if (rawCode == null || playerId == null || token == null) {
            throw ApiException.badRequest("缺少房间、选手或连接凭证");
        }
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Player player = room.players.get(playerId);
            if (player == null || !constantTimeEquals(player.token, token)) {
                throw ApiException.forbidden("选手凭证无效");
            }
            ClientChannel old = player.channel;
            player.channel = channel;
            player.connected = true;
            player.disconnectedAt = 0;
            player.updatedAt = now;
            if (room.phase == Phase.WAITING || room.phase == Phase.FINISHED) {
                player.ready = false;
                player.prepared = false;
            }
            room.updatedAt = now;
            if (old != null && old != channel) {
                try { old.close(); } catch (Exception ignored) { }
            }
            // Direct hello carries the private player id mapping, current room
            // and the server clock sample used for countdown compensation.
            Map<String, Object> hello = new LinkedHashMap<>();
            hello.put("type", "arena_hello");
            hello.put("serverNow", now);
            hello.put("selfPlayerId", player.id);
            hello.put("room", publicRoomView(room, now));
            send(room, player, hello);
            if (room.phase == Phase.COUNTDOWN || room.phase == Phase.RACING) {
                broadcastSnapshot(room, now, true);
            } else {
                broadcastRoom(room, now);
            }
        }
    }

    public void detach(String rawCode, String playerId, ClientChannel channel) {
        if (rawCode == null || playerId == null) return;
        Room room = rooms.get(safeUpper(rawCode));
        if (room == null) return;
        long now = clock.getAsLong();
        synchronized (room) {
            Player player = room.players.get(playerId);
            if (player == null || player.channel == null || !player.channel.equals(channel)) return;
            player.channel = null;
            player.connected = false;
            player.disconnectedAt = now;
            player.ready = false;
            player.prepared = false;
            player.updatedAt = now;
            room.updatedAt = now;
            if (room.phase == Phase.WAITING) {
                ensureHost(room);
                broadcastRoom(room, now);
            } else if (room.phase == Phase.COUNTDOWN || room.phase == Phase.RACING) {
                broadcastSnapshot(room, now, true);
                finalizeIfDone(room, now);
            } else {
                ensureHost(room);
                broadcastRoom(room, now);
            }
        }
    }

    // ----------------------------------------------------------- Lobby / control

    public void setReady(String rawCode, String playerId, boolean ready) {
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = requirePlayer(room, playerId);
            if (room.phase != Phase.WAITING) return;
            p.ready = ready && p.connected && p.prepared;
            p.updatedAt = now;
            room.updatedAt = now;
            broadcastRoom(room, now);
        }
    }

    /** 手机完成赛道资源预热后上报；房主必须在所有在线选手就绪且资源就绪后才能发车。 */
    public void setPrepared(String rawCode, String playerId, boolean prepared) {
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = requirePlayer(room, playerId);
            if (room.phase != Phase.WAITING) return;
            p.prepared = prepared && p.connected;
            if (!p.prepared) p.ready = false;
            p.updatedAt = now;
            room.updatedAt = now;
            broadcastRoom(room, now);
        }
    }

    public void startRace(String rawCode, String playerId) {
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Player host = requirePlayer(room, playerId);
            if (room.phase != Phase.WAITING) throw ApiException.conflict("当前不在候场阶段");
            if (!host.id.equals(room.hostId)) throw ApiException.forbidden("只有房主可以发车");
            List<Player> present = room.players.values().stream().filter(p -> p.connected).toList();
            if (present.size() < 2) throw ApiException.conflict("至少需要 2 名手机选手到场才能发车");
            for (Player p : present) {
                if (!p.ready) throw ApiException.conflict("还有选手未准备：" + p.name);
                if (!p.prepared) throw ApiException.conflict("还有手机正在预热赛道：" + p.name);
            }
            // Remove seats that disconnected while waiting so no ghost racer
            // enters the shared race.
            room.players.values().removeIf(p -> !p.connected);
            room.raceId = randomId(10);
            room.phase = Phase.COUNTDOWN;
            room.startAt = now + countdownMs;
            room.lastSnapshotAt = 0;
            room.finishedAt = 0;
            room.results = List.of();
            for (Player p : room.players.values()) {
                p.resetRaceState();
            }
            room.updatedAt = now;
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("type", "race_started");
            msg.put("serverNow", now);
            msg.put("raceId", room.raceId);
            msg.put("startAt", room.startAt);
            msg.put("laps", room.laps);
            msg.put("difficulty", room.difficulty);
            msg.put("room", publicRoomView(room, now));
            broadcast(room, msg);
            log.info("房间 {} 发车倒计时：{} ms，{} 名选手，{} 圈", room.code, countdownMs, room.players.size(), room.laps);
        }
    }

    public void rematch(String rawCode, String playerId) {
        Room room = requireRoom(normalizeCode(rawCode));
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = requirePlayer(room, playerId);
            if (room.phase != Phase.FINISHED) throw ApiException.conflict("本局尚未结算");
            if (!p.id.equals(room.hostId)) throw ApiException.forbidden("只有房主可以发起下一局");
            room.players.values().removeIf(pl -> !pl.connected);
            ensureHost(room);
            room.phase = Phase.WAITING;
            room.raceId = null;
            room.startAt = 0;
            room.finishedAt = 0;
            room.lastSnapshotAt = 0;
            room.results = List.of();
            for (Player pl : room.players.values()) pl.resetLobbyState();
            room.updatedAt = now;
            broadcastRoom(room, now);
        }
    }

    public void leave(String rawCode, String playerId) {
        Room room = rooms.get(safeUpper(rawCode));
        if (room == null) return;
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = room.players.get(playerId);
            if (p == null) return;
            ClientChannel old = p.channel;
            p.channel = null;
            p.connected = false;
            p.ready = false;
            p.prepared = false;
            room.updatedAt = now;
            if (room.phase == Phase.WAITING || room.phase == Phase.FINISHED) {
                room.players.remove(playerId);
                if (old != null) {
                    try { old.close(); } catch (Exception ignored) { }
                }
                if (room.players.values().stream().noneMatch(pl -> pl.connected)) {
                    rooms.remove(room.code, room);
                } else if (room.phase == Phase.WAITING) {
                    ensureHost(room);
                    broadcastRoom(room, now);
                } else {
                    ensureHost(room);
                    broadcastRoom(room, now);
                }
            } else {
                if (p.status.equals("racing")) {
                    p.status = "dnf";
                    p.finishReason = "LEFT";
                    p.finishAt = now;
                }
                ensureHost(room);
                broadcastSnapshot(room, now, true);
                finalizeIfDone(room, now);
            }
        }
    }

    // ----------------------------------------------------------- Race telemetry

    /** 处理一帧手机发来的本地飞船遥测；未知字段一律丢弃。 */
    public void ingestState(String rawCode, String playerId, JsonNode node) {
        Room room = rooms.get(safeUpper(rawCode));
        if (room == null) return;
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = room.players.get(playerId);
            if (p == null || room.phase == Phase.WAITING || room.phase == Phase.FINISHED) return;
            if (room.phase == Phase.COUNTDOWN) {
                if (now < room.startAt) return;
                goLive(room, now);
            }
            if (!"racing".equals(p.status)) return;
            long seq = longField(node, "seq", -1L);
            if (seq <= p.seq) return;
            p.seq = seq;
            p.x = clamp(doubleField(node, "x", p.x), -5000, 5000);
            p.y = clamp(doubleField(node, "y", p.y), 0, 3000);
            p.z = clamp(doubleField(node, "z", p.z), -5000, 5000);
            p.yaw = clamp(doubleField(node, "yaw", p.yaw), -100, 100);
            p.roll = clamp(doubleField(node, "roll", p.roll), -2, 2);
            p.speedKph = (int) Math.round(clamp(doubleField(node, "speedKph", 0), 0, 1000));
            p.shield = (int) Math.round(clamp(doubleField(node, "shield", 100), 0, 100));
            p.drifting = node.path("drifting").asBoolean(false);
            p.lap = Math.max(1, Math.min(room.laps, intField(node, "lap", 1)));
            p.checkpoint = Math.max(0, Math.min(CHECKPOINT_COUNT, intField(node, "checkpoint", 0)));
            p.updatedAt = now;
            room.updatedAt = now;
            if (now - room.lastSnapshotAt >= SNAPSHOT_INTERVAL_MS) {
                broadcastSnapshot(room, now, false);
            }
        }
    }

    /** 手机报告冲线；服务端用自己计算的 elapsed 为上报总时长封顶，再决定名次。 */
    public void finish(String rawCode, String playerId, JsonNode node) {
        Room room = rooms.get(safeUpper(rawCode));
        if (room == null) return;
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = room.players.get(playerId);
            if (p == null) return;
            if (room.phase == Phase.COUNTDOWN && now >= room.startAt) goLive(room, now);
            if (room.phase != Phase.RACING) throw ApiException.conflict("当前不在比赛中");
            if (!"racing".equals(p.status)) return;
            long elapsed = Math.max(0, now - room.startAt);
            long reported = longField(node, "totalMs", -1L);
            long minTotal = Math.max(2000L, 2000L * room.laps);
            if (reported < minTotal || reported > elapsed + 5000L) {
                throw ApiException.badRequest("完赛时间与比赛时钟不一致");
            }
            long official = Math.min(reported, elapsed);
            if (official < minTotal) official = minTotal;
            p.totalMs = official;
            p.status = "finished";
            p.finishAt = now;
            p.lap = room.laps;
            p.checkpoint = CHECKPOINT_COUNT;
            p.speedKph = (int) Math.round(clamp(longField(node, "topSpeedKph", 0), 0, 1000));
            p.topSpeedKph = (long) p.speedKph;
            p.collisions = clamp(longField(node, "collisions", 0), 0, 100000);
            long bestLap = longField(node, "bestLapMs", 0);
            p.bestLapMs = bestLap > 0 && bestLap <= official ? bestLap : official / room.laps;
            List<Long> laps = new ArrayList<>();
            JsonNode lapNode = node.path("lapTimesMs");
            if (lapNode.isArray()) {
                for (JsonNode v : lapNode) {
                    if (laps.size() >= 3) break;
                    if (v.isNumber()) laps.add(clamp(v.asLong(0), 0, official));
                }
            }
            p.lapTimesMs = List.copyOf(laps);
            p.updatedAt = now;
            room.updatedAt = now;
            log.info("房间 {}：{} 完赛 {} ms", room.code, p.name, official);
            broadcastSnapshot(room, now, true);
            finalizeIfDone(room, now);
        }
    }

    public void retire(String rawCode, String playerId, String reason) {
        Room room = rooms.get(safeUpper(rawCode));
        if (room == null) return;
        long now = clock.getAsLong();
        synchronized (room) {
            Player p = room.players.get(playerId);
            if (p == null || !"racing".equals(p.status)) return;
            if (room.phase != Phase.RACING && room.phase != Phase.COUNTDOWN) return;
            p.status = "dnf";
            p.finishAt = now;
            p.finishReason = reason == null ? "DNF" : reason.substring(0, Math.min(24, reason.length()));
            p.updatedAt = now;
            room.updatedAt = now;
            broadcastSnapshot(room, now, true);
            finalizeIfDone(room, now);
        }
    }

    // --------------------------------------------------------------- Scheduler

    @Scheduled(fixedDelay = 50)
    public void scheduledTick() {
        try {
            tick(clock.getAsLong());
        } catch (Exception e) {
            log.warn("联机房间定时推进异常: {}", e.getMessage());
        }
    }

    /** 可确定性测试的时钟推进：负责倒计时→比赛、断线判负、超时与空房清理。 */
    public void tick(long now) {
        for (Room room : rooms.values()) {
            synchronized (room) {
                if (room.phase == Phase.COUNTDOWN && now >= room.startAt) goLive(room, now);
                if (room.phase == Phase.RACING) {
                    boolean changed = false;
                    for (Player p : room.players.values()) {
                        if ("racing".equals(p.status) && !p.connected && p.disconnectedAt > 0
                                && now - p.disconnectedAt >= disconnectGraceMs) {
                            p.status = "dnf";
                            p.finishReason = "DISCONNECTED";
                            p.finishAt = now;
                            changed = true;
                        }
                    }
                    if (changed) broadcastSnapshot(room, now, true);
                    // 15 Hz heartbeat snapshots keep rival ships/global map
                    // moving even if one phone has a brief input/update gap.
                    else if (now - room.lastSnapshotAt >= 66) broadcastSnapshot(room, now, false);
                    if (now - room.startAt >= maxRaceMs) {
                        for (Player p : room.players.values()) {
                            if ("racing".equals(p.status)) {
                                p.status = "dnf";
                                p.finishReason = "TIMEOUT";
                                p.finishAt = now;
                            }
                        }
                        broadcastSnapshot(room, now, true);
                    }
                    finalizeIfDone(room, now);
                }
                // Idle / abandoned room cleanup.
                long connected = room.players.values().stream().filter(p -> p.connected).count();
                if (connected == 0 && now - room.updatedAt > EMPTY_ROOM_GRACE_MS) {
                    rooms.remove(room.code, room);
                } else if (room.phase == Phase.WAITING && now - room.updatedAt > IDLE_ROOM_MS) {
                    for (Player p : room.players.values()) {
                        if (p.channel != null) {
                            try { p.channel.close(); } catch (Exception ignored) { }
                        }
                    }
                    rooms.remove(room.code, room);
                } else if (now - room.createdAt > 4 * 60 * 60 * 1000L) {
                    rooms.remove(room.code, room);
                }
            }
        }
    }

    private void goLive(Room room, long now) {
        if (room.phase != Phase.COUNTDOWN) return;
        room.phase = Phase.RACING;
        room.lastSnapshotAt = now;
        room.updatedAt = now;
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("type", "race_live");
        msg.put("serverNow", now);
        msg.put("raceId", room.raceId);
        msg.put("startAt", room.startAt);
        broadcast(room, msg);
        broadcastSnapshot(room, now, true);
        log.info("房间 {} 比赛进行中", room.code);
    }

    private void finalizeIfDone(Room room, long now) {
        if (room.phase != Phase.RACING && room.phase != Phase.COUNTDOWN) return;
        if (now < room.startAt) return;
        boolean allDone = room.players.values().stream().allMatch(p -> !"racing".equals(p.status));
        if (!allDone || room.players.isEmpty()) return;
        room.phase = Phase.FINISHED;
        room.finishedAt = now;
        ensureHost(room);
        room.updatedAt = now;
        List<Player> sorted = sortedPlayers(room);
        List<Map<String, Object>> results = new ArrayList<>();
        int rank = 1;
        for (Player p : sorted) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("rank", rank++);
            row.put("id", p.id);
            row.put("name", p.name);
            row.put("color", p.color);
            row.put("status", p.status);
            row.put("totalMs", p.totalMs);
            row.put("bestLapMs", p.bestLapMs);
            row.put("topSpeedKph", p.topSpeedKph);
            row.put("collisions", p.collisions);
            row.put("lapTimesMs", p.lapTimesMs);
            row.put("lapsCompleted", "finished".equals(p.status) ? room.laps : Math.max(0, p.lap - 1));
            row.put("reason", p.finishReason);
            results.add(row);
        }
        room.results = List.copyOf(results);
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("type", "race_finished");
        msg.put("serverNow", now);
        msg.put("raceId", room.raceId);
        msg.put("results", results);
        msg.put("room", publicRoomView(room, now));
        broadcast(room, msg);
        log.info("房间 {} 完赛，冠军 {}", room.code, results.isEmpty() ? "-" : results.get(0).get("name"));
    }

    // --------------------------------------------------------------- Views

    private Map<String, Object> sessionPayload(Room room, Player player, long now) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("serverNow", now);
        out.put("room", publicRoomView(room, now));
        Map<String, Object> self = new LinkedHashMap<>();
        self.put("id", player.id);
        self.put("name", player.name);
        self.put("color", player.color);
        self.put("token", player.token);
        self.put("isHost", player.id.equals(room.hostId));
        self.put("slot", player.slot);
        out.put("player", self);
        return out;
    }

    private Map<String, Object> publicRoomView(Room room, long now) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", room.code);
        out.put("phase", room.phase.name().toLowerCase(Locale.ROOT));
        out.put("laps", room.laps);
        out.put("difficulty", room.difficulty);
        out.put("hostId", room.hostId);
        out.put("maxPlayers", MAX_PLAYERS);
        out.put("checkpointCount", CHECKPOINT_COUNT);
        out.put("countdownMs", countdownMs);
        out.put("createdAt", room.createdAt);
        out.put("startAt", room.startAt);
        out.put("raceId", room.raceId);
        out.put("finishedAt", room.finishedAt);
        out.put("results", room.results);
        out.put("canStart", canStart(room));
        List<Map<String, Object>> players = new ArrayList<>();
        List<Player> sorted = sortedPlayers(room);
        Map<String, Integer> ranks = new LinkedHashMap<>();
        for (int i = 0; i < sorted.size(); i++) ranks.put(sorted.get(i).id, i + 1);
        for (Player p : room.players.values()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", p.id);
            row.put("name", p.name);
            row.put("color", p.color);
            row.put("isHost", p.id.equals(room.hostId));
            row.put("slot", p.slot);
            row.put("connected", p.connected);
            row.put("ready", p.ready);
            row.put("prepared", p.prepared);
            row.put("status", p.status);
            row.put("rank", ranks.getOrDefault(p.id, 0));
            row.put("lap", p.lap);
            row.put("checkpoint", p.checkpoint);
            row.put("progress", progressOf(room, p));
            row.put("speedKph", p.speedKph);
            row.put("shield", p.shield);
            row.put("drifting", p.drifting);
            if (p.lap > 1 || p.status.equals("finished") || p.status.equals("dnf") || p.x != 0 || p.z != 0) {
                row.put("x", round2(p.x));
                row.put("y", round2(p.y));
                row.put("z", round2(p.z));
                row.put("yaw", round3(p.yaw));
                row.put("roll", round3(p.roll));
            }
            row.put("totalMs", p.totalMs);
            row.put("bestLapMs", p.bestLapMs);
            row.put("finishReason", p.finishReason);
            players.add(row);
        }
        out.put("players", players);
        out.put("online", room.players.values().stream().filter(p -> p.connected).count());
        return out;
    }

    private boolean canStart(Room room) {
        if (room.phase != Phase.WAITING) return false;
        List<Player> present = room.players.values().stream().filter(p -> p.connected).toList();
        return present.size() >= 2 && present.stream().allMatch(p -> p.ready && p.prepared)
                && present.size() == room.players.size();
    }

    private void broadcastRoom(Room room, long now) {
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("type", "room_state");
        msg.put("serverNow", now);
        msg.put("room", publicRoomView(room, now));
        broadcast(room, msg);
    }

    private void broadcastSnapshot(Room room, long now, boolean force) {
        if (!force && now - room.lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return;
        room.lastSnapshotAt = now;
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("type", "snapshot");
        msg.put("serverNow", now);
        msg.put("raceId", room.raceId);
        msg.put("phase", room.phase.name().toLowerCase(Locale.ROOT));
        msg.put("startAt", room.startAt);
        Map<String, Object> view = publicRoomView(room, now);
        msg.put("players", view.get("players"));
        msg.put("results", view.get("results"));
        broadcast(room, msg);
    }

    private void broadcast(Room room, Map<String, Object> message) {
        String text;
        try {
            text = json.writeValueAsString(message);
        } catch (Exception e) {
            log.warn("联机消息序列化失败: {}", e.getMessage());
            return;
        }
        for (Player p : room.players.values()) sendText(room, p, text);
    }

    private void send(Room room, Player p, Map<String, Object> message) {
        try {
            sendText(room, p, json.writeValueAsString(message));
        } catch (Exception e) {
            log.warn("联机消息序列化失败: {}", e.getMessage());
        }
    }

    private void sendText(Room room, Player p, String text) {
        ClientChannel ch = p.channel;
        if (ch == null) return;
        try {
            ch.sendText(text);
        } catch (Exception e) {
            log.debug("房间 {} 向 {} 发送失败: {}", room.code, p.name, e.getMessage());
        }
    }

    public void sendError(ClientChannel channel, String message) {
        if (channel == null) return;
        try {
            channel.sendText(json.writeValueAsString(Map.of("type", "error", "message", message == null ? "请求失败" : message)));
        } catch (Exception ignored) { }
    }

    // --------------------------------------------------------------- Ordering

    private static int statusBucket(Player p) {
        if ("finished".equals(p.status)) return 0;
        if ("dnf".equals(p.status)) return 2;
        if ("racing".equals(p.status)) return 1;
        return 1;
    }

    private static int progressOf(Room room, Player p) {
        if ("finished".equals(p.status)) return (room.laps + 1) * (CHECKPOINT_COUNT + 1);
        if ("dnf".equals(p.status)) return (p.lap - 1) * (CHECKPOINT_COUNT + 1) + p.checkpoint;
        return (p.lap - 1) * (CHECKPOINT_COUNT + 1) + p.checkpoint;
    }

    private List<Player> sortedPlayers(Room room) {
        List<Player> sorted = new ArrayList<>(room.players.values());
        sorted.sort(Comparator
                .comparingInt(ArenaService::statusBucket)
                .thenComparingLong(p -> "finished".equals(p.status) && p.totalMs != null ? p.totalMs : Long.MAX_VALUE)
                .thenComparingInt(p -> -progressOf(room, p))
                .thenComparingLong(p -> p.finishAt == 0 ? Long.MAX_VALUE : p.finishAt)
                .thenComparing(p -> p.id));
        return sorted;
    }

    private void ensureHost(Room room) {
        Player current = room.players.get(room.hostId);
        if (current != null && current.connected) return;
        Player next = room.players.values().stream().filter(p -> p.connected).findFirst().orElse(null);
        if (next != null) room.hostId = next.id;
    }

    // --------------------------------------------------------------- Helpers

    private Room requireRoom(String code) {
        Room room = rooms.get(code);
        if (room == null) throw ApiException.notFound("房间不存在或已关闭");
        return room;
    }

    private static Player requirePlayer(Room room, String playerId) {
        Player p = playerId == null ? null : room.players.get(playerId);
        if (p == null) throw ApiException.forbidden("选手不属于该房间");
        if (p.channel == null && !p.connected) throw ApiException.conflict("连接尚未就绪，请稍后重试");
        return p;
    }

    private Player newPlayer(String name, String color) {
        return new Player(randomId(10), name, color, randomHex(24));
    }

    private String pickColor(Room room) {
        int[] used = new int[COLORS.length];
        for (Player p : room.players.values()) {
            for (int i = 0; i < COLORS.length; i++) if (COLORS[i].equals(p.color)) used[i]++;
        }
        int best = 0;
        for (int i = 1; i < used.length; i++) if (used[i] < used[best]) best = i;
        return COLORS[best];
    }

    /** Stable starting-grid slot (0..7), reused after a seat leaves. Drives staggered phone spawns. */
    private static int firstFreeSlot(Room room) {
        boolean[] used = new boolean[MAX_PLAYERS];
        for (Player p : room.players.values()) if (p.slot >= 0 && p.slot < MAX_PLAYERS) used[p.slot] = true;
        for (int i = 0; i < used.length; i++) if (!used[i]) return i;
        return room.players.size();
    }

    private String randomCode() {
        StringBuilder b = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) b.append(CODE_ALPHABET.charAt(random.nextInt(CODE_ALPHABET.length())));
        return b.toString();
    }

    private String randomId(int length) {
        return randomHex(length / 2 + 1).substring(0, length);
    }

    private String randomHex(int bytes) {
        byte[] data = new byte[bytes];
        random.nextBytes(data);
        StringBuilder b = new StringBuilder(bytes * 2);
        for (byte v : data) b.append(String.format("%02x", v & 0xff));
        return b.toString();
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null) return false;
        return java.security.MessageDigest.isEqual(a.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                b.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    private static String normalizeCode(String raw) {
        if (raw == null) throw ApiException.badRequest("请输入房间码");
        String code = raw.strip().toUpperCase(Locale.ROOT);
        if (!code.matches("[A-HJ-NP-Z2-9]{6}")) throw ApiException.badRequest("房间码应为 6 位（不含易混字符 0/O/1/I）");
        return code;
    }

    private static String safeUpper(String raw) {
        return raw == null ? "" : raw.strip().toUpperCase(Locale.ROOT);
    }

    static String normalizeName(String raw) {
        if (raw == null) throw ApiException.badRequest("请输入选手昵称");
        String cleaned = raw.strip().replaceAll("[\\p{Cntrl}]", "").replaceAll("\\s+", " ");
        int count = cleaned.codePointCount(0, cleaned.length());
        if (count < 1) throw ApiException.badRequest("请输入 1–12 个字符的昵称");
        if (count > 12) throw ApiException.badRequest("昵称最多 12 个字符");
        return cleaned;
    }

    private static double doubleField(JsonNode node, String field, double fallback) {
        JsonNode v = node.path(field);
        if (!v.isNumber()) return fallback;
        double d = v.asDouble();
        return Double.isFinite(d) ? d : fallback;
    }

    private static long longField(JsonNode node, String field, long fallback) {
        JsonNode v = node.path(field);
        return v.isNumber() ? v.asLong(fallback) : fallback;
    }

    private static int intField(JsonNode node, String field, int fallback) {
        JsonNode v = node.path(field);
        return v.isNumber() ? v.asInt(fallback) : fallback;
    }

    private static double clamp(double value, double lo, double hi) {
        if (!Double.isFinite(value)) return lo;
        return Math.max(lo, Math.min(hi, value));
    }

    private static long clamp(long value, long lo, long hi) {
        return Math.max(lo, Math.min(hi, value));
    }

    private static double round2(double v) { return Math.round(v * 100.0) / 100.0; }
    private static double round3(double v) { return Math.round(v * 1000.0) / 1000.0; }
}
