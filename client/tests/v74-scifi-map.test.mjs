// v7.4 深空科幻美术升级 + 第五艘飞船重设计 + 单机实时地图回归测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.resolve(HERE, '..');
const ROOT = path.resolve(CLIENT, '..');
const HEXGL = path.join(CLIENT, 'public', 'hexgl');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(...p));

test('ship03 新模型：程序化生成器与 r53 几何体完整、尺寸/配色/双环推进器元数据自洽', () => {
  const gen = read(ROOT, 'tools', 'build-ship03.py');
  assert.match(gen, /torus\(/, '双环形推进器使用环面几何');
  assert.match(gen, /cyan_glow/);
  assert.match(gen, /violet_glow/);
  const geo = JSON.parse(read(HEXGL, 'geometries', 'ships', 'ship03', 'ship03.js'));
  const meta = geo.metadata;
  assert.equal(meta.generatedBy, 'HexRush tools/build-ship03.py');
  assert.ok(meta.faces > 1500 && meta.faces < 8000, `面数 ${meta.faces}`);
  assert.ok(meta.colors > 40, `顶点色数量 ${meta.colors}`);
  const size = [0, 1, 2].map((a) => Math.max(...geo.vertices.filter((_, i) => i % 3 === a)) - Math.min(...geo.vertices.filter((_, i) => i % 3 === a)));
  assert.ok(Math.abs(size[0] - 6.2) < 0.01, `舰宽 ${size[0]}`);
  assert.ok(Math.abs(size[2] - 7.078) < 0.05, `舰长 ${size[2]}`);
  assert.ok(size[1] > 1.4 && size[1] < 1.6, `舰高 ${size[1]}`);
  // 青色 (+ 紫罗兰) 发光色必须真实写进顶点色调色板
  const hexes = geo.colors.map((c) => c.toString(16).padStart(6, '0'));
  assert.ok(hexes.some((h) => parseInt(h.slice(0, 2), 16) < 0x50 && parseInt(h.slice(2, 4), 16) > 0xb0 && parseInt(h.slice(4, 6), 16) > 0xc0), '含青色灯带顶点色');
  assert.ok(hexes.some((h) => parseInt(h.slice(0, 2), 16) > 0x60 && parseInt(h.slice(4, 6), 16) > 0xc0 && parseInt(h.slice(2, 4), 16) < 0x90), '含紫罗兰外环顶点色');
});

test('单机实时地图：HUD 挂载 TrackMap、遥测驱动、幽灵船与排名接线齐全', () => {
  const ui = read(CLIENT, 'src', 'ui', 'ui.js');
  assert.match(ui, /import \{ TrackMap \} from '\.\.\/\.\.\/public\/arena\/js\/map\.js'/);
  assert.match(ui, /hud-map-canvas/);
  assert.match(ui, /_updateHudMap\(telemetry, dnf\)/);
  assert.match(ui, /new TrackMap\(canvas, track/);
  assert.match(ui, /hud\.map\.draw\(players/);
  assert.match(ui, /hud-map-legend/);
  assert.match(ui, /standings/);

  const main = read(CLIENT, 'src', 'main.js');
  assert.match(main, /ghosts: true/, '单机发车启用训练幽灵船');
  assert.match(main, /telemetry,\s*\n\s*\}\);/, '遥测传入 updateHUD');

  const bridge = read(HEXGL, 'race-bridge.js');
  assert.match(bridge, /var GHOST_DEFS = \[/);
  assert.match(bridge, /function resetGhosts\(enabled, laps\)/);
  assert.match(bridge, /var ghostsOn = cfg\.ghosts === true/);
  assert.match(bridge, /bkcore\.hexgl\.hexrushRivals\.sync\(engine\.components\.arena\.rivals, ghostList\)/);
  assert.match(bridge, /standings: standingsPayload\(ghostList, ship, g, sectorState, phase\)/);
  assert.match(bridge, /rivals: ghostList \|\| \[\]/);
  assert.match(bridge, /resetGhosts\(false, 0\)/, '退出时清理幽灵船');
  // 幽灵船纯视觉：不得改写 ShipControls 物理量
  const ghostBlock = bridge.slice(bridge.indexOf('function updateGhosts('), bridge.indexOf('function standingsPayload('));
  assert.doesNotMatch(ghostBlock, /ship\.dummy\.position\s*=|ship\.speed\s*=|applyOverBoost/);

  const css = read(CLIENT, 'src', 'styles.css');
  assert.match(css, /\.hud-map \{/);
  assert.match(css, /\.hud-map-canvas/);
  assert.match(css, /\.hud-map-legend/);
  assert.match(css, /\.hud-map-row\.is-local/);
});

test('深空科幻美术：天空盒替换为 deepspace、场景配色转冷色霓虹、UI 告别像素硬边', () => {
  const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
  for (const folder of ['textures', 'textures.full']) {
    for (const face of faces) {
      const file = path.join(HEXGL, folder, 'skybox', 'deepspace', face + '.jpg');
      assert.ok(fs.existsSync(file), `${folder} deepspace/${face}.jpg 存在`);
      const buf = fs.readFileSync(file);
      assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8); assert.equal(buf[2], 0xff, 'JPEG SOI');
    }
  }
  const city = read(HEXGL, 'bkcore', 'hexgl', 'tracks', 'Cityscape.js');
  assert.match(city, /'skybox\.deepspace'/);
  assert.match(city, /textures\/skybox\/deepspace\/%1\.jpg/);
  assert.match(city, /textures\.full\/skybox\/deepspace\/%1\.jpg/);
  assert.doesNotMatch(city, /dawnclouds/);
  assert.match(city, /0x93b4d8/, '环境光转为冷蓝');

  const arena = read(HEXGL, 'hexrush-arena.js');
  assert.match(arena, /makeCurtain\(0x18ffd8/);
  assert.match(arena, /makeCurtain\(0x2bb7ff/);
  assert.match(arena, /makeCurtain\(0x6f5bff/);
  assert.doesNotMatch(arena, /0xff4fb4/, '移除暖粉色极光');
  assert.match(arena, /new THREE\.DirectionalLight\(0x5fe4ff/, '冷青主光');
  assert.match(arena, /new THREE\.DirectionalLight\(0x7b6bff/, '紫罗兰轮廓光');
  assert.match(arena, /st < 280/, '深空星场加密');
  assert.match(arena, /#0a1f4a/, '冰蓝行星');
  assert.ok(exists(ROOT, 'tools', 'build-deepspace-skybox.py'));
  assert.ok(exists(ROOT, 'tools', 'build-ship03.py'));

  const ships = read(HEXGL, 'hexrush-ships.js');
  assert.match(ships, /map\.magFilter = THREE\.LinearFilter/);
  assert.doesNotMatch(ships, /THREE\.NearestFilter/);

  const css = read(CLIENT, 'src', 'styles.css');
  assert.doesNotMatch(css, /border-radius: 0;/, '选船坞/卡片不再使用像素硬直角');
  assert.match(css, /v7\.4 深空科幻/);
  assert.match(css, /\.ship-card\.is-active/);
  assert.match(css, /\.ship-dock \{[\s\S]*?border-radius: 18px/);
});
