// v5 wide runway / MAGLEAP data integrity: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const hexgl = path.join(root, 'client', 'public', 'hexgl');
function loadWindow(rel) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(hexgl, rel), 'utf8'), sandbox);
  return sandbox.window;
}
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('v5 宽赛道：两张派生图在 textures 与 textures.full 中均存在且与清单一致', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'design', 'exports', 'wide-circuit.json'), 'utf8'));
  assert.equal(manifest.version, 5);
  assert.equal(manifest.widenRadiusWorld, 24);
  assert.equal(manifest.nominalWidthWorld, 128);
  assert.equal(manifest.widenRadiusPx.toFixed(3), '8.192');
  const collisionHashes = new Set(), heightHashes = new Set();
  for (const folder of ['textures', 'textures.full']) {
    const out = manifest.outputs[folder];
    const c = path.join(root, out.collision), h = path.join(root, out.height);
    assert.ok(fs.existsSync(c) && fs.existsSync(h), `${folder} 宽图缺失`);
    assert.equal(sha(c), out.collisionSha256);
    assert.equal(sha(h), out.heightSha256);
    assert.equal(fs.statSync(c).size, out.collisionBytes);
    assert.equal(fs.statSync(h).size, out.heightBytes);
    // PNG IHDR: 2048² RGB map expected by ShipControls' 2048/6000 pixel ratio.
    for (const file of [c, h]) {
      const b = fs.readFileSync(file);
      assert.equal(b.toString('ascii', 1, 4), 'PNG');
      assert.equal(b.readUInt32BE(16), 2048);
      assert.equal(b.readUInt32BE(20), 2048);
    }
    collisionHashes.add(out.collisionSha256); heightHashes.add(out.heightSha256);
  }
  assert.equal(collisionHashes.size, 1, '高质量/低质量入口应使用同一张宽碰撞图');
  assert.equal(heightHashes.size, 1, '高质量/低质量入口应使用同一张宽高度图');
  assert.ok(manifest.outputs['textures.full'].addedPixels > 100000, '应真实拓宽而非仅改配置');
  assert.equal(manifest.outputs['textures.full'].totalDrivablePixels - manifest.outputs['textures.full'].addedPixels, 301205);
});

test('v5 MAGLEAP：四条旧窄桥锚点改为四座可选飞坡，参数自洽', () => {
  const J = loadWindow('data/aurora-jumps.js').HEXRUSH_JUMPS;
  const DATA = loadWindow('data/aurora-vertigo.js').HEXRUSH_CIRCUIT;
  assert.equal(J.version, 5);
  assert.equal(J.name, 'MAGLEAP');
  assert.equal(J.jumps.length, 4);
  assert.deepEqual(Array.from(J.jumps, (j) => j.id), Array.from(DATA.shortcuts, (s) => s.id));
  assert.equal(J.ramp.length, 64);
  assert.equal(J.ramp.halfWidth, 15);
  assert.equal(J.ramp.rise, 12);
  assert.equal(J.ramp.landingInset, 28);
  assert.ok(J.ramp.minFlightFrames >= 110 && J.ramp.maxFlightFrames <= 230);
  for (const j of J.jumps) {
    assert.match(j.name, /LEAP|ASCENT|SOAR/);
    assert.ok(j.tLeave > 0.02 && j.tLeave < 0.08);
    assert.ok(j.tMerge > 0.93 && j.tMerge < 0.99);
    assert.ok(j.arc >= 100 && j.arc <= 160);
    assert.ok(j.tip.length > 4);
  }
});

test('v5–v7 接线：高低画质加载宽高度图与 v7 路障碰撞图；按序加载飞行/加宽/检查点/对手模块', () => {
  const city = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js'), 'utf8');
  assert.equal((city.match(/collision-aurora\.png/g) || []).length, 2);
  assert.equal((city.match(/height-wide\.png/g) || []).length, 2);
  assert.doesNotMatch(city, /['"]textures(?:\.full)?\/tracks\/cityscape\/(?:collision|height)\.png['"]/);
  const html = fs.readFileSync(path.join(hexgl, 'race.html'), 'utf8');
  const scripts = ['data/aurora-jumps.js', 'data/aurora-v7.js', 'hexrush-jumps.js', 'hexrush-runway.js', 'hexrush-roadworks.js', 'hexrush-sectors.js', 'hexrush-rivals.js', 'hexrush-arena.js'];
  const pos = scripts.map((s) => html.indexOf(s));
  assert.ok(pos.every((v) => v >= 0), 'race.html 应加载全部 v7 脚本');
  assert.deepEqual([...pos].sort((a, b) => a - b), pos);
  const jumps = fs.readFileSync(path.join(hexgl, 'hexrush-jumps.js'), 'utf8');
  assert.match(jumps, /ns\.prepare = function/);
  assert.match(jumps, /env\.shipControls\.jumpSystem = \{/);
  assert.match(jumps, /sign\.useQuaternion = true/);
  assert.match(jumps, /edgePad = 1\.4/);
  assert.doesNotMatch(jumps, /ribbonGeometry|skirtGeometry|shortcutWidth/);
});

test('v6 调校：双难度正常行驶封顶600，临时增压硬顶700（额外+100）', () => {
  const hex = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'HexGL.js'), 'utf8');
  const ship = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'ShipControls.js'), 'utf8');
  const tweak = hex.slice(hex.indexOf('HexGL.prototype.tweakShipControls'));
  const casual = tweak.slice(tweak.indexOf('else if(this.difficulty == 0)'), tweak.indexOf('if(this.godmode)'));
  const hard = tweak.slice(tweak.indexOf('if(this.difficulty == 1)'), tweak.indexOf('else if(this.difficulty == 0)'));
  assert.match(tweak, /c\.hardSpeedCap = 6\.0/);
  assert.match(tweak, /c\.overSpeedCap = 7\.0/);
  assert.match(casual, /c\.maxSpeed = 6\.0;/);
  assert.match(casual, /c\.boosterSpeed = 1\.0;/);
  assert.match(hard, /c\.maxSpeed = 6\.0;/);
  assert.match(hard, /c\.boosterSpeed = 1\.0;/);
  assert.doesNotMatch(tweak, /c\.maxSpeed = (?:5\.3|5\.4|7\.0|9\.6);/);
  assert.match(ship, /this\.hardSpeedCap = 6\.0;/);
  assert.match(ship, /this\.overSpeedCap = 7\.0/);
  assert.match(ship, /this\.applyOverBoost\(1\.0, 180, 'boost-pad'\)/);
  assert.match(ship, /this\.applyOverBoost\(1\.0, 120, 'drift'\)/);
  assert.match(ship, /this\.boost = Math\.min\(this\.boost, 1\.0, Math\.max\(0\.0, this\.overSpeedCap - this\.speed\)\)/);
  assert.match(ship, /Math\.min\(this\.speed, this\.maxSpeed, this\.hardSpeedCap\)/);
  // Normal 6.0 + maximum temporary surplus 1.0 = 700 HUD km/h.
  assert.ok(6.0 + 1.0 === 7.0);
});

test('v5 清晰度：默认高质量启用超采样/MSAA/各向异性，HUD 与合成缓冲同倍率', () => {
  const hex = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'HexGL.js'), 'utf8');
  const hud = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'HUD.js'), 'utf8');
  const cfg = fs.readFileSync(path.join(root, 'client', 'src', 'config.js'), 'utf8');
  assert.match(cfg, /quality:\s*2,/);
  assert.match(hex, /this\.renderPixelRatio = Math\.max\(2\.0, Math\.min\(2\.5, nativeDpr\)\)/);
  const city = fs.readFileSync(path.join(hexgl, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js'), 'utf8');
  assert.match(city, /materials\.ship = bkcore\.Utils\.createNormalMaterial\(\{[\s\S]*?perPixel: true[\s\S]*?\}\);/);
  assert.match(hex, /antialias: this\.quality >= 2/);
  assert.match(hex, /new THREE\.WebGLRenderTarget\( this\.renderWidth, this\.renderHeight/);
  assert.match(hex, /this\.renderer\.getMaxAnisotropy/);
  assert.match(hex, /uniforms\[ 'rx' \]\.value = this\.renderWidth/);
  assert.match(hud, /this\.pixelRatio = opts\.pixelRatio \|\| 1/);
  assert.match(hud, /this\.canvas\.width = Math\.round\(this\.width \* this\.pixelRatio\)/);
});
