'use strict';

// HexRush 独立离线版 · 手机体感手柄局域网服务
//
// 三条监听，职责分离：
//   1. 本机 PC 的 ws://127.0.0.1:<gamePort>/ws（挂在 server.cjs 的本地 HTTP 服务上，只接受 player）；
//   2. 局域网 HTTPS + WSS（默认 0.0.0.0:17862）：只托管 /controller 静态页、公开根证书与 /ws?role=controller；
//   3. 局域网明文 HTTP 首次引导（默认 0.0.0.0:17863）：只托管 /controller/setup 与 /snowrush-local-ca.crt。
// 离线 API、账号、排行榜、游戏页面永远不会暴露到局域网端口。
//
// 手机陀螺仪需要 HTTPS 安全上下文：首次扫码先走明文引导页安装 HexRush 根证书，再打开 HTTPS 手柄页。
// 根证书/服务器证书由 pair-certs.cjs 在本机生成并保存到 userData；不依赖 Java / OpenSSL / 外网。

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const { ensureCertificates } = require('./pair-certs.cjs');
const { PairHub, PairError } = require('./pair-hub.cjs');

const DEFAULT_PAIR_HTTPS_PORT = 17862;
const DEFAULT_PAIR_SETUP_PORT = 17863;
const PORT_SCAN = 20;
const MAX_WS_PAYLOAD = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.crt': 'application/x-x509-ca-cert',
};

const VIRTUAL_IFACE_RE = /(mihomo|clash|sing-box|v2ray|wintun|wireguard|tailscale|zerotier|openvpn|\bvpn\b|loopback|docker|vmware|vmnet|vbox|virtualbox|hyper-v|vethernet|\bwsl\b|\bveth\b|\btun\d*\b|\btap\d*\b|teredo|isatap|bluetooth|\bmeta\b)/i;
const WIFI_IFACE_RE = /(wlan|wi-?fi|wireless|wlp|\bwl\d|无线)/i;
const ETH_IFACE_RE = /(ethernet|以太网|以太|本地连接|\beth\d*\b|\ben\d)/i;

function isPrivateIPv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || ''));
  if (!m) return false;
  const n = m.slice(1).map(Number);
  if (n.some((x) => x < 0 || x > 255)) return false;
  return n[0] === 10 || (n[0] === 172 && n[1] >= 16 && n[1] <= 31) || (n[0] === 192 && n[1] === 168);
}

/**
 * 按「Wi‑Fi > 常见以太网 > 未知；避开 VPN/虚拟网卡」打分，枚举手机可达的本机私有 IPv4。
 * 不读取任何外部命令；os.networkInterfaces() 在 Windows 上给出 WLAN / 以太网等接口名。
 */
function detectLanIps(interfaces = os.networkInterfaces()) {
  const candidates = [];
  let order = 0;
  for (const [name, entries] of Object.entries(interfaces || {})) {
    if (VIRTUAL_IFACE_RE.test(name)) continue;
    let nameScore = 0;
    if (WIFI_IFACE_RE.test(name)) nameScore += 30;
    else if (ETH_IFACE_RE.test(name)) nameScore += 18;
    for (const entry of entries || []) {
      order += 1;
      if (!entry || entry.internal) continue;
      const family = entry.family;
      if (family !== 'IPv4' && family !== 4) continue;
      const ip = String(entry.address || '');
      if (!isPrivateIPv4(ip)) continue;
      if (/^00:00:00:00:00:00$/i.test(String(entry.mac || ''))) continue;
      let score = nameScore;
      if (ip.startsWith('192.168.')) score += 70;
      else if (ip.startsWith('10.')) score += 55;
      else score += 50;
      candidates.push({ ip, score, order });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  const out = [];
  for (const c of candidates) if (!out.includes(c.ip)) out.push(c.ip);
  return out;
}

function hostForUrl(host) {
  return String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : String(host);
}

function sendJsonWs(ws, obj) {
  if (ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(obj)); } catch (e) { /* 连接已断 */ }
}

function makeChannel(ws) {
  return {
    session: null,
    role: '',
    sendText(text) {
      if (ws.readyState !== 1) return;
      try { ws.send(text); } catch (e) { /* 忽略发送失败 */ }
    },
    close(code = 1000, reason = '') {
      try { ws.close(code, String(reason).slice(0, 120)); } catch (e) {
        try { ws.terminate(); } catch (e2) { /* 已关闭 */ }
      }
    },
  };
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 4096) { req.destroy(); resolve(null); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

function sendTextResponse(res, status, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

function sendFile(req, res, filePath, contentType, { attachmentName = '', cacheControl = 'no-cache' } = {}) {
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) { return sendTextResponse(res, 404, 'Not Found'); }
  if (!stat.isFile()) return sendTextResponse(res, 404, 'Not Found');
  const headers = {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  };
  if (attachmentName) headers['Content-Disposition'] = `attachment; filename="${attachmentName}"`;
  res.writeHead(200, headers);
  if ((req.method || 'GET').toUpperCase() === 'HEAD' || stat.size === 0) return res.end();
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function decodePathname(rawUrl) {
  let url;
  try { url = new URL(rawUrl, 'https://127.0.0.1'); } catch (e) { return null; }
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch (e) { return null; }
  if (decoded.includes('\0')) return null;
  return { url, pathname: decoded };
}

function safeControllerPath(controllerDir, pathname) {
  let rel = pathname;
  if (rel === '/controller' || rel === '/controller/') rel = '/controller/index.html';
  if (rel === '/controller/setup') rel = '/controller/setup.html';
  if (!rel.startsWith('/controller/')) return null;
  rel = rel.slice('/controller/'.length);
  const root = path.resolve(controllerDir);
  const filePath = path.resolve(root, rel);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) return null;
  return filePath;
}

/** 只把 controller 目录下的静态文件挂到局域网 HTTPS。 */
function createLanHttpsHandler({ controllerDir }) {
  return (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return sendTextResponse(res, 405, 'Method Not Allowed');
    const parsed = decodePathname(req.url || '/');
    if (!parsed) return sendTextResponse(res, 400, 'Bad Request');
    const pathname = parsed.pathname;
    if (pathname === '/') {
      res.writeHead(302, { Location: '/controller', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const filePath = safeControllerPath(controllerDir, pathname);
    if (!filePath) return sendTextResponse(res, 404, 'Not Found');
    return sendFile(req, res, filePath, MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
  };
}

/** 明文引导端口只允许：首次连接说明页 + 公开根证书下载。 */
function createSetupHandler({ controllerDir, getCaCertPem }) {
  return async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return sendTextResponse(res, 405, 'Method Not Allowed');
    if (method === 'POST') await readRequestBody(req);
    const parsed = decodePathname(req.url || '/');
    if (!parsed) return sendTextResponse(res, 400, 'Bad Request');
    const pathname = parsed.pathname;
    if (pathname === '/' || pathname === '/controller') {
      res.writeHead(302, { Location: '/controller/setup', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (pathname === '/controller/setup' || pathname === '/controller/setup.html') {
      return sendFile(req, res, path.join(controllerDir, 'setup.html'), MIME['.html']);
    }
    if (pathname === '/snowrush-local-ca.crt' || pathname === '/ca.crt') {
      const pem = getCaCertPem();
      if (!pem) return sendTextResponse(res, 503, 'Certificate not ready');
      const body = Buffer.from(pem, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Length': body.length,
        'Content-Disposition': 'attachment; filename="snowrush-local-ca.crt"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(method === 'HEAD' ? undefined : body);
    }
    return sendTextResponse(res, 404, 'Not Found');
  };
}

function listenServer(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.removeListener('listening', onListening); reject(err); };
    const onListening = () => { server.removeListener('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

async function listenWithFallback(makeServer, preferredPort, host) {
  const ports = [];
  if (preferredPort === 0) ports.push(0);
  else {
    ports.push(preferredPort);
    for (let i = 1; i <= PORT_SCAN; i += 1) ports.push(preferredPort + i);
  }
  let lastError = null;
  for (const port of ports) {
    const server = makeServer();
    try {
      await listenServer(server, port, host);
      return server;
    } catch (e) {
      lastError = e;
      try { server.close(); } catch (e2) { /* 忽略 */ }
      if (e && e.code === 'EADDRINUSE' && preferredPort !== 0) continue;
      throw e;
    }
  }
  throw lastError || new Error('没有可用的本地端口');
}

/**
 * 启动桌面版手机手柄服务。
 *
 * @param {{
 *   gameDir: string, store: object, dataDir: string, appVersion?: string,
 *   httpsPort?: number, setupPort?: number, bindHost?: string, hostname?: string,
 *   lanIps?: string[], now?: () => number, random?: () => number, ttlMs?: number, sweepMs?: number,
 * }} options
 * @returns {Promise<object>} pairing service
 */
async function startPairing({
  gameDir, store, dataDir, appVersion = '0.1.0',
  httpsPort = DEFAULT_PAIR_HTTPS_PORT, setupPort = DEFAULT_PAIR_SETUP_PORT,
  bindHost = '0.0.0.0', hostname = os.hostname(),
  lanIps = null, now = () => Date.now(), random = Math.random, ttlMs, sweepMs,
} = {}) {
  if (!gameDir) throw new Error('startPairing 需要 gameDir');
  if (!store) throw new Error('startPairing 需要 store');
  if (!dataDir) throw new Error('startPairing 需要 dataDir');
  const controllerDir = path.join(path.resolve(gameDir), 'controller');
  if (!fs.existsSync(path.join(controllerDir, 'index.html')) || !fs.existsSync(path.join(controllerDir, 'setup.html'))) {
    throw new Error(`缺少手机手柄页面（应存在 ${path.join(controllerDir, 'index.html')}）`);
  }

  const certDir = path.join(dataDir, 'certs');
  const overrideIps = Array.isArray(lanIps) ? lanIps.map(String) : null;
  const currentIps = () => {
    if (overrideIps) {
      const seen = [];
      for (const ip of overrideIps) if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && !seen.includes(ip)) seen.push(ip);
      return seen;
    }
    return detectLanIps();
  };

  let activeLanIps = currentIps();
  let certs = ensureCertificates({ dir: certDir, lanIps: activeLanIps, hostname, now: now() });
  const hub = new PairHub({ store, ttlMs, now, random, sweepMs });
  const wsServers = new Set();
  let httpsServer = null;
  let setupServer = null;
  let httpsActualPort = 0;
  let setupActualPort = 0;
  let closed = false;

  /** 每次签发前刷新网络接口；IP 变化时只用同一 CA 重签服务器证书并热更新 TLS 上下文。 */
  function refreshNetwork() {
    const next = currentIps();
    const changed = next.length !== activeLanIps.length || next.some((ip, i) => ip !== activeLanIps[i]);
    if (changed || !httpsServer) {
      const nextCerts = ensureCertificates({ dir: certDir, lanIps: next, hostname, now: now() });
      if (nextCerts.serverCertPem !== certs.serverCertPem) {
        if (httpsServer && typeof httpsServer.setSecureContext === 'function') {
          httpsServer.setSecureContext({ key: nextCerts.serverKeyPem, cert: nextCerts.serverCertPem });
        }
        certs = nextCerts;
      }
      activeLanIps = next;
    }
    return activeLanIps;
  }

  function createWsHandler(kind) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD, perMessageDeflate: false });
    wsServers.add(wss);
    wss.on('connection', (ws, req, params) => {
      const channel = makeChannel(ws);
      try {
        const role = params.get('role') || '';
        const code = params.get('code') || '';
        if (kind === 'local') {
          if (role !== 'player') throw new PairError('本机网关仅接受玩家通道', { fatal: true });
          hub.attachPlayer({ code, token: params.get('token') || '', channel });
        } else {
          if (role !== 'controller') throw new PairError('该端口仅接受手机手柄通道', { fatal: true });
          hub.attachController({ code, channel });
        }
      } catch (e) {
        sendJsonWs(ws, { type: 'error', message: (e && e.message) || '配对失败' });
        try { ws.close(4001, 'rejected'); } catch (e2) { try { ws.terminate(); } catch (e3) { /* ignore */ } }
        return;
      }
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        let text = '';
        try { text = Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8'); } catch (e) { return; }
        hub.handleMessage(channel, text);
      });
      ws.on('close', () => hub.detach(channel));
      ws.on('error', () => { hub.detach(channel); });
    });
    wss.on('error', (e) => console.error('[hexrush-pairing] WebSocket 服务错误:', e.message || e));
    wss._hexKind = kind;
    return wss;
  }

  function handleUpgrade(kind) {
    return (req, socket, head) => {
      if (closed) { socket.destroy(); return; }
      const parsed = decodePathname(req.url || '/');
      if (!parsed || parsed.url.pathname !== '/ws') {
        try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); } catch (e) { /* ignore */ }
        socket.destroy();
        return;
      }
      const kindServers = [...wsServers].filter((w) => w._hexKind === kind);
      const wss = kindServers[0];
      if (!wss) { socket.destroy(); return; }
      // 浏览器页面地址来自局域网，不校验 Origin 的白名单；绑定只依赖一次性 4 位码 + WSS 加密。
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, parsed.url.searchParams);
      });
    };
  }

  const lanWss = createWsHandler('lan');
  const localWss = createWsHandler('local');
  void lanWss; void localWss;

  try {
    httpsServer = await listenWithFallback(
      () => https.createServer({ key: certs.serverKeyPem, cert: certs.serverCertPem }, createLanHttpsHandler({ controllerDir })),
      httpsPort, bindHost,
    );
    httpsActualPort = httpsServer.address().port;
    setupServer = await listenWithFallback(
      () => http.createServer(createSetupHandler({ controllerDir, getCaCertPem: () => certs.caCertPem })),
      setupPort, bindHost,
    );
    setupActualPort = setupServer.address().port;
  } catch (e) {
    hub.close();
    for (const server of [httpsServer, setupServer]) { try { if (server) server.close(); } catch (e2) { /* ignore */ } }
    throw e;
  }

  httpsServer.on('upgrade', handleUpgrade('lan'));
  httpsServer.on('clientError', (err, socket) => { try { socket.destroy(); } catch (e) { /* ignore */ } });
  setupServer.on('clientError', (err, socket) => { try { socket.destroy(); } catch (e) { /* ignore */ } });

  function issuePair(user) {
    if (closed) throw new PairError('手机手柄服务已关闭', { status: 503 });
    const userId = user && user.id;
    if (userId == null) throw new PairError('请先登录', { status: 401 });
    const ips = refreshNetwork();
    if (!ips.length) {
      throw new PairError('未检测到局域网 IP：请先把电脑和手机连接到同一个 Wi-Fi 或手机热点', { status: 400 });
    }
    const primary = ips[0];
    const { code, expiresAt } = hub.issueCode(userId);
    const wssUrl = `wss://${hostForUrl(primary)}:${httpsActualPort}/ws`;
    const bootstrapQuery = new URLSearchParams({ code, port: String(httpsActualPort), ws: wssUrl }).toString();
    const controllerUrl = `http://${hostForUrl(primary)}:${setupActualPort}/controller/setup#${bootstrapQuery}`;
    const directUrl = `https://${hostForUrl(primary)}:${httpsActualPort}/controller?code=${encodeURIComponent(code)}&ws=${encodeURIComponent(wssUrl)}`;
    return { code, controllerUrl, directUrl, expiresAt, lanIp: primary, httpsPort: httpsActualPort, setupPort: setupActualPort };
  }

  function attachPlayerGateway(server) {
    if (!server || typeof server.on !== 'function') throw new Error('attachPlayerGateway 需要 HTTP server');
    const handler = handleUpgrade('local');
    server.on('upgrade', handler);
    return () => server.removeListener('upgrade', handler);
  }

  async function close() {
    if (closed) return;
    closed = true;
    hub.close();
    for (const wss of wsServers) {
      for (const ws of wss.clients) { try { ws.terminate(); } catch (e) { /* ignore */ } }
      try { wss.close(); } catch (e) { /* ignore */ }
    }
    await Promise.all([httpsServer, setupServer].map((server) => new Promise((resolve) => {
      if (!server) return resolve();
      try { server.close(() => resolve()); } catch (e) { resolve(); }
      if (typeof server.closeAllConnections === 'function') { try { server.closeAllConnections(); } catch (e) { /* ignore */ } }
      setTimeout(resolve, 1500).unref();
    })));
  }

  return {
    hub,
    appVersion,
    issuePair,
    attachPlayerGateway,
    close,
    // 以下字段供日志/测试观察
    get httpsPort() { return httpsActualPort; },
    get setupPort() { return setupActualPort; },
    get lanIps() { return activeLanIps.slice(); },
    get caCertPem() { return certs.caCertPem; },
    get serverCertPem() { return certs.serverCertPem; },
    get certDir() { return certDir; },
    get closed() { return closed; },
  };
}

module.exports = {
  startPairing,
  detectLanIps,
  isPrivateIPv4,
  DEFAULT_PAIR_HTTPS_PORT,
  DEFAULT_PAIR_SETUP_PORT,
  MAX_WS_PAYLOAD,
};
