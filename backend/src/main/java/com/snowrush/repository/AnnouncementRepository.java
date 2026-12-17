package com.snowrush.repository;

import com.snowrush.domain.Announcement;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public class AnnouncementRepository {

    private static final RowMapper<Announcement> MAPPER = (rs, i) -> {
        Announcement a = new Announcement();
        a.setId(rs.getLong("id"));
        a.setTitle(rs.getString("title"));
        a.setContent(rs.getString("content"));
        a.setAdminId(rs.getLong("admin_id"));
        a.setCreatedAt(rs.getTimestamp("created_at").toLocalDateTime());
        return a;
    };

    private final JdbcTemplate jdbc;

    public AnnouncementRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<Announcement> listAll() {
        return jdbc.query("SELECT * FROM announcement ORDER BY id DESC", MAPPER);
    }

    public int insert(Announcement a) {
        return jdbc.update("INSERT INTO announcement (title, content, admin_id) VALUES (?,?,?)",
                a.getTitle(), a.getContent(), a.getAdminId());
    }

    public int deleteById(Long id) {
        return jdbc.update("DELETE FROM announcement WHERE id = ?", id);
    }
}
