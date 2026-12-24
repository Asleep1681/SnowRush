'use strict';

// HexRush 独立离线版 · 本地档案与业务规则。
// 规则与后端 Java 实现保持一致：
//   backend/src/main/java/com/snowrush/game/AchievementService.java（星级阈值、皮肤定价）
//   backend/src/main/java/com/snowrush/game/GameService.java（成绩校验、积分、排行）
// 唯一有意的差异：独立离线版默认全舰开放（skins 全部 owned，pricePaid=0），
// 新玩家无需联网刷星即可直接驾驶 Ship 03；星级评定、个人最佳与本地排行榜仍照常计算。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MODES = Object.freeze({
  sprint: Object.freeze({ name: '单圈冲刺', laps: 1, parMs: 80_000, basePoints: 150, pointsPerSecond: 2, collisionPenalty: 5 }),
  circuit: Object.freeze({ name: '三圈正赛', laps: 3, parMs: 240_000, basePoints: 350, pointsPerSecond: 1, collisionPenalty: 5 }),
  grandprix: Object.freeze({ name: '极速大奖赛', laps: 3, parMs: 240_000, basePoints: 500, pointsPerSecond: 1, collisionPenalty: 8 }),
});
const DEFAULT_MODE = 'circuit';

// 参数顺序对应 1★ / 2★ / 3★ 阈值（毫秒）。与 AchievementService.STAR_RULES 完全一致。
const STAR_RULES = Object.freeze({
  sprint: Object.freeze({ oneStarMs: 115_000, twoStarMs: 100_000, threeStarMs: 91_000 }),
  circuit: Object.freeze({ oneStarMs: 345_000, twoStarMs: 298_000, threeStarMs: 270_000 }),
  grandprix: Object.freeze({ oneStarMs: 336_000, twoStarMs: 293_000, threeStarMs: 265_000 }),
});

// 顺序与 client/src/ship-catalog.js 的 SHIPS 保持一致；basePrice 为「每张地图」的基准价。
const SKINS = Object.freeze([
  Object.freeze({ id: 'feisar', name: 'Feisar', basePrice: 0 }),
  Object.freeze({ id: 'overtone', name: 'Overtone', basePrice: 1 }),
  Object.freeze({ id: 'xstarfighter', name: 'X-Star', basePrice: 2 }),
  Object.freeze({ id: 'fighter', name: 'Fighter', basePrice: 2 }),
  Object.freeze({ id: 'ship03', name: 'Ship 03', basePrice: 3 }),
]);
const STARS_PER_MODE = 3;
const LIMITS = Object.freeze({ MIN_TOTAL_MS: 5_000, MAX_TOTAL_MS: 3_600_000, MIN_LAP_MS: 2_000, MAX_BOOST_COUNT: 10_000, MAX_COLLISIONS: 100_000, MAX_SPEED_KPH: 2_000 });

class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'StoreError';
    this.status = status;
  }
}

const badRequest = (message) => new StoreError(400, message);
const unauthorized = (message) => new StoreError(401, message);
const notFound = (message) => new StoreError(404, message);
const conflict = (message) => new StoreError(409, message);

function emptyDb() {
  return { version: 1, nextUserId: 1, nextRecordId: 1, users: [], sessions: {}, records: [] };
}

function loadDb(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    const db = { ...emptyDb(), ...parsed };
    if (!Array.isArray(db.users)) db.users = [];
    if (!Array.isArray(db.records)) db.records = [];
    if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
    return db;
  } catch (e) {
    if (e && e.code === 'ENOENT') return emptyDb();
    // 损坏的档案不应被静默覆盖：向上抛出让主进程提示用户，避免丢档。
    throw new Error(`离线档案无法读取（${file}）：${e.message}`);
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 32).toString('hex');
}

function starsForRule(rule, totalMs) {
  if (totalMs <= rule.threeStarMs) return 3;
  if (totalMs <= rule.twoStarMs) return 2;
  if (totalMs <= rule.oneStarMs) return 1;
  return 0;
}

/** 与 GameService.pointsFor 同公式：基础分 + 快于标准用时的每秒加成（有上下限）- 碰撞扣分。 */
function pointsFor(mode, totalMs, collisions) {
  const rule = MODES[mode];
  const savedSeconds = Math.floor((rule.parMs - totalMs) / 1000);
  let bonus = savedSeconds * rule.pointsPerSecond;
  bonus = Math.max(-Math.floor(rule.basePoints / 2), Math.min(500, bonus));
  const penalty = Math.min(200, collisions * rule.collisionPenalty);
  return Math.max(0, rule.basePoints + bonus - penalty);
}

function asNumber(value, field) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  throw badRequest(`字段 ${field} 缺失或不是数字`);
}

function requireMode(mode) {
  if (typeof mode !== 'string' || !Object.prototype.hasOwnProperty.call(MODES, mode)) {
    throw badRequest(`非法竞速赛制: ${mode}`);
  }
  return mode;
}

function clampLimit(limit) {
  const n = Math.floor(Number(limit));
  if (!Number.isFinite(n)) return 20;
  return Math.max(1, Math.min(n, 100));
}

/**
 * 创建离线档案存储。
 * @param {{ file: string, trackCount?: number, now?: () => number }} options
 */
function createStore({ file, trackCount = 1, now = () => Date.now() }) {
  if (!file) throw new Error('createStore 需要 file 路径');
  const maps = Math.max(1, Math.floor(Number(trackCount) || 1));
  let db = loadDb(file);

  function persist() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  function publicUser(u) {
    return { id: u.id, username: u.username, nickname: u.nickname, points: u.points };
  }

  function findUserByName(username) {
    return db.users.find((u) => u.username === username) || null;
  }

  function userById(id) {
    return db.users.find((u) => u.id === id) || null;
  }

  function issueToken(userId) {
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = { userId, createdAt: new Date(now()).toISOString() };
    return token;
  }

  function register(rawUsername, rawPassword, rawNickname) {
    const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) throw badRequest('用户名须为 3-32 位字母数字下划线');
    if (password.length < 6 || password.length > 64) throw badRequest('密码长度须为 6-64 位');
    if (findUserByName(username)) throw conflict('用户名已存在');
    const nickname = typeof rawNickname === 'string' && rawNickname.trim()
      ? rawNickname.trim().slice(0, 32) : username;
    const salt = crypto.randomBytes(16).toString('hex');
    const user = {
      id: db.nextUserId++, username, nickname, points: 0,
      passwordSalt: salt, passwordHash: hashPassword(password, salt),
      createdAt: new Date(now()).toISOString(),
    };
    db.users.push(user);
    const token = issueToken(user.id);
    persist();
    return { token, user: publicUser(user) };
  }

  function login(rawUsername, rawPassword) {
    const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    const user = findUserByName(username);
    if (!user) throw unauthorized('用户名或密码错误');
    const actual = Buffer.from(hashPassword(password, user.passwordSalt), 'hex');
    const expected = Buffer.from(user.passwordHash, 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      throw unauthorized('用户名或密码错误');
    }
    const token = issueToken(user.id);
    persist();
    return { token, user: publicUser(user) };
  }

  function authenticate(rawToken) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    const session = token && db.sessions[token];
    const user = session ? userById(session.userId) : null;
    if (!user) throw unauthorized('请先登录');
    return user;
  }

  function starsFor(mode, totalMs) {
    requireMode(mode);
    return starsForRule(STAR_RULES[mode], totalMs);
  }

  function priceOf(skinId) {
    const def = SKINS.find((s) => s.id === skinId);
    return def ? def.basePrice * maps : 0;
  }

  function bestRecord(userId, mode) {
    let best = null;
    for (const r of db.records) {
      if (r.userId !== userId || r.mode !== mode) continue;
      if (!best || r.totalMs < best.totalMs || (r.totalMs === best.totalMs && r.id < best.id)) best = r;
    }
    return best;
  }

  /** 每名用户在该赛制的最好成绩，按总用时升序；用于排行榜与名次。 */
  function boardRecords(mode) {
    const bestByUser = new Map();
    for (const r of db.records) {
      if (r.mode !== mode) continue;
      const cur = bestByUser.get(r.userId);
      if (!cur || r.totalMs < cur.totalMs || (r.totalMs === cur.totalMs && r.id < cur.id)) bestByUser.set(r.userId, r);
    }
    return Array.from(bestByUser.values()).sort((a, b) => (a.totalMs - b.totalMs) || (a.id - b.id));
  }

  function progress(userId) {
    const modes = Object.keys(STAR_RULES).map((mode) => {
      const rule = STAR_RULES[mode];
      const best = bestRecord(userId, mode);
      const bestTotalMs = best ? best.totalMs : null;
      return {
        mode, label: MODES[mode].name,
        stars: bestTotalMs == null ? 0 : starsForRule(rule, bestTotalMs),
        bestTotalMs,
        oneStarMs: rule.oneStarMs, twoStarMs: rule.twoStarMs, threeStarMs: rule.threeStarMs,
      };
    });
    const earnedStars = modes.reduce((sum, m) => sum + m.stars, 0);
    const spentStars = 0;
    const skins = SKINS.map((def) => ({
      id: def.id, name: def.name, price: priceOf(def.id),
      free: def.basePrice === 0, owned: true, pricePaid: 0,
    }));
    return {
      trackCount: maps,
      maxStarsPerTrack: 3 * STARS_PER_MODE,
      totalStars: maps * 3 * STARS_PER_MODE,
      earnedStars, spentStars,
      balanceStars: Math.max(0, earnedStars - spentStars),
      modes, skins,
      offline: true,
    };
  }

  function submitScore(userId, payload) {
    const user = userById(userId);
    if (!user) throw unauthorized('请先登录');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw badRequest('请求体不能为空');
    const mode = requireMode(payload.mode == null ? null : String(payload.mode));
    const rule = MODES[mode];
    const totalMs = Math.round(asNumber(payload.totalMs, 'totalMs'));
    const bestLapMs = Math.round(asNumber(payload.bestLapMs, 'bestLapMs'));
    const topSpeedKph = Math.round(asNumber(payload.topSpeedKph, 'topSpeedKph'));
    const boostCount = Math.round(asNumber(payload.boostCount, 'boostCount'));
    const collisions = Math.round(asNumber(payload.collisions, 'collisions'));

    if (totalMs < LIMITS.MIN_TOTAL_MS || totalMs > LIMITS.MAX_TOTAL_MS) {
      throw badRequest(`totalMs 须在 ${LIMITS.MIN_TOTAL_MS}..${LIMITS.MAX_TOTAL_MS}（仅接受完赛成绩）`);
    }
    if (bestLapMs < LIMITS.MIN_LAP_MS || bestLapMs > totalMs) throw badRequest('bestLapMs 须在 2000..totalMs');
    if (bestLapMs * rule.laps > totalMs) throw badRequest(`最快单圈与总用时矛盾：该赛制应为 ${rule.laps} 圈`);
    if (topSpeedKph < 1 || topSpeedKph > LIMITS.MAX_SPEED_KPH) throw badRequest('topSpeedKph 须在 1..2000');
    if (boostCount < 0 || boostCount > LIMITS.MAX_BOOST_COUNT) throw badRequest('boostCount 须在 0..10000');
    if (collisions < 0 || collisions > LIMITS.MAX_COLLISIONS) throw badRequest('collisions 须在 0..100000');

    const record = {
      id: db.nextRecordId++, userId, mode, totalMs, bestLapMs, laps: rule.laps,
      topSpeedKph, boostCount, collisions, createdAt: new Date(now()).toISOString(),
    };
    db.records.push(record);
    const pointsAwarded = pointsFor(mode, totalMs, collisions);
    user.points += pointsAwarded;

    const best = bestRecord(userId, mode);
    const board = boardRecords(mode);
    const rank = board.findIndex((r) => r.userId === userId) + 1;
    const stars = starsForRule(STAR_RULES[mode], totalMs);
    const prog = progress(userId);
    persist();
    return {
      ok: true, recordId: record.id, mode, stars,
      starsTotal: prog.earnedStars, balanceStars: prog.balanceStars,
      best: best.totalMs, bestTotalMs: best.totalMs, bestLapMs: best.bestLapMs,
      rank, pointsAwarded,
    };
  }

  function leaderboard(rawMode, rawLimit) {
    const mode = rawMode == null || rawMode === '' ? DEFAULT_MODE : requireMode(String(rawMode));
    const limit = clampLimit(rawLimit == null ? 20 : rawLimit);
    return boardRecords(mode).slice(0, limit).map((r) => {
      const u = userById(r.userId);
      return {
        id: r.id, userId: r.userId,
        username: u ? u.username : null, nickname: u ? u.nickname : null,
        mode: r.mode, totalMs: r.totalMs, bestLapMs: r.bestLapMs, laps: r.laps,
        topSpeedKph: r.topSpeedKph, boostCount: r.boostCount, collisions: r.collisions,
        createdAt: r.createdAt,
      };
    });
  }

  function best(userId, rawMode) {
    const mode = requireMode(rawMode == null ? '' : String(rawMode));
    const record = bestRecord(userId, mode);
    return record
      ? { mode, best: record.totalMs, bestLapMs: record.bestLapMs, laps: record.laps }
      : { mode, best: null, bestLapMs: null, laps: MODES[mode].laps };
  }

  /** 独立离线版全舰默认拥有：兑换接口仅做契约兼容（未知皮肤 404 / 免费或已拥有 409）。 */
  function unlockSkin(userId, rawSkinId) {
    const user = userById(userId);
    if (!user) throw unauthorized('请先登录');
    const id = typeof rawSkinId === 'string' ? rawSkinId.trim().toLowerCase() : '';
    const def = SKINS.find((s) => s.id === id);
    if (!def) throw notFound(`未知皮肤: ${rawSkinId}`);
    if (def.basePrice === 0) throw badRequest('该皮肤免费，无需兑换');
    throw conflict(`已拥有该皮肤: ${def.name}`);
  }

  return {
    file, trackCount: maps,
    register, login, authenticate, starsFor, priceOf, progress,
    submitScore, leaderboard, best, unlockSkin,
    stats: () => ({ users: db.users.length, records: db.records.length }),
  };
}

module.exports = {
  createStore, StoreError,
  MODES, STAR_RULES, SKINS, DEFAULT_MODE, STARS_PER_MODE, LIMITS,
  starsForRule, pointsFor,
};
