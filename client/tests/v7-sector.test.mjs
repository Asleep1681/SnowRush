// v7 AURORA SECTOR CIRCUIT: road-integrated dividers, real checkpoints, clear start.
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
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'design', 'exports', 'circuit-v7.json'), 'utf8'));
const arenaTrack = JSON.parse(fs.readFileSync(path.join(hexgl, 'data', 'arena-track.json'), 'utf8'));
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(hexgl, 'data', 'aurora-v7.js'), 'utf8'), sandbox);
const DATA = sandbox.window.HEXRUSH_CIRCUIT_V7;
// hexrush-sectors uses globalThis as its root under Node.
const sectorsBox = { window: sandbox.window, THREE: {} };
sectorsBox.globalThis = sectorsBox;
vm.runInNewContext(fs.readFileSync(path.join(hexgl, 'hexrush-sectors.js'), 'utf8'), sectorsBox);
const sectors = sectorsBox.window.bkcore.hexgl.hexrushSectors;
const route = arenaTrack.route;
const N = route.length - 1;

function routePoint(i) {
  const a = route[((i % N) + N) % N];
  return { x: a[0], z: a[1] };
}

function driveRoute(tracker, from, to, step = 0.2) {
  const events = [];
  for (let s = from; s <= to + 1e-9; s += step) {
    const i = Math.floor(s), t = s - i;
    const a = route[i % N], b = route[(i + 1) % N];
    const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
    const evt = tracker.update(x, z, s * 500);
    if (evt) events.push({ ...evt, routeIndex: +s.toFixed(2) });
  }
  return events;
}

test('v7 赛道改版：删除起点障碍，只保留两枚一体化路障并真实刻入两套碰撞图', () => {
  assert.equal(manifest.version, 7);
  assert.equal(manifest.removedBarriers.length, 1);
  assert.equal(manifest.removedBarriers[0].routeIndex, 1.25);
  assert.equal(manifest.barriers.length, 2, '旧起点 weave-1 必须彻底删除，仅保留后两枚并重做');
  assert.deepEqual(manifest.barriers.map((b) => b.id), ['divider-1', 'divider-2']);
  assert.deepEqual(manifest.barriers.map((b) => b.side), [-1, 1]);
  assert.ok(manifest.startClearRadius >= 300);
  const start = manifest.grid;
  for (const b of manifest.barriers) {
    const d = Math.hypot(b.x - start.x, b.z - start.z);
    assert.ok(d > manifest.startClearRadius, `${b.id} 距起点 ${d.toFixed(1)}，不得侵入发车净空`);
    assert.ok(b.outer >= 60 && b.anchorOuter >= b.outer, '路障须锚定到外侧路肩护栏');
    assert.ok(b.topHeight <= 4 && b.topHeight > 0, '低矮路缘式障碍不应再是高耸圆管');
    for (const k of ['x', 'z', 'tx', 'tz', 'rx', 'rz']) assert.ok(Number.isFinite(b[k]));
    assert.ok(Math.abs(b.tx * b.rx + b.tz * b.rz) < 1e-5);
  }
  const hashes = new Set();
  for (const folder of ['textures', 'textures.full']) {
    const o = manifest.outputs[folder];
    const file = path.join(root, o.collision);
    assert.ok(file.endsWith('collision-aurora.png'));
    assert.equal(sha(file), o.collisionSha256);
    assert.equal(fs.statSync(file).size, o.collisionBytes);
    assert.ok(o.blockedPixels > 180 && o.blockedPixels < 350, `新路障阻断像素 ${o.blockedPixels}`);
    hashes.add(o.collisionSha256);
  }
  assert.equal(hashes.size, 1);
  assert.match(fs.readFileSync(path.join(hexgl, 'hexrush-arena.js'), 'utf8'), /hexrushRoadworks\.build/);
});

test('v7 起点净空与路障融合：碰撞图在起点 300 单位内没有新墙，路障主体使用铺装贴图与裙边', () => {
  const gen = fs.readFileSync(path.join(root, 'tools', 'build-v7-circuit.py'), 'utf8');
  assert.match(gen, /out\[hit\] = \(160, 0, 0\)/);
  assert.match(gen, /near_start/);
  assert.match(gen, /startClearRadius": 300\.0/);
  assert.doesNotMatch(gen, /STATIONS = \[/);
  const roadworks = fs.readFileSync(path.join(hexgl, 'hexrush-roadworks.js'), 'utf8');
  assert.doesNotMatch(roadworks, /CylinderGeometry/, '旧版圆筒管道必须退役');
  assert.match(roadworks, /buildApron/);
  assert.match(roadworks, /hazardDeckTexture/);
  assert.match(roadworks, /apronTexture/);
  assert.match(roadworks, /anchorOuter/);
  assert.match(roadworks, /buildRails/);
  const html = fs.readFileSync(path.join(hexgl, 'race.html'), 'utf8');
  const order = ['data/aurora-v7.js', 'hexrush-roadworks.js', 'hexrush-sectors.js', 'hexrush-rivals.js', 'hexrush-arena.js'].map((s) => html.indexOf(s));
  assert.ok(order.every((v) => v >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  for (const old of ['aurora-chicanes.js', 'hexrush-chicanes.js']) {
    assert.equal(fs.existsSync(path.join(hexgl, old)), false);
  }
});

test('v7.1 道路与两侧边界线融合：边界光带嵌入路肩铺装，只保留贴地裙边，不再有悬浮灯轨网格', () => {
  const runway = fs.readFileSync(path.join(hexgl, 'hexrush-runway.js'), 'utf8');
  // Both widened shoulders are still real meshes with sampled road height.
  assert.match(runway, /boundaryMode: 'embedded-kerb'/);
  assert.match(runway, /group\.add\(buildSide\(pts, -1, cfg, tex\)\)/);
  assert.match(runway, /group\.add\(buildSide\(pts, 1, cfg, tex\)\)/);
  assert.match(runway, /geo\.vertices\.push\(new THREE\.Vector3\(ix, iy \+ cfg\.lift, iz\)\)/);
  assert.match(runway, /geo\.vertices\.push\(new THREE\.Vector3\(ox, oy \+ cfg\.lift, oz\)\)/);
  // The old v5/v7 neon guards were separate meshes floating cfg.lift+0.62 above the centreline.
  assert.doesNotMatch(runway, /function buildTrim/);
  assert.doesNotMatch(runway, /runway-guard-ice|runway-seam-cyan/);
  assert.doesNotMatch(runway, /cfg\.lift \+ 0\.62/);
  // Boundary is painted into the same ribbon as the shoulder: dark navy alloy, bevel gutter, flush icy highlight.
  assert.match(runway, /#061523/);
  assert.match(runway, /#175172/);
  assert.match(runway, /Outer boundary: a painted gutter/);
  assert.match(runway, /fillStyle = '#124b68'; g\.fillRect\(239, 0, 15, 1024\)/);
  assert.match(runway, /rgba\(174,238,252,0\.72\)'; g\.fillRect\(244\.5, 0, 2\.4, 1024\)/);
  // A single low skirt closes the road edge below the asphalt and shares its height sampling.
  assert.equal((runway.match(/group\.add\(/g) || []).length, 3, '仅左右路肩 + 一条贴地裙边');
  assert.match(runway, /return \{ group: group, settings: cfg, samples: pts\.length, shoulders: 2, boundary: cfg\.boundaryMode \}/);
  const arena = fs.readFileSync(path.join(hexgl, 'hexrush-arena.js'), 'utf8');
  assert.match(arena, /shoulder ribbons, painted gutter boundary and low armour skirt/);
});

test('v7 检查点：三点位于 25/50/75% 赛道中心，起终点有独立标识，数据脚本与地图快照同源', () => {
  assert.deepEqual(Array.from(DATA.checkpoints, (c) => c.station), [0.25, 0.5, 0.75]);
  assert.ok(DATA.start.station > 0 && DATA.start.station <= 0.005, 'START 标识应位于发车格前方视锥内');
  assert.equal(DATA.finish.station, 0.025);
  assert.equal(DATA.start.label, 'START');
  assert.equal(DATA.finish.label, 'FINISH');
  assert.deepEqual(Array.from(DATA.checkpoints, (c) => c.label), ['CHECKPOINT 01', 'CHECKPOINT 02', 'CHECKPOINT 03']);
  for (const c of DATA.checkpoints) {
    assert.ok(c.halfWidth >= 50, '检查点判定平面应覆盖整个中央路面');
    assert.ok(c.labelZh.includes('检查点'));
    const expected = routePoint(c.station * N);
    assert.ok(Math.hypot(c.x - expected.x, c.z - expected.z) < 0.05, '门应放在道路中心线而非路外装饰');
    assert.ok(c.labelZh.length > 0);
  }
  assert.equal(arenaTrack.version, 7);
  assert.equal(arenaTrack.route.length, DATA.route ? DATA.route.length : arenaTrack.route.length);
  assert.deepEqual(arenaTrack.checkpoints.map((c) => c.id), Array.from(DATA.checkpoints, (c) => c.id));
  assert.deepEqual(arenaTrack.barriers.map((b) => b.id), Array.from(DATA.barriers, (b) => b.id));
  assert.ok(Math.hypot(DATA.start.x - DATA.grid.x, DATA.start.z - DATA.grid.z) > 80, 'START 门应前移到相机视锥内，发车格单独记录');
  const moduleSource = fs.readFileSync(path.join(hexgl, 'hexrush-sectors.js'), 'utf8');
  assert.match(moduleSource, /signTexture/);
  assert.match(moduleSource, /checkerTexture/);
  assert.match(moduleSource, /function signGeometry/, 'r53 标牌必须使用竖直 XY 几何，而非水平 PlaneGeometry');
  assert.match(moduleSource, /beamY - 10\.1/);
  assert.match(moduleSource, /updateVisual/);
  assert.match(moduleSource, /finish/);
});

test('v7 计圈：必须依次通过 01→02→03 再冲过 FINISH，跳过检查点或逆行都不计圈', () => {
  const tracker = sectors.createTracker(DATA);
  tracker.reset(route[0][0], route[0][1]);
  const firstLap = driveRoute(tracker, 0.2, N + 8);
  const only = firstLap.map((e) => e.type === 'checkpoint' ? e.checkpoint : 'lap');
  assert.deepEqual(only, [1, 2, 3, 'lap']);
  assert.ok(firstLap[0].routeIndex > N * 0.24 && firstLap[0].routeIndex < N * 0.27);
  assert.ok(firstLap[1].routeIndex > N * 0.49 && firstLap[1].routeIndex < N * 0.52);
  assert.ok(firstLap[2].routeIndex > N * 0.74 && firstLap[2].routeIndex < N * 0.77);
  assert.equal(tracker.current().lapsCompleted, 1);
  assert.equal(tracker.current().nextCheckpoint, 0);
  // A second lap resets the ordered sector requirements cleanly.
  const secondLap = driveRoute(tracker, N + 0.3, 2 * N + 8, 0.25);
  assert.deepEqual(secondLap.map((e) => e.type === 'checkpoint' ? e.checkpoint : 'lap'), [1, 2, 3, 'lap']);
  assert.equal(tracker.current().lapsCompleted, 2);

  // Missing CP01 laterally (outside the plane) must not advance progress.
  const miss = sectors.createTracker(DATA);
  miss.reset(route[0][0], route[0][1]);
  driveRoute(miss, 0.3, N * 0.25 - 1);
  const cp1 = DATA.checkpoints[0];
  const side = cp1.halfWidth + 6;
  miss.update(cp1.x + cp1.rx * side, cp1.z + cp1.rz * side, 1000);
  driveRoute(miss, N * 0.25 + 1, N + 8);
  assert.equal(miss.current().lapsCompleted, 0);
  assert.equal(miss.current().nextCheckpoint, 0, '错过门后进度保持，不能误触发后续检查点');

  // Reverse crossing from ahead to behind never counts.
  const rev = sectors.createTracker(DATA);
  rev.reset(DATA.finish.x + DATA.finish.tx * 40, DATA.finish.z + DATA.finish.tz * 40);
  assert.equal(rev.update(DATA.finish.x - DATA.finish.tx * 40, DATA.finish.z - DATA.finish.tz * 40, 100), null);
  assert.equal(rev.current().lapsCompleted, 0);
});

test('v7 引擎接线：Gameplay 使用检查点计圈与共享 GO 时钟，桥接暴露位置/对手/检查点遥测', () => {
  const gameplay = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'Gameplay.js'), 'utf8');
  assert.match(gameplay, /bkcore\.hexgl\.hexrushSectors\.update\(self\)/);
  assert.match(gameplay, /startSynced = function\(goAt, nowFn\)/);
  assert.match(gameplay, /updateSynced = function\(\)/);
  assert.match(gameplay, /var remain = this\.externalGoAt - this\.externalNow\(\)/, 'GO 之前 remain 必须为正，到点才放行');
  assert.match(gameplay, /this\.timer\.start\(\)/);
  const bridge = fs.readFileSync(path.join(hexgl, 'race-bridge.js'), 'utf8');
  assert.match(bridge, /gameplay\.startSynced\(Number\(cfg\.goAt\)/);
  assert.match(bridge, /case 'rivals'/);
  assert.match(bridge, /checkpoint: sectorState\.nextCheckpoint/);
  assert.match(bridge, /hud: message\.hud !== false/);
  assert.match(bridge, /rivalCount|rivals: engine/);
  assert.match(bridge, /var gridSlot = Number\(cfg\.gridSlot\)/);
  assert.match(bridge, /var row = Math\.floor\(gridSlot \/ 2\), col = gridSlot % 2/);
  assert.match(bridge, /engine\.track\.spawn = originalSpawn/);
  const rivals = fs.readFileSync(path.join(hexgl, 'hexrush-rivals.js'), 'utf8');
  assert.match(rivals, /ns\.sync = function/);
  assert.match(rivals, /labelTexture/);
  assert.match(rivals, /labelGeometry/);
  assert.match(rivals, /MAX_RIVALS = 7/);
  // v7.1: rivals must be actually visible on the computer viewport.
  assert.match(rivals, /new THREE\.MeshBasicMaterial\(\{\s*map: state\.diffuse, color: 0xffffff, side: THREE\.DoubleSide, fog: false\s*\}\)/);
  assert.doesNotMatch(rivals, /new THREE\.MeshPhongMaterial/, '不能再用无灯光场景下不可见的 Phong 对手船');
  assert.match(rivals, /mesh\.frustumCulled = false/);
  assert.match(rivals, /ring\.frustumCulled = false/);
  assert.match(rivals, /beacon\.frustumCulled = false/);
  assert.match(rivals, /if \(camera\) h\.label\.quaternion\.copy\(camera\.quaternion\)/, '对手名牌须随相机朝向保持可读');
  const arena = fs.readFileSync(path.join(hexgl, 'hexrush-arena.js'), 'utf8');
  assert.match(arena, /hexrushSectors\.build/);
  assert.match(arena, /hexrushSectors\.updateVisual/);
  assert.match(arena, /hexrushRivals\.update/);
  assert.match(arena, /hexrushRivals\.build/);
  const arch = fs.readFileSync(path.join(hexgl, 'hexrush-arch.js'), 'utf8');
  assert.match(arch, /v7: only the Aurora Crown remains/);
});

test('v6 历史防坠与增压回归仍保留', () => {
  const jumps = fs.readFileSync(path.join(hexgl, 'hexrush-jumps.js'), 'utf8');
  const ship = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'ShipControls.js'), 'utf8');
  assert.match(jumps, /nearestRouteTangent/);
  assert.match(ship, /js\.assistFrames = 120/);
  assert.match(ship, /applyOverBoost\(1\.0, 180, 'boost-pad'\)/);
  assert.match(ship, /applyOverBoost\(1\.0, 120, 'drift'\)/);
});
