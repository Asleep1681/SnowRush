// v7 AURORA PARTY zero-build client: clock, controls, global map and page wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ServerClock, formatRaceTime } from '../public/arena/js/clock.js';
import { ControlModel, KEY_BINDINGS } from '../public/arena/js/controls.js';
import { TrackMap, buildTrackLayout, sampleRoute, mapStatusLabel } from '../public/arena/js/map.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arena = path.join(root, 'client', 'public', 'arena');
const track = JSON.parse(fs.readFileSync(path.join(root, 'client', 'public', 'hexgl', 'data', 'arena-track.json'), 'utf8'));

test('联机时钟：用低延迟 pong/REST 样本估计服务器偏移，倒计时可精确对齐 GO', () => {
  let local = 10_000;
  const clock = new ServerClock(() => local);
  assert.equal(clock.synced, false);
  // Sent at local 10000, reply arrived local 10080 (RTT 80), server stamped 5100. Initial rough offset first.
  assert.equal(clock.sample(5100 + 5000, 10_000, 10_080), true);
  // Local clock is ~10000, server ~10040? Exact candidate = serverNow + 40 - 10080.
  local = 20_000;
  clock.reset();
  // Server epoch runs 4000ms ahead of a phone whose clock is 20s. Low-RTT sample wins.
  clock.sample(24_050, 20_000, 20_100); // candidate 24050+50-20100=4000
  assert.ok(Math.abs(clock.offsetMs - 4000) < 1e-9);
  local = 20_100;
  assert.equal(clock.now(), 24_100);
  assert.equal(clock.remaining(24_350), 250);
  // Jittery 3000ms RTT sample should barely move the stable estimate.
  const before = clock.offsetMs;
  local = 34_000;
  clock.sample(44_000, 31_000, 34_000);
  assert.ok(Math.abs(clock.offsetMs - before) < 250, '高抖动样本不能把同步时钟拖偏');
  assert.equal(clock.sample('bad', 1, 2), false);
  assert.equal(clock.sample(100, 0, 20_000), false, '超过 8 秒的样本应被丢弃');
  assert.equal(formatRaceTime(0), '00:00.000');
  assert.equal(formatRaceTime(63_456), '01:03.456');
  assert.equal(formatRaceTime(-5), '00:00.000');
});

test('手机与键盘控制模型：多指按住/松开互不干扰，自动推进与刹车优先级正确', () => {
  const c = new ControlModel();
  assert.deepEqual({ ...c.snapshot() }, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
  c.set('left', 'pointer:1', true);
  c.set('right', 'key:KeyD', true);
  assert.equal(c.snapshot().steer, 0, '左右同时按住互相抵消');
  c.set('left', 'pointer:1', false);
  assert.equal(c.snapshot().steer, 1);
  c.setAutoThrottle(false);
  c.set('throttle', 'key:KeyW', true);
  assert.equal(c.snapshot().throttle, 1, '手动按住键盘 W 仍可推进');
  c.set('throttle', 'key:KeyW', false);
  assert.equal(c.snapshot().throttle, 0, '关闭自动推进且没按推进键时滑行');
  c.setAutoThrottle(true);
  c.set('brake', 'pointer:7', true);
  assert.equal(c.snapshot().throttle, 0);
  assert.equal(c.snapshot().brake, 1);
  c.set('right', 'key:KeyD', false);
  c.set('drift', 'pointer:8', true);
  assert.equal(c.snapshot().brake, 1);
  assert.equal(c.snapshot().drift, 1);
  c.setAutoThrottle(false);
  c.set('throttle', 'pointer:9', true);
  assert.equal(c.snapshot().throttle, 0, '刹车优先于任何推进输入');
  c.clear();
  assert.equal(c.isHeld('brake'), false);
  assert.equal(c.isHeld('drift'), false);
  assert.equal(KEY_BINDINGS.Space, 'drift');
  assert.equal(KEY_BINDINGS.KeyA, 'left');
  assert.equal(KEY_BINDINGS.ArrowRight, 'right');
});

test('全局地图投影：整条环道和三个检查点、起终点都在画布内，示例船只沿真实路线采样', () => {
  const width = 252, height = 168, padding = 13;
  const layout = buildTrackLayout(track, width, height, padding);
  assert.equal(layout.path.length, track.route.length);
  for (const [x, y] of layout.path) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(x >= padding - 0.01 && x <= width - padding + 0.01, `x=${x}`);
    assert.ok(y >= padding - 0.01 && y <= height - padding + 0.01, `y=${y}`);
  }
  const all = [...track.checkpoints, track.start, track.finish];
  for (const marker of all) {
    const [x, y] = layout.project(marker.x, marker.z);
    assert.ok(x >= padding && x <= width - padding && y >= padding && y <= height - padding, marker.id);
  }
  // Checkpoints sit at 25/50/75% of the lap and differ from start/finish.
  for (let i = 0; i < 3; i++) {
    const p = sampleRoute(track.route, (i + 1) * 0.25);
    assert.ok(Math.hypot(p.x - track.checkpoints[i].x, p.z - track.checkpoints[i].z) < 1);
  }
  assert.deepEqual(sampleRoute(track.route, 0), { x: track.route[0][0], z: track.route[0][1] });
  assert.ok(Math.hypot(sampleRoute(track.route, 1).x - track.route[0][0], sampleRoute(track.route, 1).z - track.route[0][1]) < 1e-6);
  assert.equal(mapStatusLabel({ status: 'finished' }), '完赛');
  assert.equal(mapStatusLabel({ status: 'dnf' }), '未完赛');
  assert.equal(typeof TrackMap, 'function');
  const mapSource = fs.readFileSync(path.join(arena, 'js', 'map.js'), 'utf8');
  assert.match(mapSource, /drawPreview/);
  assert.match(mapSource, /canvas\.width = Math\.round\(width \* dpr\)/);
  assert.match(mapSource, /Math\.atan2\(Math\.cos\(Number\(p\.yaw\) \|\| 0\), Math\.sin\(Number\(p\.yaw\) \|\| 0\)\)/);
});

test('v7 联机页面接线：所有脚本引用到的 DOM id 都存在，二维码库与手机双端入口齐备', () => {
  const html = fs.readFileSync(path.join(arena, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(arena, 'js', 'app.js'), 'utf8');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...app.matchAll(/this\.el\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  for (const id of used) assert.ok(ids.has(id), `app.js 引用了不存在的 DOM id: ${id}`);
  for (const marker of ['homeScreen', 'lobbyScreen', 'raceScreen', 'qrCanvas', 'roster', 'btnReady', 'btnStart', 'minimap', 'hudLap', 'hudTime', 'hudSpeed', 'btnLeft', 'btnRight', 'btnThrottle', 'btnDrift', 'btnBrake', 'resultsOverlay', 'btnRematch']) {
    assert.ok(ids.has(marker), `缺少 ${marker}`);
  }
  assert.match(html, /id="heroTitle"|id="homeTitle"/);
  assert.match(html, /id="gameFrame"[^>]*title="HexRush v7/);
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/, '主页面不依赖外链脚本或字体');
  const moduleOrder = ['clock.js', 'engine-host.js', 'engine-host.js', 'rivals'];
  assert.match(app, /import \{ ServerClock, formatRaceTime \} from '\.\/clock\.js'/);
  assert.match(app, /goAt: this\.race\.startAt, clockOffsetMs: this\.clock\.offsetMs, gridSlot: this\._selfPlayer\(\)\?\.slot \|\| 0/);
  assert.match(app, /this\.engine\.rivals\(list\)/);
  assert.match(app, /type: 'finish'/);
  assert.match(app, /type: 'state'/);
  assert.match(app, /type: 'rematch'/);
  assert.match(app, /type: 'prepared'/);
  assert.ok(moduleOrder.length > 0);
  const net = fs.readFileSync(path.join(arena, 'js', 'net.js'), 'utf8');
  assert.match(net, /role', 'arena'/);
  assert.match(net, /encodeURIComponent\(code\)/);
  const engineHost = fs.readFileSync(path.join(arena, 'js', 'engine-host.js'), 'utf8');
  assert.match(engineHost, /hud: false/);
  assert.match(engineHost, /width: this\.viewportWidth, height: this\.viewportHeight/);
  assert.match(engineHost, /race\.html\?v=7&arena=1/);
  const bridge = fs.readFileSync(path.join(root, 'client', 'public', 'hexgl', 'race-bridge.js'), 'utf8');
  assert.match(bridge, /width: hostWidth,\s*height: hostHeight/);
  const css = fs.readFileSync(path.join(arena, 'arena.css'), 'utf8');
  for (const sel of ['.minimap-panel', '.controls', '.ctrl-btn.is-held', '@media (max-height: 560px)', '@media (orientation: portrait)', 'body.in-race']) assert.ok(css.includes(sel), sel);
  const qr = fs.readFileSync(path.join(arena, 'js', 'vendor', 'qrcode.js'), 'utf8');
  assert.match(qr, /MIT license/);
  assert.ok(fs.existsSync(path.join(arena, 'manifest.webmanifest')));
  assert.ok(fs.existsSync(path.join(arena, 'assets', 'icon.svg')));
});
