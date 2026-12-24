import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStore } = require('../offline-store.cjs');
const { startGameServer } = require('../server.cjs');
const { startPairing, detectLanIps, isPrivateIPv4 } = require('../pairing.cjs');
const { WebSocket } = require('ws');

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

function makeGameFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-pair-int-'));
  const gameDir = path.join(root, 'game');
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<!doctype html><title>HexRush</title><div id="app"></div>', 'utf8');
  // 真实手机手柄页面（零构建）直接复制进测试夹具，确保路由、MIME 与安装包一致。
  fs.cpSync(path.join(repoRoot, 'controller'), path.join(gameDir, 'controller'), {
    recursive: true,
    filter: (src) => !/[\\/](tests|tools|certs)([\\/]|$)/.test(src),
  });
  return { root, gameDir };
}

function httpsGet(url, ca) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca, rejectUnauthorized: true, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('https timeout')));
    req.on('error', reject);
  });
}

/** 连接 WS/WSS 并把所有服务端消息排队，供 next(predicate) 按到达顺序取用。 */
function connect(url, options = {}) {
  const ws = new WebSocket(url, options);
  const inbox = [];
  const waiters = [];
  ws.on('error', () => { /* opened/closed 会反映结果 */ });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try { msg = JSON.parse(data.toString('utf8')); } catch (e) { return; }
    const idx = waiters.findIndex((w) => w.pred(msg));
    if (idx >= 0) {
      const w = waiters.splice(idx, 1)[0];
      clearTimeout(w.timer);
      w.resolve(msg);
    } else inbox.push(msg);
  });
  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const closed = new Promise((resolve) => ws.once('close', (code, reason) => resolve({ code, reason: String(reason || '') })));
  const next = (pred = () => true, timeout = 5000) => {
    const idx = inbox.findIndex(pred);
    if (idx >= 0) return Promise.resolve(inbox.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve, reject };
      w.timer = setTimeout(() => {
        const pos = waiters.indexOf(w);
        if (pos >= 0) waiters.splice(pos, 1);
        reject(new Error('等待 WebSocket 消息超时'));
      }, timeout);
      waiters.push(w);
    });
  };
  return { ws, inbox, opened, closed, next };
}

test('局域网手柄服务：二维码引导页 → 安装根证书 → HTTPS 手柄页 → WSS 输入/遥测/事件全链路', async () => {
  const fx = makeGameFixture();
  const store = createStore({ file: path.join(fx.root, 'profile.json') });
  const reg = store.register('desk_racer', 'secret1');
  let pairing = null;
  let srv = null;
  let pc = null;
  let phone = null;
  try {
    pairing = await startPairing({
      gameDir: fx.gameDir, store, dataDir: path.join(fx.root, 'pairing'), appVersion: 'test',
      httpsPort: 0, setupPort: 0, bindHost: '127.0.0.1', lanIps: ['127.0.0.1'], hostname: 'test-host', sweepMs: 0,
    });
    srv = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: 'test', pairing });
    assert.ok(pairing.httpsPort > 0 && pairing.setupPort > 0);

    // 未登录不能申请配对码；带 token 才能拿到真实码与手机引导地址
    const noAuth = await fetch(`${srv.url}/api/pair`, { method: 'POST' });
    assert.equal(noAuth.status, 401);
    const pairRes = await fetch(`${srv.url}/api/pair`, { method: 'POST', headers: { Authorization: `Bearer ${reg.token}` } });
    assert.equal(pairRes.status, 200);
    const pair = await pairRes.json();
    assert.match(pair.code, /^\d{4}$/);
    assert.ok(Number(pair.code) >= 5000 && Number(pair.code) <= 9999);
    assert.ok(pair.expiresAt > Date.now());
    const bootstrap = new URL(pair.controllerUrl);
    assert.equal(bootstrap.protocol, 'http:');
    assert.equal(bootstrap.hostname, '127.0.0.1');
    assert.equal(bootstrap.port, String(pairing.setupPort));
    assert.equal(bootstrap.pathname, '/controller/setup');
    const hash = new URLSearchParams(bootstrap.hash.replace(/^#/, ''));
    assert.equal(hash.get('code'), pair.code);
    assert.equal(hash.get('port'), String(pairing.httpsPort));
    assert.equal(hash.get('ws'), `wss://127.0.0.1:${pairing.httpsPort}/ws`);
    assert.equal(pair.directUrl, `https://127.0.0.1:${pairing.httpsPort}/controller?code=${pair.code}&ws=${encodeURIComponent(`wss://127.0.0.1:${pairing.httpsPort}/ws`)}`);

    // 明文首次引导端口只提供说明页 + 公开根证书；不暴露游戏页、手柄脚本或任何 API
    const setupPage = await fetch(`${bootstrap.origin}/controller/setup`);
    assert.equal(setupPage.status, 200);
    assert.match(setupPage.headers.get('content-type'), /text\/html/);
    const setupHtml = await setupPage.text();
    assert.match(setupHtml, /\/snowrush-local-ca\.crt/);
    assert.match(setupHtml, /code/);
    const caRes = await fetch(`${bootstrap.origin}/snowrush-local-ca.crt`);
    assert.equal(caRes.status, 200);
    assert.match(caRes.headers.get('content-type'), /application\/x-x509-ca-cert/);
    assert.match(caRes.headers.get('content-disposition'), /attachment; filename="snowrush-local-ca\.crt"/);
    assert.equal(await caRes.text(), pairing.caCertPem);
    assert.equal((await fetch(`${bootstrap.origin}/controller/js/app.js`)).status, 404);
    assert.equal((await fetch(`${bootstrap.origin}/api/health`)).status, 404);

    // 用下载到的根证书严格校验 HTTPS（而不是跳过证书校验）
    const httpsBase = `https://127.0.0.1:${pairing.httpsPort}`;
    const ctrlPage = await httpsGet(`${httpsBase}/controller?code=${pair.code}&ws=${encodeURIComponent(`wss://127.0.0.1:${pairing.httpsPort}/ws`)}`, pairing.caCertPem);
    assert.equal(ctrlPage.status, 200);
    assert.match(ctrlPage.headers['content-type'], /text\/html/);
    assert.match(ctrlPage.body, /HexRush/);
    const ctrlApp = await httpsGet(`${httpsBase}/controller/js/app.js`, pairing.caCertPem);
    assert.equal(ctrlApp.status, 200);
    assert.match(ctrlApp.headers['content-type'], /javascript/);
    assert.match(ctrlApp.body, /onStartTilt/);
    const ctrlSetup = await httpsGet(`${httpsBase}/controller/setup`, pairing.caCertPem);
    assert.equal(ctrlSetup.status, 200);
    assert.equal((await httpsGet(`${httpsBase}/api/health`, pairing.caCertPem)).status, 404);
    assert.equal((await httpsGet(`${httpsBase}/index.html`, pairing.caCertPem)).status, 404);

    // PC 本机玩家通道 + 手机局域网 WSS 通道
    pc = connect(`ws://127.0.0.1:${srv.port}/ws?role=player&code=${pair.code}&token=${reg.token}`);
    await pc.opened;
    phone = connect(`${hash.get('ws')}?role=controller&code=${pair.code}`, { ca: pairing.caCertPem, rejectUnauthorized: true });
    await phone.opened;
    assert.deepEqual(await pc.next((m) => m.type === 'paired'), { type: 'paired', ok: true, code: pair.code });
    assert.deepEqual(await phone.next((m) => m.type === 'paired'), { type: 'paired', ok: true, code: pair.code });

    // 手机 → PC：输入按协议钳制；事件转发
    phone.ws.send(JSON.stringify({ type: 'input', seq: 9, steer: 0.84556, throttle: 1.4, brake: -1, airbrake: 0, drift: 0.5, extra: 'x' }));
    assert.deepEqual(await pc.next((m) => m.type === 'input'), { type: 'input', seq: 9, steer: 0.8456, throttle: 1, brake: 0, airbrake: 0, drift: 0.5 });
    phone.ws.send(JSON.stringify({ type: 'event', event: 'toggle-pause' }));
    assert.deepEqual(await pc.next((m) => m.type === 'event'), { type: 'event', event: 'toggle-pause' });
    phone.ws.send(JSON.stringify({ type: 'ping', t: 77 }));
    assert.deepEqual(await phone.next((m) => m.type === 'pong'), { type: 'pong', t: 77 });

    // PC → 手机：竞速遥测；手机离线时静默丢弃
    pc.ws.send(JSON.stringify({ type: 'race_state', phase: 'racing', lap: 1, maxLaps: 3, speed: 456.7, shield: 92.4, driftActive: true, driftCharge: 0.33333, impact: true, impactId: 12, intensity: 0.5, secret: 'drop' }));
    assert.deepEqual(await phone.next((m) => m.type === 'race_state'), {
      type: 'race_state', phase: 'racing', lap: 1, maxLaps: 3, speed: 457, shield: 92,
      driftActive: true, driftCharge: 0.3333, impact: true, impactId: 12, intensity: 0.5,
    });

    // 局域网端口不接受 player 角色；错误配对码被拒绝并关闭
    const wrongRole = connect(`${hash.get('ws')}?role=player&code=${pair.code}&token=${reg.token}`, { ca: pairing.caCertPem });
    await wrongRole.opened;
    assert.match((await wrongRole.next((m) => m.type === 'error')).message, /仅接受手机手柄/);
    const wrongRoleClose = await wrongRole.closed;
    assert.equal(wrongRoleClose.code, 4001);

    const badCode = connect(`${hash.get('ws')}?role=controller&code=9999`, { ca: pairing.caCertPem });
    await badCode.opened;
    assert.match((await badCode.next((m) => m.type === 'error')).message, /配对码无效或已过期/);
    assert.equal((await badCode.closed).code, 4001);

    // 本机通道只接受 player，且必须带有效 token
    const badLocal = connect(`ws://127.0.0.1:${srv.port}/ws?role=controller&code=${pair.code}`);
    await badLocal.opened;
    assert.match((await badLocal.next((m) => m.type === 'error')).message, /仅接受玩家通道/);
    assert.equal((await badLocal.closed).code, 4001);
    const badToken = connect(`ws://127.0.0.1:${srv.port}/ws?role=player&code=${pair.code}&token=wrong`);
    await badToken.opened;
    assert.match((await badToken.next((m) => m.type === 'error')).message, /请先登录/);
    assert.equal((await badToken.closed).code, 4001);

    // 手机断开后 PC 仍在线，输入停止但不崩；手机用同码重连后恢复 paired 与输入
    phone.ws.close();
    await phone.closed;
    await new Promise((r) => setTimeout(r, 60));
    pc.ws.send(JSON.stringify({ type: 'race_state', phase: 'racing', speed: 300 }));
    pc.ws.send(JSON.stringify({ type: 'ping', t: 5 }));
    assert.deepEqual(await pc.next((m) => m.type === 'pong'), { type: 'pong', t: 5 });
    phone = connect(`${hash.get('ws')}?role=controller&code=${pair.code}`, { ca: pairing.caCertPem });
    await phone.opened;
    assert.deepEqual(await phone.next((m) => m.type === 'paired'), { type: 'paired', ok: true, code: pair.code });
    assert.deepEqual(await pc.next((m) => m.type === 'paired'), { type: 'paired', ok: true, code: pair.code });
    phone.ws.send(JSON.stringify({ type: 'input', seq: 10, throttle: 0.5 }));
    assert.equal((await pc.next((m) => m.type === 'input')).throttle, 0.5);
  } finally {
    try { if (phone) phone.ws.close(); } catch (e) { /* ignore */ }
    try { if (pc) pc.ws.close(); } catch (e) { /* ignore */ }
    if (pairing) await pairing.close();
    if (srv) await srv.close();
  }
});

test('网络接口检测：偏好 Wi‑Fi/以太网私有地址，排除代理虚拟网卡与 198.18 地址', () => {
  const fake = {
    Mihomo: [{ address: '198.18.0.1', family: 'IPv4', internal: false, mac: '00:00:00:00:00:00' }],
    WLAN: [
      { address: 'fe80::1', family: 'IPv6', internal: false, mac: 'aa:aa:aa:aa:aa:aa' },
      { address: '10.14.0.211', family: 'IPv4', internal: false, mac: 'aa:aa:aa:aa:aa:aa' },
    ],
    'vEthernet (WSL)': [{ address: '172.20.0.1', family: 'IPv4', internal: false, mac: 'bb:bb:bb:bb:bb:bb' }],
    '以太网 2': [{ address: '192.168.31.8', family: 'IPv4', internal: false, mac: 'cc:cc:cc:cc:cc:cc' }],
    'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00' }],
  };
  const ips = detectLanIps(fake);
  assert.deepEqual(ips, ['192.168.31.8', '10.14.0.211']);
  assert.equal(isPrivateIPv4('192.168.1.5'), true);
  assert.equal(isPrivateIPv4('10.0.0.2'), true);
  assert.equal(isPrivateIPv4('172.16.0.1'), true);
  assert.equal(isPrivateIPv4('172.32.0.1'), false);
  assert.equal(isPrivateIPv4('198.18.0.1'), false);
  assert.equal(isPrivateIPv4('8.8.8.8'), false);
});

test('证书生命周期：首次生成 CA + 服务器证书，IP 变化仅重签叶证书且同一 CA 仍可信', async () => {
  const { ensureCertificates } = require('../pair-certs.cjs');
  const crypto = require('node:crypto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-certs-'));
  const now = Date.now();
  const first = ensureCertificates({ dir, lanIps: ['10.14.0.211'], hostname: 'LAPTOP-TEST', now });
  assert.equal(first.regeneratedCa, true);
  assert.equal(first.regeneratedServer, true);
  const ca = new crypto.X509Certificate(first.caCertPem);
  assert.equal(ca.ca, true);
  const leaf = new crypto.X509Certificate(first.serverCertPem);
  assert.equal(leaf.checkIP('10.14.0.211'), '10.14.0.211');
  assert.equal(leaf.checkIP('127.0.0.1'), '127.0.0.1');
  assert.equal(leaf.checkHost('localhost'), 'localhost');
  assert.equal(leaf.checkHost('LAPTOP-TEST'), 'LAPTOP-TEST');
  assert.equal(leaf.verify(ca.publicKey), true);
  assert.ok(fs.statSync(path.join(dir, 'local-ca.key')).isFile());
  assert.ok(fs.statSync(path.join(dir, 'server.key')).isFile());

  const reuse = ensureCertificates({ dir, lanIps: ['10.14.0.211'], hostname: 'LAPTOP-TEST', now: now + 60_000 });
  assert.equal(reuse.regeneratedCa, false);
  assert.equal(reuse.regeneratedServer, false);
  assert.equal(reuse.serverCertPem, first.serverCertPem);

  const moved = ensureCertificates({ dir, lanIps: ['192.168.31.8'], hostname: 'LAPTOP-TEST', now: now + 2 * 60_000 });
  assert.equal(moved.regeneratedCa, false);
  assert.equal(moved.regeneratedServer, true);
  assert.equal(moved.caCertPem, first.caCertPem);
  const leaf2 = new crypto.X509Certificate(moved.serverCertPem);
  assert.equal(leaf2.checkIP('192.168.31.8'), '192.168.31.8');
  assert.equal(leaf2.checkIP('10.14.0.211'), undefined);
  assert.equal(leaf2.verify(ca.publicKey), true);
  assert.notEqual(moved.serverKeyPem, first.serverKeyPem);

  // 篡改/损坏的服务器证书会触发重签，但 CA 不变
  fs.writeFileSync(path.join(dir, 'server.crt'), 'not a cert', 'utf8');
  const repaired = ensureCertificates({ dir, lanIps: ['192.168.31.8'], hostname: 'LAPTOP-TEST', now: now + 3 * 60_000 });
  assert.equal(repaired.regeneratedCa, false);
  assert.equal(repaired.regeneratedServer, true);
  assert.equal(repaired.caCertPem, first.caCertPem);
});
