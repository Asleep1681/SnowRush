"""HexRush · 第五艘飞船 ship03 程序化重设计 → r53 JSON 几何体。

用法（仓库根目录，纯 Python 3，无需 Blender）：
  python tools/build-ship03.py

输出：
  client/public/hexgl/geometries/ships/ship03/ship03.js

设计目标（对齐参考图）：
  * 宽体双层直翼：上层冰白复合装甲 + 下层深蓝稳定翼，翼缘青色发光灯带；
  * 深蓝中央机身 + 六边形白色座舱舱体（前置）与前伸双叉机鼻；
  * 两侧后掠垂直翼片（深蓝 + 青色边缘光）；
  * 尾部双环形推进器：青色内环 + 紫罗兰外环，中置主喷口；
  * 船头 +Z、上方 +Y、右舷 +X；归一化到 Feisar 尺度上限 (6.2, 2.6, 8.4)，
    x/z 居中、底部 y=0，复用与 export-ship-packs.py 相同的 r53 顶点色格式。
"""
import json
import math
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
OUT_PATH = os.path.join(
    ROOT, 'client', 'public', 'hexgl', 'geometries', 'ships', 'ship03', 'ship03.js'
)

LIMITS = (6.2, 2.6, 8.4)  # 宽 高 长（与 export-ship-packs.py 一致）

# 与 export-ship-packs.py 相同的左上偏前主光，保证顶点色明暗语言一致。
LIGHT = (0.35, 0.85, 0.45)
_ll = math.sqrt(sum(v * v for v in LIGHT))
LIGHT = tuple(v / _ll for v in LIGHT)

PALETTE = {
    'ice_white':   (0.87, 0.93, 0.99),
    'pale_blue':   (0.60, 0.73, 0.90),
    'steel_blue':  (0.20, 0.33, 0.52),
    'navy_dark':   (0.055, 0.095, 0.18),
    'navy_mid':    (0.095, 0.165, 0.30),
    'cyan_glow':   (0.24, 0.90, 1.00),
    'violet_glow': (0.50, 0.38, 1.00),
    'amber':       (1.00, 0.55, 0.18),
    'glass':       (0.06, 0.40, 0.62),
    'nozzle_hot':  (0.78, 0.96, 1.00),
}


# ---------------------------------------------------------------- vector utils
def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def norm(v):
    l = math.sqrt(dot(v, v))
    return (v[0] / l, v[1] / l, v[2] / l) if l > 1e-12 else (0.0, 1.0, 0.0)


def shade_for_normal(n):
    lam = max(0.0, dot(n, LIGHT))
    return max(0.0, min(1.0, 0.64 + 0.48 * lam))


GLOW_KEYS = {'cyan_glow', 'violet_glow', 'amber', 'nozzle_hot'}
TRIS = []  # (p0,p1,p2, n0,n1,n2, color_name)


def _shaded_rgb(color_name, n):
    base = PALETTE[color_name]
    sh = shade_for_normal(n)
    if color_name in GLOW_KEYS:
        # 自发光色不压暗，仅保留轻微方向变化
        sh = 0.88 + 0.14 * sh
    return (base[0] * sh, base[1] * sh, base[2] * sh)


def add_tri(a, b, c, color, hint=None):
    n = norm(cross(sub(b, a), sub(c, a)))
    if hint is not None:
        cen = ((a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0)
        if dot(n, sub(cen, hint)) < 0:
            b, c = c, b
            n = (-n[0], -n[1], -n[2])
    TRIS.append(((a, b, c), (n, n, n), color))


def add_quad(a, b, c, d, color, hint=None):
    """Quad a-b-c-d; split into two flat triangles sharing the quad normal."""
    n = norm(cross(sub(b, a), sub(c, a)))
    if hint is not None:
        cen = ((a[0] + b[0] + c[0] + d[0]) / 4.0,
               (a[1] + b[1] + c[1] + d[1]) / 4.0,
               (a[2] + b[2] + c[2] + d[2]) / 4.0)
        if dot(n, sub(cen, hint)) < 0:
            a, b, c, d = a, d, c, b
            n = (-n[0], -n[1], -n[2])
    TRIS.append(((a, b, c), (n, n, n), color))
    TRIS.append(((a, c, d), (n, n, n), color))


def box(cx, cy, cz, sx, sy, sz, color):
    hx, hy, hz = sx / 2.0, sy / 2.0, sz / 2.0
    x0, x1 = cx - hx, cx + hx
    y0, y1 = cy - hy, cy + hy
    z0, z1 = cz - hz, cz + hz
    cen = (cx, cy, cz)
    add_quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), color, cen)  # +Z
    add_quad((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0), color, cen)  # -Z
    add_quad((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), color, cen)  # +X
    add_quad((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), color, cen)  # -X
    add_quad((x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0), color, cen)  # +Y
    add_quad((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), color, cen)  # -Y


def loft(rings, color_fn, cap_back=None, cap_front=None, hint=None):
    """Loft consecutive rings (each same point count) with flat-shaded quads.

    color_fn(face_index, n) -> color name or None (skip). hint: interior point
    used to orient outward normals, or callable(centroid) -> interior point.
    """
    for i in range(len(rings) - 1):
        ra, rb = rings[i], rings[i + 1]
        # ring centroid for orientation hint
        ca = (sum(p[0] for p in ra) / len(ra), sum(p[1] for p in ra) / len(ra), sum(p[2] for p in ra) / len(ra))
        cb = (sum(p[0] for p in rb) / len(rb), sum(p[1] for p in rb) / len(rb), sum(p[2] for p in rb) / len(rb))
        mid = ((ca[0] + cb[0]) / 2.0, (ca[1] + cb[1]) / 2.0, (ca[2] + cb[2]) / 2.0)
        for k in range(len(ra)):
            k2 = (k + 1) % len(ra)
            a, b, c, d = ra[k], ra[k2], rb[k2], rb[k]
            nrm = norm(cross(sub(b, a), sub(c, a)))
            if hint is not None:
                hp = hint(mid) if callable(hint) else hint
            else:
                hp = mid
            # orient using interior midpoint: face centroid should point away from interior
            cen = ((a[0] + b[0] + c[0] + d[0]) / 4.0,
                   (a[1] + b[1] + c[1] + d[1]) / 4.0,
                   (a[2] + b[2] + c[2] + d[2]) / 4.0)
            outward = None
            if hint is None:
                outward = mid
            else:
                outward = hp
            if dot(nrm, sub(cen, outward)) < 0:
                a, b, c, d = a, d, c, b
                nrm = (-nrm[0], -nrm[1], -nrm[2])
            col = color_fn(i, k, nrm)
            if col is None:
                continue
            # per-face flat normal: compute quad normal from reordered corners
            add_quad(a, b, c, d, col, cen)
    # caps (fan triangulation around ring centroid)
    if cap_back:
        ring = rings[0]
        cen = (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring), sum(p[2] for p in ring) / len(ring))
        for k in range(len(ring)):
            a, b = ring[k], ring[(k + 1) % len(ring)]
            # back cap faces toward ring[0]'s plane outer side (away from ring[1] centroid)
            nxt = rings[1]
            hint_pt = (sum(p[0] for p in nxt) / len(nxt), sum(p[1] for p in nxt) / len(nxt), sum(p[2] for p in nxt) / len(nxt))
            add_tri(cen, a, b, cap_back, hint_pt)
    if cap_front:
        ring = rings[-1]
        cen = (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring), sum(p[2] for p in ring) / len(ring))
        for k in range(len(ring)):
            a, b = ring[k], ring[(k + 1) % len(ring)]
            prv = rings[-2]
            hint_pt = (sum(p[0] for p in prv) / len(prv), sum(p[1] for p in prv) / len(prv), sum(p[2] for p in prv) / len(prv))
            add_tri(cen, a, b, cap_front, hint_pt)


def oct_ring(z, w, ylo, yhi):
    ch = min(0.16, (yhi - ylo) * 0.26)
    return [
        (-0.72 * w, ylo, z), (0.72 * w, ylo, z),
        (w, ylo + ch, z), (w, yhi - ch, z),
        (0.72 * w, yhi, z), (-0.72 * w, yhi, z),
        (-w, yhi - ch, z), (-w, ylo + ch, z),
    ]


def hex_ring(z, w, ylo, yhi):
    return [
        (-w, ylo, z), (w, ylo, z),
        (w, yhi - 0.05, z), (0.55 * w, yhi, z),
        (-0.55 * w, yhi, z), (-w, yhi - 0.05, z),
    ]


def airfoil_ring_x(x, zf, zb, ytop, ybot):
    """Wing station at spanwise x: 4-point diamond section in (z,y), CCW seen from +X."""
    mid = 0.58 * zf + 0.42 * zb
    ym = 0.5 * (ytop + ybot)
    return [
        (x, ym, zf), (x, ytop, mid), (x, ym, zb), (x, ybot, mid),
    ]


def fin_ring(z, x0, x1, y0, y1):
    return [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)]


def circle_ring(z, cx, cy, r, seg=16):
    return [(cx + math.cos(2 * math.pi * k / seg) * r, cy + math.sin(2 * math.pi * k / seg) * r, z) for k in range(seg)]


def torus(cx, cy, cz, major, tube, color, seg=20, tube_seg=8):
    """Torus around Z axis at (cx, cy, cz), flat-shaded quads."""
    rings = []
    for i in range(seg):
        th = 2 * math.pi * i / seg
        ring = []
        for j in range(tube_seg):
            ph = 2 * math.pi * j / tube_seg
            rr = major + math.cos(ph) * tube
            ring.append((cx + math.cos(th) * rr, cy + math.sin(th) * rr, cz + math.sin(ph) * tube))
        rings.append(ring)
    for i in range(seg):
        ra, rb = rings[i], rings[(i + 1) % seg]
        th = 2 * math.pi * (i + 0.5) / seg
        # interior reference: the tube centre circle at this segment
        interior = (cx + math.cos(th) * major, cy + math.sin(th) * major, cz)
        for j in range(tube_seg):
            j2 = (j + 1) % tube_seg
            a, b, c, d = ra[j], ra[j2], rb[j2], rb[j]
            cen = ((a[0] + b[0] + c[0] + d[0]) / 4.0,
                   (a[1] + b[1] + c[1] + d[1]) / 4.0,
                   (a[2] + b[2] + c[2] + d[2]) / 4.0)
            add_quad(a, b, c, d, color, interior)


# ---------------------------------------------------------------- ship parts
def build_ship():
    # 1) Central fuselage: deep navy octagonal loft, nose -> tail
    hull_stations = [
        # z, halfW, ylo, yhi
        (3.56, 0.07, 0.42, 0.50),
        (2.80, 0.28, 0.32, 0.72),
        (1.65, 0.50, 0.22, 0.92),
        (0.25, 0.66, 0.16, 1.02),
        (-1.40, 0.74, 0.17, 1.00),
        (-2.80, 0.66, 0.25, 0.92),
        (-3.50, 0.44, 0.34, 0.82),
    ]
    rings = [oct_ring(z, w, ylo, yhi) for (z, w, ylo, yhi) in hull_stations]

    def hull_color(seg, k, nrm):
        if nrm[1] > 0.5:
            return 'navy_mid'
        if seg % 2 == 1:
            return 'navy_mid' if nrm[1] > -0.2 else 'navy_dark'
        return 'navy_dark'

    loft(rings, hull_color, cap_back='navy_dark', cap_front='navy_dark')

    # 2) Dorsal pale armor plates flanking the cockpit (white composite look)
    for s in (-1, 1):
        box(s * 0.40, 1.005, -0.72, 0.26, 0.075, 2.30, 'ice_white')
        box(s * 0.43, 1.045, -0.55, 0.10, 0.035, 1.60, 'pale_blue')
        # hull side luminous strakes
        box(s * 0.695, 0.66, -1.30, 0.035, 0.06, 1.70, 'cyan_glow')
        box(s * 0.66, 0.33, -1.00, 0.04, 0.05, 1.20, 'steel_blue')

    # 3) Forward split prongs flanking the nose (twin lance silhouette)
    for s in (-1, 1):
        pr = [
            oct_ring(1.55, 0.11, 0.34, 0.56),
            oct_ring(2.55, 0.085, 0.36, 0.55),
            oct_ring(3.30, 0.035, 0.40, 0.50),
        ]
        for r in pr:
            for i, p in enumerate(r):
                r[i] = (p[0] + s * 0.34, p[1], p[2])
        loft(pr, lambda seg, k, n: 'ice_white' if n[1] > 0.3 else ('steel_blue' if n[1] < -0.2 else 'pale_blue'),
             cap_back='steel_blue', cap_front='cyan_glow')
        box(s * 0.34, 0.46, 3.28, 0.07, 0.05, 0.10, 'cyan_glow')

    # 4) Cockpit pod: white hexagonal fairing + recessed teal canopy + amber visor
    pod = [
        hex_ring(2.42, 0.10, 0.86, 0.99),
        hex_ring(1.95, 0.27, 0.86, 1.21),
        hex_ring(1.05, 0.33, 0.86, 1.30),
        hex_ring(0.55, 0.24, 0.86, 1.13),
    ]
    loft(pod, lambda seg, k, n: 'ice_white' if n[1] > 0.15 else 'navy_mid',
         cap_back='pale_blue', cap_front='navy_dark')
    canopy = [
        hex_ring(2.12, 0.07, 1.03, 1.12),
        hex_ring(1.72, 0.20, 1.05, 1.31),
        hex_ring(1.02, 0.24, 1.05, 1.36),
        hex_ring(0.62, 0.17, 1.04, 1.20),
    ]
    loft(canopy, lambda seg, k, n: 'glass', cap_back='glass', cap_front='glass')
    box(0.0, 1.305, 2.02, 0.17, 0.032, 0.16, 'amber')
    for s in (-1, 1):
        box(s * 0.335, 1.05, 1.28, 0.035, 0.045, 0.56, 'amber')
    # dorsal spine from pod to tail
    box(0.0, 1.045, -1.55, 0.14, 0.075, 1.90, 'navy_mid')
    box(0.0, 1.085, -1.45, 0.045, 0.030, 1.70, 'cyan_glow')

    # 5) Main wings (wide, swept): white top skin / pale-blue underside
    for s in (-1, 1):
        stations = [
            (0.56, 1.05, -2.96, 0.87, 0.67),
            (1.45, 0.42, -2.96, 0.84, 0.68),
            (2.45, -0.85, -2.90, 0.80, 0.69),
            (3.10, -1.62, -2.70, 0.765, 0.70),
        ]
        wrings = [airfoil_ring_x(s * x, zf, zb, yt, yb) for (x, zf, zb, yt, yb) in stations]

        def wing_col(seg, k, n):
            if n[1] > 0.22:
                return 'ice_white'
            if n[1] < -0.18:
                return 'pale_blue'
            return 'steel_blue'

        loft(wrings, wing_col, cap_back='steel_blue', cap_front='pale_blue')
        # trailing-edge cyan light bar
        box(s * 1.82, 0.742, -2.79, 2.36, 0.045, 0.085, 'cyan_glow')
        # upper wing inlay light runner
        box(s * 1.78, 0.818, -1.05, 1.70, 0.022, 0.075, 'cyan_glow')
        box(s * 1.32, 0.862, -0.42, 0.90, 0.020, 0.055, 'ice_white')
        # wing surface armor panels (steel insets + cyan chevrons) to break flatness
        box(s * 1.62, 0.842, -1.95, 0.72, 0.030, 0.46, 'steel_blue')
        box(s * 1.62, 0.853, -1.95, 0.46, 0.026, 0.26, 'pale_blue')
        box(s * 2.32, 0.806, -2.28, 0.40, 0.030, 0.34, 'steel_blue')
        box(s * 1.16, 0.864, -2.32, 0.60, 0.026, 0.075, 'cyan_glow')
        box(s * 2.52, 0.782, -1.62, 0.36, 0.024, 0.060, 'cyan_glow')
        box(s * 1.95, 0.826, -1.52, 0.055, 0.024, 0.66, 'ice_white')
        # wingtip pod + nav light
        box(s * 2.98, 0.728, -2.36, 0.18, 0.13, 0.86, 'ice_white')
        box(s * 2.98, 0.730, -1.97, 0.13, 0.075, 0.16, 'cyan_glow')

    # 6) Lower rear stabilizer plane (deep navy with cyan trailing edge)
    for s in (-1, 1):
        stations = [
            (0.34, -0.55, -3.12, 0.50, 0.36),
            (1.30, -1.15, -3.14, 0.49, 0.37),
            (2.30, -2.05, -2.92, 0.475, 0.385),
        ]
        wrings = [airfoil_ring_x(s * x, zf, zb, yt, yb) for (x, zf, zb, yt, yb) in stations]

        def stab_col(seg, k, n):
            if n[1] > 0.15:
                return 'navy_mid'
            if n[1] < -0.15:
                return 'navy_dark'
            return 'steel_blue'

        loft(wrings, stab_col, cap_back='navy_dark', cap_front='navy_dark')
        box(s * 1.30, 0.492, -2.99, 1.86, 0.032, 0.06, 'cyan_glow')

    # 7) Swept vertical winglets with glowing edge
    for s in (-1, 1):
        frings = [
            fin_ring(0.06, s * 1.16, s * 1.30, 0.90, 1.02),
            fin_ring(-0.52, s * 1.22, s * 1.37, 0.91, 1.44),
            fin_ring(-1.92, s * 1.46, s * 1.59, 0.90, 1.48),
            fin_ring(-2.52, s * 1.58, s * 1.67, 0.88, 1.06),
        ]

        def fin_col(seg, k, n):
            if abs(n[1]) > 0.7:
                return 'navy_dark'
            return 'navy_mid' if n[0] * s > 0 else 'navy_dark'

        loft(frings, fin_col, cap_back='navy_dark', cap_front='navy_dark')
        box(s * 1.525, 1.455, -1.22, 0.075, 0.045, 1.22, 'cyan_glow')
        box(s * 1.30, 1.30, -0.20, 0.055, 0.10, 0.16, 'amber')

    # 8) Twin ring thrusters: cyan inner torus + violet outer halo + housing
    for s in (-1, 1):
        tx, ty, tz = s * 1.14, 0.47, -3.42
        # housing drum
        drum = [circle_ring(-2.95, tx, ty, 0.30, 16), circle_ring(-3.34, tx, ty, 0.295, 16)]
        loft(drum, lambda seg, k, n: 'navy_dark', cap_back='navy_dark')
        # glow throat disc
        disc = circle_ring(-3.40, tx, ty, 0.21, 16)
        cen = (tx, ty, -3.40)
        for k in range(len(disc)):
            a, b = disc[k], disc[(k + 1) % len(disc)]
            add_tri(cen, a, b, 'nozzle_hot', (tx, ty, -2.9))
        torus(tx, ty, tz - 0.02, 0.34, 0.078, 'cyan_glow', seg=20, tube_seg=8)
        torus(tx, ty, tz - 0.05, 0.455, 0.036, 'violet_glow', seg=22, tube_seg=6)
        # strut joining ring to hull
        box(s * 0.80, 0.47, -3.20, 0.36, 0.10, 0.18, 'navy_mid')

    # 9) Central main engine + hot throat
    drum = [circle_ring(-2.95, 0.0, 0.50, 0.30, 16), circle_ring(-3.42, 0.0, 0.50, 0.25, 16)]
    loft(drum, lambda seg, k, n: 'navy_dark', cap_back='navy_dark')
    disc = circle_ring(-3.46, 0.0, 0.50, 0.19, 16)
    cen = (0.0, 0.50, -3.46)
    for k in range(len(disc)):
        a, b = disc[k], disc[(k + 1) % len(disc)]
        add_tri(cen, a, b, 'nozzle_hot', (0.0, 0.50, -2.9))
    # engine collar with amber status tick
    box(0.0, 0.885, -2.92, 0.46, 0.075, 0.26, 'navy_mid')
    box(0.0, 0.930, -2.92, 0.24, 0.030, 0.10, 'amber')

    # 10) Ventral skids + under-glow strip (bottom rests at y = 0)
    for s in (-1, 1):
        box(s * 0.36, 0.105, -0.20, 0.13, 0.21, 2.10, 'navy_dark')
        box(s * 0.36, 0.045, 0.42, 0.16, 0.09, 0.46, 'steel_blue')
    box(0.0, 0.165, -0.55, 0.72, 0.045, 0.30, 'cyan_glow')


# ---------------------------------------------------------------- export
def normalize_and_export():
    build_ship()
    # bounds
    xs = [p[0] for tri, _, _ in TRIS for p in tri]
    ys = [p[1] for tri, _, _ in TRIS for p in tri]
    zs = [p[2] for tri, _, _ in TRIS for p in tri]
    mn = (min(xs), min(ys), min(zs))
    mx = (max(xs), max(ys), max(zs))
    size = (mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2])
    s = min(LIMITS[0] / size[0], LIMITS[1] / size[1], LIMITS[2] / size[2])
    midx = (mn[0] + mx[0]) * 0.5
    midz = (mn[2] + mx[2]) * 0.5

    def xf(p):
        return ((p[0] - midx) * s, (p[1] - mn[1]) * s, (p[2] - midz) * s)

    v_map, v_list = {}, []
    n_map, n_list = {}, []
    c_map, c_list = {}, []

    def idx(mp, lst, key, val):
        i = mp.get(key)
        if i is None:
            i = len(lst)
            mp[key] = i
            lst.append(val)
        return i

    def hex_color(rgb):
        r = max(0, min(255, int(round(rgb[0] * 255))))
        g = max(0, min(255, int(round(rgb[1] * 255))))
        b = max(0, min(255, int(round(rgb[2] * 255))))
        return (r << 16) | (g << 8) | b

    faces = []
    for pts, nrms, color in TRIS:
        face = [2 | 8 | 32 | 128]
        for p in pts:
            q = xf(p)
            key = (round(q[0], 4), round(q[1], 4), round(q[2], 4))
            face.append(idx(v_map, v_list, key, key))
        face.append(0)  # materialIndex 0
        for _ in range(3):
            face.append(0)  # placeholder UV (0,0)
        for n in nrms:
            key = (round(n[0], 4), round(n[1], 4), round(n[2], 4))
            face.append(idx(n_map, n_list, key, key))
        for n in nrms:
            hx = hex_color(_shaded_rgb(color, n))
            face.append(idx(c_map, c_list, hx, hx))
        faces.extend(face)

    vertices = []
    for p in v_list:
        vertices.extend([p[0], p[1], p[2]])
    normals = []
    for n in n_list:
        normals.extend([n[0], n[1], n[2]])

    data = {
        'metadata': {
            'formatVersion': 3.1,
            'sourceFile': 'procedural_ship03',
            'generatedBy': 'HexRush tools/build-ship03.py',
            'vertices': len(v_list),
            'faces': len(TRIS),
            'normals': len(n_list),
            'colors': len(c_list),
            'uvs': 1,
            'materials': 1,
            'size': [round(size[0] * s, 3), round(size[1] * s, 3), round(size[2] * s, 3)],
        },
        'scale': 1.0,
        'materials': [{
            'DbgColor': 15658734,
            'DbgIndex': 0,
            'DbgName': 'hexrush_ship03',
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
        'uvs': [[0.0, 0.0]],
        'faces': faces,
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(data, f, separators=(',', ':'))
    print('EXPORTED ship03', json.dumps({
        'triangles': len(TRIS),
        'vertices': len(v_list),
        'normals': len(n_list),
        'colors': len(c_list),
        'size': data['metadata']['size'],
        'bounds': {
            'min': [round(mn[0] - midx, 3), 0.0, round(mn[2] - midz, 3)],
            'max': [round(mx[0] - midx, 3), round(size[1] * s, 3), round(mx[2] - midz, 3)],
        },
        'bytes': os.path.getsize(OUT_PATH),
    }))


if __name__ == '__main__':
    normalize_and_export()
