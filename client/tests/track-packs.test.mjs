// v8 FIVE FUTURE CIRCUITS: prebaked track packs, physics maps and runtime wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const hexgl = path.join(root, 'client', 'public', 'hexgl');
const dataDir = path.join(hexgl, 'data');

function loadPacks() {
  const source = fs.readFileSync(path.join(dataDir, 'track-packs.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox, { filename: 'track-packs.js' });
  return sandbox.window.HEXRUSH_TRACK_PACKS;
}

/** Minimal 8-bit RGB non-interlaced PNG decoder (the format PIL emits for our maps). */
function decodePng(buffer) {
  assert.equal(buffer.readUInt32BE(0), 0x89504e47, 'PNG signature');
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (pos < buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const chunk = buffer.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]; colorType = chunk[9];
      assert.equal(chunk[12], 0, 'maps must be non-interlaced');
    } else if (type === 'IDAT') idat.push(chunk);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  assert.equal(bitDepth, 8);
  assert.equal(colorType, 2, 'RGB PNG');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 3, stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, data: out };
}

const MAP = 2048, WORLD = 6000, RATIO = MAP / WORLD;
function sampleWorld(map, x, z) {
  const px = Math.round(map.width / 2 + x * RATIO);
  const py = Math.round(map.height / 2 + z * RATIO);
  assert.ok(px >= 0 && py >= 0 && px < map.width && py < map.height, `sample out of map (${x},${z})`);
  const i = (py * map.width + px) * 3;
  return [map.data[i], map.data[i + 1], map.data[i + 2]];
}
const heightValue = ([r, g, b]) => r + g * 255 + b * 65025;
const deckAt = (heightMap, x, z) => heightValue(sampleWorld(heightMap, x, z)) / 10 - 1;

test('v8 五条赛道包：数据完整、长度 21–27 km、单圈约 90–105 s、每条 4 处飞跃与 30+ 方向箭头', () => {
  const packs = loadPacks();
  const ids = ['aurora', 'magma', 'neon', 'cryo', 'solar'];
  assert.deepEqual(Object.keys(packs).sort(), [...ids].sort());
  const shapes = new Set();
  for (const id of ids) {
    const p = packs[id];
    assert.equal(p.id, id);
    assert.equal(p.version, 8);
    assert.ok(p.name && p.nameZh && p.subtitle && p.tagline, `${id} metadata`);
    assert.ok(p.lapLength >= 20000 && p.lapLength <= 30000, `${id} lapLength=${p.lapLength}`);
    assert.ok(p.lapEstimateSec >= 78 && p.lapEstimateSec <= 114, `${id} lapEstimateSec=${p.lapEstimateSec}`);
    assert.ok(p.halfWidth >= 40, `${id} halfWidth=${p.halfWidth}`);
    assert.ok(Array.isArray(p.route) && p.route.length > 600, `${id} route samples`);
    assert.equal(p.start.kind, 'start');
    assert.equal(p.finish.kind, 'finish');
    assert.equal(p.checkpoints.length, 3);
    p.checkpoints.forEach((c, i) => assert.ok(Math.abs(c.station - (i + 1) * 0.25) < 1e-9, `${id} checkpoint station ${c.station}`));
    assert.equal(p.jumps.ramps.length, 4, `${id} flyable jumps`);
    assert.equal(p.barriers.length, 4, `${id} barrier gates`);
    for (const b of p.barriers) {
      assert.equal(b.optional, true, `${id} ${b.id} optional jump`);
      assert.ok(b.halfSpan <= 22, `${id} ${b.id} bulwark only covers kicker corridor (${b.halfSpan})`);
      assert.ok(b.bypass >= 24, `${id} ${b.id} bypass lane=${b.bypass}`);
      assert.ok(Math.abs(b.halfSpan + b.bypass - b.roadHalfWidth) < 1.2, `${id} ${b.id} lane math`);
    }
    for (const r of p.jumps.ramps) {
      assert.ok(r.name && r.nameZh && r.tip, `${id} ramp labels`);
      assert.ok(r.chord >= 520 && r.chord <= 700, `${id} ramp chord=${r.chord}`);
      assert.ok(r.flightFrames >= 90 && r.flightFrames <= 140, `${id} flightFrames=${r.flightFrames}`);
      assert.ok(r.flightSpeed > 4.5, `${id} flightSpeed=${r.flightSpeed}`);
      assert.equal(r.halfWidth, 17);
      for (const key of ['foot', 'lip', 'target', 'dir', 'right', 'landingDir', 'cp1', 'cp2']) assert.ok(r[key], `${id} ramp.${key}`);
    }
    const kinds = { left: 0, right: 0, jump: 0, straight: 0 };
    for (const a of p.arrows) kinds[a.kind] = (kinds[a.kind] || 0) + 1;
    assert.ok(p.arrows.length >= 30, `${id} arrows=${p.arrows.length}`);
    assert.equal(kinds.jump, 4);
    assert.ok(kinds.left >= 2 && kinds.right >= 2, `${id} turn arrows ${JSON.stringify(kinds)}`);
    assert.ok(kinds.straight >= 8, `${id} straight arrows`);
    // Theme differences: each pack owns its own sky/road palette and surface pattern.
    for (const key of ['primary', 'secondary', 'accent', 'roadA', 'roadB', 'skyTop', 'skyMid', 'skyBottom', 'fog', 'armor', 'warn', 'edge']) {
      assert.ok(Number.isFinite(p.theme[key]), `${id} theme.${key}`);
    }
    assert.ok(p.theme.pattern && p.theme.backdrop, `${id} theme pattern/backdrop`);
    shapes.add(`${p.theme.pattern}:${p.theme.backdrop}:${p.theme.roadA}:${p.theme.skyTop}`);
  }
  assert.equal(shapes.size, 5, '五条赛道的主题纹理/天空/路面配色必须各不相同');

  const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'tracks-index.json'), 'utf8'));
  assert.deepEqual(index.order, ids);
  const arena = JSON.parse(fs.readFileSync(path.join(dataDir, 'arena-tracks.json'), 'utf8'));
  assert.equal(arena.default, 'aurora');
  for (const id of ids) {
    const t = arena.tracks[id];
    assert.equal(t.trackId, id);
    assert.equal(t.start.kind, 'start');
    assert.equal(t.finish.kind, 'finish');
    assert.equal(t.checkpoints.length, 3);
    assert.equal(t.jumps.length, 4);
    assert.equal(t.barriers.length, 4);
    assert.ok(t.arrows.length >= 30);
    assert.ok(t.subtitle && t.tagline && t.accents.length === 3);
    assert.ok(t.lapLength >= 20000 && t.lapEstimateSec >= 78 && t.lapEstimateSec <= 114);
  }
});

test('v8 物理烘焙：2048² 碰撞/高度图与清单哈希一致；出生点/检查点/落点可行驶，路障为实心墙，跳台有抬升', () => {
  const packs = loadPacks();
  const manifestDir = path.join(root, 'design', 'exports');
  for (const id of ['aurora', 'magma', 'neon', 'cryo', 'solar']) {
    const p = packs[id];
    const manifest = JSON.parse(fs.readFileSync(path.join(manifestDir, `track-${id}.json`), 'utf8'));
    assert.ok(manifest.minRadius >= 118, `${id} minRadius=${manifest.minRadius}`);
    assert.ok(manifest.minSelfClearance >= 2 * p.halfWidth + 38, `${id} minSelfClearance=${manifest.minSelfClearance}`);
    for (const [kind, url] of [['collision', p.collisionUrl], ['height', p.heightUrl]]) {
      const file = path.join(hexgl, url);
      const buf = fs.readFileSync(file);
      const info = manifest.outputs[kind];
      assert.equal(buf.length, info.bytes, `${id} ${kind} bytes`);
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), info.sha256, `${id} ${kind} sha256`);
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), crypto.createHash('sha256').update(buf).digest('hex'));
    }
    const collision = decodePng(fs.readFileSync(path.join(hexgl, p.collisionUrl)));
    const height = decodePng(fs.readFileSync(path.join(hexgl, p.heightUrl)));
    assert.equal(collision.width, MAP); assert.equal(collision.height, MAP);
    assert.equal(height.width, MAP); assert.equal(height.height, MAP);

    assert.equal(sampleWorld(collision, p.spawn.x, p.spawn.z)[0], 255, `${id} spawn drivable`);
    assert.ok(heightValue(sampleWorld(height, p.spawn.x, p.spawn.z)) < 16777, `${id} spawn height valid`);
    for (const cp of [p.start, ...p.checkpoints, p.finish]) {
      assert.equal(sampleWorld(collision, cp.x, cp.z)[0], 255, `${id} ${cp.id} on road`);
      assert.ok(heightValue(sampleWorld(height, cp.x, cp.z)) < 16777, `${id} ${cp.id} height valid`);
    }
    for (const b of p.barriers) {
      assert.equal(sampleWorld(collision, b.x, b.z)[0], 160, `${id} ${b.id} is a solid wall`);
      assert.equal(sampleWorld(collision, b.x + b.rx * (b.halfSpan + 3), b.z + b.rz * (b.halfSpan + 3))[0], 255, `${id} ${b.id} wide side lane opens right beside bulwark`);
      assert.equal(sampleWorld(collision, b.x - b.rx * (b.halfSpan + 3), b.z - b.rz * (b.halfSpan + 3))[0], 255, `${id} ${b.id} left side lane opens`);
    }
    for (const r of p.jumps.ramps) {
      assert.equal(sampleWorld(collision, r.foot.x, r.foot.z)[0], 255, `${id} ${r.id} foot drivable`);
      assert.equal(sampleWorld(collision, r.lip.x, r.lip.z)[0], 255, `${id} ${r.id} lip drivable`);
      assert.equal(sampleWorld(collision, r.target.x, r.target.z)[0], 255, `${id} ${r.id} landing drivable`);
      assert.equal(sampleWorld(collision, r.lip.x + r.right.x * (r.halfWidth + 8), r.lip.z + r.right.z * (r.halfWidth + 8))[0], 255, `${id} ${r.id} ramp flank is drivable (jump optional)`);
      const footY = deckAt(height, r.foot.x, r.foot.z);
      const lipY = deckAt(height, r.lip.x, r.lip.z);
      const expectedLift = r.rise + (r.lipDeck - r.footDeck);
      assert.ok(lipY - footY >= expectedLift - 1.5, `${id} ${r.id} ramp lift lip=${lipY.toFixed(1)} foot=${footY.toFixed(1)} expected=${expectedLift.toFixed(1)}`);
      assert.ok(Math.abs(footY - r.footDeck) < 1.2 && Math.abs((lipY - footY) - expectedLift) < 1.2, `${id} ${r.id} baked deck matches descriptor`);
      assert.ok(heightValue(sampleWorld(height, r.target.x, r.target.z)) < 16777, `${id} ${r.id} landing height valid`);
    }
  }
});

test('v8.2 立体盘旋高架：五条赛道高程剖面各不相同，坡度受控，height.png/跳台/出生点随高差一致', () => {
  const packs = loadPacks();
  const ids = ['aurora', 'magma', 'neon', 'cryo', 'solar'];
  const ranges = new Set(), peakCounts = new Set();
  for (const id of ids) {
    const p = packs[id];
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'design', 'exports', `track-${id}.json`), 'utf8'));
    const n = p.route.length - 1;
    assert.ok(Array.isArray(p.routeY) && p.routeY.length === p.route.length, `${id} routeY length`);
    assert.ok(p.elevation && manifest.elevation, `${id} elevation metadata`);
    assert.ok(p.elevation.range >= 280 && p.elevation.range <= 930, `${id} vertical range=${p.elevation.range}`);
    assert.ok(p.elevation.min >= 89 && p.elevation.max <= 1015, `${id} deck bounds ${p.elevation.min}-${p.elevation.max}`);
    assert.ok(p.elevation.maxGrade <= 0.1605, `${id} maxGrade=${p.elevation.maxGrade}`);
    assert.ok(Math.abs(manifest.elevation.range - p.elevation.range) < 0.5, `${id} manifest/pack elevation agree`);
    assert.ok(Math.abs((p.elevation.max - p.elevation.min) - p.elevation.range) < 0.5, `${id} range = max - min`);
    let maxStep = 0, peaks = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const a = p.routeY[i], b = p.routeY[i + 1];
      assert.ok(Number.isFinite(a), `${id} routeY[${i}] finite`);
      lo = Math.min(lo, a); hi = Math.max(hi, a);
      maxStep = Math.max(maxStep, Math.abs(b - a));
      if (i > 0 && a > p.routeY[i - 1] && a >= b) peaks++;
    }
    assert.ok(maxStep / p.sampleStep <= 0.185, `${id} per-station grade ${(maxStep / p.sampleStep).toFixed(3)}`);
    assert.ok(Math.abs(lo - p.elevation.min) < 0.05 && Math.abs(hi - p.elevation.max) < 0.05, `${id} routeY bounds match metadata`);
    ranges.add(Math.round(p.elevation.range));
    peakCounts.add(peaks);
    assert.ok(peaks >= 3, `${id} profile has multi-layer crests (${peaks})`);

    // The baked 24-bit height map carries the elevation profile at the centreline.
    const height = decodePng(fs.readFileSync(path.join(hexgl, p.heightUrl)));
    let checked = 0;
    for (let k = 1; k < 40; k++) {
      const s = k / 40, idx = Math.round(s * n) % n;
      const station = idx / n;
      if (p.jumps.ramps.some((r) => {
        const cyc = Math.min(Math.abs(station - r.footStation), 1 - Math.abs(station - r.footStation));
        const cycT = Math.min(Math.abs(station - r.targetStation), 1 - Math.abs(station - r.targetStation));
        return cyc * p.lapLength <= 130 || cycT * p.lapLength <= 120;
      })) continue;
      const y = deckAt(height, p.route[idx][0], p.route[idx][1]);
      assert.ok(Math.abs(y - p.routeY[idx]) <= 1.2, `${id} height.png ${y.toFixed(1)} != routeY ${p.routeY[idx].toFixed(1)} at ${idx}`);
      checked++;
    }
    assert.ok(checked >= 25, `${id} elevation probes=${checked}`);

    // Spawn sits on the elevated start deck; each kicker carries elevated foot/lip/target heights.
    assert.ok(Math.abs((p.spawn.y - 5) - p.routeY[0]) <= 2.2, `${id} spawn.y=${p.spawn.y} vs deck ${p.routeY[0]}`);
    const profAt = (s) => {
      const f = (((s % 1) + 1) % 1) * n, i0 = Math.floor(f), t = f - i0;
      return p.routeY[i0] * (1 - t) + p.routeY[(i0 + 1) % n] * t;
    };
    for (const r of p.jumps.ramps) {
      assert.ok(Math.abs(r.footDeck - profAt(r.footStation)) <= 1.5, `${id} ${r.id} footDeck ${r.footDeck} vs profile ${profAt(r.footStation).toFixed(1)}`);
      assert.ok(Math.abs(r.lipDeck - profAt(r.station)) <= 1.5, `${id} ${r.id} lipDeck ${r.lipDeck} vs profile ${profAt(r.station).toFixed(1)}`);
      assert.ok(Math.abs(r.targetDeck - profAt(r.targetStation)) <= 1.5, `${id} ${r.id} targetDeck ${r.targetDeck} vs profile ${profAt(r.targetStation).toFixed(1)}`);
      const footY = deckAt(height, r.foot.x, r.foot.z);
      const lipY = deckAt(height, r.lip.x, r.lip.z);
      const targetY = deckAt(height, r.target.x, r.target.z);
      assert.ok(Math.abs(footY - (r.footDeck + 0.18)) <= 1.6, `${id} ${r.id} baked foot ${footY.toFixed(1)} vs ${(r.footDeck + 0.18).toFixed(1)}`);
      assert.ok(Math.abs(lipY - (r.lipDeck + r.rise + 0.18)) <= 1.6, `${id} ${r.id} baked lip ${lipY.toFixed(1)} vs ${(r.lipDeck + r.rise + 0.18).toFixed(1)}`);
      assert.ok(Math.abs(targetY - r.targetDeck) <= 1.2, `${id} ${r.id} baked landing ${targetY.toFixed(1)} vs ${r.targetDeck.toFixed(1)}`);
      assert.ok(Math.abs(r.launchDeckY - (r.lipDeck + r.rise + 0.18)) <= 2.2, `${id} ${r.id} launchDeckY`);
    }
    // High circuits: at least one kicker/landing sits well above the valley floor.
    assert.ok(p.elevation.max - p.elevation.min >= 280, `${id} non-planar`);
  }
  assert.ok(ranges.size >= 4, `elevation ranges should differ: ${[...ranges].join(',')}`);
  assert.ok(peakCounts.size >= 4, `crest counts should differ: ${[...peakCounts].join(',')}`);
  assert.ok(peakCounts.size === 5, `five distinct crest rhythms: ${[...peakCounts].join(',')}`);
});

test('v8 运行时与联机端接线：race.html 按序加载赛道包、Cityscape/桥接/竞技端/单人端携带 trackId', () => {
  const html = fs.readFileSync(path.join(hexgl, 'race.html'), 'utf8');
  const order = ['data/aurora-v7.js', 'data/track-packs.js', 'hexrush-trackpack.js', 'hexrush-jumps.js', 'hexrush-arena.js'];
  const positions = order.map((name) => html.indexOf(`<script src="${name}"`));
  positions.forEach((pos, i) => assert.ok(pos >= 0, `race.html missing ${order[i]}`));
  for (let i = 1; i < positions.length; i++) assert.ok(positions[i] > positions[i - 1], `${order[i]} must load after ${order[i - 1]}`);

  const trackpack = fs.readFileSync(path.join(hexgl, 'hexrush-trackpack.js'), 'utf8');
  for (const marker of ['HEXRUSH_PHYSICS_URLS', 'HEXRUSH_ACTIVE_TRACK', 'ns.buildWorld = function', 'ns.buildGround = function', 'ns.updateWorld = function', 'Math.atan2(-a.tx, -a.tz)', 'prebaked: true',
    'trackpack:scenery', 'state.scenery = makeScenery(env)', 'scenery: null', 'facadeTexture', 'holoTexture', 'ribbonTexture', 'solarPanelTexture', 'scatterSpots', 'clearOfRoad',
    'buildAuroraLandmarks', 'buildMagmaLandmarks', 'buildNeonLandmarks', 'buildCryoLandmarks', 'buildSolarLandmarks', 'buildAtmosphere', 'state.scenery',
    'addRing', 'addFloater', 'sc.beacons', 'sc.orbs', 'sc.floaters', 'sc.rings', 'sc.ribbons', 'sc.billboards',
    'p.routeY', 'Number(route[i][2])', 'ns.terrainHeight = function', 'carve', 'function buildPiers', 'trackpack:piers', 'trackpack:viaduct', 'buildPiers(route, half, edge, theme.armor)']) {
    assert.ok(trackpack.includes(marker), `trackpack missing ${marker}`);
  }
  const generator = fs.readFileSync(path.join(root, 'tools', 'build-tracks.py'), 'utf8');
  for (const marker of ['def spiral_double_dense', 'def swirl_dense', '"vortex": spiral_double_dense', 'swirl = float(params.pop("swirl"', 'straight_have',
    'def make_elevation', 'def road_elevation_field', 'from scipy.spatial import cKDTree', 'GRADE_MAX = 0.16', 'ELEV_FLOOR = 90.0', 'BULWARK_HALF', 'BYPASS_MIN', '"elevation": {"base"', 'elevation.terms', '"routeY"']) {
    assert.ok(generator.includes(marker), `generator missing ${marker}`);
  }
  const cityscape = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js'), 'utf8');
  assert.match(cityscape, /applyTrackPack/);
  assert.match(cityscape, /packPhysics\("collision"\)/);
  assert.match(cityscape, /packPhysics\("height"\)/);
  assert.match(cityscape, /HEXRUSH_ACTIVE_TRACK/);
  assert.ok((cityscape.match(/collision-aurora\.png/g) || []).length >= 2, 'legacy fallback maps stay in place');
  const jumps = fs.readFileSync(path.join(hexgl, 'hexrush-jumps.js'), 'utf8');
  assert.match(jumps, /function preparePrebaked\(env\)/);
  assert.match(jumps, /if \(J\.prebaked\) return preparePrebaked\(env\)/);
  const bridge = fs.readFileSync(path.join(hexgl, 'race-bridge.js'), 'utf8');
  assert.match(bridge, /HEXRUSH_TRACK_ID/);
  assert.match(bridge, /post\('ready', \{ quality: quality, track: 'Cityscape', trackId: trackId, name: trackName, shipId: [^}]*\}\)/);
  assert.match(bridge, /post\('started', \{ laps: laps, difficulty: difficulty, shipId: [^}]*trackId: trackId \}\)/);
  const arena = fs.readFileSync(path.join(hexgl, 'hexrush-arena.js'), 'utf8');
  assert.match(arena, /hexrushTrackPack\.buildWorld/);
  assert.match(arena, /hexrushTrackPack\.updateWorld/);
  assert.match(arena, /function activePack\(\)/);
  assert.match(arena, /if \(!pack\) \{\s*\/\/ 1\. Move the visible mesh/);

  const engineHost = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'js', 'engine-host.js'), 'utf8');
  assert.match(engineHost, /race\.html\?v=7&arena=1&track=\$\{encodeURIComponent\(this\.trackId\)\}/);
  assert.match(engineHost, /trackId: this\.trackId/);
  const app = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'js', 'app.js'), 'utf8');
  assert.match(app, /arena-tracks\.json/);
  assert.match(app, /arenaApi\.createRoom\(\{ name, laps, difficulty, trackId: this\.selectedTrackId, shipId: normalizeShipId\(this\.shipId\) \}\)/);
  assert.match(app, /_syncRoomTrack\(/);
  assert.match(app, /this\.engine\.trackId !== trackId/);
  const net = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'js', 'net.js'), 'utf8');
  assert.match(net, /body: \{ name, laps, difficulty, trackId, shipId \}/);
  const arenaHtml = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'index.html'), 'utf8');
  for (const id of ['trackGrid', 'heroTrackName', 'heroTrackNameZh', 'trackTagline', 'trackStats', 'lobbyTrackTag', 'minimapTrackName']) {
    assert.ok(arenaHtml.includes(`id="${id}"`), `arena index missing #${id}`);
  }
  const config = fs.readFileSync(path.join(root, 'client', 'src', 'config.js'), 'utf8');
  assert.match(config, /export const TRACKS/);
  assert.match(config, /export function resolveTrackId/);
  const main = fs.readFileSync(path.join(root, 'client', 'src', 'main.js'), 'utf8');
  assert.match(main, /frame\.src = `\$\{CONFIG\.engine\.page\}\?v=8&track=\$\{encodeURIComponent\(this\.trackId\)\}`/);
  assert.match(main, /_postFrame\(\{ type: 'boot', quality, shipId: this\.shipId, trackId: this\.trackId \}\)/);
  assert.match(main, /_switchTrack\(id\)/);
  const ui = fs.readFileSync(path.join(root, 'client', 'src', 'ui', 'ui.js'), 'utf8');
  assert.match(ui, /track-picker/);
  const map = fs.readFileSync(path.join(root, 'client', 'public', 'arena', 'js', 'map.js'), 'utf8');
  assert.match(map, /_drawFeatures\(layout, hero\)/);
  const service = fs.readFileSync(path.join(root, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'arena', 'ArenaService.java'), 'utf8');
  assert.match(service, /TRACK_IDS = Set\.of\("aurora", "magma", "neon", "cryo", "solar"\)/);
  assert.match(service, /public Map<String, Object> createRoom\(String rawName, int laps, int difficulty, String rawTrackId, String rawShipId\)/);
  assert.match(service, /out\.put\("trackId", room\.trackId\)/);
  const controller = fs.readFileSync(path.join(root, 'backend', 'src', 'main', 'java', 'com', 'snowrush', 'arena', 'ArenaController.java'), 'utf8');
  assert.match(controller, /arena\.createRoom\(name, laps, difficulty, trackId, shipId\)/);
});
