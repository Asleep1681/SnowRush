import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { WebSocket, WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const { createStore } = require('../offline-store.cjs');
const { startGameServer } = require('../server.cjs');
const { createOnlineProxy, normalizeOnlineConfig, isProxiedApiPath } = require('../online-proxy.cjs');

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hexrush-online-'));
  const gameDir = path.join(root, 'game');
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'index.html'), '<!doctype html><title>HexRush</title>', 'utf8');
  return { root, gameDir, profile: path.join(root, 'profile.json') };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function closeServer(server) {
  return new Promise((done) => {
    server.close(() => done());
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

function waitEvent(emitter, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${event} 超时`)), timeoutMs);
    emitter.once(event, (...args) => { clearTimeout(timer); resolve(args); });
  });
}

function expectUpgradeRejected(url, options) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, options);
    let done = false;
    const finish = (msg) => {
      if (done) return;
      done = true;
      try { ws.terminate(); } catch (e) { /* noop */ }
      resolve(String(msg));
    };
    ws.once('error', (e) => finish(e.message));
    ws.once('open', () => finish('unexpected open'));
  });
}

/** mock Java 后端：REST + 回显式 WebSocket 网关。 */
async function startMockBackend() {
  const seen = [];
  const rest = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, auth: req.headers.authorization || '', body: raw });
      const send = (status, body) => {
        const buf = Buffer.from(JSON.stringify(body), 'utf8');
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length });
        res.end(buf);
      };
      if (req.method === 'GET' && req.url === '/api/leaderboard?mode=sprint') {
        return send(200, [{ rank: 1, nickname: 'APEX', totalMs: 88555 }]);
      }
      if (req.method === 'POST' && req.url === '/api/auth/register') {
        return send(200, { token: 'tok-from-backend', user: { id: 7, username: 'neo', nickname: 'neo', points: 0 } });
      }
      if (req.method === 'POST' && req.url === '/api/arena/rooms') {
        return send(200, {
          player: { id: 'p1', name: 'neo', isHost: true, token: 'ptok' },
          room: { code: 'ABC123', players: 1 },
          wsUrl: 'wss://backend.lan:9443/ws',
          inviteBaseUrl: 'https://backend.lan:8443/game/arena/index.html',
        });
      }
      if (req.method === 'POST' && req.url === '/api/arena/rooms/ABC123/join') {
        return send(200, {
          player: { id: 'p2', name: 'guest', isHost: false, token: 'gtok' },
          room: { code: 'ABC123', players: 2 },
          wsUrl: 'wss://backend.lan:9443/ws',
          inviteBaseUrl: 'https://backend.lan:8443/game/arena/index.html',
        });
      }
      if (req.method === 'GET' && req.url === '/api/best?mode=sprint') {
        return send(401, { message: '未登录或登录已过期' });
      }
      if (req.method === 'POST' && req.url === '/api/scores') {
        return send(200, { ok: true, rank: 1, stars: 3 });
      }
      return send(404, { message: 'mock 后端无此路由' });
    });
  });
  const restPort = await listen(rest);

  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', path: '/ws' });
  await waitEvent(wss, 'listening');
  const wsPort = wss.address().port;
  const wsSeen = [];
  wss.on('connection', (socket, req) => {
    wsSeen.push(req.url);
    socket.on('message', (data) => {
      // 回显：{type:'echo', payload}
      let msg = null;
      try { msg = JSON.parse(data.toString('utf8')); } catch (e) { /* 原样返回 */ }
      socket.send(JSON.stringify({ type: 'echo', payload: msg }));
    });
  });

  return {
    port: restPort,
    wsPort,
    seen,
    wsSeen,
    async close() {
      for (const client of wss.clients) { try { client.terminate(); } catch (e) { /* noop */ } }
      await new Promise((done) => wss.close(() => done()));
      await closeServer(rest);
    },
  };
}

test('normalizeOnlineConfig：地址校验、网关推导与路径白名单', () => {
  const cfg = normalizeOnlineConfig({ serverUrl: 'https://192.168.1.10:8443/' });
  assert.equal(cfg.serverUrl, 'https://192.168.1.10:8443');
  assert.equal(cfg.gatewayUrl, 'wss://192.168.1.10:9443/ws');
  assert.match(cfg.serverKey, /^[0-9a-f]{12}$/);
  assert.equal(normalizeOnlineConfig({ serverUrl: 'http://127.0.0.1:18080', gatewayUrl: 'ws://127.0.0.1:19080/ws' }).gatewayUrl, 'ws://127.0.0.1:19080/ws');
  assert.equal(normalizeOnlineConfig({ serverUrl: 'http://10.0.0.2:8443' }).gatewayUrl, 'ws://10.0.0.2:9443/ws');
  assert.throws(() => normalizeOnlineConfig({ serverUrl: '' }), /缺少服务器地址/);
  assert.throws(() => normalizeOnlineConfig({ serverUrl: 'ftp://x' }), /只支持 http/);
  assert.throws(() => normalizeOnlineConfig({ serverUrl: 'https://x:8443/path' }), /不要带路径/);
  assert.throws(() => normalizeOnlineConfig({ serverUrl: 'https://x:8443', gatewayUrl: 'http://x:9443/ws' }), /ws:\/\/ 或 wss/);
  for (const p of ['/api/auth/login', '/api/leaderboard', '/api/best', '/api/me', '/api/me/records', '/api/scores', '/api/achievements', '/api/shop', '/api/shop/unlock', '/api/pair', '/api/arena/rooms', '/api/arena/rooms/ABC/join', '/api/arena/controller-code']) {
    assert.equal(isProxiedApiPath(p), true, p);
  }
  for (const p of ['/api/unknown', '/api/desktop/runtime', '/api/health', '/api', '/api/authz']) {
    assert.equal(isProxiedApiPath(p), false, p);
  }
});

test('在线模式本地服务：REST 代理、Host 覆写、arena wsUrl 改写、运行信息与 Origin/Host 防护', async () => {
  const fx = makeFixture();
  const backend = await startMockBackend();
  const proxy = createOnlineProxy({ serverUrl: `http://127.0.0.1:${backend.port}`, gatewayUrl: `ws://127.0.0.1:${backend.wsPort}/ws`, appVersion: '0.2.0-test' });
  const store = createStore({ file: fx.profile });
  const srv = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: '0.2.0-test', online: proxy, runtime: { onlineError: null } });
  try {
    const rt = await (await fetch(`${srv.url}/api/desktop/runtime`)).json();
    assert.equal(rt.mode, 'online');
    assert.equal(rt.serverUrl, `http://127.0.0.1:${backend.port}`);
    assert.equal(rt.gatewayUrl, `ws://127.0.0.1:${backend.wsPort}/ws`);
    assert.equal(rt.wsBase, `ws://127.0.0.1:${srv.port}`);
    assert.equal(rt.onlineError, null);

    const health = await (await fetch(`${srv.url}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'online');
    assert.equal(health.server.url, `http://127.0.0.1:${backend.port}`);

    // 公开排行榜经代理返回后端数据
    const board = await (await fetch(`${srv.url}/api/leaderboard?mode=sprint`)).json();
    assert.deepEqual(board, [{ rank: 1, nickname: 'APEX', totalMs: 88555 }]);
    const leaderCall = backend.seen.find((c) => c.url === '/api/leaderboard?mode=sprint');
    assert.equal(leaderCall.host, `127.0.0.1:${backend.port}`, 'Host 头必须覆写为后端 authority，供后端生成局域网地址');

    // 注册 POST 透传 body 与响应
    const reg = await fetch(`${srv.url}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'neo', password: 'secret1' }),
    });
    assert.equal(reg.status, 200);
    assert.equal((await reg.json()).token, 'tok-from-backend');
    const regCall = backend.seen.find((c) => c.url === '/api/auth/register');
    assert.deepEqual(JSON.parse(regCall.body), { username: 'neo', password: 'secret1' });

    // 鉴权头透传 + 后端错误状态/文案原样返回
    const best = await fetch(`${srv.url}/api/best?mode=sprint`, { headers: { Authorization: 'Bearer fake-jwt' } });
    assert.equal(best.status, 401);
    assert.equal((await best.json()).message, '未登录或登录已过期');
    assert.equal(backend.seen.find((c) => c.url === '/api/best?mode=sprint').auth, 'Bearer fake-jwt');

    // 建房/加入：wsUrl 改写为本地中继，inviteBaseUrl 保持后端下发的局域网地址
    const created = await (await fetch(`${srv.url}/api/arena/rooms`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'neo', laps: 1, difficulty: 0, shipId: 'ship03' }),
    })).json();
    assert.equal(created.wsUrl, `ws://127.0.0.1:${srv.port}/ws`);
    assert.equal(created.inviteBaseUrl, 'https://backend.lan:8443/game/arena/index.html');
    assert.equal(created.player.id, 'p1');
    const joined = await (await fetch(`${srv.url}/api/arena/rooms/ABC123/join`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'guest' }),
    })).json();
    assert.equal(joined.wsUrl, `ws://127.0.0.1:${srv.port}/ws`);
    assert.equal(joined.room.players, 2);

    // 白名单外路径本地 404，不转发到后端
    const seenBefore = backend.seen.length;
    const unknown = await fetch(`${srv.url}/api/unknown`);
    assert.equal(unknown.status, 404);
    assert.equal(backend.seen.length, seenBefore);

    // 跨站 Origin 被拒
    const evil = await fetch(`${srv.url}/api/leaderboard?mode=sprint`, { headers: { Origin: 'http://evil.example' } });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).message, '不允许的请求来源');

    // 非回环 Host 被拒（防 DNS rebinding）
    const badHost = await new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port: srv.port, path: '/api/leaderboard?mode=sprint', headers: { Host: 'evil.example:80' } }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badHost.status, 403);

    // 探测连接成功
    const probed = await proxy.probe();
    assert.equal(probed.ok, true);
  } finally {
    await srv.close();
    await backend.close();
  }
});

test('WebSocket 中继：本地 /ws 透传查询串到上游网关、双向消息与关闭同步', async () => {
  const fx = makeFixture();
  const backend = await startMockBackend();
  const proxy = createOnlineProxy({ serverUrl: `http://127.0.0.1:${backend.port}`, gatewayUrl: `ws://127.0.0.1:${backend.wsPort}/ws` });
  const store = createStore({ file: fx.profile });
  const srv = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: '0.2.0-test', online: proxy });
  const client = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?role=arena&room=ABC123&player=p1&token=tok`);
  try {
    await waitEvent(client, 'open');
    assert.equal(backend.wsSeen.length, 1);
    assert.equal(backend.wsSeen[0], '/ws?role=arena&room=ABC123&player=p1&token=tok');

    const reply = waitEvent(client, 'message');
    client.send(JSON.stringify({ type: 'ping', t: 123 }));
    const [data] = await reply;
    assert.deepEqual(JSON.parse(data.toString('utf8')), { type: 'echo', payload: { type: 'ping', t: 123 } });

    const closed = waitEvent(client, 'close');
    client.close(1000, 'bye');
    const [code] = await closed;
    assert.equal(code, 1000);

    // 非 /ws 路径或跨站 Origin 的升级请求被拒绝
    assert.match(await expectUpgradeRejected(`ws://127.0.0.1:${srv.port}/other`), /404/);
    assert.match(await expectUpgradeRejected(`ws://127.0.0.1:${srv.port}/ws?role=arena`, { origin: 'http://evil.example' }), /403/);
  } finally {
    try { client.terminate(); } catch (e) { /* noop */ }
    await srv.close();
    await backend.close();
  }
});

test('在线异常：上游不可达 503、CA 文件无效 503、网关不可达时握手失败', async () => {
  const fx = makeFixture();
  const store = createStore({ file: fx.profile });
  // 找一个必然关闭的端口
  const tmp = http.createServer();
  const deadPort = await listen(tmp);
  await closeServer(tmp);

  const unreachable = createOnlineProxy({ serverUrl: `http://127.0.0.1:${deadPort}`, gatewayUrl: `ws://127.0.0.1:${deadPort}/ws`, probeTimeoutMs: 800, requestTimeoutMs: 1200 });
  const srv = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: '0.2.0-test', online: unreachable });
  try {
    const res = await fetch(`${srv.url}/api/leaderboard?mode=sprint`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.match(body.message, /无法连接联机服务器/);
    assert.equal(body.error, 'ECONNREFUSED');
    const probed = await unreachable.probe();
    assert.equal(probed.ok, false);

    assert.match(await expectUpgradeRejected(`ws://127.0.0.1:${srv.port}/ws?role=arena`), /503|502|Unexpected/);
  } finally {
    await srv.close();
    unreachable.close();
  }

  // CA 文件不存在：创建代理不抛错，但请求/探测/升级均明确报 CA 错误
  const badCa = createOnlineProxy({ serverUrl: 'https://127.0.0.1:8443', caFile: path.join(fx.root, 'missing-ca.crt') });
  const srv2 = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: '0.2.0-test', online: badCa });
  try {
    const rt = await (await fetch(`${srv2.url}/api/desktop/runtime`)).json();
    assert.equal(rt.mode, 'online');
    assert.match(rt.onlineError, /无法读取 CA 证书/);
    const res = await fetch(`${srv2.url}/api/leaderboard?mode=sprint`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error, 'CA_FILE');
    assert.match(body.message, /无法读取 CA 证书/);
    const probed = await badCa.probe();
    assert.equal(probed.ok, false);
    assert.equal(probed.detail, 'CA_FILE');
  } finally {
    await srv2.close();
    badCa.close();
  }
});

test('离线回归：未传 online 时仍走本地档案且 /api/pair 返回 501', async () => {
  const fx = makeFixture();
  const store = createStore({ file: fx.profile });
  const srv = await startGameServer({ gameDir: fx.gameDir, store, port: 0, appVersion: '0.2.0-test' });
  try {
    const rt = await (await fetch(`${srv.url}/api/desktop/runtime`)).json();
    assert.equal(rt.mode, 'offline');
    assert.equal(rt.wsBase, null);
    assert.equal(rt.serverUrl, null);
    const health = await (await fetch(`${srv.url}/api/health`)).json();
    assert.equal(health.mode, 'offline');
    assert.equal(health.ok, true);
    const reg = await fetch(`${srv.url}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'local_user', password: 'secret1' }),
    });
    assert.equal(reg.status, 200);
    const regBody = await reg.json();
    assert.ok(regBody.token);
    // v8.4 起 /api/pair 需登录；未注入内置 pairing 服务的裸 startGameServer 仍以 501 降级
    const pair = await fetch(`${srv.url}/api/pair`, { method: 'POST', headers: { Authorization: `Bearer ${regBody.token}` } });
    assert.equal(pair.status, 501);
  } finally {
    await srv.close();
  }
});
