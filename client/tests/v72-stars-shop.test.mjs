// v7.2 需求 3/4/5：单机成绩 REST 提交、成就星星、皮肤商店（定价/产出随地图数缩放）的接线测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { starGlyphs } from '../src/ui/ui.js';
import { CONFIG } from '../src/config.js';

// api.js 顶层会调用 deriveEndpoints()（浏览器依赖 location）；Node 测试先注入最小 location 再动态导入。
if (!globalThis.location) {
  globalThis.location = { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost', origin: 'http://localhost:5173', search: '' };
}
const api = await import('../src/net/api.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.resolve(HERE, '..');
const ROOT = path.resolve(CLIENT, '..');
const read = (...parts) => fs.readFileSync(path.join(CLIENT, ...parts), 'utf8');

/** 安装最小 localStorage / fetch 桩，返回捕获的请求记录。 */
function installStubs(fetchImpl) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return fetchImpl(url, init);
  };
  api.setEndpoints({ apiBase: 'http://backend.test', wsBase: '' });
  return { calls, store };
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const PAYLOAD = { mode: 'sprint', laps: 1, totalMs: 91000, bestLapMs: 91000, topSpeedKph: 700, boostCount: 2, collisions: 1 };

test('starGlyphs：0–3 星渲染为三字符星槽，越界值钳制', () => {
  assert.equal(starGlyphs(0), '☆☆☆');
  assert.equal(starGlyphs(1), '★☆☆');
  assert.equal(starGlyphs(2), '★★☆');
  assert.equal(starGlyphs(3), '★★★');
  assert.equal(starGlyphs(9), '★★★');
  assert.equal(starGlyphs(-1), '☆☆☆');
  assert.equal(starGlyphs(undefined), '☆☆☆');
});

test('api.submitScore：POST /api/scores 带 Bearer token 与成绩载荷', async () => {
  const { calls } = installStubs(async () => jsonResponse(200, {
    ok: true, recordId: 7, rank: 1, best: 91000, bestLapMs: 91000, pointsAwarded: 150,
    stars: 3, starsTotal: 3, balanceStars: 3,
  }));
  api.setToken('tok-123');
  const res = await api.submitScore(PAYLOAD);
  assert.equal(res.ok, true);
  assert.equal(res.stars, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://backend.test/api/scores');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-123');
  assert.deepEqual(JSON.parse(calls[0].init.body), PAYLOAD);
});

test('api.submitScore：后端 400 时抛出服务端 message，绝不降级 mock 伪造成功', async () => {
  const { calls } = installStubs(async () => jsonResponse(400, { type: 'error', message: 'totalMs 须在 5000..3600000（仅接受完赛成绩）' }));
  api.setToken('tok-123');
  await assert.rejects(() => api.submitScore(PAYLOAD), /totalMs 须在 5000\.\.3600000/);
  assert.equal(calls.length, 1, '只应发起一次真实请求');
});

test('api.submitScore：后端未部署（404）或网络故障时如实失败，不返回 mock 成绩', async () => {
  installStubs(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }));
  api.setToken('tok-123');
  await assert.rejects(() => api.submitScore(PAYLOAD), /HTTP 404/);

  installStubs(async () => { throw new Error('ECONNREFUSED'); });
  api.setToken('tok-123');
  await assert.rejects(() => api.submitScore(PAYLOAD), /无法连接后端服务/);
});

test('api：成就与商店接口带鉴权，兑换跳过 mock 校验', async () => {
  const { calls } = installStubs(async (url) => {
    if (url.endsWith('/api/shop/unlock')) return jsonResponse(400, { type: 'error', message: '星星不足：兑换 Ship 03 需要 3 ★，当前可用 0 ★' });
    return jsonResponse(200, { totalStars: 9, balanceStars: 0, modes: [], skins: [] });
  });
  api.setToken('tok-9');
  await api.getAchievements();
  await api.getShop();
  await assert.rejects(() => api.unlockSkin('ship03'), /星星不足/);
  assert.deepEqual(calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`), [
    'GET /api/achievements',
    'GET /api/shop',
    'POST /api/shop/unlock',
  ]);
  assert.equal(calls[2].init.headers.Authorization, 'Bearer tok-9');
  assert.deepEqual(JSON.parse(calls[2].init.body), { skinId: 'ship03' });
});

test('单人成绩提交不再依赖手机/WebSocket 网关，改走登录态 REST', () => {
  const main = read('src', 'main.js');
  assert.match(main, /api\.submitScore\(payload\)/);
  assert.match(main, /api\.getToken\(\)/);
  assert.doesNotMatch(main, /if \(!this\.net\?\.connected\)/, '不得再以网关未连接为由拒绝登记成绩');
  assert.doesNotMatch(main, /return \{ ok: false, error: '网关未连接，成绩未上传' \}/);
  assert.match(main, /api\.getAchievements\(\)/, '大厅拉取三场星级与阈值');
  assert.match(main, /api\.getShop\(\)/, '大厅拉取皮肤商店状态');
  assert.match(main, /api\.unlockSkin\(id\)/, '兑换走 POST /api/shop/unlock');
  assert.match(main, /_applyStarProgress\(rankInfo\)/, '成绩入库后同步本场星级与余额');
  assert.match(main, /_syncOwnedShip\(shop\)/, '未拥有的本地座驾回退为免费 Feisar');
  const apiJs = read('src', 'net', 'api.js');
  assert.match(apiJs, /export async function submitScore/);
  assert.match(apiJs, /request\('\/api\/scores', \{ method: 'POST', body: payload, auth: true, mock: false \}\)/);
  assert.match(apiJs, /request\('\/api\/achievements', \{ auth: true, mock: false \}\)/);
  assert.match(apiJs, /request\('\/api\/shop', \{ auth: true, mock: false \}\)/);
  assert.match(apiJs, /request\('\/api\/shop\/unlock', \{ method: 'POST', body: \{ skinId \}, auth: true, mock: false \}\)/);
});

test('UI：大厅展示星级阈值/星星钱包，选船坞展示价格与兑换按钮，结算页展示本场星级', () => {
  const ui = read('src', 'ui', 'ui.js');
  assert.match(ui, /class="mode-ach"/);
  assert.match(ui, /3★ ≤ \$\{formatTime\(ach\.threeStarMs\)\}/);
  assert.match(ui, /id="starWallet"/);
  assert.match(ui, /data-unlock-ship="\$\{active\.id\}"/);
  assert.match(ui, /class="ship-pick is-price">★ \$\{price\} 兑换/);
  assert.match(ui, /星星不足（还差 \$\{price - have\} ★）/);
  assert.match(ui, /updateShopDock\(shop, selectId\)/);
  assert.match(ui, /updateStarWallet\(progress\)/);
  assert.match(ui, /id="result-stars"/);
  assert.match(ui, /本场成就 <b>\$\{n\} \/ 3<\/b> 星/);
  // 未解锁皮肤不可被选中装备：只在 owned 时才回调 onSelectShip
  assert.match(ui, /if \(locked\) \{[\s\S]*?return;\s*\}\s*if \(typeof onSelectShip === 'function'\) onSelectShip\(nextId\);/);
});

test('配色/入口：免费皮肤目录顺序与后端定价基准一致（feisar 免费，其余 4 艘 1/2/2/3）', () => {
  // 与 backend AchievementService.SKINS 保持同一顺序：feisar, overtone, xstarfighter, fighter, ship03
  const catalog = read('src', 'ship-catalog.js');
  const ids = [...catalog.matchAll(/^\s*id: '([a-z0-9]+)',/gm)].map((m) => m[1]);
  assert.deepEqual(ids, ['feisar', 'overtone', 'xstarfighter', 'fighter', 'ship03']);
  const svc = fs.readFileSync(path.join(ROOT, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'game', 'AchievementService.java'), 'utf8');
  const defs = [...svc.matchAll(/map\.put\("([a-z0-9]+)", new SkinDef\("[a-z0-9]+", "[^"]+", (\d+)\)\)/g)]
    .map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(defs, [['feisar', 0], ['overtone', 1], ['xstarfighter', 2], ['fighter', 2], ['ship03', 3]]);
  assert.equal(defs.reduce((a, b) => a + b[1], 0), 8, '收费皮肤总价 8 = 每图总产出 9 的 8/9');
  // 三个赛制都在 config.js 中声明，与后端 STAR_RULES / MODES 的键一致
  assert.deepEqual(Object.keys(CONFIG.modes), ['sprint', 'circuit', 'grandprix']);
  for (const key of Object.keys(CONFIG.modes)) {
    assert.match(svc, new RegExp(`map\\.put\\("${key}", new StarRule\\(`), `后端须为 ${key} 配置 1/2/3 星阈值`);
  }
});
