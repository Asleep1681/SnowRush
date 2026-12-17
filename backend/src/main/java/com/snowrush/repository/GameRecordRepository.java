package com.snowrush.repository;

import com.snowrush.domain.GameRecord;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public class GameRecordRepository {

    private static final RowMapper<GameRecord> MAPPER = (rs, i) -> {
        GameRecord r = new GameRecord();
        r.setId(rs.getLong("id"));
        r.setUserId(rs.getLong("user_id"));
        r.setMode(rs.getString("mode"));
        r.setScore(rs.getInt("score"));
        r.setTimeMs(rs.getLong("time_ms"));
        r.setDistanceM(rs.getInt("distance_m"));
        r.setCoins(rs.getInt("coins"));
        r.setCreatedAt(rs.getTimestamp("created_at").toLocalDateTime());
        return r;
    };

    private final JdbcTemplate jdbc;

    public GameRecordRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 插入对局记录，回填自增主键到 record.id。
     */
    public int insert(GameRecord record) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO game_record (user_id, mode, score, time_ms, distance_m, coins) VALUES (?,?,?,?,?,?)",
                    new String[]{"id"});
            ps.setLong(1, record.getUserId());
            ps.setString(2, record.getMode());
            ps.setInt(3, record.getScore());
            ps.setLong(4, record.getTimeMs());
            ps.setInt(5, record.getDistanceM());
            ps.setInt(6, record.getCoins());
            return ps;
        }, keys);
        record.setId(keys.getKey().longValue());
        return 1;
    }

    public List<GameRecord> findByUser(Long userId, String mode, int limit) {
        if (mode == null || mode.isBlank()) {
            return jdbc.query(
                    "SELECT * FROM game_record WHERE user_id = ? ORDER BY id DESC LIMIT ?",
                    MAPPER, userId, limit);
        }
        return jdbc.query(
                "SELECT * FROM game_record WHERE user_id = ? AND mode = ? ORDER BY id DESC LIMIT ?",
                MAPPER, userId, mode, limit);
    }

    public List<GameRecord> findAll(String mode, int limit) {
        if (mode == null || mode.isBlank()) {
            return jdbc.query("SELECT * FROM game_record ORDER BY id DESC LIMIT ?", MAPPER, limit);
        }
        return jdbc.query("SELECT * FROM game_record WHERE mode = ? ORDER BY id DESC LIMIT ?",
                MAPPER, mode, limit);
    }

    /**
     * 排行榜：time/slalom 按 time_ms 升序、endless 按 score 降序；每用户只取个人最佳一次。
     * 用子查询 + GROUP BY 外层去重，避免同一用户多条相同最佳记录时 join 产生重复行。
     */
    public List<GameRecord> leaderboard(String mode, int limit) {
        if ("time".equals(mode) || "slalom".equals(mode)) {
            return jdbc.query("""
                    SELECT r.id, r.user_id, r.mode, r.score, r.time_ms, r.distance_m, r.coins, r.created_at
                    FROM game_record r
                    JOIN (
                        SELECT user_id, MIN(time_ms) AS best
                        FROM game_record WHERE mode = ?
                        GROUP BY user_id
                    ) b ON r.user_id = b.user_id AND r.time_ms = b.best
                    WHERE r.mode = ?
                    GROUP BY r.user_id
                    ORDER BY r.time_ms ASC, r.id ASC
                    LIMIT ?
                    """, MAPPER, mode, mode, limit);
        }
        return jdbc.query("""
                SELECT r.id, r.user_id, r.mode, r.score, r.time_ms, r.distance_m, r.coins, r.created_at
                FROM game_record r
                JOIN (
                    SELECT user_id, MAX(score) AS best
                    FROM game_record WHERE mode = ?
                    GROUP BY user_id
                ) b ON r.user_id = b.user_id AND r.score = b.best
                WHERE r.mode = ?
                GROUP BY r.user_id
                ORDER BY r.score DESC, r.id ASC
                LIMIT ?
                """, MAPPER, mode, mode, limit);
    }
}
