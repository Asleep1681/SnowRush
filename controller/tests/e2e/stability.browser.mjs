// 10 分钟稳定性自动化测试（真实浏览器页面 + mock 网关，无第三方依赖）
// 用途：持续运行手机手柄页（?code=1234&ws=same&autostart=1，摇杆模式静止输入），每 30 秒采样：
//   - 页面 seq / 连接状态 / 延迟 / JS 堆内存
//   - mock 网关：累计输入数、seq 缺口/回退、连接与配对次数、心跳次数
// 运行：在 controller 目录执行 `node tests/e2e/stability.browser.mjs`（默认 10 分钟，可加 --ms 60000 缩短自检）
// 产物：tests/e2e/stability-report.json（本脚本位于 tests/e2e/ 下；可用 --out <文件> 写到其他文件，避免覆盖正式记录）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createMockServer } from '../../tools/mock-ws-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_ARG = (() => {
  const i = process.argv.indexOf('--out');
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.cwd(), process.argv[i + 1]) : null;
})();
const REPORT_PATH = OUT_ARG || path.join(__dirname, 'stability-report.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argValue(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1]) return Number(process.argv[i + 1]);
  return fallback;
}
const DURATION_MS = argValue('ms', 10 * 60 * 1000);
const SAMPLE_MS = 30 * 1000;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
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

const report = {
  startedAt: new Date().toISOString(),
  plannedDurationMs: DURATION_MS,
  sampleIntervalMs: SAMPLE_MS,
  samples: [],
  error: null,
  summary: null
};

const chromePath = findChrome();
if (!chromePath) {
  console.error('未找到 Chrome/Edge，请设置 CHROME_PATH。稳定性测试未执行。');
  process.exit(2);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowline-stability-'));
const debugPort = await freePort();
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows', '--remote-debugging-port=' + debugPort,
  '--remote-allow-origins=*', '--user-data-dir=' + tmpDir, '--window-size=844,390', 'about:blank'
], { stdio: 'ignore' });

let mock = null;
let ws = null;
let pendingId = 0;
const pending = new Map();
const consoleIssues = [];

function cdpSend(method, params) {
  const id = ++pendingId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
async function evalJs(expression) {
  const r = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('页面脚本异常: ' + (r.exceptionDetails.text || ''));
  return r.result ? r.result.value : undefined;
}

try {
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (r.ok) { report.chromeVersion = (await r.json()).Browser; break; }
    } catch (e) { /* wait */ }
    await sleep(100);
  }

  mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234'] });
  const base = await mock.listen();
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      consoleIssues.push({ kind: 'exception', text: (d.exception && (d.exception.description || d.exception.value)) || d.text });
    } else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry || {};
      if (e.level === 'error' && e.source !== 'intervention') consoleIssues.push({ kind: 'log.' + e.source, text: e.text });
    }
  });
  await cdpSend('Page.enable');
  await cdpSend('Runtime.enable');
  await cdpSend('Log.enable');
  await cdpSend('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await cdpSend('Page.navigate', { url: `${base.httpUrl}/controller/?code=1234&ws=same&autostart=1` });
  for (let i = 0; i < 100; i++) {
    try {
      const ok = await evalJs(`!!(window.__controller && window.__controller.getSnapshot().connState === 'paired')`);
      if (ok) break;
    } catch (e) { /* loading */ }
    await sleep(100);
  }

  const startHr = process.hrtime.bigint();
  const wallStart = Date.now();
  let lastSampleAt = Date.now();
  let lastSeq = 0;

  const sample = async () => {
    const now = Date.now();
    const elapsedMs = now - wallStart;
    const snap = await evalJs(`window.__controller.getSnapshot()`);
    const st = mock.snapshot();
    const mem = await evalJs(`(performance && performance.memory) ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null`);
    const s = {
      elapsedMs,
      intervalMs: now - lastSampleAt,
      connState: snap.connState,
      mode: snap.mode,
      seq: snap.seq,
      deltaSeq: snap.seq - lastSeq,
      pageRateHz: Math.round(((snap.seq - lastSeq) / ((now - lastSampleAt) / 1000)) * 10) / 10,
      rtt: snap.rtt == null ? null : Math.round(snap.rtt * 10) / 10,
      serverInputs: st.inputs,
      serverRateHz: st.inputRateHz,
      avgIntervalMs: st.avgIntervalMs,
      seqGaps: st.seqGaps,
      seqRegress: st.seqRegress,
      pings: st.pings,
      connections: st.connections,
      pairedSessions: st.pairedSessions,
      errored: st.errors + st.invalidFields,
      heapUsedMB: mem ? Math.round((mem.used / 1048576) * 100) / 100 : null,
      heapTotalMB: mem ? Math.round((mem.total / 1048576) * 100) / 100 : null
    };
    lastSampleAt = now;
    lastSeq = snap.seq;
    report.samples.push(s);
    console.log(`[${String(Math.round(elapsedMs / 1000)).padStart(4)}s] seq=${s.seq} rate=${s.pageRateHz}Hz rtt=${s.rtt}ms inputs=${s.serverInputs} gaps=${s.seqGaps} regress=${s.seqRegress} pings=${s.pings} conn=${s.connections} state=${s.connState} heap=${s.heapUsedMB}MB`);
    return s;
  };

  await sleep(2000);
  await sample();
  while (Date.now() - wallStart < DURATION_MS) {
    const remain = DURATION_MS - (Date.now() - wallStart);
    await sleep(Math.min(SAMPLE_MS, Math.max(200, remain)));
    if (Date.now() - wallStart >= DURATION_MS - 500) break;
    await sample();
  }
  await sample(); // 最后一次采样

  const totalMs = Number(process.hrtime.bigint() - startHr) / 1e6;
  const finalSnap = await evalJs(`window.__controller.getSnapshot()`);
  const finalStats = mock.snapshot();
  const samples = report.samples;
  const rates = samples.slice(1).map((x) => x.pageRateHz).filter((x) => x > 0);
  const rtts = samples.map((x) => x.rtt).filter((x) => typeof x === 'number');
  const heaps = samples.map((x) => x.heapUsedMB).filter((x) => typeof x === 'number');
  const allPaired = samples.every((x) => x.connState === 'paired');
  report.summary = {
    durationSec: Math.round(totalMs / 100) / 10,
    sampleCount: samples.length,
    startSeq: samples[0].seq,
    endSeq: finalSnap.seq,
    pageTotalInputs: finalSnap.seq - samples[0].seq,
    avgRateHz: Math.round(((finalSnap.seq - samples[0].seq) / (totalMs / 1000)) * 100) / 100,
    minIntervalRateHz: rates.length ? Math.min.apply(null, rates) : null,
    maxIntervalRateHz: rates.length ? Math.max.apply(null, rates) : null,
    avgIntervalRateHz: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : null,
    serverInputs: finalStats.inputs,
    serverConnections: finalStats.connections,
    serverPairedSessions: finalStats.pairedSessions,
    serverRejected: finalStats.rejected,
    serverPings: finalStats.pings,
    seqGaps: finalStats.seqGaps,
    seqMissing: finalStats.seqMissing,
    seqRegress: finalStats.seqRegress,
    errored: finalStats.errors + finalStats.invalidFields,
    allSamplesPaired: allPaired,
    rtt: rtts.length ? { min: Math.min.apply(null, rtts), max: Math.max.apply(null, rtts), avg: Math.round((rtts.reduce((a, b) => a + b, 0) / rtts.length) * 10) / 10, count: rtts.length } : null,
    heapUsedMB: heaps.length ? { first: heaps[0], last: heaps[heaps.length - 1], min: Math.min.apply(null, heaps), max: Math.max.apply(null, heaps) } : null,
    consoleIssues: consoleIssues.length
  };
  console.log('\n稳定性测试汇总：');
  console.log(JSON.stringify(report.summary, null, 2));
} catch (err) {
  report.error = err && err.stack ? err.stack : String(err);
  console.error('稳定性测试异常：', err);
} finally {
  report.finishedAt = new Date().toISOString();
  report.consoleIssues = consoleIssues;
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  try { if (ws) ws.close(); } catch (e) { /* ignore */ }
  try { chrome.kill(); } catch (e) { /* ignore */ }
  try { if (mock) await mock.close(); } catch (e) { /* ignore */ }
  await sleep(300);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
const sum = report.summary;
const ok = !report.error && sum && sum.seqGaps === 0 && sum.seqRegress === 0 && sum.serverConnections === 1 && sum.allSamplesPaired && sum.errored === 0;
process.exit(ok ? 0 : 1);
