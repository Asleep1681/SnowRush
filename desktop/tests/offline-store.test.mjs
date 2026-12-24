import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStore, StoreError, STAR_RULES, SKINS, pointsFor } = require('../offline-store.cjs');

function tmpFile(name = 'profile.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-offline-'));
  return path.join(dir, name);
}

const SPRINT_OK = { mode: 'sprint', totalMs: 90_000, bestLapMs: 90_000, topSpeedKph: 820, boostCount: 3, collisions: 1 };

test('注册/登录：校验与密码哈希，响应结构与后端 AuthController 对齐', () => {
  const store = createStore({ file: tmpFile() });
  assert.throws(() => store.register('ab', 'secret1'), (e) => e instanceof StoreError && e.status === 400);
  assert.throws(() => store.register('bad name', 'secret1'), (e) => e.status === 400);
  assert.throws(() => store.register('racer_01', '123'), (e) => e.status === 400 && /6-64/.test(e.message));

  const reg = store.register('racer_01', 'secret1');
  assert.ok(reg.token && reg.token.length >= 32);
  assert.deepEqual(Object.keys(reg.user).sort(), ['id', 'nickname', 'points', 'username']);
  assert.equal(reg.user.username, 'racer_01');
  assert.equal(reg.user.nickname, 'racer_01');

  assert.throws(() => store.register('racer_01', 'secret1'), (e) => e.status === 409 && /已存在/.test(e.message));
  assert.throws(() => store.login('racer_01', 'wrongpass'), (e) => e.status === 401 && /用户名或密码错误/.test(e.message));
  const ok = store.login('racer_01', 'secret1');
  assert.equal(ok.user.id, reg.user.id);
  assert.equal(store.authenticate(ok.token).username, 'racer_01');
  assert.throws(() => store.authenticate('nope'), (e) => e.status === 401);

  const raw = fs.readFileSync(store.file, 'utf8');
  assert.ok(!raw.includes('secret1'), '档案里不得明文保存密码');
});

test('皮肤规则：与后端一致的价格表，且离线版默认全舰解锁', () => {
  const store = createStore({ file: tmpFile(), trackCount: 1 });
  assert.deepEqual(SKINS.map((s) => [s.id, s.basePrice]), [
    ['feisar', 0], ['overtone', 1], ['xstarfighter', 2], ['fighter', 2], ['ship03', 3],
  ]);
  const { user, token } = store.register('pilot_a', 'secret1');
  assert.ok(token);
  const prog = store.progress(user.id);
  assert.equal(prog.trackCount, 1);
  assert.equal(prog.totalStars, 9);
  assert.equal(prog.maxStarsPerTrack, 9);
  assert.equal(prog.earnedStars, 0);
  assert.equal(prog.balanceStars, 0);
  assert.equal(prog.modes.length, 3);
  assert.deepEqual(prog.modes.map((m) => m.mode), ['sprint', 'circuit', 'grandprix']);
  for (const skin of prog.skins) {
    assert.equal(skin.owned, true, `${skin.id} 应默认解锁`);
    assert.equal(skin.pricePaid, 0);
  }
  assert.equal(prog.skins.find((s) => s.id === 'ship03').price, 3);
  assert.equal(prog.skins.find((s) => s.id === 'ship03').free, false);
  assert.equal(store.priceOf('ship03'), 3);

  const scaled = createStore({ file: tmpFile('scaled.json'), trackCount: 5 });
  assert.equal(scaled.priceOf('ship03'), 15);
  assert.equal(scaled.progress(user.id).totalStars, 45);

  // 兑换接口：免费/已拥有/未知皮肤分别给出 400/409/404
  assert.throws(() => store.unlockSkin(user.id, 'feisar'), (e) => e.status === 400);
  assert.throws(() => store.unlockSkin(user.id, 'ship03'), (e) => e.status === 409 && /已拥有/.test(e.message));
  assert.throws(() => store.unlockSkin(user.id, 'ghost_ship'), (e) => e.status === 404);
});

test('星级阈值与后端 STAR_RULES 完全一致（边界值）', () => {
  const store = createStore({ file: tmpFile() });
  assert.deepEqual(STAR_RULES.sprint, { oneStarMs: 115_000, twoStarMs: 100_000, threeStarMs: 91_000 });
  assert.deepEqual(STAR_RULES.circuit, { oneStarMs: 345_000, twoStarMs: 298_000, threeStarMs: 270_000 });
  assert.deepEqual(STAR_RULES.grandprix, { oneStarMs: 336_000, twoStarMs: 293_000, threeStarMs: 265_000 });
  assert.equal(store.starsFor('sprint', 91_000), 3);
  assert.equal(store.starsFor('sprint', 91_001), 2);
  assert.equal(store.starsFor('sprint', 100_000), 2);
  assert.equal(store.starsFor('sprint', 100_001), 1);
  assert.equal(store.starsFor('sprint', 115_000), 1);
  assert.equal(store.starsFor('sprint', 115_001), 0);
  assert.equal(store.starsFor('circuit', 270_000), 3);
  assert.equal(store.starsFor('grandprix', 265_000), 3);
  assert.equal(store.starsFor('grandprix', 293_000), 2);
  assert.equal(store.starsFor('grandprix', 300_000), 1);
  assert.equal(store.starsFor('grandprix', 336_000), 1);
  assert.equal(store.starsFor('grandprix', 336_001), 0);
  assert.throws(() => store.starsFor('nope', 1), (e) => e.status === 400);
});

test('成绩校验：拒绝不合理遥测，接受完赛并返回星级/积分/名次', () => {
  const store = createStore({ file: tmpFile() });
  const { user } = store.register('pilot_b', 'secret1');
  const bare = (patch) => ({ ...SPRINT_OK, ...patch });
  assert.throws(() => store.submitScore(user.id, bare({ mode: 'nope' })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ totalMs: 4_000 })), (e) => e.status === 400 && /5000/.test(e.message));
  assert.throws(() => store.submitScore(user.id, bare({ bestLapMs: 1_000 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ bestLapMs: 95_000 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ mode: 'circuit', totalMs: 200_000, bestLapMs: 70_000 })), (e) => e.status === 400 && /3 圈/.test(e.message));
  assert.throws(() => store.submitScore(user.id, bare({ topSpeedKph: 0 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ topSpeedKph: 2_001 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ boostCount: -1 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, bare({ collisions: 100_001 })), (e) => e.status === 400);
  assert.throws(() => store.submitScore(user.id, { ...SPRINT_OK, totalMs: undefined }), (e) => e.status === 400 && /totalMs/.test(e.message));

  const res = store.submitScore(user.id, SPRINT_OK);
  assert.equal(res.ok, true);
  assert.equal(res.stars, 3);
  assert.equal(res.starsTotal, 3);
  assert.equal(res.balanceStars, 3);
  assert.equal(res.best, 90_000);
  assert.equal(res.bestTotalMs, 90_000);
  assert.equal(res.bestLapMs, 90_000);
  assert.equal(res.rank, 1);
  // sprint: base 150 + (80000-90000)/1000=-10s * 2 = -20 → 130，碰 1 次 -5 → 125
  assert.equal(res.pointsAwarded, 125);
  assert.equal(pointsFor('sprint', 90_000, 1), 125);
  assert.equal(res.recordId, 1);

  // 更慢的第二次成绩：星级按本场评定（2★），个人最佳/累计星星不回退
  const second = store.submitScore(user.id, bare({ totalMs: 98_000, bestLapMs: 98_000 }));
  assert.equal(second.stars, 2);
  assert.equal(second.starsTotal, 3);
  assert.equal(second.best, 90_000);
  assert.equal(second.rank, 1);

  // 另一名用户更快 → 前者名次变为 2，排行榜只保留每人最好成绩
  const { user: u2 } = store.register('pilot_c', 'secret1');
  const faster = store.submitScore(u2.id, bare({ totalMs: 88_000, bestLapMs: 88_000 }));
  assert.equal(faster.rank, 1);
  const board = store.leaderboard('sprint', 20);
  assert.equal(board.length, 2);
  assert.deepEqual(board.map((r) => [r.username, r.totalMs]), [['pilot_c', 88_000], ['pilot_b', 90_000]]);
  assert.equal(board[0].nickname, 'pilot_c');
  assert.equal(board[1].bestLapMs, 90_000);
  const third = store.submitScore(user.id, bare({ totalMs: 86_000, bestLapMs: 86_000 }));
  assert.equal(third.rank, 1);
  assert.equal(third.stars, 3);
  assert.equal(store.best(user.id, 'sprint').best, 86_000);
  assert.deepEqual(store.best(user.id, 'circuit'), { mode: 'circuit', best: null, bestLapMs: null, laps: 3 });
  const prog = store.progress(user.id);
  assert.equal(prog.earnedStars, 3);
  assert.equal(prog.modes.find((m) => m.mode === 'sprint').bestTotalMs, 86_000);
  assert.equal(prog.balanceStars, 3);
});

test('档案持久化：重开后用户、会话、成绩与星级保留；损坏档案显式报错', () => {
  const file = tmpFile();
  const s1 = createStore({ file });
  const { user, token } = s1.register('pilot_d', 'secret1');
  s1.submitScore(user.id, SPRINT_OK);

  const s2 = createStore({ file });
  assert.equal(s2.authenticate(token).username, 'pilot_d');
  assert.equal(s2.progress(user.id).earnedStars, 3);
  assert.equal(s2.leaderboard('sprint', 5)[0].username, 'pilot_d');
  assert.equal(s2.login('pilot_d', 'secret1').user.id, user.id);

  const bad = tmpFile('broken.json');
  fs.writeFileSync(bad, '{not json', 'utf8');
  assert.throws(() => createStore({ file: bad }), /离线档案无法读取/);
});
