#!/usr/bin/env node
/**
 * 雪境冲线 · 手机手柄 mock 网关（零依赖）
 *
 * 作用：在没有成员 A 的真实 Java 网管时，验证手机手柄页的完整协议链路：
 *   - 静态托管 controller/ 页面（/controller/ 与 /controller/<file>）；
 *   - WebSocket /ws?role=controller&code=<4 位配对码>：配对、输入校验、ping/pong、重连、断开模拟；
 *   - /api/stats 实时统计（输入条数、频率、seq 缺口、最近输入等），/monitor 可视化查看；
 *   - 可选 TLS（--cert/--key），用于验证 HTTPS/WSS 下的传感器权限与联调。
 *
 * 也可作为模块使用：import { createMockServer } from './mock-ws-server.mjs'
 *
 * 用法（在 E:/PC_phone/controller 目录）：
 *   node tools/mock-ws-server.mjs --port 8080 --codes 1234
 *   node tools/mock-ws-server.mjs --port 8443 --codes 1234 --cert certs/dev-cert.pem --key certs/dev-key.pem
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONTROLLER_ROOT = path.resolve(__dirname, '..');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_MAX_MESSAGE = 4096; // 与 docs/controller-protocol.md 的消息上限一致
const DEFAULT_CODES = ['1234'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const STATIC_EXT = new Set(['.html', '.htm', '.js', '.css', '.svg', '.json', '.webmanifest', '.png', '.ico', '.txt']);
const BLOCKED_DIRS = new Set(['certs', 'tests', 'node_modules', '.git']);

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

function clampNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < min ? min : n > max ? max : n;
}

function nowMs() {
  return Date.now();
}

function logLine(opts, ...args) {
  if (!opts.quiet) console.log(...args);
}

function createStats() {
  return {
    startedAt: nowMs(),
    connections: 0,
    openConnections: 0,
    pairedSessions: 0,
    rejected: 0,
    messagesIn: 0,
    inputs: 0,
    events: 0,
    restarts: 0,
    pings: 0,
    errors: 0,
    invalidFields: 0,
    droppedByServer: 0,
    bytesIn: 0,
    lastSeq: null,
    seqGaps: 0,
    seqMissing: 0,
    seqRegress: 0,
    lastInput: null,
    lastInputAt: null,
    firstInputAt: null,
    lastEvent: null,
    inputTimes: [],
    intervals: [],
    _droppedOnce: false,
    _demo: { samples: [], events: [] }
  };
}

/* ------------------------------------------------------------------ *
 * 演示看板数据（/demo 与 /api/demo 使用）：
 *   samples: 最近最多 15 秒 / 600 条输入，用于画方向、加速、刹车、跳跃曲线
 *   events : 最近 20 条事件（重开等）
 * ------------------------------------------------------------------ */
const DEMO_SAMPLES_MAX = 600;
const DEMO_WINDOW_MS = 15000;
const DEMO_EVENTS_MAX = 20;

function recordDemoSample(stats, input, at) {
  const demo = stats._demo;
  demo.samples.push({
    at: at,
    seq: input.seq,
    steer: input.steer,
    tuck: input.tuck,
    brake: input.brake,
    jump: input.jump,
    pause: input.pause
  });
  if (demo.samples.length > DEMO_SAMPLES_MAX) {
    demo.samples.splice(0, demo.samples.length - DEMO_SAMPLES_MAX);
  }
  while (demo.samples.length && at - demo.samples[0].at > DEMO_WINDOW_MS) demo.samples.shift();
}

function recordDemoEvent(stats, name, at) {
  const demo = stats._demo;
  demo.events.push({ event: name, at: at, seq: stats.lastSeq });
  if (demo.events.length > DEMO_EVENTS_MAX) demo.events.shift();
}

function snapshotStats(stats) {
  const now = nowMs();
  const times = stats.inputTimes;
  while (times.length && now - times[0] > 5000) times.shift();
  const recent = times.filter(function (t) { return now - t <= 2000; });
  const rate = recent.length / 2; // 最近 2 秒平均频率
  const iv = stats.intervals;
  const avgInterval = iv.length ? iv.reduce(function (a, b) { return a + b; }, 0) / iv.length : null;
  return {
    now: now,
    startedAt: stats.startedAt,
    connections: stats.connections,
    openConnections: stats.openConnections,
    pairedSessions: stats.pairedSessions,
    rejected: stats.rejected,
    messagesIn: stats.messagesIn,
    inputs: stats.inputs,
    inputRateHz: Math.round(rate * 10) / 10,
    avgIntervalMs: avgInterval == null ? null : Math.round(avgInterval * 100) / 100,
    lastSeq: stats.lastSeq,
    seqGaps: stats.seqGaps,
    seqMissing: stats.seqMissing,
    seqRegress: stats.seqRegress,
    events: stats.events,
    restarts: stats.restarts,
    pings: stats.pings,
    errors: stats.errors,
    invalidFields: stats.invalidFields,
    droppedByServer: stats.droppedByServer,
    bytesIn: stats.bytesIn,
    lastInput: stats.lastInput,
    lastInputAt: stats.lastInputAt,
    lastEvent: stats.lastEvent
  };
}

/* ------------------------------------------------------------------ *
 * WebSocket 帧编解码（RFC 6455 最小实现，仅服务端）
 * ------------------------------------------------------------------ */

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function wsAccept(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

/* ------------------------------------------------------------------ *
 * 单个 WS 连接
 * ------------------------------------------------------------------ */

function attachConnection(socket, url, opts, stats, ctx) {
  const conn = {
    id: ++ctx.connSeq,
    socket: socket,
    role: '',
    code: '',
    paired: false,
    closed: false,
    buffer: Buffer.alloc(0),
    fragments: [],
    fragmentOpcode: 0,
    fragmentSize: 0,
    remote: (socket.remoteAddress || '') + ':' + (socket.remotePort || '')
  };

  stats.connections += 1;
  stats.openConnections += 1;
  ctx.clients.add(conn);
  socket.setNoDelay(true);

  function markClosed() {
    if (conn.closed) return;
    conn.closed = true;
    stats.openConnections = Math.max(0, stats.openConnections - 1);
    ctx.clients.delete(conn);
  }

  function sendFrame(opcode, payload) {
    if (conn.closed || socket.destroyed || !socket.writable) return false;
    try {
      socket.write(encodeFrame(opcode, payload));
      return true;
    } catch (e) {
      return false;
    }
  }

  function sendJson(obj) {
    return sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
  }

  function closeWith(code, reason) {
    if (conn.closed) return;
    const reasonBuf = Buffer.from(String(reason || '').slice(0, 100), 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    sendFrame(0x8, payload);
    markClosed();
    try { socket.end(); } catch (e) { /* ignore */ }
    setTimeout(function () { try { socket.destroy(); } catch (e) { /* ignore */ } }, 50).unref();
  }

  conn.sendJson = sendJson;
  conn.closeWith = closeWith;

  socket.on('data', function (chunk) {
    if (conn.closed) return;
    conn.buffer = Buffer.concat([conn.buffer, chunk]);
    processFrames();
  });
  socket.on('error', function () {
    markClosed();
  });
  socket.on('close', function () {
    markClosed();
  });

  /* ------------------------- 帧解析 ------------------------- */

  function processFrames() {
    let buf = conn.buffer;
    while (!conn.closed) {
      if (buf.length < 2) break;
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) { closeWith(1002, 'reserved bits must be 0'); return; }
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(WS_MAX_MESSAGE)) { closeWith(1009, 'message too big'); return; }
        len = Number(big);
        offset = 10;
      }
      if (len > WS_MAX_MESSAGE) { closeWith(1009, 'message too big'); return; }
      if (!masked) { closeWith(1002, 'client frames must be masked'); return; }
      if (buf.length < offset + 4 + len) break;

      const mask = buf.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = buf[i + offset] ^ mask[i & 3];
      buf = buf.subarray(offset + len);
      conn.buffer = buf;

      handleFrame(fin, opcode, payload);
      buf = conn.buffer;
    }
  }

  function handleFrame(fin, opcode, payload) {
    // 控制帧（可穿插在分片之间）
    if (opcode === 0x8) { // close：回显关闭码并结束
      if (!conn.closed) {
        sendFrame(0x8, payload.length >= 2 ? payload.subarray(0, 2) : Buffer.from([0x03, 0xe8]));
        markClosed();
        try { socket.end(); } catch (e) { /* ignore */ }
      }
      return;
    }
    if (opcode === 0x9) { // ping → pong
      sendFrame(0xA, payload);
      return;
    }
    if (opcode === 0xA) return; // pong（服务端不主动发 ping，忽略）

    if (opcode === 0x2) { // 二进制帧：协议只使用文本
      stats.errors += 1;
      closeWith(1003, 'text frames only');
      return;
    }

    if (opcode === 0x1 || opcode === 0x0) {
      if (opcode === 0x1) {
        conn.fragments = [payload];
        conn.fragmentOpcode = 1;
        conn.fragmentSize = payload.length;
      } else {
        if (conn.fragmentOpcode !== 1) { closeWith(1002, 'unexpected continuation'); return; }
        conn.fragments.push(payload);
        conn.fragmentSize += payload.length;
      }
      if (conn.fragmentSize > WS_MAX_MESSAGE) { closeWith(1009, 'message too big'); return; }
      if (!fin) return;
      const full = Buffer.concat(conn.fragments);
      conn.fragments = [];
      conn.fragmentOpcode = 0;
      conn.fragmentSize = 0;
      onText(full.toString('utf8'));
      return;
    }

    closeWith(1002, 'unknown opcode');
  }

  /* ------------------------- 协议处理 ------------------------- */

  function onText(text) {
    stats.messagesIn += 1;
    stats.bytesIn += Buffer.byteLength(text, 'utf8');

    if (!conn.paired) {
      // 未配对前只允许等待服务端下发 paired，客户端不应发送业务消息
      sendJson({ type: 'error', message: '尚未配对，请等待 paired 消息' });
      return;
    }

    let msg;
    try {
      msg = JSON.parse(text);
    } catch (e) {
      stats.errors += 1;
      sendJson({ type: 'error', message: '消息不是合法 JSON' });
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      stats.errors += 1;
      sendJson({ type: 'error', message: '消息格式错误：缺少 type' });
      return;
    }

    if (msg.type === 'ping') {
      stats.pings += 1;
      const t = Number.isFinite(Number(msg.t)) ? Number(msg.t) : 0;
      if (opts.pongDelayMs > 0) {
        setTimeout(function () { sendJson({ type: 'pong', t: t }); }, opts.pongDelayMs);
      } else {
        sendJson({ type: 'pong', t: t });
      }
      return;
    }

    if (msg.type === 'input') {
      handleInput(msg);
      return;
    }

    if (msg.type === 'event') {
      stats.events += 1;
      const name = typeof msg.event === 'string' ? msg.event : '';
      const at = nowMs();
      stats.lastEvent = { event: name, at: at };
      recordDemoEvent(stats, name || '(空)', at);
      if (name === 'restart') {
        stats.restarts += 1;
        logLine(opts, '[mock] event restart 收到（累计 ' + stats.restarts + ' 次）');
      } else {
        logLine(opts, '[mock] 未知事件：' + name);
      }
      return;
    }

    stats.errors += 1;
    sendJson({ type: 'error', message: '未知消息类型：' + msg.type });
  }

  function handleInput(msg) {
    const seq = msg.seq;
    if (!Number.isInteger(seq) || seq < 0) {
      stats.invalidFields += 1;
      sendJson({ type: 'error', message: 'input.seq 必须为非负整数' });
      return;
    }
    const steerRaw = Number(msg.steer);
    const tuckRaw = Number(msg.tuck);
    const brakeRaw = Number(msg.brake);
    if (!Number.isFinite(steerRaw) || !Number.isFinite(tuckRaw) || !Number.isFinite(brakeRaw)) {
      stats.invalidFields += 1;
      sendJson({ type: 'error', message: 'input.steer/tuck/brake 必须为数字' });
      return;
    }
    const normalized = {
      type: 'input',
      seq: seq,
      steer: clampNum(steerRaw, -1, 1),
      tuck: clampNum(tuckRaw, 0, 1),
      brake: clampNum(brakeRaw, 0, 1),
      jump: msg.jump === true,
      pause: msg.pause === true
    };
    let outOfRange = 0;
    if (normalized.steer !== steerRaw) outOfRange += 1;
    if (normalized.tuck !== tuckRaw) outOfRange += 1;
    if (normalized.brake !== brakeRaw) outOfRange += 1;
    stats.invalidFields += outOfRange; // 超范围值：逐个字段计数并钳制

    const at = nowMs();
    if (stats.lastSeq !== null) {
      if (seq > stats.lastSeq + 1) {
        stats.seqGaps += 1;
        stats.seqMissing += seq - stats.lastSeq - 1;
      } else if (seq <= stats.lastSeq) {
        stats.seqRegress += 1;
      }
    }
    stats.lastSeq = seq;
    if (stats.lastInputAt !== null) {
      stats.intervals.push(at - stats.lastInputAt);
      if (stats.intervals.length > 120) stats.intervals.shift();
    } else {
      stats.firstInputAt = at;
    }
    stats.lastInputAt = at;
    stats.inputTimes.push(at);
    if (stats.inputTimes.length > 300) stats.inputTimes.shift();
    stats.lastInput = Object.assign({}, normalized, { at: at });
    stats.inputs += 1;
    recordDemoSample(stats, normalized, at);

    if (stats.inputs % 30 === 0) {
      logLine(opts, '[mock] 输入 #' + stats.inputs + ' seq=' + seq + ' steer=' + normalized.steer + ' tuck=' + normalized.tuck + ' brake=' + normalized.brake + ' jump=' + normalized.jump + ' pause=' + normalized.pause);
    }

    // 主动断开模拟：收到指定数量输入后断开当前连接（仅一次），用于验证客户端自动重连
    if (opts.dropOnceAfterInputs > 0 && !stats._droppedOnce && stats.inputs >= opts.dropOnceAfterInputs) {
      stats._droppedOnce = true;
      stats.droppedByServer += 1;
      logLine(opts, '[mock] 已在收到 ' + stats.inputs + ' 条输入后模拟断开（1012），等待客户端重连…');
      closeWith(1012, 'mock-drop-for-reconnect-test');
    }
  }

  // 配对判定
  conn.role = url.searchParams.get('role') || '';
  conn.code = (url.searchParams.get('code') || '').trim();

  if (conn.role !== 'controller') {
    stats.rejected += 1;
    sendJson({ type: 'error', message: 'role 必须为 controller' });
    closeWith(4001, 'bad-role');
    return conn;
  }

  const expired = opts.expiredCodes.indexOf(conn.code) >= 0 ||
    (ctx.expiryByCode.has(conn.code) && nowMs() > ctx.expiryByCode.get(conn.code));
  if (expired) {
    stats.rejected += 1;
    logLine(opts, '[mock] 拒绝过期配对码 code=' + conn.code + ' conn#' + conn.id);
    sendJson({ type: 'error', message: '配对码已过期，请在电脑端重新生成' });
    closeWith(4001, 'code-expired');
    return conn;
  }
  if (opts.codes.indexOf(conn.code) < 0) {
    stats.rejected += 1;
    logLine(opts, '[mock] 拒绝无效配对码 code=' + conn.code + ' conn#' + conn.id);
    sendJson({ type: 'paired', ok: false, message: '配对码无效或已过期' });
    closeWith(4001, 'bad-code');
    return conn;
  }

  conn.paired = true;
  stats.pairedSessions += 1;
  // mock 把每次成功配对视为一个新的手柄会话：重置 seq 基线，避免新页面从 seq=1 开始时被误判为“回退”。
  // 同一页面会话内断线重连时客户端 seq 会继续递增，因此仍然可以通过 seqGaps / seqRegress 发现真实缺口。
  stats.lastSeq = null;
  if (opts.expireAfterMs > 0 && !ctx.expiryByCode.has(conn.code)) {
    ctx.expiryByCode.set(conn.code, nowMs() + opts.expireAfterMs);
  }
  sendJson({ type: 'paired', ok: true, code: conn.code });
  logLine(opts, '[mock] 配对成功 conn#' + conn.id + ' code=' + conn.code + ' from ' + conn.remote);

  return conn;
}

/* ------------------------------------------------------------------ *
 * HTTP 处理
 * ------------------------------------------------------------------ */

function sendText(res, status, body, contentType) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType || 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store'
  });
  res.end(buf);
}

function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store'
  });
  res.end(buf);
}

function resolveStaticPath(pathname, rootDir) {
  if (pathname === '/controller' || pathname === '/controller/') return path.join(rootDir, 'index.html');
  if (!pathname.startsWith('/controller/')) return null;
  let sub;
  try {
    sub = decodeURIComponent(pathname.slice('/controller/'.length));
  } catch (e) {
    return null;
  }
  if (!sub || sub.indexOf('\0') >= 0) return null;
  // 先做原始路径检查：禁止任何 ".."、反斜杠或绝对路径，再规范化
  if (sub.indexOf('..') >= 0 || sub.indexOf('\\') >= 0) return null;
  const norm = path.posix.normalize('/' + sub);
  if (norm.indexOf('..') >= 0) return null;
  const parts = norm.split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts.some(function (p) { return p.startsWith('.') || BLOCKED_DIRS.has(p); })) return null;
  const ext = path.extname(parts[parts.length - 1]).toLowerCase();
  if (!STATIC_EXT.has(ext) || ext === '.mjs') return null;
  const filePath = path.resolve(rootDir, parts.join(path.sep));
  const rootResolved = path.resolve(rootDir);
  if (filePath !== rootResolved && !filePath.startsWith(rootResolved + path.sep)) return null;
  return filePath;
}

function handleHttp(req, res, opts, stats, rootDir) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    sendText(res, 400, 'Bad Request');
    return;
  }
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  if (method !== 'GET' && method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed');
    return;
  }

  if (pathname === '/') {
    res.writeHead(302, { Location: '/controller/?ws=same', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (pathname === '/api/stats') {
    sendJson(res, 200, snapshotStats(stats));
    return;
  }

  if (pathname === '/api/demo') {
    const snap = snapshotStats(stats);
    snap.demoWindowMs = DEMO_WINDOW_MS;
    snap.demoSamplesMax = DEMO_SAMPLES_MAX;
    snap.samples = stats._demo.samples;
    snap.events = stats._demo.events;
    sendJson(res, 200, snap);
    return;
  }

  if (pathname === '/monitor' || pathname === '/monitor/') {
    const monitorPath = path.join(rootDir, 'tools', 'monitor.html');
    fs.readFile(monitorPath, function (err, data) {
      if (err) { sendText(res, 404, 'monitor.html 不存在'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : data);
    });
    return;
  }

  if (pathname === '/demo' || pathname === '/demo/') {
    const demoPath = path.join(rootDir, 'tools', 'demo.html');
    fs.readFile(demoPath, function (err, data) {
      if (err) { sendText(res, 404, 'demo.html 不存在'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : data);
    });
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(302, { Location: '/controller/assets/icon.svg', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  const filePath = resolveStaticPath(pathname, rootDir);
  if (!filePath) {
    sendText(res, 404, 'Not Found');
    return;
  }
  fs.readFile(filePath, function (err, data) {
    if (err) {
      sendText(res, 404, 'Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-store'
    });
    res.end(method === 'HEAD' ? undefined : data);
  });
}

/* ------------------------------------------------------------------ *
 * 创建 mock 服务（可编程）
 * ------------------------------------------------------------------ */

export function createMockServer(options = {}) {
  const opts = {
    port: 8080,
    host: '0.0.0.0',
    codes: DEFAULT_CODES.slice(),
    expiredCodes: [],
    expireAfterMs: 0,
    pongDelayMs: 0,
    dropOnceAfterInputs: 0,
    quiet: false,
    tls: null,
    rootDir: CONTROLLER_ROOT
  };
  Object.assign(opts, options);
  if (typeof opts.codes === 'string') opts.codes = opts.codes.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  if (typeof opts.expiredCodes === 'string') opts.expiredCodes = opts.expiredCodes.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  opts.codes = (opts.codes || []).map(String);
  opts.expiredCodes = (opts.expiredCodes || []).map(String);

  const stats = createStats();
  const ctx = { clients: new Set(), connSeq: 0, expiryByCode: new Map() };

  const handler = function (req, res) { handleHttp(req, res, opts, stats, opts.rootDir); };

  let server;
  if (opts.tls && opts.tls.cert && opts.tls.key) {
    server = https.createServer({
      cert: fs.readFileSync(opts.tls.cert),
      key: fs.readFileSync(opts.tls.key)
    }, handler);
  } else {
    server = http.createServer(handler);
  }

  server.on('upgrade', function (req, socket, head) {
    socket.on('error', function () { /* 忽略底层网络错误，避免进程崩溃 */ });
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (e) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + wsAccept(key) + '\r\n\r\n'
    );
    const conn = attachConnection(socket, url, opts, stats, ctx);
    if (head && head.length && !conn.closed) {
      conn.buffer = Buffer.concat([conn.buffer, head]);
      socket.emit('data', Buffer.alloc(0));
    }
  });

  server.on('connection', function (socket) {
    socket.on('error', function () { /* ignore */ });
  });

  return {
    server: server,
    stats: stats,
    opts: opts,
    snapshot: function () { return snapshotStats(stats); },
    /** 模拟服务端强制断开所有客户端（可指定某个连接），用于测试客户端自动重连 */
    dropClients: function (code, reason) {
      let n = 0;
      ctx.clients.forEach(function (conn) {
        try { conn.closeWith(code || 1012, reason || 'mock-force-drop'); n += 1; } catch (e) { /* ignore */ }
      });
      return n;
    },
    listen: function () {
      return new Promise(function (resolve, reject) {
        const onErr = function (err) { server.removeListener('listening', onOk); reject(err); };
        const onOk = function () {
          server.removeListener('error', onErr);
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : opts.port;
          const isTls = !!(opts.tls && opts.tls.cert);
          const httpProto = isTls ? 'https' : 'http';
          const wsProto = isTls ? 'wss' : 'ws';
          resolve({
            port: port,
            host: opts.host,
            httpUrl: httpProto + '://localhost:' + port,
            wsUrl: wsProto + '://localhost:' + port + '/ws'
          });
        };
        server.once('error', onErr);
        server.once('listening', onOk);
        server.listen(opts.port, opts.host);
      });
    },
    close: function () {
      return new Promise(function (resolve) {
        ctx.clients.forEach(function (conn) {
          try { conn.closeWith(1001, 'server-shutdown'); } catch (e) { /* ignore */ }
        });
        server.closeAllConnections && server.closeAllConnections();
        server.close(function () { resolve(); });
      });
    }
  };
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function lanAddresses() {
  const list = [];
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach(function (name) {
    (ifaces[name] || []).forEach(function (info) {
      if (info.family === 'IPv4' && !info.internal) list.push(info.address);
    });
  });
  return list;
}

function printBanner(base, opts) {
  const code = opts.codes[0] || '1234';
  const lines = [];
  lines.push('');
  lines.push('=== 雪境冲线 · mock 网关已启动 ===');
  lines.push('页面（本机）: ' + base.httpUrl + '/controller/?code=' + code + '&ws=same');
  lines.push('监控面板    : ' + base.httpUrl + '/monitor');
  lines.push('实时演示    : ' + base.httpUrl + '/demo    ← 在电脑上打开，实时显示手机传来的方向/加速/刹车/跳跃');
  lines.push('统计接口    : ' + base.httpUrl + '/api/stats   （演示数据：/api/demo）');
  lines.push('WS 地址     : ' + base.wsUrl + '?role=controller&code=' + code);
  lines.push('有效配对码  : ' + opts.codes.join(', ') + (opts.expiredCodes.length ? '   过期码: ' + opts.expiredCodes.join(', ') : ''));
  if (opts.expireAfterMs > 0) lines.push('配对码过期  : 首次配对后 ' + opts.expireAfterMs + 'ms 过期');
  if (opts.pongDelayMs > 0) lines.push('模拟延迟    : pong 延迟 ' + opts.pongDelayMs + 'ms');
  if (opts.dropOnceAfterInputs > 0) lines.push('断开模拟    : 收到 ' + opts.dropOnceAfterInputs + ' 条输入后断开一次');
  const lan = lanAddresses();
  if (lan.length) {
    lines.push('');
    lines.push('局域网地址（手机与电脑同一 Wi-Fi 时访问；传感器 API 需要 HTTPS）：');
    lan.forEach(function (ip) {
      lines.push('  ' + base.httpUrl.replace('://localhost', '://' + ip) + '/controller/?code=' + code + '&ws=same');
    });
  }
  lines.push('');
  console.log(lines.join('\n'));
}

const isMain = (function () {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  } catch (e) {
    return /mock-ws-server\.mjs$/.test(process.argv[1]);
  }
})();

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help || args.h) {
    console.log([
      '用法: node tools/mock-ws-server.mjs [选项]',
      '  --port <n>                  监听端口（默认 8080）',
      '  --host <addr>               监听地址（默认 0.0.0.0）',
      '  --codes <a,b>               有效配对码列表（默认 1234）',
      '  --expired <a,b>             始终判定为过期的配对码',
      '  --expire-after-ms <n>       首次配对后 n 毫秒配对码过期（0 关闭）',
      '  --pong-delay-ms <n>         人为延迟 pong 回复（模拟网络延迟）',
      '  --drop-once-after-inputs <n> 收到 n 条输入后主动断开一次（测试自动重连）',
      '  --cert <pem> --key <pem>    启用 TLS（https/wss）',
      '  --quiet                     不打印输入日志与启动横幅'
    ].join('\n'));
    process.exit(0);
  }
  const tls = args.cert && args.key ? { cert: path.resolve(String(args.cert)), key: path.resolve(String(args.key)) } : null;
  const mock = createMockServer({
    port: args.port ? Number(args.port) : 8080,
    host: args.host ? String(args.host) : '0.0.0.0',
    codes: args.codes ? String(args.codes) : DEFAULT_CODES,
    expiredCodes: args.expired ? String(args.expired) : [],
    expireAfterMs: args['expire-after-ms'] ? Number(args['expire-after-ms']) : 0,
    pongDelayMs: args['pong-delay-ms'] ? Number(args['pong-delay-ms']) : 0,
    dropOnceAfterInputs: args['drop-once-after-inputs'] ? Number(args['drop-once-after-inputs']) : 0,
    quiet: !!args.quiet,
    tls: tls
  });
  mock.listen().then(function (base) {
    if (!mock.opts.quiet) printBanner(base, mock.opts);
    const shutdown = function () {
      mock.close().then(function () { process.exit(0); });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }).catch(function (err) {
    console.error('mock 网关启动失败：' + (err && err.message));
    process.exit(1);
  });
}
