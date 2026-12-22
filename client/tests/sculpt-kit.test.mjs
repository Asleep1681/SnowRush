// v4 Sculta art kit integrity: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const publicHexgl = path.join(root, 'client', 'public', 'hexgl');

function loadKit() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(publicHexgl, 'sculta', 'hexrush-models.js'), 'utf8'), sandbox);
  return sandbox.window.HEXRUSH_SCULTA_KIT;
}

const kit = loadKit();

function modelBounds(model) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const part of Object.values(model.parts)) {
    for (let i = 0; i < part.p.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], part.p[i + c]);
        max[c] = Math.max(max[c], part.p[i + c]);
      }
    }
  }
  return { min, max, size: max.map((v, i) => +(v - min[i]).toFixed(3)) };
}

test('Sculta 套件：四个原创模型与硬表面/自发光材质齐全', () => {
  assert.equal(kit.schema, 1);
  assert.deepEqual(Object.keys(kit.models).sort(), ['aegis_gate', 'aurora_citadel', 'aurora_crown', 'frost_sentinel']);
  const required = {
    aurora_crown: ['hr.obsidian', 'hr.titanium', 'hr.ceramic', 'hr.gold', 'hr.glow', 'hr.glow_amber', 'hr.glow_ice'],
    aurora_citadel: ['hr.obsidian', 'hr.titanium', 'hr.ceramic', 'hr.gold', 'hr.glow', 'hr.glow_amber'],
    aegis_gate: ['hr.obsidian', 'hr.titanium', 'hr.ceramic', 'hr.glow', 'hr.glow_amber', 'hr.glow_ice'],
    frost_sentinel: ['hr.obsidian', 'hr.titanium', 'hr.ceramic', 'hr.gold', 'hr.glow', 'hr.glow_amber', 'hr.glow_ice'],
  };
  for (const [name, materials] of Object.entries(required)) {
    for (const material of materials) {
      assert.ok(kit.models[name].parts[material], `${name} 缺少材质组 ${material}`);
      assert.ok(kit.models[name].materials[material] > 0, `${name}/${material} 应包含三角面`);
    }
  }
  const totalTris = Object.values(kit.models).reduce((n, m) => n + Object.values(m.materials).reduce((a, b) => a + b, 0), 0);
  assert.ok(totalTris > 20000 && totalTris < 40000, `总三角面 ${totalTris} 应在手工硬表面模型预算内`);
});

test('Sculta 套件：顶点/法线有限、法线单位化、索引与面数合法、无退化三角形', () => {
  for (const [name, model] of Object.entries(kit.models)) {
    for (const [material, part] of Object.entries(model.parts)) {
      const label = `${name}/${material}`;
      assert.equal(part.p.length % 3, 0, label);
      assert.equal(part.n.length, part.p.length, label);
      assert.equal(part.i.length % 3, 0, label);
      assert.ok(part.i.length > 0, label);
      const vertexCount = part.p.length / 3;
      for (let v = 0; v < vertexCount; v++) {
        const px = part.p[v * 3], py = part.p[v * 3 + 1], pz = part.p[v * 3 + 2];
        assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz), `${label} 非有限顶点`);
        const nx = part.n[v * 3], ny = part.n[v * 3 + 1], nz = part.n[v * 3 + 2];
        const len = Math.hypot(nx, ny, nz);
        assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 0.002, `${label} 法线未单位化: ${len}`);
      }
      for (let t = 0; t < part.i.length; t += 3) {
        const ia = part.i[t], ib = part.i[t + 1], ic = part.i[t + 2];
        for (const idx of [ia, ib, ic]) {
          assert.ok(Number.isInteger(idx) && idx >= 0 && idx < vertexCount, `${label} 非法索引 ${idx}`);
        }
        const ax = part.p[ia * 3], ay = part.p[ia * 3 + 1], az = part.p[ia * 3 + 2];
        const bx = part.p[ib * 3], by = part.p[ib * 3 + 1], bz = part.p[ib * 3 + 2];
        const cx = part.p[ic * 3], cy = part.p[ic * 3 + 1], cz = part.p[ic * 3 + 2];
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        assert.ok(area2 > 1e-7, `${label} 第 ${t / 3} 个三角形退化`);
      }
    }
  }
});

test('Sculta 套件：Y-up 世界尺寸符合赛道比例（crown/citadel/gate/sentinel）', () => {
  const crown = modelBounds(kit.models.aurora_crown);
  assert.ok(crown.size[0] > 338 && crown.size[0] < 342, `crown 宽 ${crown.size[0]}`);
  assert.ok(crown.size[1] > 235 && crown.size[1] < 240, `crown 高 ${crown.size[1]}`);
  const gate = modelBounds(kit.models.aegis_gate);
  assert.ok(gate.size[0] > 298 && gate.size[0] < 302 && gate.size[1] > 298 && gate.size[1] < 302, `gate ${gate.size}`);
  const citadel = modelBounds(kit.models.aurora_citadel);
  assert.ok(citadel.size[0] > 185 && citadel.size[0] < 210, `citadel 宽 ${citadel.size[0]}`);
  assert.ok(citadel.size[1] > 465 && citadel.size[1] < 485, `citadel 高 ${citadel.size[1]}`);
  const sentinel = modelBounds(kit.models.frost_sentinel);
  assert.ok(sentinel.size[0] > 78 && sentinel.size[0] < 86, `sentinel 宽 ${sentinel.size[0]}`);
  assert.ok(sentinel.size[1] > 172 && sentinel.size[1] < 182, `sentinel 高 ${sentinel.size[1]}`);
  // 所有模型均以 Y 为纵向，深度不应超过自身高度。
  for (const [name, model] of Object.entries(kit.models)) {
    const b = modelBounds(model);
    assert.ok(b.size[1] > b.size[2], `${name} 应以 Y 为上轴: ${b.size}`);
  }
});

test('Sculta 溯源清单：每个 GLB 的 SHA-256 与设计产物一致', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'design', 'exports', 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.models).sort(), Object.keys(kit.models).sort());
  for (const [name, info] of Object.entries(manifest.models)) {
    const glb = fs.readFileSync(path.join(root, info.source));
    assert.equal(glb.length, info.glbBytes, `${name} 字节数变化`);
    assert.equal(createHash('sha256').update(glb).digest('hex'), info.glbSha256, `${name} GLB 与清单不一致`);
    assert.equal(info.triangles, Object.values(kit.models[name].materials).reduce((a, b) => a + b, 0), `${name} 运行库三角面统计不一致`);
  }
});

test('集成顺序：r53 网格适配器先于艺术编排层，再启动 arena', () => {
  const html = fs.readFileSync(path.join(publicHexgl, 'race.html'), 'utf8');
  const order = ['sculta/hexrush-models.js', 'hexrush-sculpt.js', 'hexrush-arch.js', 'hexrush-arena.js'].map((name) => html.indexOf(name));
  assert.ok(order.every((i) => i >= 0), 'race.html 应加载全部 v4 脚本');
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  const kitSource = fs.readFileSync(path.join(publicHexgl, 'sculta', 'hexrush-models.js'), 'utf8');
  assert.match(kitSource, /AUTO-GENERATED by tools\/build-sculpt-kit\.mjs/);
  assert.doesNotMatch(kitSource, /https?:\/\//, '运行素材应完全本地化，不依赖外链');
});
