"""v7.3 选船图高清渲染（Blender Cycles，CPU）。

从游戏实际使用的 r53 几何体（client/public/hexgl/geometries/ships/<id>/<id>.js）
与贴图出发，以统一棚拍灯位（主光 + 青色轮廓光 + 暖色反光 + 低亮度补光）渲染出
1024×1024 透明底 PNG：design/ship-previews/raw/<id>.png。
之后再运行 `python tools/build-ship-thumbs.py` 合成 768×768 选船卡片缩略图。

用法（仓库根目录；本机 Blender 位于 .workbuddy/tools/blender-4.2.3-windows-x64）：
  blender -b -P tools/render-ship-previews.py -- [--draft] [id ...]
示例：
  .workbuddy/tools/blender-4.2.3-windows-x64/blender.exe -b -P tools/render-ship-previews.py -- fighter
  python tools/build-ship-thumbs.py
"""
import bpy
import sys
import os
import json
import math
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
if not os.path.isdir(os.path.join(ROOT, 'client', 'public', 'hexgl')):
    ROOT = os.path.abspath(os.getcwd())

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DRAFT = '--draft' in ARGV
ONLY = [a for a in ARGV if not a.startswith('--')]

SHIPS = {
    'feisar': (os.path.join(ROOT, 'client/public/hexgl/geometries/ships/feisar/feisar.js'),
               os.path.join(ROOT, 'client/public/hexgl/textures/ships/feisar/diffuse.jpg'),
               (0.22, 0.95, 0.86)),
    'overtone': (os.path.join(ROOT, 'client/public/hexgl/geometries/ships/overtone/overtone.js'),
                 os.path.join(ROOT, 'client/public/hexgl/textures/ships/overtone/diffuse.png'),
                 (1.0, 0.65, 0.23)),
    'xstarfighter': (os.path.join(ROOT, 'client/public/hexgl/geometries/ships/xstarfighter/xstarfighter.js'),
                     os.path.join(ROOT, 'client/public/hexgl/textures/ships/xstarfighter/diffuse.png'),
                     (1.0, 0.48, 0.31)),
    'fighter': (os.path.join(ROOT, 'client/public/hexgl/geometries/ships/fighter/fighter.js'),
                None, (0.42, 0.66, 1.0)),
    'ship03': (os.path.join(ROOT, 'client/public/hexgl/geometries/ships/ship03/ship03.js'),
               None, (0.43, 0.62, 1.0)),
}


def parse_legacy(data):
    """Triangles -> [(positions[3], uvs[3], normals[3], colors[3] or None)]."""
    v = data['vertices']
    normals = data.get('normals', [])
    cols = data.get('colors', [])
    uv0 = data.get('uvs', [[]])[0] if data.get('uvs') else []
    faces = data['faces']
    i = 0
    out = []
    while i < len(faces):
        m = faces[i]; i += 1
        cnt = 4 if (m & 1) else 3
        idx = faces[i:i + cnt]; i += cnt
        if m & 2: i += 1
        if m & 4: i += 1
        fuv = []
        if m & 8:
            for _ in range(cnt):
                ui = faces[i]; i += 1
                fuv.append((uv0[ui * 2], uv0[ui * 2 + 1]))
        if m & 16: i += 1
        fn = []
        if m & 32:
            for _ in range(cnt):
                ni = faces[i]; i += 1
                fn.append((normals[ni * 3], normals[ni * 3 + 1], normals[ni * 3 + 2]))
        if m & 64: i += 1
        fc = []
        if m & 128:
            for _ in range(cnt):
                ci = faces[i]; i += 1
                hx = cols[ci]
                fc.append((((hx >> 16) & 255) / 255.0, ((hx >> 8) & 255) / 255.0, (hx & 255) / 255.0))
        pts = [(v[idx[k] * 3], v[idx[k] * 3 + 1], v[idx[k] * 3 + 2]) for k in range(cnt)]
        if not fuv:
            fuv = [(0.0, 0.0)] * cnt
        if not fn:
            fn = [(0.0, 1.0, 0.0)] * cnt
        if not fc:
            fc = [(0.8, 0.8, 0.8)] * cnt
        tris = [(0, 1, 2), (0, 2, 3)] if cnt == 4 else [(0, 1, 2)]
        for tri in tris:
            out.append(([pts[k] for k in tri], [fuv[k] for k in tri],
                        [fn[k] for k in tri], [fc[k] for k in tri]))
    return out


def normalise_color(c):
    """Undo the baked lambert shade in exported vertex colours while keeping hue."""
    m = max(c[0], c[1], c[2], 1e-4)
    k = 0.74 + 0.26 * min(1.0, m)
    return tuple(min(1.0, (ch / m) * k) for ch in c)


def emit_color(c):
    """Warm engine/reactor glow + cyan canopy only; blue hull stays non-emissive."""
    r, g, b = c
    mx, mn = max(c), min(c)
    sat = (mx - mn) / max(mx, 1e-4)
    if r > 0.58 and (r - b) > 0.3 and sat > 0.5:
        return c
    if g > 0.55 and b > 0.75 and r < 0.35:
        return c
    # reactor orange (1.0, 0.58, 0.16) is caught by the warm branch
    return (0.0, 0.0, 0.0)


def make_object(name, tris, textured):
    def bco(p):
        return (p[0], -p[2], p[1])

    verts, faces, loop_uvs, loop_cols, loop_nrm, loop_emit = [], [], [], [], [], []
    vmap = {}
    for ps, us, ns, cs in tris:
        fi = []
        for k in range(3):
            key = (round(ps[k][0], 4), round(ps[k][1], 4), round(ps[k][2], 4))
            vi = vmap.get(key)
            if vi is None:
                vi = len(verts); vmap[key] = vi; verts.append(bco(ps[k]))
            fi.append(vi)
            loop_uvs.append(us[k])
            c = cs[k]
            if not textured:
                c = normalise_color(c)
                loop_emit.append(emit_color(c) + (1.0,))
            loop_cols.append(c + (1.0,))
            n = ns[k]
            loop_nrm.append((n[0], -n[2], n[1]))
        faces.append(tuple(fi))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    uv = me.uv_layers.new(name='UVMap')
    for li, loop in enumerate(me.loops):
        uv.data[li].uv = loop_uvs[li]
    attr = me.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='CORNER')
    for li in range(len(me.loops)):
        attr.data[li].color = loop_cols[li]
    eattr = me.color_attributes.new(name='Emit', type='FLOAT_COLOR', domain='CORNER')
    for li in range(len(me.loops)):
        eattr.data[li].color = loop_emit[li] if (not textured and li < len(loop_emit)) else (0, 0, 0, 1)
    # per-corner normals from the source mesh (keeps original smooth/flat shading)
    try:
        me.normals_split_custom_set(loop_nrm)
    except Exception as e:
        print('custom normals failed:', e)
    me.update()
    return me


def build_material(textured, tex_path, accent):
    mat = bpy.data.materials.new('ShipHQ')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Metallic'].default_value = 0.42
    bsdf.inputs['Roughness'].default_value = 0.30
    # coat for lacquered racing hulls
    for key, val in (('Coat Weight', 0.55), ('Coat Roughness', 0.06)):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = val
    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = 'Col'
    nt.links.new(vcol.outputs['Color'], bsdf.inputs['Base Color'])
    if textured and tex_path and os.path.isfile(tex_path):
        img = bpy.data.images.load(tex_path)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        tex.interpolation = 'Linear'
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        # subtle self-light so livery reads in dark areas
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = 0.06
        bsdf.inputs['Metallic'].default_value = 0.30
        bsdf.inputs['Roughness'].default_value = 0.34
    else:
        emit = nt.nodes.new('ShaderNodeVertexColor')
        emit.layer_name = 'Emit'
        nt.links.new(emit.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = 1.1
        bsdf.inputs['Metallic'].default_value = 0.45
        bsdf.inputs['Roughness'].default_value = 0.28
    return mat


def look_at(obj, target):
    d = target - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def add_area_light(name, loc, target, power, size, color=(1, 1, 1)):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = power
    data.shape = 'RECTANGLE'
    data.size = size
    data.size_y = size * 0.45
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    look_at(obj, target)
    return obj


def render_one(sid):
    geo_path, tex_path, accent = SHIPS[sid]
    textured = tex_path is not None
    bpy.ops.wm.read_factory_settings(use_empty=True)
    data = json.load(open(geo_path, encoding='utf-8'))
    tris = parse_legacy(data)
    me = make_object(sid, tris, textured)
    obj = bpy.data.objects.new(sid, me)
    bpy.context.scene.collection.objects.link(obj)
    me.materials.append(build_material(textured, tex_path, accent))

    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    mn = Vector((min(xs), min(ys), min(zs)))
    mx = Vector((max(xs), max(ys), max(zs)))
    center = (mn + mx) / 2
    radius = (mx - mn).length * 0.5
    print('SHIP', sid, 'size', tuple(round(v, 2) for v in (mx - mn)), 'tris', len(tris))

    # camera: 3/4 front-right-above (nose points toward -Y in Blender space)
    cam_data = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    cam_data.lens = 62
    cam_data.sensor_width = 36
    cam_data.clip_end = 1000
    dir_v = Vector((0.62, -1.0, 0.52)).normalized()
    half_fov = math.atan((cam_data.sensor_width * 0.5) / cam_data.lens)
    dist = radius / math.tan(half_fov) * 0.94
    target = center.copy()
    verts_world = [obj.matrix_world @ v.co for v in me.vertices]
    scene = bpy.context.scene
    fill = 0.86
    for _ in range(5):
        cam.location = target + dir_v * dist
        look_at(cam, target)
        bpy.context.view_layer.update()
        coords = [world_to_camera_view(scene, cam, p) for p in verts_world]
        xs = [c.x for c in coords]; ys = [c.y for c in coords]
        span = max(max(xs) - min(xs), max(ys) - min(ys), 1e-4)
        cx = (max(xs) + min(xs)) * 0.5; cy = (max(ys) + min(ys)) * 0.5
        view_w = 2.0 * dist * math.tan(half_fov)
        right = cam.matrix_world.to_3x3() @ Vector((1, 0, 0))
        up = cam.matrix_world.to_3x3() @ Vector((0, 1, 0))
        target = target + right * ((cx - 0.5) * view_w) + up * ((cy - 0.5) * view_w)
        dist *= span / fill
    cam.location = target + dir_v * dist
    look_at(cam, target)
    bpy.context.view_layer.update()

    R = radius
    # lights (Blender space): key upper front-left (screen upper-left), cyan rim back-right, warm kicker back-left
    add_area_light('Key', center + Vector((-0.75 * R, -1.25 * R, 1.35 * R)), center,
                   power=62 * R * R, size=R * 1.9, color=(1.0, 0.98, 0.95))
    add_area_light('RimCyan', center + Vector((1.05 * R, 1.15 * R, 0.55 * R)), center,
                   power=27 * R * R, size=R * 1.8, color=(0.22, 0.60, 1.0))
    add_area_light('KickerWarm', center + Vector((-1.2 * R, 1.0 * R, 0.15 * R)), center,
                   power=30 * R * R, size=R * 1.6, color=(1.0, 0.58, 0.30))
    add_area_light('FillLow', center + Vector((0.3 * R, -1.4 * R, -0.55 * R)), center,
                   power=10 * R * R, size=R * 2.4, color=(0.32, 0.50, 0.86))

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 30 if DRAFT else 96
    try:
        scene.cycles.use_denoising = not DRAFT
        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 5
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 2
    scene.render.film_transparent = True
    res = 640 if DRAFT else 1024
    scene.render.resolution_x = res
    scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.compression = 60
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = -0.1
    scene.view_settings.gamma = 1.0
    scene.world = bpy.data.worlds.new('W')
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.018, 0.028, 0.065, 1.0)
    bg.inputs[1].default_value = 0.5

    out_dir = os.path.join(ROOT, 'design', 'ship-previews', 'raw')
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, ('draft_' if DRAFT else '') + sid + '.png')
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    print('RENDERED', sid, out)


for sid in SHIPS:
    if ONLY and sid not in ONLY:
        continue
    render_one(sid)
