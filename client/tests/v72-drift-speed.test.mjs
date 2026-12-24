// v7.2 drift speed model: drift release = current speed + 100 (never a fixed 700).
// Runs the real ShipControls.js physics headless in a minimal THREE stub so the
// assertion is behavioural, not a source regex. node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const hexgl = path.join(root, 'client', 'public', 'hexgl');
const read = (rel) => fs.readFileSync(path.join(hexgl, rel), 'utf8');
const DT = 1; // 60 Hz frame; HexGL feeds dt = delta/16.6

class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  addSelf(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  subSelf(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  isZero() { return this.x === 0 && this.y === 0 && this.z === 0; }
  lerpSelf(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
}
class Quat {
  constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
  set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  normalize() { const l = Math.hypot(this.x, this.y, this.z, this.w) || 1; this.x /= l; this.y /= l; this.z /= l; this.w /= l; return this; }
  multiplySelf(q) {
    const { x: ax, y: ay, z: az, w: aw } = this, { x: bx, y: by, z: bz, w: bw } = q;
    this.x = aw * bx + ax * bw + ay * bz - az * by;
    this.y = aw * by - ax * bz + ay * bw + az * bx;
    this.z = aw * bz + ax * by - ay * bx + az * bw;
    this.w = aw * bw - ax * bx - ay * by - az * bz;
    return this;
  }
}
class Mat4 {
  identity() { return this; }
  setPosition() { return this; }
  setRotationFromQuaternion() { return this; }
  applyMatrix() { return this; }
  rotateByAxis() { return this; }
  rotateAxis() { return this; }
}
class Obj3D {
  constructor() {
    this.position = new V3();
    this.quaternion = new Quat();
    this.matrix = new Mat4();
  }
  translateX(x) { this.position.x += x; }
  translateY(y) { this.position.y += y; }
  translateZ(z) { this.position.z += z; }
  applyMatrix() {}
  updateMatrixWorld() {}
}
function makeSandbox() {
  const audio = { play() {}, stop() {}, setListenerPos() {}, setListenerVelocity() {} };
  const sandbox = {
    THREE: { Vector3: V3, Quaternion: Quat, Object3D: Obj3D },
    bkcore: { hexgl: {}, Audio: audio, controllers: {} },
    window: { addEventListener() {} },
    document: {},
    Math, Number, Object, Array, console, setTimeout, clearTimeout,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('bkcore/hexgl/ShipControls.js'), sandbox);
  vm.runInNewContext(read('bkcore/hexgl/HexGL.js'), sandbox);
  return sandbox;
}
function newShip(sandbox, difficulty) {
  const { bkcore } = sandbox;
  const ctx = { document: { addEventListener() {} }, controlType: 0, width: 800, height: 600 };
  const ship = new bkcore.hexgl.ShipControls(ctx);
  const mesh = { position: new V3(), matrix: new Mat4(), applyMatrix() {}, updateMatrixWorld() {}, martixAutoUpdate: false };
  ship.control(mesh);
  ship.reset(new V3(0, 0, 0), new V3(0, 0, 0));
  // Non-boost, non-collision map so boosterCheck() runs its hold/decay logic.
  ship.collisionMap = {
    loaded: true,
    pixels: { width: 2048, height: 2048 },
    getPixel: () => ({ r: 0, g: 0, b: 0 }),
    getPixelBilinear: () => ({ r: 255, g: 255, b: 255 }),
  };
  // Apply the exact in-game tuning table for this difficulty.
  bkcore.hexgl.HexGL.prototype.tweakShipControls.call({ difficulty, godmode: false, components: { shipControls: ship } });
  ship.externalInput = { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 };
  return ship;
}
const live = (ship) => ship.speed + ship.boost;
function step(ship, n, input) {
  for (let i = 0; i < n; i++) {
    if (input) ship.externalInput = input;
    ship.update(DT);
  }
}

for (const difficulty of [0, 1]) {
  const label = difficulty === 1 ? '专业' : '新秀';

  test(`v7.2 漂移释放（${label}）：从满速漂移后松手 = 松手时速度 + 100，不是固定 700`, () => {
    const sandbox = makeSandbox();
    const ship = newShip(sandbox, difficulty);
    step(ship, 600, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    assert.ok(Math.abs(ship.speed - 6.0) < 1e-6, '全油门应到达基础硬上限 600');

    // Hold a charged drift (steer=1 so charge fills fast) for 45 frames.
    const driftInput = { steer: 1, throttle: 1, brake: 0, airbrake: 0, drift: 1 };
    step(ship, 45, driftInput);
    assert.equal(ship.isDrifting(), true, '按住漂移应进入漂移状态');
    assert.ok(ship.driftCharge >= ship.driftMinCharge, '45 帧满舵漂移应达到释放阈值');
    const baseBeforeRelease = ship.speed;
    assert.ok(baseBeforeRelease < 5.9, `漂移应真实掉速（松手前基础速度 ${baseBeforeRelease}）`);

    // Release: one frame back to straight throttle.
    step(ship, 1, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    assert.equal(ship.stats.driftBoosts, 1, '清洁漂移松手应触发一次漂移增压');
    // Only the single throttle tick (thrust*dt) may be added on top of the
    // recorded release speed; the surge itself is exactly +1.00.
    const releasedAt = ship.stats.lastDriftBaseSpeed;
    assert.ok(releasedAt - baseBeforeRelease >= -1e-9 && releasedAt - baseBeforeRelease <= ship.thrust * DT + 1e-9,
      `记录的基础速度应为松手瞬间速度（记录 ${releasedAt}，松手前 ${baseBeforeRelease}）`);
    const afterLive = live(ship);
    assert.ok(Math.abs(afterLive - (releasedAt + 1.0)) < 1e-9,
      `松手后实时速度应为 基础速度+1.0（实际 ${afterLive.toFixed(4)}，期望 ${(releasedAt + 1.0).toFixed(4)}）`);
    assert.ok(afterLive < 6.99, `基础速度未到 600 时不应被硬拉到 700（实际 ${(afterLive * 100).toFixed(1)} km/h）`);

    // The +100 plateau must persist for ~2 s (120 frames) and then decay.
    step(ship, 110, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    assert.ok(live(ship) > 6.5, '平台期内应保持基础速度 +100');
    step(ship, 260, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    assert.equal(ship.boost, 0, '平台期结束后增压应衰减归零');
    assert.ok(Math.abs(ship.speed - 6.0) < 1e-6, '衰减结束后回到正常 600 上限');
  });

  test(`v7.2 漂移释放（${label}）：中速松手 = 中速 + 100（旧逻辑会瞬间抬到 700）`, () => {
    const sandbox = makeSandbox();
    const ship = newShip(sandbox, difficulty);
    step(ship, 600, { steer: 0, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    // Coast down from full speed (no throttle) until the ship is clearly below top speed.
    let guard = 0;
    while (ship.speed > 5.1 && guard++ < 200) step(ship, 1, { steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });
    const cruise = ship.speed;
    assert.ok(cruise <= 5.1 && cruise > 4.5, `滑行应落在中速区间（实际 ${cruise}）`);

    // Drift with full steer for 40 frames (charge rate is speed-independent).
    step(ship, 40, { steer: 1, throttle: 0, brake: 0, airbrake: 0, drift: 1 });
    assert.ok(ship.driftCharge >= ship.driftMinCharge);
    const baseBeforeRelease = ship.speed;
    assert.ok(baseBeforeRelease > 1.0 && baseBeforeRelease < cruise, '中速漂移仍应扣速');

    step(ship, 1, { steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });
    assert.equal(ship.stats.driftBoosts, 1);
    const releasedAt = ship.stats.lastDriftBaseSpeed;
    const afterLive = live(ship);
    assert.ok(releasedAt <= baseBeforeRelease + 1e-9 && releasedAt >= baseBeforeRelease - ship.airResist * DT - 1e-9,
      '记录的基础速度应为松手瞬间速度');
    assert.ok(Math.abs(afterLive - (releasedAt + 1.0)) < 1e-9,
      `松手后实时速度应为 基础速度+1.0（实际 ${afterLive}，期望 ${releasedAt + 1.0}）`);
    assert.ok(afterLive < 6.0, `中低速漂移松手不应被抬到 700（实际 ${(afterLive * 100).toFixed(1)} km/h）`);
  });
}

test('v7.2 漂移不再把基础速度重置为 600；绝对上限仍是 700', () => {
  const ship = read('bkcore/hexgl/ShipControls.js');
  assert.doesNotMatch(ship, /this\.speed = Math\.max\(this\.speed, Math\.min\(this\.maxSpeed, this\.hardSpeedCap\)\);/,
    '松手时不得再把基础速度硬抬到 hardSpeedCap（固定 700 的来源）');
  assert.match(ship, /this\.applyOverBoost\(1\.0, 120, 'drift'\)/);
  assert.match(ship, /this\.speed = Math\.max\(0\.0, Math\.min\(this\.speed, this\.maxSpeed, this\.hardSpeedCap\)\)/);
  assert.match(ship, /this\.boost = Math\.min\(this\.boost, 1\.0, Math\.max\(0\.0, this\.overSpeedCap - this\.speed\)\)/);
});

test('v7.2 单人与多人共用同一份 ShipControls 与 race.html 引擎', () => {
  const bridge = read('race-bridge.js');
  const host = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'js', 'engine-host.js'), 'utf8');
  const single = fs.readFileSync(path.join(root, 'client', 'src', 'main.js'), 'utf8');
  const raceHtml = read('race.html');
  // Both the single-player page and the arena host boot the same vendored engine.
  assert.match(bridge, /ShipControls/);
  assert.match(host, /hexgl\/race\.html/);
  assert.match(single, /hexgl\/race\.html|config\.engine\.page|engine\.page/);
  assert.match(raceHtml, /bkcore\/hexgl\/ShipControls\.js/);
  // Drift input is forwarded identically by both bridges.
  assert.match(bridge, /drift/);
  assert.match(host, /drift/);
  // The single-player tuned page and arena iframe share the same drift tuning (no per-mode override).
  const mainSrc = single;
  assert.doesNotMatch(mainSrc, /driftBoostRatio|driftMinCharge|driftSpeedLoss|applyOverBoost/, '单人主程序不得覆盖引擎漂移调校');
  assert.doesNotMatch(host, /driftBoostRatio|driftMinCharge|driftSpeedLoss|applyOverBoost/, '联机宿主不得覆盖引擎漂移调校');
});
