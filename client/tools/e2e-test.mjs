// 端到端集成测试：注册 → 配对 → PC 玩家 WS + 手机手柄 WS 双端连接 → 输入转发 → 成绩提交 → 排行榜。
// 用法：先启动后端（h2,dev profile：REST API 8080 + Netty 网关明文 WS 9443），然后：
//   node tools/e2e-test.mjs [--api http://127.0.0.1:8080] [--ws ws://127.0.0.1:9443]
// 说明：模拟真实双端协议流；浏览器 3D 画面部分由 smoke-test 与构建覆盖，本脚本验证服务链路。
import WebSocket from 'ws'; // 使用 ws 包客户端（Node 原生 WebSocket 无 .on API）

const args = process.argv.slice(2);
const apiBase = (() => {
  const i = args.indexOf('--api');
  return i >= 0 ? args[i + 1] : 'http://127.0.0.1:8080';
})();
const wsBase = (() => {
  const i = args.indexOf('--ws');
  return i >= 0 ? args[i + 1] : 'ws://127.0.0.1:9443';
})();

let passed = 0, failed = 0;
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  [ok] ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  [FAIL] ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(apiBase + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, data, text };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    ws.on('message', (raw) => queue.push(JSON.parse(raw.toString())));
    ws.on('open', () => resolve({
      ws, queue,
      nextMsg: async (timeoutMs = 5000) => {
        const t0 = Date.now();
        while (queue.length === 0 && Date.now() - t0 < timeoutMs) await sleep(30);
        if (queue.length === 0) throw new Error('等待消息超时');
        return queue.shift();
      },
    }));
    ws.on('error', reject);
  });
}

console.log(`\n=== 端到端集成测试（API: ${apiBase} · WS: ${wsBase}）===\n`);

// ---------- 1. 注册 ----------
{
  const username = 'e2e_' + Date.now().toString(36);
  const r = await api('/api/auth/register', { method: 'POST', body: { username, password: 'test123456' } });
  ok('注册接口 200', r.status === 200, `status=${r.status}`);
  ok('返回 JWT token', typeof r.data?.token === 'string' && r.data.token.length > 20);
  ok('返回用户信息', r.data?.user?.username === username, JSON.stringify(r.data?.user));
  globalThis.TOKEN = r.data.token;
  globalThis.USER = r.data.user;
}

// ---------- 2. 登录（同一账号） ----------
{
  const r = await api('/api/auth/login', { method: 'POST', body: { username: globalThis.USER.username, password: 'test123456' } });
  ok('登录接口 200', r.status === 200, `status=${r.status}`);
  ok('登录返回 token', typeof r.data?.token === 'string');
  globalThis.TOKEN = r.data.token;
}

// ---------- 3. 申请配对码 ----------
{
  const r = await api('/api/pair', { method: 'POST', token: globalThis.TOKEN });
  ok('配对接口 200', r.status === 200, `status=${r.status}`);
  ok('配对码为 4 位数字', /^\d{4}$/.test(r.data?.code || ''), `code=${r.data?.code}`);
  ok('controllerUrl 是页面地址（/controller?code=）', String(r.data?.controllerUrl || '').includes('/controller?code='), r.data?.controllerUrl);
  ok('controllerUrl 不含 WebSocket 网关路径', !String(r.data?.controllerUrl || '').includes('/ws?'), '修复后的格式');
  globalThis.CODE = r.data.code;
}

// ---------- 4. 双端 WebSocket 连接（role 错误场景先测） ----------
{
  // 无效配对码应被拒绝
  const badWs = new WebSocket(`${wsBase}/ws?role=player&token=${globalThis.TOKEN}&code=0000`);
  let badErr = null, badMsg = null;
  badWs.on('message', (raw) => { badMsg = JSON.parse(raw.toString()); });
  badWs.on('error', () => {});
  await new Promise((r) => setTimeout(r, 600));
  const rejected = badMsg !== null && badMsg.type === 'error';
  ok('无效配对码被服务端拒绝', rejected, badMsg ? JSON.stringify(badMsg) : '未收到错误消息（可能直接断开）');
  try { badWs.close(); } catch {}
}

// ---------- 5. 正确配对：.player 与 controller 双端就绪 ----------
const player = await connectWs(`${wsBase}/ws?role=player&token=${globalThis.TOKEN}&code=${globalThis.CODE}`);
const ctrl = await connectWs(`${wsBase}/ws?role=controller&code=${globalThis.CODE}`);
{
  const pMsg = await player.nextMsg();
  const cMsg = await ctrl.nextMsg();
  ok('玩家端收到 paired', pMsg.type === 'paired' && pMsg.ok === true, JSON.stringify(pMsg));
  ok('手柄端收到 paired', cMsg.type === 'paired' && cMsg.ok === true, JSON.stringify(cMsg));
}

// ---------- 6. 心跳 ping/pong ----------
{
  const t = Date.now();
  player.ws.send(JSON.stringify({ type: 'ping', t }));
  const pong = await player.nextMsg();
  ok('玩家 ping → pong（回显时间戳）', pong.type === 'pong' && pong.t === t, `rtt≈${Date.now() - t}ms`);
}

// ---------- 7. 手机输入转发（30Hz 模拟 10 帧） ----------
{
  let forwarded = 0;
  const inputListener = (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === 'input' && msg.seq === 42) forwarded++;
  };
  player.ws.on('message', inputListener);
  for (let i = 0; i < 10; i++) {
    ctrl.ws.send(JSON.stringify({ type: 'input', seq: 42, steer: -0.35, tuck: 0.5, brake: 0, jump: false, pause: false }));
  }
  await sleep(600);
  player.ws.off('message', inputListener);
  ok('手机输入转发到 PC 玩家端 ×10', forwarded === 10, `实际转发 ${forwarded} 帧`);
}

// ---------- 8. 事件转发（restart） ----------
{
  let gotRestart = false;
  const evListener = (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === 'event' && msg.event === 'restart') gotRestart = true;
  };
  player.ws.on('message', evListener);
  ctrl.ws.send(JSON.stringify({ type: 'event', event: 'restart' }));
  await sleep(400);
  player.ws.off('message', evListener);
  ok('手柄 restart 事件转发到玩家端', gotRestart);
}

// ---------- 9. 非法消息不崩网关 ----------
{
  ctrl.ws.send('not-a-json');
  ctrl.ws.send(JSON.stringify({ type: 'unknown_type' }));
  await sleep(300);
  ok('非法消息后连接仍存活', ctrl.ws.readyState === WebSocket.OPEN && player.ws.readyState === WebSocket.OPEN);
}

// ---------- 10. 成绩提交 → score_ack ----------
{
  // 转发积压的 input 消息会滞留在队列里，先清空再提交成绩
  player.queue.length = 0;
  const scoreMsg = { type: 'score', mode: 'endless', score: 1234, timeMs: 60000, distanceM: 1100, coins: 13 };
  player.ws.send(JSON.stringify(scoreMsg));
  const ack = await player.nextMsg(8000);
  ok('成绩提交返回 score_ack', ack.type === 'score_ack', JSON.stringify(ack));
  ok('ack 含 recordId/best/rank', Number.isFinite(ack.recordId) && Number.isFinite(ack.best) && Number.isFinite(ack.rank));
  globalThis.ACK = ack;
}

// ---------- 11. 排行榜已更新 ----------
{
  const r = await api(`/api/leaderboard?mode=endless&limit=10`);
  const entries = r.data || [];
  ok('排行榜接口 200', r.status === 200, `status=${r.status}`);
  ok('刚提交的成绩出现在排行榜', entries.some((e) => e.score === 1234), entries[0] ? JSON.stringify(entries[0]) : '空榜');
}

// ---------- 12. 个人最佳 ----------
{
  const r = await api('/api/best?mode=endless', { token: globalThis.TOKEN });
  ok('个人最佳接口 200', r.status === 200, `status=${r.status}`);
  ok('个人最佳 = 刚提交成绩', r.data?.best === 1234, `best=${r.data?.best}`);
}

// ---------- 汇总 ----------
player.ws.close();
ctrl.ws.close();
console.log(`\n=== 结果：${passed} 通过 / ${failed} 失败 ===`);
process.exit(failed > 0 ? 1 : 0);
