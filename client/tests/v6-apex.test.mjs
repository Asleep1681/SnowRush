// v6 AURORA WEAVE + overboost + landing guardian: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const hexgl = path.join(root, 'client', 'public', 'hexgl');
const sha = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'design', 'exports', 'apex-circuit.json'), 'utf8'));

test('v6 AURORA WEAVE：三枚交替胶囊障碍真实刻入两套碰撞图，R=160 只撞不毁', () => {
  assert.equal(manifest.version, 6);
  assert.equal(manifest.barriers.length, 3);
  assert.deepEqual(manifest.barriers.map((b) => b.side), [1, -1, 1], '必须在宽直道上左右交替强制S弯');
  const stations = manifest.barriers.map((b) => b.station);
  assert.ok(stations[1] - stations[0] > 1.5 && stations[2] - stations[1] > 1.5, '障碍应有可操作的间距');
  const hashes = new Set();
  for (const folder of ['textures', 'textures.full']) {
    const o = manifest.outputs[folder];
    const file = path.join(root, o.collision);
    assert.equal(sha(file), o.collisionSha256);
    assert.equal(fs.statSync(file).size, o.collisionBytes);
    assert.ok(o.blockedPixels > 500 && o.blockedPixels < 1000, `阻断像素 ${o.blockedPixels}`);
    hashes.add(o.collisionSha256);
  }
  assert.equal(hashes.size, 1);
  const gen = fs.readFileSync(path.join(root, 'tools', 'build-apex-circuit.py'), 'utf8');
  assert.match(gen, /out\[hit\] = \(160, 0, 0\)/);
  assert.match(gen, /Only carve pavement pixels/);
  const ship = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'ShipControls.js'), 'utf8');
  // fall/destroy branch requires R<128; our barriers deliberately use R=160.
  assert.match(ship, /fall\(\)/);
});

test('v6 弯道数据：生成到经典脚本，位置/切向/侧向均为有限数且渲染模块已接线', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(hexgl, 'data', 'aurora-chicanes.js'), 'utf8'), sandbox);
  const D = sandbox.window.HEXRUSH_CHICANES;
  assert.equal(D.version, 6);
  assert.equal(D.barriers.length, 3);
  for (let i = 0; i < D.barriers.length; i++) {
    const b = D.barriers[i], m = manifest.barriers[i];
    assert.equal(b.id, m.id);
    for (const k of ['x', 'z', 'tx', 'tz', 'rx', 'rz', 'inner', 'outer', 'radius', 'visualRadius']) assert.ok(Number.isFinite(b[k]), `${b.id}.${k}`);
    assert.ok(Math.abs(b.tx * b.rx + b.tz * b.rz) < 1e-5, '切向与径向应正交');
    assert.ok(Math.abs(Math.hypot(b.tx, b.tz) - 1) < 1e-5);
  }
  const html = fs.readFileSync(path.join(hexgl, 'race.html'), 'utf8');
  const seq = ['data/aurora-chicanes.js', 'hexrush-chicanes.js', 'hexrush-arena.js'].map((s) => html.indexOf(s));
  assert.ok(seq.every((v) => v >= 0));
  assert.deepEqual([...seq].sort((a, b) => a - b), seq);
  const ch = fs.readFileSync(path.join(hexgl, 'hexrush-chicanes.js'), 'utf8');
  assert.match(ch, /group\.useQuaternion = true/);
  assert.match(ch, /CylinderGeometry/);
  const arena = fs.readFileSync(path.join(hexgl, 'hexrush-arena.js'), 'utf8');
  assert.match(arena, /hexrushChicanes\.build/);
  assert.match(arena, /hexrushChicanes\.update/);
});

test('v6 飞坡防坠：切向三次Bezier进近 + 落地朝向主路 + 120帧着陆引导', () => {
  const jumps = fs.readFileSync(path.join(hexgl, 'hexrush-jumps.js'), 'utf8');
  const ship = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'ShipControls.js'), 'utf8');
  assert.match(jumps, /nearestRouteTangent/);
  assert.match(jumps, /landingDir: landDir, cp1: cp1, cp2: cp2, pathLength/);
  assert.match(ship, /Tangent-aware cubic Bézier plan path/);
  assert.match(ship, /this\.dummy\.quaternion\.set\(0, Math\.sin\(yaw \* 0\.5\), 0, Math\.cos\(yaw \* 0\.5\)\)/);
  assert.match(ship, /js\.assistFrames = 120/);
  assert.match(ship, /landingAssistSteer/);
  assert.match(ship, /Math\.abs\(steer\) >= 0\.15/);
});

test('v6 增压模型：漂移持续掉速、势能阈值、加速带3秒/漂移2秒平台后线性回落', () => {
  const ship = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'ShipControls.js'), 'utf8');
  const hex = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'HexGL.js'), 'utf8');
  assert.match(ship, /this\.driftSpeedLoss = 0\.03/);
  assert.match(ship, /this\.driftMinCharge = 0\.30/);
  assert.match(ship, /this\.speed -= this\.driftSpeedLoss \* drift \* dt/);
  assert.match(ship, /applyOverBoost = function\(amount, holdFrames, source\)/);
  assert.match(ship, /this\.boostHold = Math\.max\(0\.0, this\.boostHold - dt\)/);
  assert.match(ship, /this\.boost -= this\.boosterDecay \* dt/);
  assert.match(ship, /applyOverBoost\(1\.0, 180, 'boost-pad'\)/);
  assert.match(ship, /applyOverBoost\(1\.0, 120, 'drift'\)/);
  assert.match(ship, /this\.speed = Math\.max\(this\.speed, Math\.min\(this\.maxSpeed, this\.hardSpeedCap\)\)/);
  assert.match(hex, /c\.boosterDecay = 0\.0125/);
  assert.match(hex, /c\.driftYawBoost = 0\.55/);
  const bridge = fs.readFileSync(path.join(hexgl, 'race-bridge.js'), 'utf8');
  assert.match(bridge, /jumping: !!\(ship && ship\.jumpSystem && ship\.jumpSystem\.active\)/);
});
