import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStore } = require('../offline-store.cjs');
const { startGameServer } = require('../server.cjs');

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-server-'));
  const gameDir = path.join(root, 'game');
  fs.mkdirSync(path.join(gameDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(gameDir, 'hexgl', 'data'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<!doctype html><title>HexRush</title><div id="app"></div>', 'utf8');
  fs.writeFileSync(path.join(gameDir, 'assets', 'index-abc.js'), 'console.log("hexrush");', 'utf8');
  fs.writeFileSync(path.join(gameDir, 'hexgl', 'data', 'arena-track.json'), '{"route":[[0,0,0]]}', 'utf8');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP_SECRET', 'utf8');
  return { root, gameDir, file: path.join(root, 'profile.json') };
}

async function boot(fixture) {
  const store = createStore({ file: fixture.file });
  const srv = await startGameServer({ gameDir: fixture.gameDir, store, port: 0, appVersion: '0.1.0-test' });
  return { store, srv };
}

const json = async (res) => ({ status: res.status, body: await res.json() });

test('静态服务：同源加载 index、ES Module、JSON 与资源缓存头，阻断路径穿越', async () => {
  const fx = makeFixture();
  const { srv } = await boot(fx);
  try {
    const index = await fetch(`${srv.url}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    assert.match(await index.text(), /HexRush/);

    const js = await fetch(`${srv.url}/assets/index-abc.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.match(js.headers.get('cache-control'), /immutable/);

    const track = await fetch(`${srv.url}/hexgl/data/arena-track.json`);
    assert.equal(track.status, 200);
    assert.match(track.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await track.json(), { route: [[0, 0, 0]] });

    const head = await fetch(`${srv.url}/assets/index-abc.js`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const missing = await fetch(`${srv.url}/hexgl/nope.png`);
    assert.equal(missing.status, 404);

    // WHATWG URL 会先把 %2e%2e 规范化为上一级路径段，最终落到 gameDir 根内的 secret.txt（不存在 → 404），
    // 或经解码后越界（→ 403）；两种结果都不能读到 gameDir 外的文件。
    const traversal = await fetch(`${srv.url}/%2e%2e%2fsecret.txt`);
    assert.ok([403, 404].includes(traversal.status));
    assert.ok(!(await traversal.text()).includes('TOP_SECRET'));

    const encoded = await fetch(`${srv.url}/..%5csecret.txt`);
    assert.ok([403, 404].includes(encoded.status));

    const post = await fetch(`${srv.url}/index.html`, { method: 'POST', body: 'x' });
    assert.equal(post.status, 405);

    // Range：音频/视频类静态资源可分段读取
    const partial = await fetch(`${srv.url}/assets/index-abc.js`, { headers: { Range: 'bytes=0-6' } });
    assert.equal(partial.status, 206);
    assert.equal(await partial.text(), 'console');
  } finally {
    await srv.close();
  }
});

test('离线 API：注册→大厅只读接口→成绩提交→成就/商店，全程本地化', async () => {
  const fx = makeFixture();
  const { srv } = await boot(fx);
  try {
    const health = await json(await fetch(`${srv.url}/api/health`));
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.mode, 'offline');

    // 未登录访问受保护接口 → 401 且带 message（客户端 request() 读取 parsed.message）
    const noAuth = await json(await fetch(`${srv.url}/api/achievements`));
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.body.message, '请先登录');

    const bad = await fetch(`${srv.url}/api/auth/register`, { method: 'POST', body: '{bad json', headers: { 'Content-Type': 'application/json' } });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).message, '请求体不是合法 JSON');

    const reg = await json(await fetch(`${srv.url}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'neo_racer', password: 'secret1' }),
    }));
    assert.equal(reg.status, 200);
    assert.ok(reg.body.token);
    assert.deepEqual(Object.keys(reg.body.user).sort(), ['id', 'nickname', 'points', 'username']);
    const auth = { Authorization: `Bearer ${reg.body.token}`, 'Content-Type': 'application/json' };

    const dup = await json(await fetch(`${srv.url}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'neo_racer', password: 'secret1' }),
    }));
    assert.equal(dup.status, 409);

    const loginBad = await json(await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'neo_racer', password: 'wrongpass' }),
    }));
    assert.equal(loginBad.status, 401);
    assert.equal(loginBad.body.message, '用户名或密码错误');

    const loginOk = await json(await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'neo_racer', password: 'secret1' }),
    }));
    assert.equal(loginOk.status, 200);

    // 大厅只读接口：排行榜为数组、个人最佳为 {best:null}、商店与成就同结构且全舰解锁
    const board0 = await json(await fetch(`${srv.url}/api/leaderboard?mode=sprint`));
    assert.equal(board0.status, 200);
    assert.deepEqual(board0.body, []);
    const best0 = await json(await fetch(`${srv.url}/api/best?mode=sprint`, { headers: auth }));
    assert.deepEqual(best0.body, { mode: 'sprint', best: null, bestLapMs: null, laps: 1 });
    const shop = await json(await fetch(`${srv.url}/api/shop`, { headers: auth }));
    assert.equal(shop.status, 200);
    assert.equal(shop.body.totalStars, 9);
    assert.equal(shop.body.offline, true);
    assert.equal(shop.body.skins.find((s) => s.id === 'ship03').owned, true);
    const ach = await json(await fetch(`${srv.url}/api/achievements`, { headers: auth }));
    assert.deepEqual(ach.body.skins, shop.body.skins);

    // 成绩提交
    const score = await json(await fetch(`${srv.url}/api/scores`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ mode: 'sprint', laps: 1, totalMs: 90_000, bestLapMs: 90_000, topSpeedKph: 820, boostCount: 2, collisions: 0 }),
    }));
    assert.equal(score.status, 200);
    assert.equal(score.body.ok, true);
    assert.equal(score.body.stars, 3);
    assert.equal(score.body.starsTotal, 3);
    assert.equal(score.body.balanceStars, 3);
    assert.equal(score.body.best, 90_000);
    assert.equal(score.body.bestTotalMs, 90_000);
    assert.equal(score.body.rank, 1);
    assert.equal(score.body.pointsAwarded, 130);

    const scoreBad = await json(await fetch(`${srv.url}/api/scores`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ mode: 'sprint', totalMs: 1_000, bestLapMs: 1_000, topSpeedKph: 100, boostCount: 0, collisions: 0 }),
    }));
    assert.equal(scoreBad.status, 400);
    assert.match(scoreBad.body.message, /totalMs/);

    const board1 = await json(await fetch(`${srv.url}/api/leaderboard?mode=sprint`));
    assert.equal(board1.body.length, 1);
    assert.equal(board1.body[0].username, 'neo_racer');
    assert.equal(board1.body[0].totalMs, 90_000);
    const best1 = await json(await fetch(`${srv.url}/api/best?mode=sprint`, { headers: auth }));
    assert.deepEqual(best1.body, { mode: 'sprint', best: 90_000, bestLapMs: 90_000, laps: 1 });
    const ach2 = await json(await fetch(`${srv.url}/api/achievements`, { headers: auth }));
    assert.equal(ach2.body.earnedStars, 3);

    // 兑换：离线版已全舰拥有 → 409；免费 → 400；未知 → 404
    const unlockOwned = await json(await fetch(`${srv.url}/api/shop/unlock`, { method: 'POST', headers: auth, body: JSON.stringify({ skinId: 'ship03' }) }));
    assert.equal(unlockOwned.status, 409);
    const unlockFree = await json(await fetch(`${srv.url}/api/shop/unlock`, { method: 'POST', headers: auth, body: JSON.stringify({ skinId: 'feisar' }) }));
    assert.equal(unlockFree.status, 400);
    const unlockUnknown = await json(await fetch(`${srv.url}/api/shop/unlock`, { method: 'POST', headers: auth, body: JSON.stringify({ skinId: 'nope' }) }));
    assert.equal(unlockUnknown.status, 404);

    // 未注入 pairing 服务的裸 startGameServer 保持 501 降级；真实桌面版由 main.cjs 注入 pairing.cjs
    // （真实配对/局域网 HTTPS/WSS 全链路见 pair-integration.test.mjs）；未知接口 404
    const pair = await json(await fetch(`${srv.url}/api/pair`, { method: 'POST', headers: auth }));
    assert.equal(pair.status, 501);
    assert.match(pair.body.message, /不支持手机体感配对/);
    const unknown = await json(await fetch(`${srv.url}/api/unknown`));
    assert.equal(unknown.status, 404);
  } finally {
    await srv.close();
  }
});

test('启动校验：缺少 index.html 的目录直接拒绝启动', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-badgame-'));
  const store = createStore({ file: path.join(root, 'p.json') });
  await assert.rejects(() => startGameServer({ gameDir: root, store }), /index\.html/);
});
