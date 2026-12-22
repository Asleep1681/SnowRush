#!/usr/bin/env node
/**
 * HexRush · Aurora Vertigo — Sculta GLB → legacy Three.js r53 mesh kit.
 *
 * The game vendors WebGL-era Three.js r53 (no glTF loader). Sculta exports
 * standards-compliant glTF 2.0 binary; this build step extracts POSITION,
 * NORMAL and triangle indices (already Y-up), merges primitives by material
 * and emits a small classic-script asset that hexrush-sculpt.js turns into
 * THREE.Mesh objects at runtime. No geometry is authored by this script —
 * every vertex comes from the checked-in .glb exports of design/sculta/*.sculta.
 *
 * Usage: node tools/build-sculpt-kit.mjs
 */
import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const glbDir = path.join(root, 'design', 'exports', 'glb');
const outFile = path.join(root, 'client', 'public', 'hexgl', 'sculta', 'hexrush-models.js');
const manifestFile = path.join(root, 'design', 'exports', 'manifest.json');

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TYPED = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
  5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
};

function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
  if (buf.readUInt32LE(4) !== 2) throw new Error('unsupported GLB version');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    const chunk = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = chunk;
    offset += 8 + len;
  }
  if (!json || !bin) throw new Error('missing JSON or BIN chunk');
  return { json, bin };
}

function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView];
  const Typed = TYPED[acc.componentType];
  if (!Typed) throw new Error(`unsupported componentType ${acc.componentType}`);
  const size = COMPONENTS[acc.type];
  const byteOffset = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = view.byteStride || size * Typed.BYTES_PER_ELEMENT;
  if (stride === size * Typed.BYTES_PER_ELEMENT) {
    // Copy: typed arrays require byte alignment relative to the underlying buffer.
    return new Typed(bin.buffer.slice(bin.byteOffset + byteOffset, bin.byteOffset + byteOffset + acc.count * stride));
  }
  const out = new Typed(acc.count * size);
  const dv = new DataView(bin.buffer, bin.byteOffset + byteOffset, acc.count * stride);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < size; c++) {
      const pos = i * stride + c * Typed.BYTES_PER_ELEMENT;
      if (acc.componentType === 5126) out[i * size + c] = dv.getFloat32(pos, true);
      else if (acc.componentType === 5123) out[i * size + c] = dv.getUint16(pos, true);
      else if (acc.componentType === 5125) out[i * size + c] = dv.getUint32(pos, true);
      else throw new Error('interleaved accessor type not supported');
    }
  }
  return out;
}

function roundNumbers(arr, digits) {
  const f = 10 ** digits;
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    // Avoid negative zero in emitted JS.
    out[i] = Math.round(arr[i] * f) / f || 0;
  }
  return out;
}

/**
 * Row-major local matrix for a glTF node (TRS or column-major `matrix`).
 * Sculta occasionally emits a pure translation for symmetric helper parts;
 * honour every TRS component so imports never depend on that optimisation.
 */
function localMatrix(node) {
  if (node.matrix) {
    const m = node.matrix;
    // glTF stores column-major.
    return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
  }
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
  return [r00 * sx, r01 * sy, r02 * sz, tx, r10 * sx, r11 * sy, r12 * sz, ty, r20 * sx, r21 * sy, r22 * sz, tz];
}

function transformPositions(pos, m) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

function transformNormals(nor, m) {
  // Cofactor matrix = det(A) · A^-T, direction-preserving up to positive scale.
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], k = m[10];
  const c00 = e * k - f * h, c01 = -(d * k - f * g), c02 = d * h - e * g;
  const c10 = -(b * k - c * h), c11 = a * k - c * g, c12 = -(a * h - b * g);
  const c20 = b * f - c * e, c21 = -(a * f - c * d), c22 = a * e - b * d;
  const det = a * c00 + b * c01 + c * c02;
  const sign = det < 0 ? -1 : 1;
  const out = new Float32Array(nor.length);
  for (let i = 0; i < nor.length; i += 3) {
    const x = nor[i], y = nor[i + 1], z = nor[i + 2];
    let nx = sign * (c00 * x + c10 * y + c20 * z);
    let ny = sign * (c01 * x + c11 * y + c21 * z);
    let nz = sign * (c02 * x + c12 * y + c22 * z);
    const len = Math.hypot(nx, ny, nz) || 1;
    out[i] = nx / len; out[i + 1] = ny / len; out[i + 2] = nz / len;
  }
  return out;
}

function convertGlb(buf) {
  const { json, bin } = parseGlb(buf);
  const groups = new Map();
  const nodes = [];
  for (const node of json.nodes || []) {
    if (node.mesh === undefined) continue;
    const matrix = localMatrix(node);
    const mesh = json.meshes[node.mesh];
    const nodeInfo = { name: node.name || mesh.name, triangles: 0 };
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) throw new Error('only triangle primitives are supported');
      if (prim.material === undefined) throw new Error(`primitive in ${node.name} has no material`);
      const material = json.materials[prim.material];
      const name = material.name;
      if (!groups.has(name)) groups.set(name, { p: [], n: [], i: [] });
      const g = groups.get(name);
      const base = g.p.length / 3;
      const pos = transformPositions(readAccessor(json, bin, prim.attributes.POSITION), matrix);
      const nor = transformNormals(readAccessor(json, bin, prim.attributes.NORMAL), matrix);
      if (pos.length !== nor.length) throw new Error('POSITION/NORMAL length mismatch');
      g.p.push(...roundNumbers(pos, 3));
      g.n.push(...roundNumbers(nor, 4));
      const idx = readAccessor(json, bin, prim.indices);
      for (let k = 0; k < idx.length; k++) g.i.push(idx[k] + base);
      nodeInfo.triangles += idx.length / 3;
    }
    nodes.push(nodeInfo);
  }
  return { groups, nodes };
}

const files = (await readdir(glbDir)).filter((f) => f.endsWith('.glb')).sort();
if (!files.length) throw new Error(`no GLBs in ${glbDir}`);

const models = {};
const manifest = {
  tool: 'Sculta 0.4.7 (sculta-3d npm, WASM CLI)',
  note: 'Generated from the .glb exports in this directory. Do not edit hexrush-models.js by hand.',
  models: {},
};
let totalTriangles = 0;
let totalVertices = 0;
let totalBytes = 0;

for (const file of files) {
  const name = path.basename(file, '.glb');
  const raw = await readFile(path.join(glbDir, file));
  totalBytes += raw.length;
  const { groups, nodes } = convertGlb(raw);
  const parts = {};
  const materials = {};
  let verts = 0;
  let tris = 0;
  for (const [mat, g] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    parts[mat] = g;
    materials[mat] = g.i.length / 3;
    verts += g.p.length / 3;
    tris += g.i.length / 3;
    for (const f of g.p) if (!Number.isFinite(f)) throw new Error(`non-finite vertex in ${name}/${mat}`);
  }
  models[name] = { materials, nodes, parts };
  manifest.models[name] = {
    source: `design/exports/glb/${file}`,
    glbBytes: raw.length,
    glbSha256: createHash('sha256').update(raw).digest('hex'),
    vertices: verts,
    triangles: tris,
    materials,
    nodes: nodes.map((n) => n.name),
  };
  totalTriangles += tris;
  totalVertices += verts;
  console.log(`${name.padEnd(22)} ${String(verts).padStart(6)} verts  ${String(tris).padStart(6)} tris  ${(raw.length / 1024).toFixed(1)} KiB GLB`);
}

const payload = {
  schema: 1,
  generator: 'Sculta 0.4.7 → tools/build-sculpt-kit.mjs',
  source: 'design/exports/glb/*.glb',
  models,
};
const banner = [
  '/* AUTO-GENERATED by tools/build-sculpt-kit.mjs — DO NOT EDIT. */',
  '/* Geometry: original HexRush Aurora Vertigo hard-surface models built with Sculta 0.4.7. */',
  '/* Coordinates are glTF Y-up: X lateral, Y up, Z toward the approaching pilot. */',
  'window.HEXRUSH_SCULTA_KIT = ' + JSON.stringify(payload) + ';',
  '',
].join('\n');
await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, banner, 'utf8');
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`\nWrote ${path.relative(root, outFile)} (${((await stat(outFile)).size / 1024).toFixed(1)} KiB)`);
console.log(`Total: ${totalVertices} vertices, ${totalTriangles} triangles across ${files.length} models; GLB sources ${(totalBytes / 1024).toFixed(1)} KiB.`);
