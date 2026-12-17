package com.snowrush.repository;

import com.snowrush.domain.User;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public class UserRepository {

    private static final RowMapper<User> MAPPER = (rs, i) -> {
        User u = new User();
        u.setId(rs.getLong("id"));
        u.setUsername(rs.getString("username"));
        u.setPasswordHash(rs.getString("password_hash"));
        u.setNickname(rs.getString("nickname"));
        u.setPoints(rs.getInt("points"));
        u.setBanned(rs.getInt("banned") != 0);
        u.setCreatedAt(rs.getTimestamp("created_at").toLocalDateTime());
        return u;
    };

    private final JdbcTemplate jdbc;

    public UserRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<User> findByUsername(String username) {
        return jdbc.query("SELECT * FROM `user` WHERE username = ?", MAPPER, username)
                .stream().findFirst();
    }

    public Optional<User> findById(Long id) {
        List<User> rows = jdbc.query("SELECT * FROM `user` WHERE id = ?", MAPPER, id);
        return rows.stream().findFirst();
    }

    public List<User> search(String keyword, int limit) {
        String like = "%" + keyword + "%";
        return jdbc.query(
                "SELECT * FROM `user` WHERE username LIKE ? OR nickname LIKE ? ORDER BY id DESC LIMIT ?",
                MAPPER, like, like, limit);
    }

    public List<User> listAll(int limit) {
        return jdbc.query("SELECT * FROM `user` ORDER BY id DESC LIMIT ?", MAPPER, limit);
    }

    public int insert(User user) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO `user` (username, password_hash, nickname, points, banned) VALUES (?,?,?,0,0)",
                    new String[]{"id"});
            ps.setString(1, user.getUsername());
            ps.setString(2, user.getPasswordHash());
            ps.setString(3, user.getNickname());
            return ps;
        }, keys);
        user.setId(keys.getKey().longValue());
        return 1;
    }

    public int addPoints(Long userId, int delta) {
        return jdbc.update("UPDATE `user` SET points = points + ? WHERE id = ?", delta, userId);
    }

    public int updateBanned(Long userId, boolean banned) {
        return jdbc.update("UPDATE `user` SET banned = ? WHERE id = ?", banned ? 1 : 0, userId);
    }
}
