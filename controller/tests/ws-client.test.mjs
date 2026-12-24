// 连接管理单元测试（注入 FakeWebSocket 与虚拟时钟，确定性验证配对/心跳/重连/看门狗）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../js/core.js');
const { ControllerConnection } = require('../js/ws-client.js');

/* ------------------------------ 测试替身 ------------------------------ */

class FakeClock {
  constructor() {
    this.t = 0;
    this.timers = new Map();
    this._seq = 1;
  }
  setTimeout(fn, ms) {
    const id = this._seq++;
    this.timers.set(id, { fn, at: this.t + Math.max(0, Number(ms) || 0), interval: null });
    return id;
  }
  clearTimeout(id) { this.timers.delete(id); }
  setInterval(fn, ms) {
    const id = this._seq++;
    const p = Math.max(1, Number(ms) || 1);
    this.timers.set(id, { fn, at: this.t + p, interval: p });
    return id;
  }
  clearInterval(id) { this.timers.delete(id); }
  now() { return this.t; }
  advance(ms) {
    const target = this.t + ms;
    let guard = 0;
    for (;;) {
      let pick = null;
      for (const [id, tm] of this.timers) {
        if (tm.at <= target && (!pick || tm.at < pick.tm.at || (tm.at === pick.tm.at && id < pick.id))) {
          pick = { id, tm };
        }
      }
      if (!pick) break;
      if (++guard > 200000) throw new Error('timer storm');
      this.t = pick.tm.at;
      if (pick.tm.interval != null) {
        pick.tm.at = this.t + pick.tm.interval;
      } else {
        this.timers.delete(pick.id);
      }
      pick.tm.fn();
    }
    this.t = target;
  }
}

class FakeWS {
  static instances = [];
  static reset() { FakeWS.instances = []; }
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closeCalls = [];
    this.autoOnclose = true;
    FakeWS.instances.push(this);
  }
  send(data) {
    if (this.readyState !== 1) throw new Error('send on non-open socket');
    this.sent.push(data);
  }
  close(code, reason) {
    this.closeCalls.push({ code, reason });
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.autoOnclose && typeof this.onclose === 'function') {
      this.onclose({ code: code || 1000, reason: reason || '', wasClean: true });
    }
  }
  /* helpers */
  open() {
    this.readyState = 1;
    if (typeof this.onopen === 'function') this.onopen({});
  }
  receive(obj) {
    const data = typeof obj === 'string' ? obj : JSON.stringify(obj);
    if (typeof this.onmessage === 'function') this.onmessage({ data });
  }
  serverClose(code = 1006) {
    this.readyState = 3;
    if (typeof this.onclose === 'function') this.onclose({ code, reason: '', wasClean: false });
  }
  get lastSent() {
    return this.sent.length ? JSON.parse(this.sent[this.sent.length - 1]) : null;
  }
}

function setup(overrides = {}) {
  FakeWS.reset();
  const clock = new FakeClock();
  const events = [];
  const messages = [];
  const latencies = [];
  const logs = [];
  const conn = new ControllerConnection(Object.assign({
    url: 'wss://test.local:9443/ws?role=controller&code=1234',
    WebSocketImpl: FakeWS,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    now: () => clock.now(),
    onState: (s, d) => events.push({ s, d }),
    onMessage: (m) => messages.push(m),
    onLatency: (rtt, snap) => latencies.push({ rtt, snap }),
    log: (t) => logs.push(t)
  }, overrides));
  const last = () => FakeWS.instances[FakeWS.instances.length - 1];
  const pair = () => {
    const ws = last();
    ws.open();
    ws.receive({ type: 'paired', ok: true, code: '1234' });
    return ws;
  };
  return { clock, conn, events, messages, latencies, logs, last, pair };
}

/* ------------------------------ 测试 ------------------------------ */

test('连接 → 配对成功 → 心跳 ping/pong → 延迟统计', () => {
  const env = setup();
  const { clock, conn, events, messages, latencies } = env;

  conn.start();
  assert.equal(FakeWS.instances.length, 1);
  assert.equal(conn.state, 'connecting');
  assert.equal(conn.isPaired(), false);

  const ws = env.last();
  ws.open();
  assert.equal(conn.state, 'pairing');

  clock.advance(100);
  ws.receive({ type: 'paired', ok: true, code: '1234' });
  assert.equal(conn.state, 'paired');
  assert.equal(conn.isPaired(), true);
  assert.equal(messages.filter((m) => m.type === 'paired').length, 1);
  // 配对成功后立即发一次 ping，尽快得到首个 RTT 显示
  assert.equal(ws.sent.length, 1);
  assert.deepEqual(JSON.parse(ws.sent[0]), { type: 'ping', t: 100 });

  clock.advance(23); // t = 123
  ws.receive({ type: 'pong', t: 100 });
  assert.equal(latencies.length, 1);
  assert.equal(latencies[0].rtt, 23);
  assert.equal(latencies[0].snap.quality, 'good');
  assert.equal(messages.some((m) => m.type === 'pong'), false, 'pong 不转发给业务回调');

  clock.advance(4977); // t = 5100，触发周期心跳
  assert.equal(ws.sent.length, 2);
  assert.deepEqual(JSON.parse(ws.sent[1]), { type: 'ping', t: 5100 });

  // 连续 60 秒正常心跳保持在线
  for (let i = 0; i < 12; i++) {
    clock.advance(5000);
    const ping = ws.lastSent;
    assert.equal(ping.type, 'ping');
    ws.receive({ type: 'pong', t: ping.t });
  }
  assert.equal(conn.state, 'paired');
  assert.equal(conn.getStats().pings, 14, '首包 1 次 + 周期 13 次');
  assert.equal(conn.getStats().pongs, 13);
  assert.ok(events.some((e) => e.s === 'paired'));
  assert.ok(events.some((e) => e.s === 'pairing'));
});

test('重复调用 start 不会产生重复连接', () => {
  const env = setup();
  env.conn.start();
  env.conn.start();
  env.conn.start();
  assert.equal(FakeWS.instances.length, 1);
  env.pair();
  env.conn.start();
  assert.equal(FakeWS.instances.length, 1);
  env.conn.resume(); // 已正常配对时 resume 不应做任何事
  assert.equal(FakeWS.instances.length, 1);
  assert.equal(env.conn.state, 'paired');
});

test('配对超时：5 秒内无 paired 则断开并以 1 秒退避重连', () => {
  const env = setup();
  const { clock, conn, events } = env;
  conn.start();
  const ws = env.last();
  ws.open();
  clock.advance(4999);
  assert.equal(conn.state, 'pairing');
  clock.advance(1); // t = 5000 → 配对超时
  assert.equal(ws.closeCalls.length, 1);
  assert.equal(ws.closeCalls[0].code, 4000);
  assert.equal(conn.state, 'reconnecting');
  const rec = events.filter((e) => e.s === 'reconnecting').pop();
  assert.equal(rec.d.delayMs, 1000);
  assert.equal(rec.d.attempt, 1);
  assert.equal(FakeWS.instances.length, 1, '退避期间不应立刻新建连接');

  clock.advance(999);
  assert.equal(FakeWS.instances.length, 1);
  clock.advance(1); // t = 6000 → 重连
  assert.equal(FakeWS.instances.length, 2);
  assert.equal(conn.state, 'connecting');
  const ws2 = env.last();
  ws2.open();
  ws2.receive({ type: 'paired', ok: true, code: '1234' });
  assert.equal(conn.state, 'paired');
  assert.equal(conn.getStats().connects, 2);
  assert.equal(conn.getStats().reconnects, 1);

  // 成功配对后退避已复位：再次断开等待时间回到 1 秒
  ws2.serverClose(1006);
  const rec2 = events.filter((e) => e.s === 'reconnecting').pop();
  assert.equal(rec2.d.delayMs, 1000);
  assert.equal(rec2.d.code, 1006);
  assert.equal(conn.isPaired(), false);
});

test('连续失败时退避序列为 1s,2s,4s,5s,5s 并封顶', () => {
  const env = setup();
  const { clock, conn, events } = env;
  conn.start();
  const delays = [];
  for (let i = 1; i <= 5; i++) {
    env.last().open();
    env.last().serverClose(1006);
    const rec = events.filter((e) => e.s === 'reconnecting').pop();
    delays.push(rec.d.delayMs);
    clock.advance(rec.d.delayMs);
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 5000, 5000]);
  assert.equal(FakeWS.instances.length, 6);
  // 第 6 次成功配对 → 复位
  env.pair();
  assert.equal(conn.state, 'paired');
  assert.equal(conn.backoff.attempt, 0);
});

test('paired ok:false：进入 rejected 终态，不自动重连；retry() 后可重新配对', () => {
  const env = setup();
  const { clock, conn, events } = env;
  conn.start();
  const ws = env.last();
  ws.open();
  ws.receive({ type: 'paired', ok: false, message: '配对码已过期' });
  assert.equal(conn.state, 'rejected');
  const rej = events.filter((e) => e.s === 'rejected').pop();
  assert.equal(rej.d.message, '配对码已过期');
  assert.equal(conn.send({ type: 'input', seq: 1 }), false);
  clock.advance(120000);
  assert.equal(FakeWS.instances.length, 1, 'rejected 后不应自动重连');

  conn.retry();
  assert.equal(FakeWS.instances.length, 2);
  assert.equal(conn.state, 'connecting');
  env.pair();
  assert.equal(conn.state, 'paired');
});

test('配对阶段收到 error：终端错误并展示 message；缺省 message 有兜底文案', () => {
  const env = setup();
  env.conn.start();
  const ws = env.last();
  ws.open();
  ws.receive({ type: 'error', message: '配对码无效' });
  assert.equal(env.conn.state, 'rejected');
  assert.equal(env.events.filter((e) => e.s === 'rejected').pop().d.message, '配对码无效');
  assert.equal(env.messages.some((m) => m.type === 'error'), true);
  env.clock.advance(60000);
  assert.equal(FakeWS.instances.length, 1);

  // paired ok:false 且无 message → 使用兜底文案（独立场景）
  const env2 = setup();
  env2.conn.start();
  env2.last().open();
  env2.last().receive({ type: 'paired', ok: false });
  assert.equal(env2.conn.state, 'rejected');
  assert.equal(env2.events.filter((e) => e.s === 'rejected').pop().d.message, '配对失败：配对码无效或已过期');
});

test('配对成功后的 error 不改变连接状态，仅转发给业务回调', () => {
  const env = setup();
  env.conn.start();
  const ws = env.pair();
  env.messages.length = 0;
  ws.receive({ type: 'error', message: '未知消息类型：foo' });
  assert.equal(env.conn.state, 'paired');
  assert.equal(env.messages.length, 1);
  assert.equal(env.messages[0].message, '未知消息类型：foo');
  env.clock.advance(1000);
  assert.equal(FakeWS.instances.length, 1);
});

test('看门狗：配对后 20 秒无任何服务端消息判定离线并重连', () => {
  const env = setup();
  const { clock, conn, events } = env;
  conn.start();
  const ws = env.pair(); // t = 0 配对，lastRx = 0
  clock.advance(20999);
  assert.equal(conn.state, 'paired', '未超过 20 秒阈值仍应在线');
  assert.equal(ws.closeCalls.length, 0);
  assert.equal(ws.sent.length, 5, '期间应已发出 5 次 ping（配对时 1 次 + 5/10/15/20 秒 4 次）');

  clock.advance(1); // t = 21000，看门狗判定 now-lastRx > 20000
  assert.equal(ws.closeCalls.length, 1);
  assert.equal(ws.closeCalls[0].code, 4003);
  assert.equal(conn.getStats().droppedByWatchdog, 1);
  assert.equal(conn.state, 'reconnecting');
  const rec = events.filter((e) => e.s === 'reconnecting').pop();
  assert.equal(rec.d.delayMs, 1000);

  clock.advance(1000);
  assert.equal(FakeWS.instances.length, 2);
  env.pair();
  assert.equal(conn.state, 'paired');
});

test('看门狗：只要持续收到 pong 就保持在线', () => {
  const env = setup();
  const { clock, conn } = env;
  conn.start();
  const ws = env.pair();
  for (let i = 0; i < 24; i++) { // 120 秒
    clock.advance(5000);
    const ping = ws.lastSent;
    ws.receive({ type: 'pong', t: ping.t });
  }
  assert.equal(conn.state, 'paired');
  assert.equal(ws.closeCalls.length, 0);
  assert.equal(conn.getStats().droppedByWatchdog, 0);
  assert.equal(conn.getStats().pings, 25, '配对时 1 次 + 24 次周期心跳');
});

test('服务端主动断开（1012）后自动重连并继续使用同一地址', () => {
  const env = setup();
  const { clock, conn } = env;
  conn.start();
  const url0 = env.last().url;
  const ws = env.pair();
  ws.serverClose(1012);
  assert.equal(conn.state, 'reconnecting');
  clock.advance(1000);
  assert.equal(FakeWS.instances.length, 2);
  assert.equal(env.last().url, url0, '重连必须使用同一 WS 地址（含 code）');
  env.pair();
  assert.equal(conn.state, 'paired');
  assert.equal(conn.getStats().connects, 2);
});

test('resume：重连等待期间可提前重连，且多次调用不会重复连接', () => {
  const env = setup();
  const { clock, conn, events } = env;
  conn.start();
  const ws = env.pair();
  ws.serverClose(1006);
  const rec = events.filter((e) => e.s === 'reconnecting').pop();
  assert.equal(rec.d.delayMs, 1000);
  clock.advance(500);
  assert.equal(FakeWS.instances.length, 1);

  conn.resume();
  conn.resume();
  conn.resume();
  const rec2 = events.filter((e) => e.s === 'reconnecting').pop();
  assert.equal(rec2.d.accelerated, true);
  assert.equal(rec2.d.delayMs, 100);
  clock.advance(99);
  assert.equal(FakeWS.instances.length, 1);
  clock.advance(1);
  assert.equal(FakeWS.instances.length, 2, 'resume 后 100ms 内应发起重连，且只建立一条连接');
  env.pair();
  assert.equal(conn.state, 'paired');
});

test('resume：已配对但长时间无消息（后台冻结）时主动断开并重连', () => {
  const env = setup({ watchdogMs: 60000 });
  const { clock, conn } = env;
  conn.start();
  const ws = env.pair(); // t=0
  clock.advance(5000); // 配对时 1 次 + t=5000 周期 1 次，均无 pong（模拟后台节流）
  assert.equal(ws.sent.length, 2);
  clock.advance(20000); // t=25000，无消息 > offlineMs，但看门狗周期 60s 尚未触发
  assert.equal(conn.state, 'paired');
  conn.resume();
  assert.equal(ws.closeCalls.length, 1);
  assert.equal(ws.closeCalls[0].code, 4004);
  assert.equal(conn.state, 'reconnecting');
  clock.advance(1000);
  assert.equal(FakeWS.instances.length, 2);
});

test('resume：rejected / stopped 状态下不重连', () => {
  const env = setup();
  env.conn.start();
  env.last().open();
  env.last().receive({ type: 'error', message: 'x' });
  assert.equal(env.conn.state, 'rejected');
  env.conn.resume();
  env.clock.advance(60000);
  assert.equal(FakeWS.instances.length, 1);

  const env2 = setup();
  env2.conn.start();
  env2.conn.stop();
  env2.conn.resume();
  env2.clock.advance(60000);
  assert.equal(FakeWS.instances.length, 1);
});

test('resume：仍处于有效期的配对立即补发 ping 探测，不等待周期心跳', () => {
  const env = setup({ watchdogMs: 60000 });
  const { clock, conn } = env;
  conn.start();
  const ws = env.pair(); // t=0：配对首包 ping
  clock.advance(5000); // t=5000：一次周期心跳
  const before = ws.sent.length;
  conn.resume();
  assert.equal(ws.sent.length, before + 1);
  assert.deepEqual(JSON.parse(ws.sent[ws.sent.length - 1]), { type: 'ping', t: 5000 });
  assert.equal(conn.state, 'paired');
});

test('send：仅配对成功后发送；超长消息拒绝；stop 后不再发送', () => {
  const env = setup();
  const { conn, clock } = env;
  assert.equal(conn.send({ type: 'input', seq: 1 }), false);
  conn.start();
  assert.equal(conn.send({ type: 'input', seq: 1 }), false, '连接中不可发送');
  const ws = env.pair();
  const pingCount = ws.sent.length;
  assert.equal(pingCount, 1, '配对后立即发送一次 ping');
  assert.equal(conn.send({ type: 'input', seq: 1, steer: 0.5 }), true);
  assert.equal(ws.sent.length, pingCount + 1);
  assert.equal(typeof ws.sent[pingCount], 'string');
  assert.deepEqual(JSON.parse(ws.sent[pingCount]), { type: 'input', seq: 1, steer: 0.5 });

  const big = 'x'.repeat(Core.LIMITS.maxMessageBytes + 1);
  assert.equal(conn.send(big), false, '超过 4096 字节应拒绝');
  assert.equal(ws.sent.length, pingCount + 1);
  assert.equal(conn.getStats().msgsOut, pingCount + 1, 'msgsOut = 1 次 ping + 1 条 input');

  conn.stop();
  assert.equal(conn.state, 'stopped');
  assert.equal(conn.isPaired(), false);
  assert.equal(conn.send({ type: 'input', seq: 2 }), false);
  clock.advance(120000);
  assert.equal(FakeWS.instances.length, 1, 'stop 后不得自动重连');
});

test('stop 后再次 start 可以重新连接', () => {
  const env = setup();
  env.conn.start();
  env.pair();
  env.conn.stop();
  env.conn.start();
  assert.equal(FakeWS.instances.length, 2);
  assert.equal(env.conn.state, 'connecting');
  env.pair();
  assert.equal(env.conn.state, 'paired');
});

test('异常服务端消息：非法 JSON / 非对象 / 缺 type / 超长 / 非法 pong 均被忽略且不抛错', () => {
  const env = setup();
  const { conn, latencies, messages } = env;
  conn.start();
  const ws = env.pair();
  messages.length = 0;
  ws.receive('not json');
  ws.receive('{}');
  ws.receive('[]');
  ws.receive('"str"');
  ws.receive('x'.repeat(5000));
  ws.receive({ type: 'pong', t: 'abc' });
  ws.receive({ type: 'pong', t: env.clock.now() + 500 }); // 负 RTT
  ws.receive({ type: 'pong', t: env.clock.now() - 70000 }); // RTT=70000ms 超出合理范围（>60s）忽略
  assert.equal(conn.state, 'paired');
  assert.equal(latencies.length, 0);
  assert.equal(messages.length, 0);
  assert.ok(env.logs.length >= 5);
  // 未知类型转发给业务层，不改变状态
  ws.receive({ type: 'welcome', note: 'hi' });
  assert.equal(conn.state, 'paired');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'welcome');
});

test('WebSocket 构造异常：记录错误并按退避自动重试', () => {
  FakeWS.reset();
  const clock = new FakeClock();
  let failFirst = true;
  class FlakyWS extends FakeWS {
    constructor(url) {
      if (failFirst) { failFirst = false; throw new Error('boom'); }
      super(url);
    }
  }
  const events = [];
  const conn = new ControllerConnection({
    url: 'wss://test.local:9443/ws?role=controller&code=1234',
    WebSocketImpl: FlakyWS,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    now: () => clock.now(),
    onState: (s, d) => events.push({ s, d })
  });
  conn.start();
  assert.equal(conn.state, 'reconnecting');
  assert.equal(events[events.length - 1].d.delayMs, 1000);
  assert.match(conn.getStats().lastError, /boom/);
  clock.advance(1000);
  assert.equal(FakeWS.instances.length, 1, '第二次构造应成功');
  const ws = FakeWS.instances[0];
  ws.open();
  ws.receive({ type: 'paired', ok: true, code: '1234' });
  assert.equal(conn.state, 'paired');
});

test('不注入 WebSocket 实现且环境无 WebSocket 时进入 rejected 并提示', () => {
  const conn = new ControllerConnection({ url: 'wss://x/ws', WebSocketImpl: null });
  // 浏览器 Node22 中全局存在 WebSocket，这里显式传 null 时回退到全局；用沙箱方式验证缺失场景
  const events = [];
  const orig = globalThis.WebSocket;
  try {
    delete globalThis.WebSocket;
    const c2 = new ControllerConnection({ url: 'wss://x/ws', onState: (s, d) => events.push({ s, d }) });
    c2.start();
    assert.equal(c2.state, 'rejected');
    assert.equal(events[events.length - 1].d.message, '当前环境不支持 WebSocket');
    void conn;
  } finally {
    globalThis.WebSocket = orig;
  }
});

test('拥塞保护：输入缓冲积压时丢弃旧姿态帧，心跳/事件不被连带丢弃', () => {
  const env = setup();
  env.conn.start();
  const ws = env.pair();
  const sentBefore = ws.sent.length;
  ws.bufferedAmount = 2048;
  assert.equal(env.conn.send({ type: 'input', seq: 1, steer: 0.8, throttle: 1, brake: 0 }), false);
  assert.equal(ws.sent.length, sentBefore, '积压期间不得继续排队旧输入');
  assert.equal(env.conn.getStats().inputsSkipped, 1);
  assert.equal(env.conn.send({ type: 'ping', t: 99 }), true, '心跳仍应发送以维护连接');
  ws.bufferedAmount = 0;
  assert.equal(env.conn.send({ type: 'input', seq: 2, steer: 0.1, throttle: 1, brake: 0 }), true, '链路排空后立即恢复最新输入');
});
