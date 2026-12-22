package com.snowrush.admin;

import com.snowrush.common.ApiException;
import com.snowrush.domain.Announcement;
import com.snowrush.domain.User;
import com.snowrush.repository.AnnouncementRepository;
import com.snowrush.repository.RaceRecordRepository;
import com.snowrush.repository.UserRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

/**
 * 管理端业务：管理员登录、用户管理、对局查询、公告。
 */
@Service
public class AdminService {

    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final RaceRecordRepository records;
    private final AnnouncementRepository announcements;
    private final BCryptPasswordEncoder passwordEncoder;

    public AdminService(JdbcTemplate jdbc, UserRepository users,
                       RaceRecordRepository records, AnnouncementRepository announcements) {
        this.jdbc = jdbc;
        this.users = users;
        this.records = records;
        this.announcements = announcements;
        this.passwordEncoder = new BCryptPasswordEncoder(10);
    }

    @Transactional(readOnly = true)
    public Optional<Long> login(String username, String password) {
        Long id = jdbc.query(
                "SELECT id FROM admin_user WHERE username = ?",
                (rs, i) -> rs.getLong("id"), username)
                .stream().findFirst().orElse(null);
        if (id == null) {
            throw ApiException.unauthorized("管理员账号或密码错误");
        }
        String hash = jdbc.query(
                "SELECT password_hash FROM admin_user WHERE id = ?",
                (rs, i) -> rs.getString(1), id)
                .stream().findFirst().orElse(null);
        if (hash == null || !passwordEncoder.matches(password, hash)) {
            throw ApiException.unauthorized("管理员账号或密码错误");
        }
        return Optional.of(id);
    }

    public List<User> listUsers(String keyword, int limit) {
        if (keyword == null || keyword.isBlank()) {
            return users.listAll(limit);
        }
        return users.search(keyword, limit);
    }

    public Optional<User> getUser(Long id) {
        return users.findById(id);
    }

    @Transactional
    public int adjustPoints(Long userId, int delta) {
        if (delta < -1_000_000 || delta > 1_000_000) {
            throw ApiException.badRequest("单次积分调整幅度须在 ±1000000 内");
        }
        return users.addPoints(userId, delta);
    }

    @Transactional
    public int setBanned(Long userId, boolean banned) {
        return users.updateBanned(userId, banned);
    }

    public List<com.snowrush.domain.RaceRecord> listRecords(String mode, Long userId, int limit) {
        if (userId != null) {
            return records.findByUser(userId, mode, limit);
        }
        return records.findAll(mode, limit);
    }

    public List<Announcement> listAnnouncements() {
        return announcements.listAll();
    }

    @Transactional
    public int addAnnouncement(Long adminId, String title, String content) {
        if (title == null || title.isBlank() || content == null || content.isBlank()) {
            throw ApiException.badRequest("标题和内容不能为空");
        }
        Announcement a = new Announcement();
        a.setTitle(title.trim());
        a.setContent(content.trim());
        a.setAdminId(adminId);
        return announcements.insert(a);
    }

    @Transactional
    public int deleteAnnouncement(Long id) {
        return announcements.deleteById(id);
    }
}
