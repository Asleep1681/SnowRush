package com.snowrush.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;

/** 皮肤商店持久化：user_skin 记录某用户已兑换的皮肤与兑换时支付的价格。 */
@Repository
public class UserSkinRepository {

    /** 一条已兑换记录：price_paid 是兑换当时的实际价格（星星），用于审计与余额计算。 */
    public record SkinGrant(long id, String skinId, int pricePaid) {}

    private final JdbcTemplate jdbc;

    public UserSkinRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<SkinGrant> findGrants(Long userId) {
        return jdbc.query(
                "SELECT id, skin_id, price_paid FROM user_skin WHERE user_id = ? ORDER BY id ASC",
                (rs, i) -> new SkinGrant(rs.getLong("id"), rs.getString("skin_id"), rs.getInt("price_paid")),
                userId);
    }

    public int insert(Long userId, String skinId, int pricePaid) {
        return jdbc.update(
                "INSERT INTO user_skin (user_id, skin_id, price_paid) VALUES (?,?,?)",
                userId, skinId, pricePaid);
    }
}
