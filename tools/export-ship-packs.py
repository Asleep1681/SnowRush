"""
HexRush · 四艘素材包飞船 → r53 兼容几何体导出器

用法（在仓库根目录，Windows / macOS / Linux 均可）：
  blender -b -P tools/export-ship-packs.py

输入：design/ship-packs/{overtone,xstarfighter,fighter,ship03} 下的原始素材包
输出：
  client/public/hexgl/geometries/ships/<id>/<id>.js   （与 feisar.js 相同的 OBJConverter JSON 结构）
  client/public/hexgl/textures/ships/<id>/diffuse.png  （仅带原始涂装的飞船）

统一约定：
  * 船头 +Z，上方 +Y，右舷 +X（Blender 中船头朝 -Y，映射 (x, y, z) -> (x, z, -y)）。
  * 归一化：x/z 居中、底部 y=0；长度/宽度/高度按上限等比缩放，视觉尺寸接近原 Feisar（5.4 × 1.35 × 8.4）。
  * 不改动任何原始素材文件；所有改动只写入输出目录。
  * 顶点色写入光照烘焙灰度（或按材质槽调色板着色），由运行时 r53 材质叠加在贴图上。
"""
import bpy
import json
import math
import os
import shutil
import sys
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
if not os.path.isdir(os.path.join(ROOT, 'design', 'ship-packs')):
    # 通过 --python 调用时 __file__ 可能指向脚本本身；再兜底到 cwd
    ROOT = os.path.abspath(os.getcwd())

# 船头方向、上方、右舷的最终轴向映射：final = (bx, bz, -by)
def to_final(v):
    return Vector((v.x, v.z, -v.y))

# 光照方向（最终坐标系：上方偏左前）
LIGHT = Vector((0.35, 0.85, 0.45)).normalized()

# ship03 原始材质非常暗（近似黑），按材质槽名给出可读的霓虹调色板（RGB 0..1）。
SHIP03_PALETTE = {
    'glass':        (0.10, 0.62, 0.86),   # 座舱玻璃：青蓝
    'body_main':    (0.25, 0.31, 0.38),   # 主装甲：战舰灰
    'missile_body': (0.20, 0.36, 0.24),   # 导弹体：暗绿
    'missile_tip':  (0.90, 0.28, 0.20),   # 弹头：警示红
    'engines':      (1.00, 0.56, 0.20),   # 引擎发光：琥珀
    'thrusters':    (0.96, 0.40, 0.14),   # 推进器：炽橙
    'guns & pipes': (0.55, 0.62, 0.70),   # 炮管：冷钢灰
}

# spaceship_3（v7.3 第四艘飞船）：蓝白高速截击机，按 OBJ 的 MTL 材质槽名映射为可读调色板。
SPACESHIP3_PALETTE = {
    'hull_metal':    (0.74, 0.82, 0.93),   # 中脊/机鼻：冷白金属
    'hull_blue':     (0.07, 0.24, 0.78),   # 主翼/尾翼：皇家蓝
    'cockpit_glass': (0.20, 0.60, 0.95),   # 座舱：亮青蓝
    'reactor':       (1.00, 0.58, 0.16),   # 尾喷反应堆：炽橙
}

SPECS = [
    {
        'id': 'overtone',
        'kind': 'blend',
        'src': 'design/ship-packs/overtone/Overtone.blend',
        'texture': 'design/ship-packs/overtone/Overtone_Default_Diffuse.png',
        'textureOut': 'client/public/hexgl/textures/ships/overtone/diffuse.png',
        'limits': (6.2, 2.6, 8.4),  # 宽 高 长
        'palette': None,
    },
    {
        'id': 'xstarfighter',
        'kind': 'fbx',
        'src': 'design/ship-packs/xstarfighter/xStarFighter.fbx',
        'texture': 'design/ship-packs/xstarfighter/Texture.png',
        'textureOut': 'client/public/hexgl/textures/ships/xstarfighter/diffuse.png',
        'limits': (6.2, 2.6, 8.4),
        'palette': None,
    },
    {
        'id': 'fighter',
        'kind': 'obj',
        'src': 'design/ship-packs/spaceship_3/spaceship.obj',
        'texture': None,
        'textureOut': None,
        'limits': (6.2, 2.6, 8.4),
        'palette': SPACESHIP3_PALETTE,
    },
    {
        'id': 'ship03',
        'kind': 'blend',
        'src': 'design/ship-packs/ship03/ship03/ship_concept.blend',
        'texture': None,
        'textureOut': None,
        'limits': (6.2, 2.6, 8.4),
        'palette': SHIP03_PALETTE,
    },
]


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_source(spec):
    reset_scene()
    src = os.path.join(ROOT, spec['src'])
    if spec['kind'] == 'fbx':
        bpy.ops.import_scene.fbx(filepath=src)
    elif spec['kind'] == 'obj':
        # v7.3: Blender 4.1+ 的 OBJ 导入（默认 Y 轴向上、-Z 朝前 → 与 to_final 互逆，
        # 因此 OBJ 中的 (x, y, z) 即最终坐标：x 右、y 上、船头 +Z）。
        bpy.ops.wm.obj_import(filepath=src)
    else:
        bpy.ops.wm.open_mainfile(filepath=src)


def collect_mesh_data(spec):
    """把场景中所有 MESH（含镜像等修改器、世界变换）合并成最终坐标系下的三角网格。"""
    deps = bpy.context.evaluated_depsgraph_get()
    tris = []  # (p0,p1,p2, n0,n1,n2, uv0,uv1,uv2 or None, matname, has_uv)
    mat_names = []
    has_uv_any = False
    for obj in list(bpy.context.scene.objects):
        if obj.type != 'MESH':
            continue
        ev = obj.evaluated_get(deps)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=deps)
        me.calc_loop_triangles()
        mw = obj.matrix_world
        rot = mw.to_3x3()
        try:
            nmat = rot.inverted().transposed()
        except ValueError:
            nmat = rot
        uv_layer = me.uv_layers.active
        corner_normals = me.corner_normals
        mats = []
        for m in me.materials:
            mats.append(m.name if m else 'default')
        v_final = [to_final(mw @ v.co) for v in me.vertices]
        n_final = []
        for cn in corner_normals:
            n = to_final((nmat @ cn.vector))
            if n.length < 1e-8:
                n = Vector((0.0, 1.0, 0.0))
            n_final.append(n.normalized())
        for lt in me.loop_triangles:
            poly = me.polygons[lt.polygon_index]
            mi = poly.material_index
            name = mats[mi] if 0 <= mi < len(mats) else 'default'
            if name not in mat_names:
                mat_names.append(name)
            loops = lt.loops
            pts = [v_final[me.loops[li].vertex_index].copy() for li in loops]
            nrm = [n_final[li].copy() for li in loops]
            if uv_layer is not None:
                uvs = [uv_layer.data[li].uv.copy() for li in loops]
                has_uv_any = True
            else:
                uvs = None
            tris.append((pts, nrm, uvs, name))
        bpy.data.meshes.remove(me)
    return tris, mat_names, has_uv_any


def normalize(tris, limits):
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for pts, _, _, _ in tris:
        for p in pts:
            mn.x = min(mn.x, p.x); mn.y = min(mn.y, p.y); mn.z = min(mn.z, p.z)
            mx.x = max(mx.x, p.x); mx.y = max(mx.y, p.y); mx.z = max(mx.z, p.z)
    size = mx - mn
    lim_w, lim_h, lim_l = limits
    s = min(lim_w / max(size.x, 1e-6), lim_h / max(size.y, 1e-6), lim_l / max(size.z, 1e-6))
    mid = (mn + mx) * 0.5
    off = Vector((mid.x, mn.y, mid.z))
    for pts, nrm, _, _ in tris:
        for i, p in enumerate(pts):
            p.x = (p.x - off.x) * s
            p.y = (p.y - off.y) * s
            p.z = (p.z - off.z) * s
    final_size = Vector((size.x * s, size.y * s, size.z * s))
    return s, final_size


def shade_for_normal(n):
    lam = max(0.0, n.dot(LIGHT))
    return max(0.0, min(1.0, 0.64 + 0.48 * lam))


def hex_color(rgb):
    r = max(0, min(255, int(round(rgb[0] * 255))))
    g = max(0, min(255, int(round(rgb[1] * 255))))
    b = max(0, min(255, int(round(rgb[2] * 255))))
    return (r << 16) | (g << 8) | b


def build_geometry_json(spec, tris, mat_names, has_uv):
    textured = spec['texture'] is not None
    palette = spec['palette'] or {}
    # 顶点 / 法线 / UV / 颜色 去重表
    v_map, v_list = {}, []
    n_map, n_list = {}, []
    uv_map, uv_list = {}, []
    c_map, c_list = {}, []

    def idx(mp, lst, key, val):
        i = mp.get(key)
        if i is None:
            i = len(lst)
            mp[key] = i
            lst.append(val)
        return i

    faces = []
    for pts, nrm, uvs, matname in tris:
        face = [0]
        for p in pts:
            i = idx(v_map, v_list, (round(p.x, 4), round(p.y, 4), round(p.z, 4)), (round(p.x, 4), round(p.y, 4), round(p.z, 4)))
            face.append(i)
        base = palette.get(matname, (0.78, 0.78, 0.78) if not textured else (1.0, 1.0, 1.0))
        if not textured and matname not in palette:
            # 回退：使用一个中性的冷灰，保证不会是纯黑
            base = (0.70, 0.72, 0.76)
        face.append(0)  # materialIndex = 0
        if has_uv and uvs is not None:
            for uv in uvs:
                i = idx(uv_map, uv_list, (round(uv.x, 5), round(uv.y, 5)), (round(uv.x, 5), round(uv.y, 5)))
                face.append(i)
        else:
            for _ in range(3):
                face.append(0)
        for n in nrm:
            i = idx(n_map, n_list, (round(n.x, 4), round(n.y, 4), round(n.z, 4)), (round(n.x, 4), round(n.y, 4), round(n.z, 4)))
            face.append(i)
        # 顶点色：纹理船 = 灰度光照烘焙；纯色船 = 调色板 × 光照
        face_shades = [shade_for_normal(n) for n in nrm]
        for sh in face_shades:
            rgb = (sh, sh, sh) if textured else (base[0] * sh, base[1] * sh, base[2] * sh)
            hx = hex_color(rgb)
            i = c_map.get(hx)
            if i is None:
                i = len(c_list)
                c_map[hx] = i
                c_list.append(hx)
            face.append(i)
        # 实际写入：三角(非四边) + materialIndex + vertexUVs + vertexNormals + vertexColors
        face[0] = 2 | 8 | 32 | 128
        faces.extend(face)

    vertices = []
    for p in v_list:
        vertices.extend([p[0], p[1], p[2]])
    normals = []
    for n in n_list:
        normals.extend([n[0], n[1], n[2]])
    uvs_flat = []
    for uv in uv_list:
        uvs_flat.extend([uv[0], uv[1]])
    if not has_uv or not uv_list:
        uvs_flat = [0.0, 0.0]

    data = {
        'metadata': {
            'formatVersion': 3.1,
            'sourceFile': os.path.basename(spec['src']),
            'generatedBy': 'HexRush tools/export-ship-packs.py',
            'vertices': len(v_list),
            'faces': len(tris),
            'normals': len(n_list),
            'colors': len(c_list),
            # 无 UV 的模型写入一组占位 (0,0)，使旧式 JSONLoader 的 uvs[0] 索引仍安全。
            'uvs': len(uv_list) if uv_list else 1,
            'materials': 1,
        },
        'scale': 1.0,
        'materials': [{
            'DbgColor': 15658734,
            'DbgIndex': 0,
            'DbgName': 'hexrush_' + spec['id'],
            'colorAmbient': [1.0, 1.0, 1.0],
            'colorDiffuse': [1.0, 1.0, 1.0],
            'colorSpecular': [0.0, 0.0, 0.0],
            'illumination': 1,
            'opticalDensity': 1.0,
            'specularCoef': 10.0,
            'transparency': 0.0,
        }],
        'vertices': vertices,
        'morphTargets': [],
        'morphColors': [],
        'normals': normals,
        'colors': c_list,
        'uvs': [uvs_flat],
        'faces': faces,
    }
    return data


def main():
    # 可选：blender -b -P tools/export-ship-packs.py -- fighter [ship03 ...]
    # 只重导出指定飞船并合并进 export-summary.json，避免无谓改动其它已验收产物。
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = [a for a in argv if not a.startswith('-')]
    out_summary = os.path.join(ROOT, 'design', 'ship-packs', 'export-summary.json')
    summary = {}
    if only and os.path.isfile(out_summary):
        with open(out_summary, encoding='utf-8') as f:
            summary = json.load(f)
    for spec in SPECS:
        sid = spec['id']
        if only and sid not in only:
            continue
        import_source(spec)
        tris, mat_names, has_uv = collect_mesh_data(spec)
        if not tris:
            raise RuntimeError('no mesh triangles in ' + spec['src'])
        scale, final_size = normalize(tris, spec['limits'])
        if spec['texture'] is None:
            # 没有贴图时仍写入 UV（若原始有）会浪费空间且无意义；置零更省、更稳定
            pass
        textured = spec['texture'] is not None
        data = build_geometry_json(spec, tris, mat_names, has_uv and textured)
        out_geo = os.path.join(ROOT, 'client', 'public', 'hexgl', 'geometries', 'ships', sid, sid + '.js')
        os.makedirs(os.path.dirname(out_geo), exist_ok=True)
        with open(out_geo, 'w', encoding='utf-8') as f:
            json.dump(data, f, separators=(',', ':'))
        if textured:
            out_tex = os.path.join(ROOT, spec['textureOut'])
            os.makedirs(os.path.dirname(out_tex), exist_ok=True)
            shutil.copyfile(os.path.join(ROOT, spec['texture']), out_tex)
        # 收尾：打印便于写入运行时注册表的归一化参数
        rear_z = -final_size.z / 2.0
        summary[sid] = {
            'triangles': len(tris),
            'vertices': data['metadata']['vertices'],
            'normals': data['metadata']['normals'],
            'colors': data['metadata']['colors'],
            'uvs': data['metadata']['uvs'],
            'sourceMaterials': mat_names,
            'scale': round(scale, 5),
            'size': [round(final_size.x, 3), round(final_size.y, 3), round(final_size.z, 3)],
            'booster': [0.0, round(final_size.y * 0.46, 3), round(rear_z + 0.35, 3)],
            'geoBytes': os.path.getsize(out_geo),
        }
        print('EXPORTED', sid, json.dumps(summary[sid], ensure_ascii=False))
    out_summary = os.path.join(ROOT, 'design', 'ship-packs', 'export-summary.json')
    with open(out_summary, 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    print('SUMMARY', out_summary)


if __name__ == '__main__':
    main()
