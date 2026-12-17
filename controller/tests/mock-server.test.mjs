// mock 网关集成测试：真实 TCP + RFC6455 帧 + Node 22 原生 WebSocket 客户端
// 在 controller 目录执行 `node --test tests/mock-server.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../tools/mock-ws-server.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];
    const closeWaiters = [];
    let cursor = 0;
    let closeInfo = null;
    let opened = false;

    function flush() {
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i];
        let hit = -1;
        for (let k = cursor; k < messages.length; k++) {
          if (w.pred(messages[k])) { hit = k; break; }
        }
        if (hit >= 0) {
          cursor = hit + 1;
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          i--;
          w.resolve(messages[hit]);
        }
      }
    }

    ws.addEventListener('open', () => { opened = true; resolve(client); });
    ws.addEventListener('error', () => { if (!opened) reject(new Error('WS 连接失败: ' + url)); });
    ws.addEventListener('message', (ev) => {
      let data;
      try { data = JSON.parse(ev.data); } catch (e) { data = ev.data; }
      messages.push(data);
      flush();
    });
    ws.addEventListener('close', (ev) => {
      closeInfo = { code: ev.code, reason: ev.reason };
      closeWaiters.splice(0).forEach((fn) => fn(closeInfo));
      flush();
    });

    const client = {
      ws,
      messages,
      get closeInfo() { return closeInfo; },
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      waitFor(pred, timeoutMs = 2500, label = '') {
        return new Promise((res, rej) => {
          for (let k = cursor; k < messages.length; k++) {
            if (pred(messages[k])) { cursor = k + 1; res(messages[k]); return; }
          }
          const w = { pred, resolve: res, timer: null };
          w.timer = setTimeout(() => {
            const idx = waiters.indexOf(w);
            if (idx >= 0) waiters.splice(idx, 1);
            rej(new Error('等待消息超时 ' + (label || pred.toString()) + '，已收到: ' + JSON.stringify(messages.slice(-4))));
          }, timeoutMs);
          waiters.push(w);
        });
      },
      waitClose(timeoutMs = 2500) {
        if (closeInfo) return Promise.resolve(closeInfo);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('等待关闭超时')), timeoutMs);
          closeWaiters.push((info) => { clearTimeout(timer); res(info); });
        });
      },
      close() { try { ws.close(); } catch (e) { /* ignore */ } }
    };
  });
}

async function startServer(t, extra) {
  const mock = createMockServer(Object.assign({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234', '5678'] }, extra || {}));
  const base = await mock.listen();
  t.after(() => mock.close());
  return { mock, base };
}

const wsUrl = (base, code, role = 'controller') => `${base.wsUrl}?role=${role}&code=${code}`;

/* ------------------------------ HTTP ------------------------------ */

test('HTTP：静态资源、监控页、统计接口、路径穿越与敏感文件拦截', async (t) => {
  const { base } = await startServer(t);

  const root = await fetch(base.httpUrl + '/', { redirect: 'manual' });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/controller/?ws=same');

  const page = await fetch(base.httpUrl + '/controller/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /雪境冲线/);
  assert.match(html, /\/controller\/js\/app\.js/);

  // 无尾斜杠的 /controller（对应 A 的托管路径 /controller?code=...）
  const page2 = await fetch(base.httpUrl + '/controller');
  assert.equal(page2.status, 200);
  assert.match(await page2.text(), /手机体感手柄/);

  for (const [p, typeRe] of [
    ['/controller/js/core.js', /javascript/],
    ['/controller/js/ws-client.js', /javascript/],
    ['/controller/js/app.js', /javascript/],
    ['/controller/config.js', /javascript/],
    ['/controller/css/controller.css', /text\/css/],
    ['/controller/assets/icon.svg', /image\/svg\+xml/],
    ['/controller/manifest.webmanifest', /manifest\+json/],
    ['/controller/tools/debug.html', /text\/html/],
    ['/controller/tools/debug.js', /javascript/],
    ['/controller/tools/monitor.html', /text\/html/]
  ]) {
    const r = await fetch(base.httpUrl + p);
    assert.equal(r.status, 200, p + ' 应可访问');
    assert.match(r.headers.get('content-type'), typeRe, p + ' 的 Content-Type');
    await r.arrayBuffer();
  }

  const monitor = await fetch(base.httpUrl + '/monitor');
  assert.equal(monitor.status, 200);
  assert.match(await monitor.text(), /mock 网关监控/);

  const statsRes = await fetch(base.httpUrl + '/api/stats');
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.equal(stats.inputs, 0);
  assert.equal(stats.connections, 0);
  assert.equal(stats.openConnections, 0);
  assert.ok(typeof stats.inputRateHz === 'number');

  // 路径穿越 / 目录穿越 / 非白名单文件 / 敏感目录
  for (const p of [
    '/controller/..%2fpackage.json',
    '/controller/..%2f..%2fWindows/win.ini',
    '/controller/tools%2fmock-ws-server.mjs',
    '/controller/tools/mock-ws-server.mjs',
    '/controller/tests/core.test.mjs',
    '/controller/tests%2fcore.test.mjs',
    '/controller/certs/dev-key.pem',
    '/controller/README.md',
    '/controller/',
    '/controller/nope.js',
    '/nope'
  ]) {
    if (p === '/controller/') continue;
    const r = await fetch(base.httpUrl + p);
    assert.equal(r.status, 404, p + ' 应返回 404（实际 ' + r.status + '）');
    await r.arrayBuffer();
  }

  const post = await fetch(base.httpUrl + '/api/stats', { method: 'POST' });
  assert.equal(post.status, 405);
});

/* ------------------------------ 配对与输入 ------------------------------ */

test('配对成功 → 30Hz 输入 2 秒 → 统计校验（频率、间隔、seq 连续、数值钳制）', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  const paired = await c.waitFor((m) => m.type === 'paired');
  assert.deepEqual(paired, { type: 'paired', ok: true, code: '1234' });

  const total = 66;
  const sendStart = Date.now();
  for (let i = 1; i <= total; i++) {
    c.send({ type: 'input', seq: i, steer: i % 2 ? 0.25 : -0.5, tuck: i % 3 === 0 ? 0.6 : 0, brake: 0, jump: i % 10 === 0, pause: i > 30 });
    const due = sendStart + i * 32;
    const wait = due - Date.now();
    if (wait > 0) await sleep(wait);
  }
  await sleep(80);

  const s = mock.snapshot();
  assert.equal(s.inputs, total);
  assert.equal(s.lastSeq, total);
  assert.equal(s.seqGaps, 0);
  assert.equal(s.seqMissing, 0);
  assert.equal(s.seqRegress, 0);
  assert.equal(s.invalidFields, 0);
  assert.equal(s.errors, 0);
  assert.equal(s.pairedSessions, 1);
  assert.equal(s.connections, 1);
  assert.equal(s.openConnections, 1);
  assert.ok(s.inputRateHz >= 20 && s.inputRateHz <= 40, '输入频率应接近 30Hz，实际 ' + s.inputRateHz);
  assert.ok(s.avgIntervalMs >= 20 && s.avgIntervalMs <= 50, '平均间隔应接近 32ms，实际 ' + s.avgIntervalMs);
  assert.equal(s.lastInput.seq, total);
  assert.equal(s.lastInput.steer, -0.5, '偶数 seq 的 steer 为 -0.5');
  assert.equal(s.lastInput.tuck, 0.6);
  assert.equal(s.lastInput.jump, false);
  assert.equal(s.lastInput.pause, true);
  assert.ok(s.bytesIn > 0);

  // 超范围数值被钳制并计入 invalidFields
  c.send({ type: 'input', seq: total + 1, steer: 2.5, tuck: -0.5, brake: 1.7, jump: 1, pause: 0 });
  c.send({ type: 'input', seq: total + 2, steer: 0, tuck: 0, brake: 0, jump: false, pause: false });
  await sleep(60);
  const s2 = mock.snapshot();
  assert.equal(s2.inputs, total + 2);
  assert.equal(s2.lastInput.seq, total + 2);
  assert.equal(s2.invalidFields, 3, 'steer/tuck/brake 三个超范围字段');
  // jump/pause 只接受布尔 true（避免 1 被误判为 true）
  assert.equal(s2.lastSeq, total + 2);

  const viaHttp = await (await fetch(base.httpUrl + '/api/stats')).json();
  assert.equal(viaHttp.inputs, total + 2);
  assert.equal(viaHttp.lastSeq, total + 2);

  c.close();
  await c.waitClose();
  await sleep(80);
  assert.equal(mock.snapshot().openConnections, 0, '客户端断开后在线连接数应归零');
});

test('jump/pause 严格布尔：数字 1 不会被视为 true', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  c.send({ type: 'input', seq: 1, steer: 0, tuck: 0, brake: 0, jump: 1, pause: 0 });
  await sleep(60);
  const s = mock.snapshot();
  assert.equal(s.lastInput.jump, false);
  assert.equal(s.lastInput.pause, false);
  c.close();
});

test('seq 缺口与回退检测：1,2,5,4,5 → 1 次缺口缺 2 条、1 次回退', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  for (const seq of [1, 2, 5, 4, 5]) {
    c.send({ type: 'input', seq, steer: 0, tuck: 0, brake: 0, jump: false, pause: false });
  }
  await sleep(80);
  const s = mock.snapshot();
  assert.equal(s.inputs, 5);
  assert.equal(s.seqGaps, 1);
  assert.equal(s.seqMissing, 2);
  assert.equal(s.seqRegress, 1);
  assert.equal(s.lastSeq, 5);
  c.close();
});

test('心跳：ping → pong 原样回显 t，可配置人为延迟（--pong-delay-ms）', async (t) => {
  const { mock, base } = await startServer(t, { pongDelayMs: 30 });
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  const sentAt = Date.now();
  const started = performance.now();
  c.send({ type: 'ping', t: sentAt });
  const pong = await c.waitFor((m) => m.type === 'pong');
  const elapsed = performance.now() - started;
  assert.equal(pong.t, sentAt, 'pong.t 必须原样返回 ping.t');
  assert.ok(elapsed >= 24, 'pong 应至少延迟约 30ms，实际 ' + elapsed.toFixed(1) + 'ms');
  await sleep(40);
  assert.equal(mock.snapshot().pings, 1);
  assert.equal(mock.snapshot().messagesIn, 1);
  c.close();
});

test('事件：restart 计入统计；未知事件只记录不报错', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  c.send({ type: 'event', event: 'restart' });
  c.send({ type: 'event', event: 'pauseX' });
  await sleep(80);
  const s = mock.snapshot();
  assert.equal(s.events, 2);
  assert.equal(s.restarts, 1);
  assert.equal(s.lastEvent.event, 'pauseX');
  assert.equal(s.errors, 0);
  c.close();
});

/* ------------------------------ 失败与异常 ------------------------------ */

test('配对失败：无效配对码 → paired ok:false + 关闭 4001；过期码/错误角色 → error + 关闭', async (t) => {
  const { mock, base } = await startServer(t, { expiredCodes: ['9999'], codes: ['1234'] });

  const bad = await openClient(wsUrl(base, '0000'));
  const paired = await bad.waitFor((m) => m.type === 'paired');
  assert.deepEqual(paired, { type: 'paired', ok: false, message: '配对码无效或已过期' });
  const badClose = await bad.waitClose();
  assert.equal(badClose.code, 4001);

  const expired = await openClient(wsUrl(base, '9999'));
  const err = await expired.waitFor((m) => m.type === 'error');
  assert.match(err.message, /过期/);
  assert.equal((await expired.waitClose()).code, 4001);

  const role = await openClient(wsUrl(base, '1234', 'viewer'));
  const err2 = await role.waitFor((m) => m.type === 'error');
  assert.match(err2.message, /role/);
  assert.equal((await role.waitClose()).code, 4001);

  const s = mock.snapshot();
  assert.equal(s.rejected, 3);
  assert.equal(s.pairedSessions, 0);
  assert.equal(s.openConnections, 0);
});

test('非法消息：非 JSON / 缺 type / 未知类型 / 非法 input 字段 → error 回复且连接保持', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');

  c.send('not json');
  let m = await c.waitFor((x) => x.type === 'error', 2000, 'bad-json');
  assert.match(m.message, /JSON/);

  c.send({ foo: 1 });
  m = await c.waitFor((x) => x.type === 'error', 2000, 'no-type');
  assert.match(m.message, /缺少 type/);

  c.send({ type: 'what' });
  m = await c.waitFor((x) => x.type === 'error', 2000, 'unknown-type');
  assert.match(m.message, /未知消息类型/);

  c.send({ type: 'input', seq: 'x', steer: 0, tuck: 0, brake: 0 });
  m = await c.waitFor((x) => x.type === 'error', 2000, 'bad-seq');
  assert.match(m.message, /seq/);

  c.send({ type: 'input', seq: 1, steer: 'left', tuck: 0, brake: 0 });
  m = await c.waitFor((x) => x.type === 'error', 2000, 'bad-number');
  assert.match(m.message, /数字/);

  await sleep(50);
  const s = mock.snapshot();
  assert.equal(s.errors, 3);
  assert.equal(s.invalidFields, 2);
  assert.equal(s.inputs, 0);
  assert.equal(mock.snapshot().openConnections, 1, '非法消息不应断开连接');
  c.close();
});

test('超大消息（> 4096 字节）被服务端以 1009 关闭，且不影响后续连接', async (t) => {
  const { mock, base } = await startServer(t);
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  c.send(JSON.stringify({ type: 'input', seq: 1, steer: 0, tuck: 0, brake: 0, pad: 'x'.repeat(5000) }));
  const info = await c.waitClose();
  assert.equal(info.code, 1009);
  await sleep(60);
  assert.equal(mock.snapshot().openConnections, 0);

  const c2 = await openClient(wsUrl(base, '1234'));
  const paired = await c2.waitFor((m) => m.type === 'paired');
  assert.equal(paired.ok, true);
  c2.close();
  await c2.waitClose();
});

test('服务端主动断开一次（dropOnceAfterInputs）→ 客户端重连后 seq 延续无缺口', async (t) => {
  const { mock, base } = await startServer(t, { dropOnceAfterInputs: 5 });
  const c1 = await openClient(wsUrl(base, '1234'));
  await c1.waitFor((m) => m.type === 'paired');
  for (let i = 1; i <= 4; i++) {
    c1.send({ type: 'input', seq: i, steer: 0, tuck: 0, brake: 0 });
  }
  await sleep(60);
  assert.equal(c1.closeInfo, null, '前 4 条输入不应被断开');
  c1.send({ type: 'input', seq: 5, steer: 0, tuck: 0, brake: 0 });
  const info = await c1.waitClose();
  assert.equal(info.code, 1012);
  await sleep(60);
  assert.equal(mock.snapshot().droppedByServer, 1);

  const c2 = await openClient(wsUrl(base, '1234'));
  const paired = await c2.waitFor((m) => m.type === 'paired');
  assert.equal(paired.ok, true);
  for (let i = 6; i <= 8; i++) {
    c2.send({ type: 'input', seq: i, steer: 0.1, tuck: 0, brake: 0 });
  }
  await sleep(80);
  const s = mock.snapshot();
  assert.equal(s.inputs, 8);
  assert.equal(s.lastSeq, 8);
  assert.equal(s.seqGaps, 0, '重连后 seq 延续应无缺口');
  assert.equal(s.pairedSessions, 2);
  assert.equal(s.connections, 2);
  c2.close();
});

test('配对码过期（expireAfterMs）：有效期内可再次配对，过期后返回过期错误', async (t) => {
  const { mock, base } = await startServer(t, { codes: ['1234'], expireAfterMs: 300 });
  const c1 = await openClient(wsUrl(base, '1234'));
  assert.equal((await c1.waitFor((m) => m.type === 'paired')).ok, true);
  c1.close();
  await c1.waitClose();

  const c2 = await openClient(wsUrl(base, '1234'));
  assert.equal((await c2.waitFor((m) => m.type === 'paired')).ok, true, '有效期内第二次配对仍应成功');
  c2.close();
  await c2.waitClose();

  await sleep(380);
  const c3 = await openClient(wsUrl(base, '1234'));
  const err = await c3.waitFor((m) => m.type === 'error');
  assert.match(err.message, /过期/);
  assert.equal((await c3.waitClose()).code, 4001);
  const s = mock.snapshot();
  assert.equal(s.pairedSessions, 2);
  assert.equal(s.rejected, 1);
});

test('多手柄并发：两个不同配对码同时在线，互不影响；dropClients 可强制全部断开', async (t) => {
  const { mock, base } = await startServer(t);
  const a = await openClient(wsUrl(base, '1234'));
  const b = await openClient(wsUrl(base, '5678'));
  assert.equal((await a.waitFor((m) => m.type === 'paired')).code, '1234');
  assert.equal((await b.waitFor((m) => m.type === 'paired')).code, '5678');
  a.send({ type: 'input', seq: 1, steer: 0.2, tuck: 0, brake: 0 });
  a.send({ type: 'input', seq: 2, steer: 0.3, tuck: 0, brake: 0 });
  b.send({ type: 'input', seq: 1, steer: -0.2, tuck: 0.5, brake: 0 });
  await sleep(80);
  let s = mock.snapshot();
  assert.equal(s.openConnections, 2);
  assert.equal(s.pairedSessions, 2);
  assert.equal(s.inputs, 3);

  const dropped = mock.dropClients(1012, 'force');
  assert.equal(dropped, 2);
  assert.equal((await a.waitClose()).code, 1012);
  assert.equal((await b.waitClose()).code, 1012);
  await sleep(60);
  s = mock.snapshot();
  assert.equal(s.openConnections, 0);
});

test('SIGINT 之外的正常关闭：close() 后端口释放、所有客户端收到 1001', async () => {
  const mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234'] });
  const base = await mock.listen();
  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  const closing = c.waitClose();
  await mock.close();
  const info = await closing;
  assert.equal(info.code, 1001);
});

test('演示看板：/demo 页面可访问，/api/demo 按序返回最近输入样本与事件', async (t) => {
  const { mock, base } = await startServer(t);

  const page = await fetch(base.httpUrl + '/demo');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  for (const id of ['dSteerVal', 'dBrakeState', 'dJumpState', 'chart', 'dLog', 'dInputs']) {
    assert.match(html, new RegExp('id="' + id + '"'), '/demo 应包含 #' + id);
  }
  // /demo/ 同样可用
  assert.equal((await fetch(base.httpUrl + '/demo/')).status, 200);

  // 尚无手机输入时：样本为空、默认值正常返回
  const empty = await fetch(base.httpUrl + '/api/demo').then((r) => r.json());
  assert.equal(empty.samples.length, 0);
  assert.equal(empty.inputs, 0);
  assert.equal(empty.lastInput, null);
  assert.equal(empty.demoWindowMs, 15000);

  const c = await openClient(wsUrl(base, '1234'));
  await c.waitFor((m) => m.type === 'paired');
  c.send({ type: 'input', seq: 1, steer: -0.6, tuck: 0, brake: 0, jump: false, pause: false });
  c.send({ type: 'input', seq: 2, steer: 0.25, tuck: 1, brake: 0, jump: true, pause: false });
  c.send({ type: 'input', seq: 3, steer: 0.25, tuck: 0, brake: 1, jump: false, pause: true });
  c.send({ type: 'event', event: 'restart' });
  await sleep(80);

  const d = await fetch(base.httpUrl + '/api/demo').then((r) => r.json());
  assert.equal(d.inputs, 3);
  assert.equal(d.openConnections, 1);
  assert.equal(d.samples.length, 3);
  assert.deepEqual(d.samples.map((s) => s.seq), [1, 2, 3]);
  assert.deepEqual(
    d.samples.map((s) => [s.steer, s.tuck, s.brake, s.jump, s.pause]),
    [[-0.6, 0, 0, false, false], [0.25, 1, 0, true, false], [0.25, 0, 1, false, true]]
  );
  assert.ok(d.samples.every((s) => typeof s.at === 'number' && s.at > 0), '每条样本应带服务端时间戳 at');
  assert.equal(d.events.length, 1);
  assert.equal(d.events[0].event, 'restart');
  assert.deepEqual(Object.keys(d.lastInput).sort(), ['at', 'brake', 'jump', 'pause', 'seq', 'steer', 'tuck', 'type']);
  assert.equal(d.lastInput.brake, 1);
  assert.equal(d.lastInput.jump, false);
  // 通道里非法的布尔值不会被当作 true（沿用严格布尔校验）
  c.send({ type: 'input', seq: 4, steer: 0, tuck: 0, brake: 0, jump: 1, pause: 0 });
  await sleep(60);
  const d2 = await fetch(base.httpUrl + '/api/demo').then((r) => r.json());
  assert.equal(d2.samples.length, 4);
  assert.equal(d2.samples[3].jump, false);
  assert.equal(d2.samples[3].pause, false);

  // /api/stats 保持精简，不返回演示缓冲
  const st = await mock.snapshot();
  assert.equal(st.samples, undefined);
  assert.equal(st._demo, undefined);
  c.close();
  await c.waitClose();
});
