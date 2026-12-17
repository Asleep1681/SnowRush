// HTTPS / WSS 路径验证（桌面 Chrome 无头模式 + 自签证书 + --ignore-certificate-errors）
// 验证：https 页面加载、ws=same 推导为 wss://同源:端口/ws、配对成功、输入持续发送且服务端无缺口。
// 注意：此脚本只证明“页面与连接在 HTTPS/WSS 下可工作”；手机（Android/iOS）上信任自签证书/根 CA 的
//       真实流程需按 docs/controller-https.md 人工操作，属于未实测项。
// 运行（在 controller 目录，需先生成 certs/dev-cert.pem 与 dev-key.pem）：
//   node tools/gen-cert.mjs
//   node tests/e2e/https.browser.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createMockServer } from '../../tools/mock-ws-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CERT = path.resolve(__dirname, '..', '..', 'certs', 'dev-cert.pem');
const KEY = path.resolve(__dirname, '..', '..', 'certs', 'dev-key.pem');
const REPORT_PATH = path.join(__dirname, 'https-report.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}
const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

const report = { startedAt: new Date().toISOString(), checks: [], error: null };
function check(id, ok, detail) {
  report.checks.push({ id, ok: !!ok, detail: detail == null ? '' : String(detail) });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + id + (detail != null ? '  — ' + detail : ''));
}

if (!fs.existsSync(CERT) || !fs.existsSync(KEY)) {
  console.error('未找到 certs/dev-cert.pem 或 certs/dev-key.pem，请先执行: node tools/gen-cert.mjs');
  process.exit(2);
}
const chromePath = findChrome();
if (!chromePath) {
  console.error('未找到 Chrome/Edge，请设置 CHROME_PATH。HTTPS 验证未执行。');
  process.exit(2);
}

let mock = null;
let chrome = null;
let tmpDir = null;
try {
  mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234'], tls: { cert: CERT, key: KEY } });
  const base = await mock.listen();
  report.httpsBase = base.httpUrl;
  report.wssUrl = base.wsUrl;

  const port = await freePort();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowline-https-'));
  chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--ignore-certificate-errors', // 自签证书：桌面验证用；手机端必须按文档信任证书
    '--remote-debugging-port=' + port, '--remote-allow-origins=*', '--user-data-dir=' + tmpDir,
    '--window-size=844,390', 'about:blank'
  ], { stdio: 'ignore' });
  let ver = null;
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) { ver = await r.json(); break; }
    } catch (e) { /* wait */ }
    await sleep(100);
  }
  report.chromeVersion = ver && ver.Browser;

  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('CDP 连接失败')), { once: true }); });
  let nextId = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      errors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
    }
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'eval error');
    return r.result ? r.result.value : undefined;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await send('Page.navigate', { url: `${base.httpUrl}/controller/?code=1234&ws=same&autostart=1` });

  let snap = null;
  for (let i = 0; i < 100; i++) {
    try {
      const raw = await evalJs('JSON.stringify(window.__controller ? window.__controller.getSnapshot() : null)');
      snap = raw ? JSON.parse(raw) : null;
      if (snap && snap.connState === 'paired') break;
    } catch (e) { /* navigating */ }
    await sleep(100);
  }
  check('H1 https 页面可加载并完成配对', snap && snap.connState === 'paired' && snap.statusText === '已连接', snap ? `state=${snap.connState}, status=${snap.statusText}` : '未加载');
  check('H2 页面协议为 https:（安全上下文）', await evalJs('window.isSecureContext === true && location.protocol === "https:"'), await evalJs('location.protocol + " secure=" + window.isSecureContext'));
  check('H3 ?ws=same 在 https 下自动推导为 wss://同源:端口/ws', snap && /^wss:\/\/[^/]+\/ws\?role=controller&code=1234$/.test(snap.wsUrl), snap && snap.wsUrl);
  await sleep(1500);
  const s1 = JSON.parse(await evalJs('JSON.stringify(window.__controller.getSnapshot())'));
  const st = mock.snapshot();
  check('H5 wss 下输入经 TLS 正常送达服务端', s1.seq >= 30 && st.inputs >= 30 && st.seqGaps === 0 && st.connections === 1, `page seq=${s1.seq}, server inputs=${st.inputs}, gaps=${st.seqGaps}`);
  check('H6 wss 下延迟探测正常', typeof s1.rtt === 'number' && s1.rtt >= 0, `rtt=${s1.rtt}ms`);
  check('H7 页面无 JS 异常', errors.length === 0, errors.join(' | ') || '无');

  // 不带 ws 参数：默认应连接 wss://<页面主机名>:9443/ws（正式网关地址约定）
  await send('Page.navigate', { url: `${base.httpUrl}/controller/?code=1234&autostart=1` });
  let defaultUrl = '';
  for (let i = 0; i < 60; i++) {
    try {
      defaultUrl = await evalJs('(window.__controller && window.__controller.getSnapshot().wsUrl) || ""') || '';
      if (defaultUrl) break;
    } catch (e) { /* navigating */ }
    await sleep(100);
  }
  check('H8 未指定 ws 参数时默认连接 wss://<主机名>:9443/ws?role=controller&code=1234', defaultUrl === 'wss://localhost:9443/ws?role=controller&code=1234', defaultUrl);

  ws.close();
} catch (err) {
  report.error = err && err.stack ? err.stack : String(err);
  console.error('HTTPS 验证异常：', err);
} finally {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  try { if (chrome) chrome.kill(); } catch (e) { /* ignore */ }
  try { if (mock) await mock.close(); } catch (e) { /* ignore */ }
  await sleep(300);
  try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
const failed = report.checks.filter((c) => !c.ok).length;
process.exit(report.error || failed ? 1 : 0);
