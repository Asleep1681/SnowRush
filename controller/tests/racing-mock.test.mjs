// 竞速手柄 mock 网关测试：真实 TCP + RFC6455 + Node 原生 WebSocket。
// 运行：node --test tests/racing-mock.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../tools/mock-ws-server.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    let opened = false;
    ws.addEventListener('open', () => { opened = true; resolve(client); });
    ws.addEventListener('error', () => { if (!opened) reject(new Error('WS 连接失败: ' + url)); });
    ws.addEventListener('message', (ev) => {
      let data;
      try { data = JSON.parse(ev.data); } catch (e) { data = ev.data; }
      messages.push(data);
    });
    const client = {
      ws, messages,
      send(obj) { ws.send(JSON.stringify(obj)); },
      async waitFor(pred, timeoutMs = 2500, label = '') {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const idx = messages.findIndex(pred);
          if (idx >= 0) return messages.splice(0, idx + 1).at(-1);
          await sleep(15);
        }
        throw new Error('等待消息超时 ' + (label || pred.toString()) + '，已收到: ' + JSON.stringify(messages.slice(-4)));
      },
      close() { try { ws.close(); } catch (e) { /* ignore */ } }
    };
  });
}

async function startServer(t) {
  const mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234', '5678'] });
  const base = await mock.listen();
  t.after(() => mock.close());
  return base;
}

async function getStats(base) {
  return (await fetch(base.httpUrl + '/api/stats')).json();
}

async function waitStats(base, pred, timeoutMs = 2000, label = '') {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    last = await getStats(base);
    if (pred(last)) return last;
    await sleep(20);
  }
  throw new Error('等待统计超时 ' + label + '，最后值: ' + JSON.stringify(last));
}

async function pairedClient(base, code = '1234') {
  const c = await openClient(`${base.wsUrl}?role=controller&code=${code}`);
  await c.waitFor((m) => m.type === 'paired' && m.ok === true, 2500, 'paired');
  return c;
}

/* ------------------------------ HTTP / 静态页面 ------------------------------ */

test('HTTP：托管 HexRush 竞速手柄页，不再包含滑雪控件', async (t) => {
  const base = await startServer(t);
  const root = await fetch(base.httpUrl + '/', { redirect: 'manual' });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/controller/?ws=same');

  const page = await fetch(base.httpUrl + '/controller/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /HexRush/);
  assert.match(html, /id="btnThrottle"/);
  assert.match(html, /id="btnBrake"/);
  assert.match(html, /id="btnDrift"/);
  assert.match(html, /id="gyroHud"/);
  assert.doesNotMatch(html, /id="joystick"|class="joystick"/, '手机手柄不再包含虚拟摇杆节点');
  assert.doesNotMatch(html, /不用体感，用虚拟摇杆/);
  assert.match(html, /空气制动/);
  assert.doesNotMatch(html, /btnJump|跳跃|雪境冲线/);
  assert.match(html, /\/controller\/js\/app\.js/);

  for (const [p, re] of [
    ['/controller/js/core.js', /javascript/],
    ['/controller/js/ws-client.js', /javascript/],
    ['/controller/js/app.js', /javascript/],
    ['/controller/css/controller.css', /text\/css/],
    ['/controller/assets/icon.svg', /svg/],
  ]) {
    const res = await fetch(base.httpUrl + p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), re, p);
  }
  const stats = await getStats(base);
  assert.equal(stats.inputs, 0);
  assert.equal(stats.openConnections, 0);
});

test('配对：错误角色或错误配对码被拒绝', async (t) => {
  const base = await startServer(t);
  const wrongRole = await openClient(`${base.wsUrl}?role=player&code=1234`);
  const m1 = await wrongRole.waitFor((m) => m.type === 'error');
  assert.match(m1.message, /role/);
  wrongRole.close();
  const wrongCode = await openClient(`${base.wsUrl}?role=controller&code=0000`);
  const m2 = await wrongCode.waitFor((m) => m.type === 'paired' && m.ok === false);
  assert.match(m2.message, /配对码/);
  wrongCode.close();
});

/* ------------------------------ 竞速输入归一化 ------------------------------ */

test('输入：推进/刹车/转向/空气制动/漂移按协议归一化，旧滑雪字段被忽略', async (t) => {
  const base = await startServer(t);
  const c = await pairedClient(base);
  const before = await getStats(base);
  c.send({ type: 'input', seq: 1, steer: 2.5, throttle: -0.5, brake: 1.7, airbrake: -3, drift: 2.8, tuck: 9, jump: true, pause: true });
  const after = await waitStats(base, (s) => s.inputs === before.inputs + 1, 2000, 'first racing input');
  const v = after.lastInput;
  assert.equal(v.type, 'input');
  assert.equal(v.seq, 1);
  assert.equal(v.steer, 1);
  assert.equal(v.throttle, 0);
  assert.equal(v.brake, 1);
  assert.equal(v.airbrake, -1);
  assert.equal(v.drift, 1);
  assert.equal('tuck' in v, false, '旧 tuck 字段不应进入归一化结果');
  assert.equal('jump' in v, false, '旧 jump 字段不应进入归一化结果');
  assert.equal('pause' in v, false, '暂停改为独立事件，不再混入输入帧');
  assert.equal(after.invalidFields - before.invalidFields, 5, '五个数值字段越界各计数一次');
  c.close();
});

test('输入：合法取值的比例与符号保持', async (t) => {
  const base = await startServer(t);
  const c = await pairedClient(base);
  c.send({ type: 'input', seq: 3, steer: -0.35, throttle: 0.8, brake: 0.25, airbrake: 0.6, drift: 1 });
  const s = await waitStats(base, (x) => x.lastInput && x.lastInput.seq === 3);
  assert.deepEqual(
    { steer: s.lastInput.steer, throttle: s.lastInput.throttle, brake: s.lastInput.brake, airbrake: s.lastInput.airbrake, drift: s.lastInput.drift },
    { steer: -0.35, throttle: 0.8, brake: 0.25, airbrake: 0.6, drift: 1 }
  );
  assert.equal(s.lastSeq, 3);
  c.close();
});

test('输入：非数字、非法 seq 被拒绝并计数，不污染 lastInput', async (t) => {
  const base = await startServer(t);
  const c = await pairedClient(base);
  c.send({ type: 'input', seq: 'x', steer: 0, throttle: 0, brake: 0 });
  const e1 = await c.waitFor((m) => m.type === 'error', 2000, 'bad seq');
  assert.match(e1.message, /seq/);
  c.send({ type: 'input', seq: 1, steer: 'left', throttle: 0, brake: 0 });
  const e2 = await c.waitFor((m) => m.type === 'error', 2000, 'bad steer');
  assert.match(e2.message, /必须为数字/);
  c.send({ type: 'input', seq: 2, steer: 0, throttle: 1, brake: 0, airbrake: 'right' });
  const e3 = await c.waitFor((m) => m.type === 'error', 2000, 'bad airbrake');
  assert.match(e3.message, /airbrake/);
  c.send({ type: 'input', seq: 3, steer: 0, throttle: 1, brake: 0, drift: 'yes' });
  const e4 = await c.waitFor((m) => m.type === 'error', 2000, 'bad drift');
  assert.match(e4.message, /drift/);
  const s = await waitStats(base, (x) => x.invalidFields >= 4);
  assert.equal(s.inputs, 0);
  assert.equal(s.lastInput, null);
  c.close();
});

test('输入：可选 airbrake / drift 缺省归零；seq 缺口/回退被统计', async (t) => {
  const base = await startServer(t);
  const c = await pairedClient(base);
  c.send({ type: 'input', seq: 1, steer: 0, throttle: 1, brake: 0 });
  c.send({ type: 'input', seq: 5, steer: 0, throttle: 1, brake: 0 });
  c.send({ type: 'input', seq: 3, steer: 0, throttle: 0, brake: 0 });
  const s = await waitStats(base, (x) => x.inputs === 3);
  assert.equal(s.lastInput.throttle, 0);
  assert.equal(s.lastInput.airbrake, 0);
  assert.equal(s.lastInput.drift, 0);
  assert.equal(s.seqGaps, 1);
  assert.equal(s.seqMissing, 3);
  assert.equal(s.seqRegress, 1);
  c.close();
});

/* ------------------------------ 白名单事件 / 重连 ------------------------------ */

test('事件：toggle-pause / restart 转发，未知滑雪事件被拒绝', async (t) => {
  const base = await startServer(t);
  const c = await pairedClient(base);
  c.send({ type: 'event', event: 'toggle-pause' });
  let s = await waitStats(base, (x) => x.lastEvent && x.lastEvent.event === 'toggle-pause');
  assert.equal(s.restarts, 0);
  c.send({ type: 'event', event: 'restart' });
  s = await waitStats(base, (x) => x.restarts === 1);
  assert.equal(s.lastEvent.event, 'restart');
  const errBefore = s.errors;
  c.send({ type: 'event', event: 'jump' });
  const err = await c.waitFor((m) => m.type === 'error', 2000, 'unknown event');
  assert.match(err.message, /不支持的手柄事件/);
  s = await waitStats(base, (x) => x.errors === errBefore + 1);
  assert.equal(s.restarts, 1);
  c.close();
});

test('重连模拟：按 dropOnceAfterInputs 断开一次，客户端可再次配对', async (t) => {
  const mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234'], dropOnceAfterInputs: 2 });
  const base = await mock.listen();
  t.after(() => mock.close());
  const c = await pairedClient(base);
  let closed = false;
  c.ws.addEventListener('close', () => { closed = true; });
  c.send({ type: 'input', seq: 1, steer: 0, throttle: 1, brake: 0, airbrake: 0 });
  c.send({ type: 'input', seq: 2, steer: 0, throttle: 1, brake: 0, airbrake: 0 });
  for (let i = 0; i < 60 && !closed; i++) await sleep(30);
  assert.equal(closed, true, '应触发一次模拟断开');
  const c2 = await pairedClient(base);
  c2.send({ type: 'input', seq: 1, steer: 0, throttle: 0, brake: 1, airbrake: 0 });
  const s = await waitStats(base, (x) => x.inputs >= 3);
  assert.equal(s.lastInput.brake, 1);
  c2.close();
});
