package com.snowrush.game;

import com.snowrush.common.ApiException;
import com.snowrush.domain.RaceRecord;
import com.snowrush.repository.RaceRecordRepository;
import com.snowrush.repository.UserSkinRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 单机成就星星与皮肤商店（v7.2）。
 *
 * <p>星星模型：每个赛制按「个人最佳完赛总用时」评 0–3 星（用时 &le; 3★ 阈值得 3 星，&le; 2★ 得 2 星，
 * &le; 1★ 得 1 星，更慢不得星）。星星不单独落库，而是由 race_record 的个人最佳实时派生：成绩变快只会加星，
 * 不会扣星，也不会重复发星。已获得星星 = 各赛制星级之和；已花费星星 = user_skin.price_paid 之和；
 * 可用余额 = 已获得 - 已花费。</p>
 *
 * <p>产出与定价随地图数量动态缩放：当前每张地图 3 个赛制 × 3 星 = 9 星，总产出 = 9 × 地图数。
 * 皮肤基准价（feisar 免费；overtone 1、xstarfighter 2、fighter 2、ship03 3，合计 8）以「每张地图」为单位，
 * 实际价格 = 基准价 × 地图数，因此全部皮肤总价恒为总产出的 8/9，始终留出 1 星/地图 的余量给后续新增皮肤。</p>
 */
@Service
public class AchievementService {

    /**
     * 单赛制三星阈值（单位毫秒）：totalMs &le; threeStarMs → 3 星，&le; twoStarMs → 2 星，&le; oneStarMs → 1 星，否则 0 星。
     * 阈值必须满足 threeStarMs &lt; twoStarMs &lt; oneStarMs。
     */
    public record StarRule(long oneStarMs, long twoStarMs, long threeStarMs) {
        public StarRule {
            if (!(threeStarMs < twoStarMs && twoStarMs < oneStarMs)) {
                throw new IllegalArgumentException("星级阈值须严格递增：threeStarMs < twoStarMs < oneStarMs");
            }
        }

        public int starsFor(long totalMs) {
            if (totalMs <= threeStarMs) return 3;
            if (totalMs <= twoStarMs) return 2;
            if (totalMs <= oneStarMs) return 1;
            return 0;
        }
    }

    /** 皮肤定义：id 与飞船目录一致；basePrice 为「每张地图」的基准价，0 表示免费。 */
    public record SkinDef(String id, String name, int basePrice) {}

    /**
     * 三星阈值标定（依据 v7.2 Aurora Vertigo 总长 32106.8 world units 与自动驾驶实测）：
     *  - 全程 600 km/h 无碰撞理论单圈 ≈ 89.2 s；
     *  - 自动驾驶（无漂移，仅吃氮气带）实测：新秀单圈 91.1–92.9 s、三圈 267.2–269.2 s；
     *    专业单圈 90.0 / 86.3 / 86.2 s、三圈 262.6 s（专业调校转向更锐，线上更贴）。
     * 3★ 锚定在「自动驾驶水平」：熟练玩家用漂移松手 +100 km/h 的加速即可超过；
     * 2★ 比 3★ 宽松约 9–11%；1★ 是「稳住节奏完赛」（平均 ≈ 460–500 km/h）。
     */
    public static final Map<String, StarRule> STAR_RULES = buildStarRules();

    public static final Map<String, SkinDef> SKINS = buildSkins();

    /** 免费原厂艇：默认拥有，不可兑换。 */
    public static final String FREE_SKIN = "feisar";

    /** 每个赛制最多 3 星。 */
    public static final int STARS_PER_MODE = 3;

    private static Map<String, StarRule> buildStarRules() {
        Map<String, StarRule> map = new LinkedHashMap<>();
        // 参数顺序：1★ 阈值, 2★ 阈值, 3★ 阈值（毫秒）
        map.put("sprint", new StarRule(115_000L, 100_000L, 91_000L));
        map.put("circuit", new StarRule(345_000L, 298_000L, 270_000L));
        map.put("grandprix", new StarRule(336_000L, 293_000L, 265_000L));
        return Collections.unmodifiableMap(map);
    }

    private static Map<String, SkinDef> buildSkins() {
        Map<String, SkinDef> map = new LinkedHashMap<>();
        // 顺序与 client/src/ship-catalog.js 的 SHIPS 保持一致
        map.put("feisar", new SkinDef("feisar", "Feisar", 0));
        map.put("overtone", new SkinDef("overtone", "Overtone", 1));
        map.put("xstarfighter", new SkinDef("xstarfighter", "X-Star", 2));
        map.put("fighter", new SkinDef("fighter", "Fighter", 2));
        map.put("ship03", new SkinDef("ship03", "Ship 03", 3));
        return Collections.unmodifiableMap(map);
    }

    /** 单赛制进度：当前星级、个人最佳（可能为 null）与三档阈值。 */
    public record ModeProgress(String mode, String label, int stars, Long bestTotalMs,
                               long oneStarMs, long twoStarMs, long threeStarMs) {}

    /** 皮肤状态：price 为当前地图数下的实际价格，owned 对免费皮肤恒为 true。 */
    public record SkinState(String id, String name, int price, boolean free, boolean owned) {}

    /** 完整进度快照：/api/achievements、/api/shop 与 /api/scores 共用同一结构。 */
    public record Progress(int trackCount, int maxStarsPerTrack, int totalStars,
                           int earnedStars, int spentStars, int balanceStars,
                           List<ModeProgress> modes, List<SkinState> skins) {}

    public record UnlockResult(String skinId, String name, int price, Progress progress) {}

    private final RaceRecordRepository records;
    private final UserSkinRepository skins;
    private final int trackCount;

    public AchievementService(RaceRecordRepository records, UserSkinRepository skins,
                              @Value("${snowrush.achievements.track-count:1}") int trackCount) {
        this.records = records;
        this.skins = skins;
        // 至少 1 张地图；新增地图时只需修改配置/环境变量 TRACK_COUNT（以及 race_record 增加赛道维度）。
        this.trackCount = Math.max(1, trackCount);
    }

    public int trackCount() {
        return trackCount;
    }

    /** 每张地图可产出的星星总数：赛制数 × 3。 */
    public int maxStarsPerTrack() {
        return GameService.MODES.size() * STARS_PER_MODE;
    }

    /** 星星总产出 = 每图产出 × 地图数（当前 1 张图 → 9 星；上线 4 张新图后 5 张 → 45 星）。 */
    public int totalStars() {
        return trackCount * maxStarsPerTrack();
    }

    /** 某场完赛用时对应的星级（0–3）。 */
    public int starsFor(String mode, long totalMs) {
        StarRule rule = STAR_RULES.get(mode);
        if (rule == null) {
            throw ApiException.badRequest("非法竞速赛制: " + mode);
        }
        return rule.starsFor(totalMs);
    }

    /** 皮肤当前实际价格 = 基准价 × 地图数；免费皮肤为 0。 */
    public int priceOf(String skinId) {
        SkinDef def = SKINS.get(skinId);
        return def == null ? 0 : def.basePrice() * trackCount;
    }

    /** 汇总用户成就与商店状态（只读；不修改任何数据）。 */
    public Progress progress(Long userId) {
        List<UserSkinRepository.SkinGrant> grants = skins.findGrants(userId);
        Set<String> ownedIds = new LinkedHashSet<>();
        int spent = 0;
        for (UserSkinRepository.SkinGrant grant : grants) {
            ownedIds.add(grant.skinId());
            spent += grant.pricePaid();
        }

        List<ModeProgress> modes = new ArrayList<>();
        int earned = 0;
        for (Map.Entry<String, StarRule> entry : STAR_RULES.entrySet()) {
            String mode = entry.getKey();
            StarRule rule = entry.getValue();
            RaceRecord best = records.findBestByUser(userId, mode);
            Long bestTotal = best == null ? null : best.getTotalMs();
            int stars = bestTotal == null ? 0 : rule.starsFor(bestTotal);
            earned += stars;
            modes.add(new ModeProgress(mode, modeLabel(mode), stars, bestTotal,
                    rule.oneStarMs(), rule.twoStarMs(), rule.threeStarMs()));
        }

        List<SkinState> state = new ArrayList<>();
        for (SkinDef def : SKINS.values()) {
            boolean free = def.basePrice() == 0;
            state.add(new SkinState(def.id(), def.name(), priceOf(def.id()), free, free || ownedIds.contains(def.id())));
        }

        int balance = Math.max(0, earned - spent);
        return new Progress(trackCount, maxStarsPerTrack(), totalStars(), earned, spent, balance, modes, state);
    }

    /**
     * 用成就星星兑换皮肤：校验皮肤存在、非免费、未拥有、余额足够后写入 user_skin。
     * 同一事务内完成校验与写入，并依赖 (user_id, skin_id) 唯一键兜底并发重复兑换。
     */
    @Transactional
    public UnlockResult unlockSkin(Long userId, String skinId) {
        String id = skinId == null ? "" : skinId.trim().toLowerCase(Locale.ROOT);
        SkinDef def = SKINS.get(id);
        if (def == null) {
            throw ApiException.notFound("未知皮肤: " + skinId);
        }
        if (def.basePrice() == 0) {
            throw ApiException.badRequest("该皮肤免费，无需兑换");
        }
        Progress before = progress(userId);
        boolean owned = before.skins().stream().anyMatch(s -> s.id().equals(id) && s.owned());
        if (owned) {
            throw ApiException.conflict("已拥有该皮肤: " + def.name());
        }
        int price = priceOf(id);
        if (before.balanceStars() < price) {
            throw ApiException.badRequest("星星不足：兑换 " + def.name() + " 需要 " + price
                    + " ★，当前可用 " + before.balanceStars() + " ★");
        }
        try {
            skins.insert(userId, id, price);
        } catch (DuplicateKeyException dup) {
            throw ApiException.conflict("已拥有该皮肤: " + def.name());
        }
        return new UnlockResult(id, def.name(), price, progress(userId));
    }

    private static String modeLabel(String mode) {
        GameService.ModeRule rule = GameService.MODES.get(mode);
        return rule == null ? mode : rule.name();
    }
}
