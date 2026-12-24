#!/usr/bin/env python3
"""HexRush v8 — FIVE FUTURE CIRCUIT PACK generator.

Builds five complete, independent race tracks from scratch (offline, deterministic):

  * closed centreline: smooth spline -> uniform arc-length resample -> curvature
    relief pass, so every corner is drivable at speed (min radius >= 95 world);
  * terrain elevation field (base + gaussian ridges) baked into a 2048² 24-bit
    height map; collision map uses R=255 drivable, R=160 solid wall/obstacle,
    R=0 fatal void, and the height map is invalid (>= 16777) over the void;
  * three JUMP OBSTACLES per track (kicker ramp -> bulwark barrier across the
    road with narrow side bypasses -> landing pad), all resolved by the existing
    MAGLEAP jumpSystem in ShipControls;
  * data-driven DIRECTION ARROWS around the lap (straight / left / right before
    bends + jump arrows before each kicker);
  * START / 3 CHECKPOINT / FINISH timing gates;
  * futuristic THEME (palette, road pattern, sky backdrop key) unique per track.

Outputs
  client/public/hexgl/textures/tracks/<id>/{collision,height}.png
  client/public/hexgl/data/track-packs.js       (window.HEXRUSH_TRACK_PACKS)
  client/public/hexgl/data/tracks-index.json    (arena / solo pickers)
  client/public/hexgl/data/arena-tracks.json    (minimap payloads for arena client)
  design/exports/track-<id>.json                (per-track manifest, hashes)
  design/exports/tracks-v8.json                 (summary manifest)
  design/previews/tracks-v8-overview.png        (visual route overview)
"""
from pathlib import Path
import hashlib
import json
import math

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "client" / "public" / "hexgl"
DATA_DIR = PUBLIC / "data"
TEX_ROOT = PUBLIC / "textures" / "tracks"
EXPORTS = ROOT / "design" / "exports"
PREVIEWS = ROOT / "design" / "previews"

MAP = 2048
WORLD = 6000.0
RATIO = MAP / WORLD
SPACING = 30.0
RING_WORLD = 9.0
GATE_EXTRA = 5.0
BYPASS_MIN = 24.0  # each side lane is at least this wide so a kicker is always optional
BULWARK_HALF = 19.6  # kicker halfWidth 17 + 2.6: bulwark covers only the kicker corridor
BARRIER_THICK = 4.5
BARRIER_HEIGHT = 11.0
RAMP = {"length": 74.0, "halfWidth": 17.0, "rise": 12.0, "edgePad": 1.4}
JUMP = {"minLaunchSpeed": 1.15, "cruiseSpeed": 5.4, "minFlightFrames": 110, "maxFlightFrames": 230, "barrierOffset": 36.0}
START_STATION = 0.004
FINISH_STATION = 0.012
CP_STATIONS = [0.25, 0.50, 0.75]
START_CLEAR = 380.0
INVALID_HEIGHT = 20000
VERSION = 8
RELIEF_RMIN = 124.0
LAP_MIN_SEC = 78.0
LAP_MAX_SEC = 114.0
# v8.2 elevated viaduct circuits: deck height follows a periodic profile along the
# lap (climb / tier / descent, like the stock Cityscape skyline track), scaled so
# the steepest ramp never exceeds GRADE_MAX.
GRADE_MAX = 0.16
ELEV_FLOOR = 90.0
ELEV_SPAN_MAX = 920.0
ELEV_MIN_RANGE = 280.0
ELEV_STEP = 2.0  # dense centreline sampling (world units) for the height field

# --------------------------------------------------------------------------- #
# Track specifications (routes are all topologically different)
# --------------------------------------------------------------------------- #
TRACKS = [
    {
        "id": "aurora", "order": 1, "name": "AURORA VEIL", "nameZh": "极光回旋",
        "subtitle": "冰蓝极光 · 双螺旋三层极光高架",
        "tagline": "双层极光涡旋立体高架：外旋臂从 90 谷底盘旋爬升到 732 高空的极光平台，外环发卡折返后沿内旋臂俯冲回落（落差 642、最大坡度 16%）；四座能量闸只封住跳台走廊，可冲坡飞跃，也可从两侧宽车道直接绕行。",
        "shape": "vortex", "align": "straightest",
        "shapeParams": {"r0": 1080.0, "p": 640.0, "turns": 1, "handed": 1},
        "elevation": {"base": 0.0, "terms": [
            {"k": 1, "amp": 0.84, "phase": -2.45, "sharp": 2.75},
            {"k": 3, "amp": 0.27, "phase": 1.7, "sharp": 2.88},
        ]},
        "pattern": "hex", "backdrop": "aurora",
        "halfWidth": 46.0, "arrowCount": 26,
        "terrain": {"base": 70.0, "features": [
            {"x": -520, "z": -520, "amount": 190, "rx": 780, "rz": 680},
            {"x": 880, "z": 620, "amount": -62, "rx": 760, "rz": 560},
            {"x": 1050, "z": -1320, "amount": 150, "rx": 660, "rz": 700},
        ]},
        "jumps": [
            {"name": "AURORA LEAP", "nameZh": "极光飞跃", "tip": "长弧直道 · 冲坡越过能量闸", "focus": 0.115, "arc": 112, "chord": 600, "color": 0x4CECFF},
            {"name": "ION VAULT", "nameZh": "离子跃迁", "tip": "S 弯出口 · 贴线起跳", "focus": 0.360, "arc": 118, "chord": 620, "color": 0x7B6CFF},
            {"name": "POLAR SOAR", "nameZh": "极地腾空", "tip": "折返中段 · 保持极速", "focus": 0.605, "arc": 108, "chord": 580, "color": 0x53FFC8},
            {"name": "VEIL DIVE", "nameZh": "光幕俯冲", "tip": "回旋出口 · 飞越最后屏障", "focus": 0.845, "arc": 114, "chord": 600, "color": 0x9C7BFF},
        ],
        "checkpoints": [
            {"nameEn": "AURORA GATE", "nameZh": "极光门", "color": 0x4CECFF},
            {"nameEn": "ION GATE", "nameZh": "离子门", "color": 0x7B6CFF},
            {"nameEn": "POLAR GATE", "nameZh": "极地门", "color": 0x53FFC8},
        ],
        "theme": {
            "pattern": "hex", "backdrop": "aurora",
            "primary": 0x37E6FF, "secondary": 0x7B6CFF, "accent": 0x53FFC8, "edge": 0xBEF6FF,
            "roadA": 0x07182B, "roadB": 0x0D2F4A, "roadLine": 0x7FE9FF,
            "skyTop": 0x030A18, "skyMid": 0x0D2C4A, "skyBottom": 0x1D5A7A, "fog": 0x061423,
            "armor": 0x0B2236, "warn": 0xFFB454,
        },
    },
    {
        "id": "magma", "order": 2, "name": "MAGMA RIFT", "nameZh": "熔核裂谷",
        "subtitle": "熔岩赤橙 · 七刃旋涡熔岩阶地",
        "tagline": "七刃熔核星环在旋涡力场中拧成逆时针旋臂，并在 90–610 的熔岩阶地间四起四落（落差 520、最大坡度 16%）；外刺直道与深陷折角连续交替，四座熔岩闸可飞跃亦可绕行。",
        "shape": "star", "align": "straightest",
        "shapeParams": {"Rmid": 1740.0, "A": 730.0, "k": 7, "phase": 0.0, "swirl": 0.38},
        "elevation": {"base": 0.0, "terms": [
            {"k": 4, "amp": 0.34, "phase": -1.09, "sharp": 2.02},
            {"k": 1, "amp": 0.92, "phase": 2.49, "sharp": 3.71},
            {"k": 2, "amp": 0.51, "phase": -2.96, "sharp": 3.4},
        ]},
        "pattern": "lava", "backdrop": "magma",
        "halfWidth": 48.0, "arrowCount": 26,
        "terrain": {"base": 66.0, "features": [
            {"x": -1150, "z": -120, "amount": 170, "rx": 680, "rz": 780},
            {"x": 250, "z": 1100, "amount": -58, "rx": 900, "rz": 520},
            {"x": 1250, "z": -520, "amount": 210, "rx": 640, "rz": 640},
        ]},
        "jumps": [
            {"name": "EMBER LEAP", "nameZh": "余烬飞跃", "tip": "刃尖直道 · 冲坡越过熔闸", "focus": 0.118, "arc": 116, "chord": 610, "color": 0xFF6A2A},
            {"name": "CINDER VAULT", "nameZh": "烬核跃迁", "tip": "折角出口 · 贴内线起跳", "focus": 0.362, "arc": 108, "chord": 590, "color": 0xFFC24D},
            {"name": "INFERNO SOAR", "nameZh": "炼狱腾空", "tip": "星环外刺 · 飞越赤焰屏障", "focus": 0.606, "arc": 122, "chord": 630, "color": 0xFF3B3B},
            {"name": "RIFT BREAK", "nameZh": "裂谷突破", "tip": "回旋直道 · 全速起跳", "focus": 0.848, "arc": 112, "chord": 600, "color": 0xFF8A3D},
        ],
        "checkpoints": [
            {"nameEn": "EMBER GATE", "nameZh": "余烬门", "color": 0xFF6A2A},
            {"nameEn": "CINDER GATE", "nameZh": "烬核门", "color": 0xFFC24D},
            {"nameEn": "MAGMA GATE", "nameZh": "熔岩门", "color": 0xFF3B3B},
        ],
        "theme": {
            "pattern": "lava", "backdrop": "magma",
            "primary": 0xFF6A2A, "secondary": 0xFFC24D, "accent": 0xFF3B3B, "edge": 0xFFD9A0,
            "roadA": 0x16090A, "roadB": 0x2B1110, "roadLine": 0xFF8A3D,
            "skyTop": 0x0A0306, "skyMid": 0x2A0A0A, "skyBottom": 0x6B1D0E, "fog": 0x1A0708,
            "armor": 0x240D0C, "warn": 0xFFE066,
        },
    },
    {
        "id": "neon", "order": 3, "name": "NEON DISTRICT", "nameZh": "霓虹街区",
        "subtitle": "紫粉霓虹 · 旋涡街区多层高架",
        "tagline": "八条霓虹大道由直角街口串联并被旋涡力场整体扭转，高架在 90–401 的霓虹街区上空连续起伏六段（落差 311、最大坡度 16%），三处街块绕行凸角构成连续减速弯，四道激光闸可飞跃亦可绕行。",
        "shape": "grid", "align": "straightest",
        "shapeParams": {"half": 1440.0, "dz": 290.0, "passes": 8, "swirl": -0.30,
                        "bumps": [[0, -480.0, 220.0, 120.0], [3, 260.0, 220.0, 120.0], [5, -200.0, 220.0, 120.0]]},
        "elevation": {"base": 0.0, "terms": [
            {"k": 4, "amp": 0.25, "phase": 2.23, "sharp": 3.41},
            {"k": 2, "amp": 0.94, "phase": 0.29, "sharp": 2.15},
        ]},
        "pattern": "circuit", "backdrop": "neon",
        "halfWidth": 46.0, "arrowCount": 28,
        "terrain": {"base": 70.0, "features": [
            {"x": -900, "z": 260, "amount": 150, "rx": 660, "rz": 760},
            {"x": 420, "z": -420, "amount": -55, "rx": 760, "rz": 560},
            {"x": 1350, "z": 720, "amount": 200, "rx": 640, "rz": 680},
        ]},
        "jumps": [
            {"name": "LASER LEAP", "nameZh": "激光飞跃", "tip": "霓虹大道 · 冲坡越过光闸", "focus": 0.115, "arc": 110, "chord": 600, "color": 0xFF3BD4},
            {"name": "PULSE VAULT", "nameZh": "脉冲跃迁", "tip": "直线中段 · 贴线起跳", "focus": 0.360, "arc": 118, "chord": 620, "color": 0x27E0FF},
            {"name": "SYNTH SOAR", "nameZh": "合成腾空", "tip": "街块绕行后 · 飞越光障", "focus": 0.605, "arc": 112, "chord": 600, "color": 0x7C4DFF},
            {"name": "GRID BREAK", "nameZh": "街区突破", "tip": "末段直道 · 全速腾空", "focus": 0.845, "arc": 110, "chord": 590, "color": 0xFF6BE1},
        ],
        "checkpoints": [
            {"nameEn": "LASER GATE", "nameZh": "激光门", "color": 0xFF3BD4},
            {"nameEn": "PULSE GATE", "nameZh": "脉冲门", "color": 0x27E0FF},
            {"nameEn": "SYNTH GATE", "nameZh": "合成门", "color": 0x7C4DFF},
        ],
        "theme": {
            "pattern": "circuit", "backdrop": "neon",
            "primary": 0xFF3BD4, "secondary": 0x7C4DFF, "accent": 0x27E0FF, "edge": 0xD8C8FF,
            "roadA": 0x0A0620, "roadB": 0x160C38, "roadLine": 0xFF6BE1,
            "skyTop": 0x05021A, "skyMid": 0x1A0B46, "skyBottom": 0x3A1470, "fog": 0x0C0626,
            "armor": 0x150A30, "warn": 0xFFE14D,
        },
    },
    {
        "id": "cryo", "order": 4, "name": "CRYO CRESCENT", "nameZh": "霜晶新月",
        "subtitle": "翠晶碧绿 · 五瓣旋涡晶花天梯",
        "tagline": "五瓣霜晶旋花在 90–544 的晶脉上扭转内卷（落差 454、五峰五谷、最大坡度 16%）：花心半径最小、节奏最密，外瓣在峰谷之间连续爬升俯冲，四道晶闸可飞跃亦可绕行。",
        "shape": "rose", "align": "straightest",
        "shapeParams": {"R0": 1500.0, "d": 0.65, "k": 5, "phase": 0.35, "swirl": -0.3},
        "elevation": {"base": 0.0, "terms": [
            {"k": 5, "amp": 0.26, "phase": -0.25, "sharp": 2.4},
            {"k": 1, "amp": 0.95, "phase": -0.46, "sharp": 3.63},
            {"k": 3, "amp": 0.3, "phase": 1.85, "sharp": 3.37},
        ]},
        "pattern": "crystal", "backdrop": "crystal",
        "halfWidth": 46.0, "arrowCount": 24,
        "terrain": {"base": 68.0, "features": [
            {"x": -260, "z": 80, "amount": -56, "rx": 560, "rz": 560},
            {"x": 900, "z": -760, "amount": 205, "rx": 700, "rz": 580},
            {"x": 760, "z": 880, "amount": 160, "rx": 680, "rz": 540},
        ]},
        "jumps": [
            {"name": "JADE LEAP", "nameZh": "翡翠飞跃", "tip": "花环外瓣 · 冲坡越过晶闸", "focus": 0.116, "arc": 112, "chord": 590, "color": 0x2DFFB0},
            {"name": "PRISM VAULT", "nameZh": "棱镜跃迁", "tip": "花瓣折口 · 贴线起跳", "focus": 0.360, "arc": 118, "chord": 610, "color": 0x22C7FF},
            {"name": "FROST SOAR", "nameZh": "霜晶腾空", "tip": "花心回旋 · 飞越晶障", "focus": 0.606, "arc": 110, "chord": 590, "color": 0xB6FFE8},
            {"name": "SHARD DIVE", "nameZh": "碎晶俯冲", "tip": "外瓣直道 · 全速起跳", "focus": 0.846, "arc": 114, "chord": 600, "color": 0x6DFFE0},
        ],
        "checkpoints": [
            {"nameEn": "JADE GATE", "nameZh": "翡翠门", "color": 0x2DFFB0},
            {"nameEn": "PRISM GATE", "nameZh": "棱镜门", "color": 0x22C7FF},
            {"nameEn": "FROST GATE", "nameZh": "霜晶门", "color": 0xB6FFE8},
        ],
        "theme": {
            "pattern": "crystal", "backdrop": "crystal",
            "primary": 0x2DFFB0, "secondary": 0x22C7FF, "accent": 0xB6FFE8, "edge": 0xD9FFF2,
            "roadA": 0x041713, "roadB": 0x0A2F28, "roadLine": 0x58FFC8,
            "skyTop": 0x02110F, "skyMid": 0x07302C, "skyBottom": 0x0F5C4D, "fog": 0x051B18,
            "armor": 0x0B2A25, "warn": 0xD8FF7A,
        },
    },
    {
        "id": "solar", "order": 5, "name": "SOLAR PORT", "nameZh": "金曜星港",
        "subtitle": "鎏金琥珀 · 旋涡星港轨道天梯",
        "tagline": "八臂对接星港环道在旋涡力场中缓缓扭转，沿 90–399 的七层轨道层叠升降（落差 309、最大坡度 16%）：齿环外环与径向泊位长臂交错起伏，臂端 180° 发卡折返，四道轨道闸可飞跃亦可绕行。",
        "shape": "cog", "align": "straightest",
        "shapeParams": {"R_base": 1580.0, "R_tip": 2390.0, "teeth": 8, "tooth_w": 300.0, "ring_lobe": 35.0, "ring_k": 12, "swirl": -0.28},
        "elevation": {"base": 0.0, "terms": [
            {"k": 6, "amp": 0.26, "phase": 2.29, "sharp": 2.12},
            {"k": 2, "amp": 0.56, "phase": -2.53, "sharp": 3.81},
            {"k": 3, "amp": 0.26, "phase": -2.83, "sharp": 3.65},
        ]},
        "pattern": "solar", "backdrop": "solar",
        "halfWidth": 50.0, "arrowCount": 24,
        "terrain": {"base": 64.0, "features": [
            {"x": -600, "z": -420, "amount": 195, "rx": 760, "rz": 640},
            {"x": 900, "z": 420, "amount": -56, "rx": 820, "rz": 540},
            {"x": -900, "z": 700, "amount": 150, "rx": 660, "rz": 640},
        ]},
        "jumps": [
            {"name": "HELIOS LEAP", "nameZh": "日冕飞跃", "tip": "星港泊位 · 冲坡越过金闸", "focus": 0.116, "arc": 118, "chord": 620, "color": 0xFFC247},
            {"name": "ORBIT VAULT", "nameZh": "轨道跃迁", "tip": "齿环外弧 · 贴线起跳", "focus": 0.360, "arc": 112, "chord": 600, "color": 0xFF8A2B},
            {"name": "NOVA SOAR", "nameZh": "新星腾空", "tip": "泊位入口 · 飞越轨道屏障", "focus": 0.605, "arc": 124, "chord": 640, "color": 0xFFF0B0},
            {"name": "PORT BREAK", "nameZh": "星港突破", "tip": "齿环回程 · 全速腾空", "focus": 0.846, "arc": 116, "chord": 610, "color": 0xFFD36B},
        ],
        "checkpoints": [
            {"nameEn": "HELIOS GATE", "nameZh": "日冕门", "color": 0xFFC247},
            {"nameEn": "ORBIT GATE", "nameZh": "轨道门", "color": 0xFF8A2B},
            {"nameEn": "NOVA GATE", "nameZh": "新星门", "color": 0xFFF0B0},
        ],
        "theme": {
            "pattern": "solar", "backdrop": "solar",
            "primary": 0xFFC247, "secondary": 0xFF8A2B, "accent": 0xFFF0B0, "edge": 0xFFF5D6,
            "roadA": 0x140F06, "roadB": 0x2C2009, "roadLine": 0xFFD36B,
            "skyTop": 0x04050F, "skyMid": 0x1A1330, "skyBottom": 0x6A4310, "fog": 0x120C08,
            "armor": 0x1D1608, "warn": 0xFF7043,
        },
    },
]


# --------------------------------------------------------------------------- #
# Geometry helpers
# --------------------------------------------------------------------------- #
def unit(v):
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-12 else np.array([0.0, 0.0])


def centripetal_closed(pts, subdiv=48, alpha=0.5):
    P = np.asarray(pts, dtype=float)
    n = len(P)
    out = []
    for i in range(n):
        p0, p1, p2, p3 = P[(i - 1) % n], P[i], P[(i + 1) % n], P[(i + 2) % n]
        t0 = 0.0
        t1 = t0 + max(1e-6, np.linalg.norm(p1 - p0)) ** alpha
        t2 = t1 + max(1e-6, np.linalg.norm(p2 - p1)) ** alpha
        t3 = t2 + max(1e-6, np.linalg.norm(p3 - p2)) ** alpha
        for k in range(subdiv):
            t = t1 + (t2 - t1) * k / subdiv
            a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            c = (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2
            out.append(c)
    return np.asarray(out)


def resample_closed(dense, spacing=SPACING):
    d = np.asarray(dense, dtype=float)
    if np.allclose(d[0], d[-1]):
        d = d[:-1]
    nxt = np.roll(d, -1, axis=0)
    seg = np.linalg.norm(nxt - d, axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    length = float(cum[-1])
    n = max(80, int(round(length / spacing)))
    step = length / n
    out = []
    j = 0
    n0 = len(d)
    for i in range(n):
        s = i * step
        while j < n0 - 1 and cum[j + 1] <= s:
            j += 1
        t = (s - cum[j]) / max(seg[j], 1e-9)
        out.append(d[j] + (d[(j + 1) % n0] - d[j]) * t)
    out.append(out[0].copy())
    return np.asarray(out)


def radius_array(open_pts):
    a = np.roll(open_pts, 1, axis=0)
    b = np.roll(open_pts, -1, axis=0)
    t1 = open_pts - a
    t2 = b - open_pts
    l1 = np.linalg.norm(t1, axis=1)
    l2 = np.linalg.norm(t2, axis=1)
    cosang = np.sum(t1 * t2, axis=1) / (l1 * l2 + 1e-12)
    ang = np.arccos(np.clip(cosang, -1.0, 1.0))
    kappa = ang / ((l1 + l2) * 0.5 + 1e-9)
    return 1.0 / np.maximum(kappa, 1e-9), kappa


def curvature_relief(route, rmin=108.0, max_iters=400):
    """Round off curvature spikes (round corners -> drivable radius)."""
    r = route[:-1].copy()
    n = len(r)
    for _ in range(max_iters):
        rad, _k = radius_array(r)
        if float(rad.min()) >= rmin:
            break
        bad = rad < rmin
        w = np.zeros(n)
        for sh in range(-4, 5):
            w = np.maximum(w, np.roll(bad.astype(float), sh) * max(0.0, 1.0 - abs(sh) / 5.0))
        lam = np.clip((rmin - rad) / rmin, 0.0, 1.0)
        w = np.maximum(w * 0.35, lam * 0.5)
        avg = 0.5 * (np.roll(r, 1, axis=0) + np.roll(r, -1, axis=0))
        r = r + (avg - r) * w[:, None]
    out = resample_closed(np.vstack([r, r[:1]]))
    return out


def _rot_pts(P, ang_deg):
    a = math.radians(ang_deg)
    c, s = math.cos(a), math.sin(a)
    return np.stack([P[:, 0] * c - P[:, 1] * s, P[:, 0] * s + P[:, 1] * c], axis=1)


def serpentine_dense(m=6, half=1780.0, dz=360.0, wave=80.0, cycles=2.6, jog=0.0, jogc=1.0,
                     phase=0.0, npass=260, narc=72, ang=0.0):
    """Closed snake back-and-forth across X: m even passes with sinuous S-curves,
    round U-turns between passes and an outer return lane on the left edge."""
    assert m % 2 == 0 and m >= 4
    zc = (m - 1) * dz / 2.0
    pts = []
    r = dz / 2.0
    for i in range(m):
        zi = i * dz - zc
        u = np.linspace(0, 1, npass, endpoint=False)
        env = np.sin(np.pi * u) ** 2
        w = wave * np.sin(2 * np.pi * cycles * u + phase) + jog * np.tanh(3.0 * np.sin(2 * np.pi * jogc * u + phase))
        x = -half + 2 * half * u
        z = zi + env * w
        lane = np.stack([x, z], axis=1)
        if i % 2 == 1:
            lane = lane[::-1]
        pts.extend(lane.tolist())
        if i < m - 1:
            mid = zi + r
            t = np.linspace(0, np.pi, narc + 1)[1:-1]
            px = (half + r * np.sin(t)) if i % 2 == 0 else (-half - r * np.sin(t))
            pz = mid - r * np.cos(t)
            pts.extend(np.stack([px, pz], axis=1).tolist())
    xo = -half - dz
    pts.append((xo, zc))
    t = np.linspace(0, np.pi / 2, narc + 1)[1:]
    pts.extend(np.stack([xo - r * np.sin(t), (zc - r) + r * np.cos(t)], axis=1).tolist())
    t = np.linspace(0, np.pi / 2, narc + 1)[1:]
    pts.extend(np.stack([xo - r * np.cos(t), (-zc + r) - r * np.sin(t)], axis=1).tolist())
    pts.append((-half, -zc))
    P = np.asarray(pts, dtype=float)
    return _rot_pts(P, ang) if ang else P


def grid_dense(half=1440.0, dz=290.0, passes=8, bumps=()):
    """Orthogonal city-block maze: even count of straight avenues joined by 90-degree
    connectors, optional rectangular block detours (pass_index, x_center, width, depth)."""
    zc = (passes - 1) * dz / 2.0
    pts = []

    def emit(seq):
        n = max(4, int(round(float(np.hypot(seq[-1][0] - seq[0][0], seq[-1][1] - seq[0][1])) / 22.0)))
        a0, b0 = np.array(seq[0], float), np.array(seq[-1], float)
        for k in range(n):
            pts.append(a0 + (b0 - a0) * k / n)

    for p in range(passes):
        z = p * dz - zc
        seq = [(-half, z)]
        bp = sorted([b for b in bumps if b[0] == p], key=lambda b: b[1] * (1 if p % 2 == 0 else -1))
        for (_pi, xc, w, dep) in bp:
            seq += [(xc - w / 2.0, z), (xc - w / 2.0, z + dep), (xc + w / 2.0, z + dep), (xc + w / 2.0, z)]
        seq.append((half, z))
        if p % 2 == 1:
            seq = seq[::-1]
        for i in range(len(seq) - 1):
            emit([seq[i], seq[i + 1]])
        if p < passes - 1:
            xe = half if p % 2 == 0 else -half
            emit([(xe, z), (xe, z + dz)])
    emit([(-half, zc), (-half - dz, zc)])
    emit([(-half - dz, zc), (-half - dz, -zc)])
    emit([(-half - dz, -zc), (-half, -zc)])
    return np.asarray(pts, dtype=float)


def cog_dense(R_base=1580.0, R_tip=2390.0, teeth=8, tooth_w=300.0, phase=0.0,
              ring_lobe=35.0, ring_k=12, narc=24):
    """Star-port ring with radial docking fingers: base ring (scalloped) plus trapezoid
    arms ending in 180-degree hairpins; corners are rounded by curvature relief."""
    a = math.asin(min(0.95, (tooth_w / 2.0) / R_base))
    rc = R_tip - tooth_w / 2.0
    pts = []
    for k in range(teeth):
        phi = phase + 2 * math.pi * k / teeth
        a0 = phi - a - (2 * math.pi / teeth - 2 * a) if k == 0 else phase + 2 * math.pi * (k - 1) / teeth + a
        ts = np.linspace(a0, phi - a, narc, endpoint=False)
        for th in ts:
            rr = R_base + ring_lobe * math.cos(ring_k * th)
            pts.append((rr * math.cos(th), rr * math.sin(th)))
        er = np.array([math.cos(phi), math.sin(phi)])
        et = np.array([-math.sin(phi), math.cos(phi)])
        s_in = R_base * math.cos(a)
        local = [(s_in, -tooth_w / 2.0), (rc, -tooth_w / 2.0)]
        for j in range(1, narc):
            u = math.pi * j / narc
            local.append((rc + (tooth_w / 2.0) * math.sin(u), -(tooth_w / 2.0) * math.cos(u)))
        local += [(rc, tooth_w / 2.0), (s_in, tooth_w / 2.0)]
        for (sx, tx) in local:
            pts.append(tuple(sx * er + tx * et))
    return np.asarray(pts, dtype=float)


def rose_dense(R0=1450.0, d=0.62, k=7, phase=0.2, samples=6000):
    """k-petal star flower: deep rounded petals folded in and out of the centre."""
    th = np.linspace(0, 2 * np.pi, samples, endpoint=False)
    r = R0 * (1.0 + d * np.cos(k * th + phase))
    return np.stack([r * np.cos(th), r * np.sin(th)], axis=1)


def star_dense(Rmid=1660.0, A=750.0, k=9, phase=0.0, samples=9000):
    """Sharp k-blade star ring: alternating outer spikes and inner notches (triangle polar wave)."""
    th = np.linspace(0, 2 * np.pi, samples, endpoint=False)
    x = ((k * th + phase) / (2 * np.pi)) % 1.0
    tri = np.where(x < 0.5, 4.0 * x - 1.0, 3.0 - 4.0 * x)
    r = Rmid + A * tri
    return np.stack([r * np.cos(th), r * np.sin(th)], axis=1)


def spiral_double_dense(r0=1080.0, p=640.0, turns=1, handed=1, per_turn=240):
    """Closed double spiral vortex: an outward arm (turns), an outer U-turn, an inward
    arm interleaved half a pitch between the outward coils (turns + 1) and an inner
    U-turn that closes the loop. `handed=-1` mirrors the winding."""
    assert turns >= 1 and p >= 500.0 and r0 - p / 2.0 >= 200.0
    nA = int(round(per_turn * turns))
    th = np.linspace(0.0, 2.0 * np.pi * turns, nA + 1)
    rA = r0 + p * th / (2.0 * np.pi)
    arm_a = np.stack([rA * np.cos(th), rA * np.sin(th)], axis=1)
    r1 = r0 + p * turns
    # Outer U-turn reverses the outward arm onto the first inward coil.
    al = np.linspace(np.pi, 0.0, 72)[1:]
    c_out = r1 + p / 4.0
    outer = np.stack([c_out + (p / 4.0) * np.cos(al), (p / 4.0) * np.sin(al)], axis=1)
    nB = int(round(per_turn * (turns + 1)))
    th2 = np.linspace(2.0 * np.pi * turns, -2.0 * np.pi, nB + 1)
    rB = r0 + p / 2.0 + p * th2 / (2.0 * np.pi)
    arm_b = np.stack([rB * np.cos(th2), rB * np.sin(th2)], axis=1)
    # Inner U-turn lands back on the outward arm's start.
    al2 = np.linspace(np.pi, 2.0 * np.pi, 72)[1:-1]
    c_in = r0 - p / 4.0
    inner = np.stack([c_in + (p / 4.0) * np.cos(al2), (p / 4.0) * np.sin(al2)], axis=1)
    pts = np.vstack([arm_a, outer, arm_b, inner])
    if handed < 0:
        pts = np.stack([pts[:, 0], -pts[:, 1]], axis=1)
    return pts


def swirl_dense(pts, k, rref=1000.0):
    """Vortex shear: twist every polar angle by k * (r / rref) radians, turning a
    closed circuit into a spiral-armed variant while keeping it simple and closed."""
    P = np.asarray(pts, dtype=float)
    r = np.hypot(P[:, 0], P[:, 1])
    phi = np.arctan2(P[:, 1], P[:, 0]) + k * (r / rref)
    return np.stack([r * np.cos(phi), r * np.sin(phi)], axis=1)


SHAPES = {
    "serpentine": serpentine_dense,
    "grid": grid_dense,
    "cog": cog_dense,
    "rose": rose_dense,
    "star": star_dense,
    "vortex": spiral_double_dense,
}


def shape_dense(shape, params=None):
    params = dict(params or {})
    swirl = float(params.pop("swirl", 0.0))
    fn = SHAPES.get(shape)
    if fn is None:
        raise ValueError(shape)
    pts = fn(**params)
    if abs(swirl) > 1e-9:
        pts = swirl_dense(pts, swirl)
    return pts


def align_launch(route, spacing=SPACING, mode="straightest"):
    """Rotate + roll a closed route so station 0 sits on the straightest stretch heading +Z.
    HexGL's ShipControls always leaves the grid along +Z (its zero-yaw axis)."""
    p = route[:-1]
    n = len(p)
    rad = radius_array(p)[0]
    tx = np.roll(p[:, 0], -1) - p[:, 0]
    tz = np.roll(p[:, 1], -1) - p[:, 1]
    tl = np.hypot(tx, tz)
    tx = tx / tl
    tz = tz / tl
    win = max(3, int(round(200.0 / spacing)))
    score = np.zeros(n)
    for sh in range(-win, win + 1):
        score += np.minimum(np.roll(rad, sh), 2500.0)
    ok = rad > 380.0
    if mode == "z_straight":
        ok = ok & (np.abs(tx) < 0.25)
    score = np.where(ok, score, -1.0)
    i0 = int(np.argmax(score))
    if score[i0] < 0:
        raise AssertionError("no launch straight found")
    yaw = math.atan2(tx[i0], tz[i0])
    c, s = math.cos(yaw), math.sin(yaw)
    R = np.array([[c, -s], [s, c]])
    q = p @ R.T
    rolled = np.roll(q, -i0, axis=0)
    return np.vstack([rolled, rolled[0]])


def lap_estimate(route):
    """Rough lap time: corner speed 0.8*R capped at 360 u/s, accel 200 / brake 420 u/s^2."""
    p = route[:-1]
    n = len(p)
    ds = np.linalg.norm(np.roll(p, -1, axis=0) - p, axis=1)
    rad = radius_array(p)[0]
    v = np.minimum(360.0, 0.8 * rad)
    for _ in range(6):
        for i in range(n):
            j = (i + 1) % n
            v[j] = min(v[j], math.sqrt(max(25.0, v[i] * v[i] + 2.0 * 200.0 * ds[i])))
        for i in range(n - 1, -1, -1):
            j = (i + 1) % n
            v[i] = min(v[i], math.sqrt(max(25.0, v[j] * v[j] + 2.0 * 420.0 * ds[i])))
    return float(np.sum(ds / np.maximum(v, 25.0)))


def route_at(route, s):
    n = len(route) - 1
    f = (s % 1.0) * n
    i = int(math.floor(f)) % n
    t = f - math.floor(f)
    a, b = route[i], route[(i + 1) % n]
    return np.array([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])


def route_tan(route, s, df=0.0012):
    d = route_at(route, (s + df) % 1.0) - route_at(route, (s - df) % 1.0)
    return unit(d)


def right_of(t):
    # driver's right-hand side for heading t=(tx,tz): facing +x -> +z; facing +z -> -x
    return np.array([-t[1], t[0]])


def cyc_dist(a, b):
    d = abs((a - b) % 1.0)
    return min(d, 1.0 - d)


def r4(v):
    return round(float(v), 4)


def r6(v):
    return round(float(v), 6)


# --------------------------------------------------------------------------- #
# Terrain
# --------------------------------------------------------------------------- #
def _term_profile(grid, terms):
    """Periodic deck-profile shape: sum of tanh-shaped sine terms (sharp > 1 gives
    terraced plateaus joined by ramps; sharp ~ 1 is a plain gentle wave)."""
    y = np.zeros_like(grid, dtype=np.float64)
    for t in terms:
        sh = float(t.get("sharp", 1.0))
        wave = np.sin(2.0 * np.pi * float(t["k"]) * grid + float(t.get("phase", 0.0)))
        if sh > 1e-3:
            y += float(t["amp"]) * np.tanh(sh * wave) / math.tanh(sh)
        else:
            y += float(t["amp"]) * wave
    return y


def make_elevation(spec, arc_len, samples=8192):
    """Build the periodic 3D deck elevation profile for one circuit.

    `elevation.terms` describe the vertical shape along the lap; the whole profile
    is then scaled so the steepest ramp equals GRADE_MAX (or the span cap),
    lifted to ELEV_FLOOR. Returns the profile function plus achieved stats.
    """
    ev = spec.get("elevation") or {}
    terms = ev.get("terms") or []
    assert terms, f"{spec['id']}: elevation.terms missing"
    grid = np.arange(samples + 1, dtype=np.float64) / float(samples)
    raw = float(ev.get("base", 0.0)) + _term_profile(grid, terms)
    rng = float(raw.max() - raw.min())
    assert rng > 0.2, f"{spec['id']}: elevation profile is flat ({rng:.3f})"
    max_raw_slope = float(np.abs(np.diff(raw)).max() * samples) / arc_len  # grade per world unit
    assert max_raw_slope > 1e-9, f"{spec['id']}: elevation profile has no slope"
    scale = min(GRADE_MAX / max_raw_slope, ELEV_SPAN_MAX / rng)
    lo = float(raw.min())

    def at(s):
        s = np.mod(np.asarray(s, dtype=np.float64), 1.0)
        return (float(ev.get("base", 0.0)) + _term_profile(s, terms) - lo) * scale + ELEV_FLOOR

    y_min = ELEV_FLOOR
    y_max = ELEV_FLOOR + rng * scale
    grade = max_raw_slope * scale
    stats = {
        "min": round(y_min, 2), "max": round(y_max, 2), "range": round(y_max - y_min, 2),
        "maxGrade": round(grade, 5), "scale": round(scale, 4), "terms": terms,
    }
    assert y_min >= ELEV_FLOOR - 1e-6 and y_max <= ELEV_FLOOR + ELEV_SPAN_MAX + 1e-6
    assert grade <= GRADE_MAX + 1e-6, f"{spec['id']}: grade {grade:.4f} exceeds {GRADE_MAX}"
    assert y_max - y_min >= ELEV_MIN_RANGE, f"{spec['id']}: vertical range {y_max - y_min:.1f} too small"
    return {"at": at, "stats": stats}


def road_elevation_field(route, route_y, step=ELEV_STEP):
    """Nearest-centreline deck elevation lookup for any (x, z), built on a densely
    resampled centreline (spacing `step` world units) so the baked height map is
    smooth along the road and follows every ramp."""
    n = len(route_y) - 1
    chunks = []
    for i in range(n):
        a, b = route[i], route[i + 1]
        seg = math.hypot(float(b[0] - a[0]), float(b[1] - a[1]))
        m = max(1, int(math.ceil(seg / step)))
        t = np.arange(m, dtype=np.float64) / float(m)
        chunks.append(np.stack([
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
            route_y[i] + (route_y[i + 1] - route_y[i]) * t,
        ], axis=1))
    pts = np.vstack(chunks)
    tree = cKDTree(pts[:, :2])

    def field(wx, wz):
        wx = np.asarray(wx, dtype=np.float64)
        wz = np.asarray(wz, dtype=np.float64)
        shape = np.broadcast(wx, wz).shape
        q = np.stack([np.ravel(np.broadcast_to(wx, shape)), np.ravel(np.broadcast_to(wz, shape))], axis=1)
        _d, idx = tree.query(q, k=1, workers=-1)
        return pts[idx, 2].reshape(shape)

    def at(x, z):
        _d, idx = tree.query([float(x), float(z)], k=1)
        return float(pts[int(idx), 2])

    return field, at


def make_height(spec, route=None, route_y=None, arc_len=None):
    t = spec["terrain"]
    base = float(t["base"])
    feats = t["features"]

    def raw(x, z):
        y = np.full(np.broadcast(x, z).shape, base, dtype=np.float64)
        for f in feats:
            y = y + f["amount"] * np.exp(-(((x - f["x"]) / f["rx"]) ** 2 + ((z - f["z"]) / f["rz"]) ** 2))
        return y

    field = at = None
    if route is not None and route_y is not None:
        field, at = road_elevation_field(route, route_y)

    def value(x, z):
        if field is not None:
            # Deck / shoulder elevation (the 3D viaduct profile); the surrounding
            # ground mesh keeps using the analytic `raw` hills at runtime.
            return np.maximum(60.0, np.round((field(x, z) + 1.0) * 10.0))
        return np.maximum(60.0, np.round((raw(x, z) + 1.0) * 10.0))

    def deck(x, z):
        if at is not None:
            # Same quantisation as the 24-bit map (v/10 - 1) so jump descriptors,
            # spawn and gates agree with runtime deckAt().
            return round(round((at(x, z) + 1.0) * 10.0) / 10.0 - 1.0, 4)
        return value(x, z) / 10.0 - 1.0

    return {"base": base, "features": feats, "raw": raw, "value": value, "deck": deck}


# --------------------------------------------------------------------------- #
# Jumps / barriers / arrows
# --------------------------------------------------------------------------- #
def bezier_point(p0, c1, c2, p3, u):
    v = 1.0 - u
    return (v ** 3) * p0 + 3 * (v ** 2) * u * c1 + 3 * v * (u ** 2) * c2 + (u ** 3) * p3


def bezier_length(p0, c1, c2, p3, n=64):
    total = 0.0
    prev = p0
    for i in range(1, n + 1):
        cur = bezier_point(p0, c1, c2, p3, i / n)
        total += float(np.linalg.norm(cur - prev))
        prev = cur
    return total


def build_jumps(spec, route, terrain, half_width, arc_len):
    n = len(route) - 1
    _rad, kappa = radius_array(route[:-1])
    deck = terrain["deck"]

    def win_kappa(s0, s1):
        i0 = int(round((s0 % 1.0) * n))
        cnt = max(2, int(round((s1 - s0) * n)))
        idx = np.arange(i0, i0 + cnt + 1) % n
        return float(kappa[idx].max())

    zones = [(0.0, (START_CLEAR + 70.0) / arc_len), (FINISH_STATION, 0.024)]
    for c in CP_STATIONS:
        zones.append((c, 0.024))

    ramps, barriers = [], []
    placed = []  # (centre station, half span fraction) of already placed jump footprints
    length, rise, rampHalf = RAMP["length"], RAMP["rise"], RAMP["halfWidth"]
    barrier_offset = JUMP["barrierOffset"]

    def region_blocked(lo, hi):
        mid = (lo + ((hi - lo) % 1.0) * 0.5) % 1.0
        half = ((hi - lo) % 1.0) * 0.5
        for zc, zh in zones:
            if cyc_dist(mid, zc) <= half + zh:
                return True
        for (pc, ph) in placed:
            if cyc_dist(mid, pc) <= half + ph + 0.006:
                return True
        return False

    for ji, jd in enumerate(spec["jumps"]):
        chord = float(jd["chord"])
        approach = (length + 150.0) / arc_len
        ahead = (chord + 130.0) / arc_len
        best = None
        for ds in np.linspace(-0.028, 0.028, 45):
            s = (jd["focus"] + ds) % 1.0
            lo, hi = s - approach, s + ahead
            if region_blocked(lo % 1.0, hi % 1.0):
                continue
            # Prefer zones whose landing tangent lines up with the launch heading so the
            # ship does not have to snap around a corner mid-flight.
            d0 = route_tan(route, s)
            d1 = route_tan(route, (s + (chord + 20.0) / arc_len) % 1.0)
            misalign = math.acos(max(-1.0, min(1.0, float(np.dot(d0, d1))))) / math.pi
            score = (2.2 * win_kappa(s - approach, s) + 1.0 * win_kappa(s, s + ahead)
                     + 0.4 * abs(ds) + 1.6 * misalign)
            if best is None or score < best[0]:
                best = (score, float(s))
        if best is None:
            raise AssertionError(f"{spec['id']}: no room for jump {ji} near focus {jd['focus']}")
        s_lip = best[1] % 1.0
        s_foot = (s_lip - length / arc_len) % 1.0
        s_target = (s_lip + chord / arc_len) % 1.0
        s_barrier = (s_lip + barrier_offset / arc_len) % 1.0
        span_f = (s_target - s_foot) % 1.0 + 0.012
        placed.append(((s_foot + span_f * arc_len * 0.5 / arc_len) % 1.0, span_f * 0.5))

        foot = route_at(route, s_foot)
        lip = route_at(route, s_lip)
        direction = unit(lip - foot)
        right = right_of(direction)
        prev_right = right_of(route_tan(route, s_foot))
        if float(np.dot(right, prev_right)) < 0:
            raise AssertionError("ramp frame flipped")
        chord_old = float(np.linalg.norm(lip - foot))
        target = route_at(route, s_target)
        tgt_tan = route_tan(route, s_target)
        foot_deck = float(deck(foot[0], foot[1]))
        lip_deck = float(deck(lip[0], lip[1]))
        target_deck = float(deck(target[0], target[1]))
        cp1 = lip + direction * chord_old * 0.34
        cp2 = target - tgt_tan * chord_old * 0.40
        path_len = bezier_length(lip, cp1, cp2, target)
        frames = int(round(max(JUMP["minFlightFrames"], min(JUMP["maxFlightFrames"], round(path_len / JUMP["cruiseSpeed"])))))
        flight_speed = path_len / frames
        land_idx = int(round(s_target * n)) % n

        bc = route_at(route, s_barrier)
        bt = route_tan(route, s_barrier)
        br = right_of(bt)
        span = BULWARK_HALF
        bypass = half_width - span
        assert bypass >= BYPASS_MIN, f"{spec['id']}: jump bypass lane {bypass:.1f} < {BYPASS_MIN}"

        ramp = {
            "id": f"{spec['id']}-jump-{ji + 1}", "index": ji, "jumpId": f"jump-{ji + 1}",
            "name": jd["name"], "nameZh": jd["nameZh"], "tip": jd["tip"], "color": jd["color"],
            "station": round(s_lip, 8), "footStation": round(s_foot, 8), "targetStation": round(s_target, 8),
            "x": r4(lip[0]), "z": r4(lip[1]),
            "foot": {"x": r4(foot[0]), "z": r4(foot[1]), "y": r4(foot_deck)},
            "lip": {"x": r4(lip[0]), "z": r4(lip[1]), "y": r4(lip_deck)},
            "target": {"x": r4(target[0]), "z": r4(target[1]), "y": r4(target_deck)},
            "dir": {"x": r6(direction[0]), "z": r6(direction[1])},
            "right": {"x": r6(right[0]), "z": r6(right[1])},
            "cp1": {"x": r4(cp1[0]), "z": r4(cp1[1])},
            "cp2": {"x": r4(cp2[0]), "z": r4(cp2[1])},
            "landingDir": {"x": r6(tgt_tan[0]), "z": r6(tgt_tan[1]), "index": land_idx},
            "halfWidth": rampHalf, "length": length, "rise": rise, "arc": jd["arc"],
            "chord": r4(float(np.linalg.norm(target - lip))),
            "pathLength": r4(path_len), "flightFrames": frames, "flightSpeed": r4(flight_speed),
            "footDeck": r4(foot_deck), "lipDeck": r4(lip_deck), "targetDeck": r4(target_deck),
            "launchDeckY": r4(lip_deck + rise + 0.18),
            "barrierId": f"{spec['id']}-bulwark-{ji + 1}",
        }
        barrier = {
            "id": f"{spec['id']}-bulwark-{ji + 1}", "index": ji, "jumpId": f"jump-{ji + 1}",
            "station": round(s_barrier, 8), "x": r4(bc[0]), "z": r4(bc[1]),
            "tx": r6(bt[0]), "tz": r6(bt[1]), "rx": r6(br[0]), "rz": r6(br[1]),
            "halfSpan": r4(span), "bypass": r4(bypass), "optional": True, "thickness": BARRIER_THICK, "height": BARRIER_HEIGHT,
            "roadHalfWidth": r4(half_width),
        }
        ramps.append(ramp)
        barriers.append(barrier)
    return ramps, barriers


def build_arrows(spec, route, arc_len, half_width, ramps):
    n = len(route) - 1
    items = []

    def add(station, kind, size=1.0, tag=""):
        s = station % 1.0
        for it in items:
            if cyc_dist(it["station"], s) * arc_len < 52.0:
                return False
        for g in [START_STATION, FINISH_STATION] + CP_STATIONS:
            if cyc_dist(g, s) * arc_len < 30.0:
                return False
        t = route_tan(route, s)
        r = right_of(t)
        yaw = math.atan2(t[0], t[1])
        if kind == "left":
            yaw += 0.44
        elif kind == "right":
            yaw -= 0.44
        p = route_at(route, s)
        f = (math.sin(yaw), math.cos(yaw))
        rr = (-math.cos(yaw), math.sin(yaw))
        items.append({
            "id": f"arrow-{len(items) + 1}", "kind": kind, "tag": tag, "size": size,
            "station": round(s, 8), "x": r4(p[0]), "z": r4(p[1]),
            "tx": r6(t[0]), "tz": r6(t[1]), "rx": r6(r[0]), "rz": r6(r[1]),
            "yaw": r6(yaw), "fx": r6(f[0]), "fz": r6(f[1]), "gx": r6(rr[0]), "gz": r6(rr[1]),
        })
        return True

    # Jump arrows: placed on the approach straight, just before the kicker foot.
    for rp in ramps:
        add(rp["footStation"] - 44.0 / arc_len, "jump", 1.35, rp["jumpId"])

    def turn_kind(station):
        t1 = route_tan(route, (station + 26.0 / arc_len) % 1.0, df=0.0008)
        t2 = route_tan(route, (station + 110.0 / arc_len) % 1.0, df=0.0008)
        cross = t1[0] * t2[1] - t1[1] * t2[0]
        dot = t1[0] * t2[0] + t1[1] * t2[1]
        delta = math.atan2(cross, dot)
        if delta > 0.12:
            return "right"
        if delta < -0.12:
            return "left"
        return "straight"

    # Regular direction arrows spaced around the whole lap.
    count = int(spec.get("arrowCount", 14))
    for k in range(count):
        s = (0.055 + k / count) % 1.0
        add(s, turn_kind(s))

    # Bend arrows: pick the strongest local left/right bends first so every circuit
    # carries real turn signage in both directions, then fill the rest of the lap.
    SAMPLES = 192
    turn_profile = []
    for i in range(SAMPLES):
        s = i / float(SAMPLES)
        t1 = route_tan(route, s, df=0.0008)
        t2 = route_tan(route, (s + 100.0 / arc_len) % 1.0, df=0.0008)
        turn_profile.append(math.atan2(t1[0] * t2[1] - t1[1] * t2[0], t1[0] * t2[0] + t1[1] * t2[1]))
    turn_profile = np.asarray(turn_profile)
    left_bends, right_bends = [], []
    for i in range(SAMPLES):
        a = turn_profile[i]
        if abs(a) < 0.12:
            continue
        if abs(a) >= abs(turn_profile[(i - 1) % SAMPLES]) and abs(a) > abs(turn_profile[(i + 1) % SAMPLES]):
            (right_bends if a > 0 else left_bends).append((float(abs(a)), i / float(SAMPLES), float(a)))
    left_bends.sort(reverse=True)
    right_bends.sort(reverse=True)
    for group in (left_bends, right_bends):
        for _mag, station, _signed in group[:4]:
            add((station - 40.0 / arc_len) % 1.0, "right" if _signed > 0 else "left")

    # Guarantee straight-line signage on swirling / always-curving layouts: fill the
    # calmest station windows first until at least 8 straight arrows exist.
    straight_have = sum(1 for it in items if it["kind"] == "straight")
    if straight_have < 8:
        for i in np.argsort(np.abs(turn_profile)):
            if straight_have >= 8:
                break
            s = (float(i) / float(SAMPLES) - 26.0 / arc_len) % 1.0
            if turn_kind(s) == "straight" and add(s, "straight"):
                straight_have += 1

    items.sort(key=lambda it: it["station"])
    for i, it in enumerate(items):
        it["id"] = f"arrow-{i + 1}"
    return items


def gate(route, gid, kind, station, label, zh, name_en, name_zh, color, half_width):
    n = len(route) - 1
    p = route_at(route, station)
    t = route_tan(route, station, df=0.0015)
    r = right_of(t)
    return {
        "id": gid, "kind": kind, "station": round(station, 8), "index": round(station * n, 4),
        "x": r4(p[0]), "z": r4(p[1]), "tx": r6(t[0]), "tz": r6(t[1]), "rx": r6(r[0]), "rz": r6(r[1]),
        "halfWidth": round(half_width + GATE_EXTRA, 2), "color": color,
        "label": label, "labelZh": zh, "nameEn": name_en, "nameZh": name_zh,
    }


# --------------------------------------------------------------------------- #
# Map baking
# --------------------------------------------------------------------------- #
def paint_maps(spec, route, terrain, ramp_list, barrier_list, half_width, width_px):
    """Returns collision RGB, height RGB, stats dict."""
    coll = np.zeros((MAP, MAP, 3), dtype=np.uint8)

    pts = [(MAP / 2.0 + p[0] * RATIO, MAP / 2.0 + p[1] * RATIO) for p in route[:-1]]
    mask = Image.new("L", (MAP, MAP), 0)
    dr = ImageDraw.Draw(mask)
    dr.line(pts + [pts[0]], fill=255, width=width_px, joint="curve")
    rr = width_px / 2.0
    for (px, py) in pts:
        dr.ellipse([px - rr, py - rr, px + rr, py + rr], fill=255)
    road = np.asarray(mask) > 127
    ring_px = RING_WORLD * RATIO
    dist = ndi.distance_transform_edt(~road)
    ring = (~road) & (dist <= ring_px)
    coll[road] = (255, 255, 255)
    coll[ring] = (160, 0, 0)

    gx = (np.arange(MAP, dtype=np.float32) - MAP / 2.0) / RATIO
    wx, wz = np.meshgrid(gx, gx)
    # Every drivable / shoulder pixel carries the elevated viaduct deck height
    # (terrain["value"] reads the dense-centreline elevation field).
    base_val = terrain["value"](wx, wz)

    stats = {"barrierPixels": {}, "rampPixels": {}, "roadPixels": int(road.sum()), "ringPixels": int(ring.sum())}
    wall = (160, 0, 0)

    # Barriers: solid non-fatal wall across the road, narrow bypasses at both edges.
    for b in barrier_list:
        dx, dz = wx - b["x"], wz - b["z"]
        u = dx * b["tx"] + dz * b["tz"]
        v = dx * b["rx"] + dz * b["rz"]
        hit = (np.abs(u) <= b["thickness"] + 0.3) & (np.abs(v) <= b["halfSpan"] + 0.15)
        before = int((coll[..., 0] == 255).sum())
        coll[hit] = wall
        stats["barrierPixels"][b["id"]] = int(hit.sum())
        assert int((coll[..., 0] == 255).sum()) < before, f"{b['id']} did not block any road pixel"

    val = np.where((coll[..., 0] > 0).astype(bool), base_val, float(INVALID_HEIGHT)).astype(np.float64)

    # Kicker ramps: raised wedge painted into the height map (drivable road).
    for rp in ramp_list:
        foot, lip, d, rt = rp["foot"], rp["lip"], rp["dir"], rp["right"]
        half = rp["halfWidth"] + RAMP["edgePad"]
        pad = RAMP["edgePad"] + 2.5  # >= one map pixel (2.93 world) so rounded lip/foot samples stay raised
        reach = rp["length"] + pad
        xs = [foot["x"] - d["x"] * pad - rt["x"] * half, lip["x"] + d["x"] * pad + rt["x"] * half,
              foot["x"] + rt["x"] * half, lip["x"] - rt["x"] * half]
        zs = [foot["z"] - d["z"] * pad - rt["z"] * half, lip["z"] + d["z"] * pad + rt["z"] * half,
              foot["z"] + rt["z"] * half, lip["z"] - rt["z"] * half]
        x0 = max(0, int(math.floor(MAP / 2 + min(xs) * RATIO)) - 1)
        x1 = min(MAP, int(math.ceil(MAP / 2 + max(xs) * RATIO)) + 2)
        z0 = max(0, int(math.floor(MAP / 2 + min(zs) * RATIO)) - 1)
        z1 = min(MAP, int(math.ceil(MAP / 2 + max(zs) * RATIO)) + 2)
        sx = wx[z0:z1, x0:x1] - foot["x"]
        sz = wz[z0:z1, x0:x1] - foot["z"]
        s_along = sx * d["x"] + sz * d["z"]
        lat = sx * rt["x"] + sz * rt["z"]
        inside = (s_along >= -pad) & (s_along <= reach) & (np.abs(lat) <= half)
        u = np.clip(s_along / rp["length"], 0.0, 1.0)
        surface = rp["footDeck"] + (rp["lipDeck"] - rp["footDeck"]) * u + rp["rise"] * u + 0.18
        sub = val[z0:z1, x0:x1]
        sub[inside] = np.maximum(60.0, np.round((surface[inside] + 1.0) * 10.0))
        stats["rampPixels"][rp["id"]] = int(inside.sum())
        assert int(inside.sum()) > 40, f"{rp['id']} ramp too small"

    iv = val.astype(np.int64)
    height_rgb = np.stack([(iv % 255), ((iv // 255) % 255), ((iv // 65025) % 255)], axis=-1).astype(np.uint8)
    return coll, height_rgb, road, ring, stats


# --------------------------------------------------------------------------- #
# Per-track build
# --------------------------------------------------------------------------- #
def build_track(spec):
    tid = spec["id"]
    print(f"\n=== {tid} · {spec['name']} / {spec['nameZh']} ===")
    dense = shape_dense(spec["shape"], spec.get("shapeParams"))
    route = resample_closed(dense, SPACING)
    for _ in range(5):
        pre = radius_array(route[:-1])[0]
        if float(pre.min()) >= RELIEF_RMIN:
            break
        route = curvature_relief(route, RELIEF_RMIN, max_iters=900)
        route = resample_closed(route, SPACING)
    # HexGL's ShipControls always leaves the grid heading +Z (its zero-yaw axis), so
    # rotate + roll each closed loop until station 0 sits on a straight heading +Z.
    route = align_launch(route, SPACING, spec.get("align", "straightest"))
    route = resample_closed(route, SPACING)
    n = len(route) - 1
    seg = np.linalg.norm(route[1:] - route[:-1], axis=1)
    arc_len = float(seg.sum())
    rad, _kappa = radius_array(route[:-1])
    min_sep = 1e9
    for sep in range(int(0.07 * n), n // 2 + 1):
        dd = np.linalg.norm(route[:-1] - np.roll(route[:-1], -sep, axis=0), axis=1)
        min_sep = min(min_sep, float(dd.min()))

    width_px = int(round(2.0 * spec["halfWidth"] * RATIO))
    if width_px % 2 == 0:
        width_px -= 1  # odd width -> symmetric coverage around centreline
    half_width = (width_px / 2.0 - 0.5) / RATIO
    xmin, xmax = float(route[:, 0].min()), float(route[:, 0].max())
    zmin, zmax = float(route[:, 1].min()), float(route[:, 1].max())
    lap_sec = lap_estimate(route)
    print(f"  route: N={n} lap={arc_len:.1f} spacing={arc_len / n:.2f} minR={rad.min():.1f} minSep={min_sep:.1f} est={lap_sec:.1f}s")
    print(f"  bounds x[{xmin:.0f},{xmax:.0f}] z[{zmin:.0f},{zmax:.0f}] width_px={width_px} halfWidth={half_width:.2f}")
    assert xmin > -2500 and xmax < 2500 and zmin > -2500 and zmax < 2500, "route leaves the map envelope"
    assert float(rad.min()) >= 118.0, f"min radius {rad.min():.1f} too tight"
    assert min_sep >= 2.0 * half_width + 40.0, f"route self clearance {min_sep:.1f} too small"
    assert arc_len > 20000.0, f"lap too short ({arc_len:.0f})"
    assert LAP_MIN_SEC <= lap_sec <= LAP_MAX_SEC, f"{tid}: estimated lap {lap_sec:.1f}s outside {LAP_MIN_SEC}-{LAP_MAX_SEC}s"

    elev = make_elevation(spec, arc_len)
    route_y = np.array([float(elev["at"](i / float(n))) for i in range(n)] + [float(elev["at"](0.0))], dtype=np.float64)
    # Grade check on the real station spacing (30 world units): never above GRADE_MAX.
    step_grade = float(np.abs(np.diff(route_y)).max()) / (arc_len / n)
    assert step_grade <= GRADE_MAX + 0.002, f"{tid}: station grade {step_grade:.4f} too steep"
    print(f"  elevation: min={route_y.min():.1f} max={route_y.max():.1f} range={route_y.max() - route_y.min():.1f} "
          f"grade={elev['stats']['maxGrade']:.4f} startY={route_y[0]:.1f}")

    terrain = make_height(spec, route=route, route_y=route_y, arc_len=arc_len)
    ramps, barriers = build_jumps(spec, route, terrain, half_width, arc_len)
    # Jump descriptors must carry the elevated deck heights (foot / lip / landing).
    for rp in ramps:
        for key in ("foot", "lip", "target"):
            assert abs(float(terrain["deck"](rp[key]["x"], rp[key]["z"])) - rp[key]["y"]) < 0.25, \
                f"{tid}: {rp['id']} {key} deck mismatch"
    arrows = build_arrows(spec, route, arc_len, half_width, ramps)

    gate_hw = half_width + GATE_EXTRA
    start = gate(route, "start", "start", START_STATION, "START", "起点", "START LINE", "起点", spec["theme"]["primary"], half_width)
    finish = gate(route, "finish", "finish", FINISH_STATION, "FINISH", "终点", "FINISH LINE", "终点", 0xFFD36B, half_width)
    checkpoints = []
    for i, cps in enumerate(spec["checkpoints"]):
        cp = gate(route, f"sector-{i + 1}", "checkpoint", CP_STATIONS[i], f"CHECKPOINT {i + 1:02d}",
                  f"检查点 {i + 1:02d}", cps["nameEn"], cps["nameZh"], cps["color"], half_width)
        checkpoints.append(cp)
    grid_pt = route_at(route, 0.0)
    grid_tan = route_tan(route, 0.0)
    spawn = {
        "x": r4(grid_pt[0]), "y": r4(float(terrain["deck"](grid_pt[0], grid_pt[1])) + 5.0), "z": r4(grid_pt[1]),
        "yaw": r6(math.atan2(grid_tan[0], grid_tan[1])),
    }
    grid = {"x": r4(grid_pt[0]), "z": r4(grid_pt[1])}

    # Start zone must stay free of jump obstacles.
    for b in barriers:
        d = float(np.linalg.norm(np.array([b["x"] - grid["x"], b["z"] - grid["z"]])))
        assert d > START_CLEAR, f"{b['id']} intrudes into the launch zone ({d:.1f})"
    for rp in ramps:
        d = float(np.linalg.norm(np.array([rp["foot"]["x"] - grid["x"], rp["foot"]["z"] - grid["z"]])))
        assert d > START_CLEAR, f"{rp['id']} kicker intrudes into the launch zone ({d:.1f})"

    # Arrow sanity: every track has jump arrows + left/right/straight variety.
    kinds = [a["kind"] for a in arrows]
    assert kinds.count("jump") == len(ramps) >= 4
    assert kinds.count("left") >= 2 and kinds.count("right") >= 2, f"{tid}: weak arrow variety {kinds}"
    assert len(arrows) >= 20

    coll, height_rgb, road, ring, stats = paint_maps(spec, route, terrain, ramps, barriers, half_width, width_px)

    # ----- post-bake verification -----------------------------------------
    # 1) round-trip decode of the height map matches the terrain deck at the centreline.
    checked = 0
    for probe in np.linspace(0.02, 0.98, 40):
        p = route_at(route, float(probe))
        px, py = int(round(MAP / 2 + p[0] * RATIO)), int(round(MAP / 2 + p[1] * RATIO))
        assert coll[py, px, 0] == 255, f"{tid}: centreline not drivable at station {probe:.2f}"
        on_ramp = any(cyc_dist(float(probe), rp["footStation"]) * arc_len <= rp["length"] + 2.0 for rp in ramps)
        if on_ramp:
            continue
        v = int(height_rgb[py, px, 0]) + int(height_rgb[py, px, 1]) * 255 + int(height_rgb[py, px, 2]) * 65025
        expect = float(terrain["value"](p[0], p[1]))
        # steeper grades: nearest-centreline sampling + map pixel rounding can differ by ~grade * 5 world units
        assert abs(v - expect) <= 10, f"{tid}: height mismatch {v} vs {expect} at {probe:.2f}"
        checked += 1
    assert checked >= 20, f"{tid}: too few clean terrain probes ({checked})"
    # 2) each landing target is drivable with valid height; barrier pixels are solid walls.
    for rp in ramps:
        tx, ty = int(round(MAP / 2 + rp["target"]["x"] * RATIO)), int(round(MAP / 2 + rp["target"]["z"] * RATIO))
        assert coll[ty, tx, 0] == 255, f"{tid}: landing target off-road"
    # 2b) baked deck height follows the 3D elevation profile (spot checks between ramps).
    elev_checked = 0
    for j in range(1, 60):
        s = j / 60.0
        if any(cyc_dist(s, rp["footStation"]) * arc_len <= rp["length"] + 90.0 or
               cyc_dist(s, rp["targetStation"]) * arc_len <= 90.0 for rp in ramps):
            continue
        p = route_at(route, s)
        px, py = int(round(MAP / 2 + p[0] * RATIO)), int(round(MAP / 2 + p[1] * RATIO))
        v = int(height_rgb[py, px, 0]) + int(height_rgb[py, px, 1]) * 255 + int(height_rgb[py, px, 2]) * 65025
        expect_y = float(elev["at"](s))
        assert abs(v / 10.0 - 1.0 - expect_y) <= 1.2, \
            f"{tid}: deck elevation {v / 10.0 - 1.0:.1f} != profile {expect_y:.1f} at s={s:.2f}"
        elev_checked += 1
    assert elev_checked >= 30, f"{tid}: too few elevation probes ({elev_checked})"
    assert float(route_y.max() - route_y.min()) >= ELEV_MIN_RANGE - 1.0
    assert float(route_y.min()) >= ELEV_FLOOR - 0.5 and float(route_y.max()) <= ELEV_FLOOR + ELEV_SPAN_MAX + 1.0
    # 3) start zone clear of barriers / ramps.
    sy, sx = np.ogrid[:MAP, :MAP]
    near = ((sx - (MAP / 2 + grid["x"] * RATIO)) ** 2 + (sy - (MAP / 2 + grid["z"] * RATIO)) ** 2) <= (START_CLEAR * RATIO) ** 2
    for b in barriers:
        bx, by = int(round(MAP / 2 + b["x"] * RATIO)), int(round(MAP / 2 + b["z"] * RATIO))
        assert not bool(near[by, bx]), f"{tid}: {b['id']} inside start zone"

    # ----- write PNG maps ---------------------------------------------------
    out_dir = TEX_ROOT / tid
    out_dir.mkdir(parents=True, exist_ok=True)
    coll_path, height_path = out_dir / "collision.png", out_dir / "height.png"
    Image.fromarray(coll).save(coll_path, optimize=True)
    Image.fromarray(height_rgb).save(height_path, optimize=True)

    route_out = [[r4(p[0]), r4(p[1])] for p in route]
    theme = spec["theme"]
    pack = {
        "id": tid, "version": VERSION, "order": spec["order"],
        "trackId": tid, "name": spec["name"], "nameZh": spec["nameZh"],
        "subtitle": spec["subtitle"], "tagline": spec["tagline"],
        "lapLength": round(arc_len, 1), "lapEstimateSec": round(lap_sec, 1), "sampleStep": round(arc_len / n, 2),
        "halfWidth": round(half_width, 2), "mapSize": MAP, "worldSize": WORLD,
        "collisionUrl": f"textures/tracks/{tid}/collision.png",
        "heightUrl": f"textures/tracks/{tid}/height.png",
        "spawn": spawn, "grid": grid,
        "route": route_out,
        "routeY": [r4(v) for v in route_y],
        "elevation": dict(elev["stats"]),
        "start": start, "finish": finish, "checkpoints": checkpoints,
        "barriers": barriers, "arrows": arrows,
        "jumps": {
            "config": {"minLaunchSpeed": JUMP["minLaunchSpeed"], "cruiseSpeed": JUMP["cruiseSpeed"],
                       "minFlightFrames": JUMP["minFlightFrames"], "maxFlightFrames": JUMP["maxFlightFrames"]},
            "ramps": ramps,
        },
        "terrain": {"base": spec["terrain"]["base"], "features": spec["terrain"]["features"]},
        "theme": theme,
        "startClearRadius": START_CLEAR,
    }

    manifest = {
        "version": VERSION, "generator": "tools/build-tracks.py", "id": tid, "name": spec["name"],
        "nameZh": spec["nameZh"], "shape": spec["shape"], "shapeParams": spec.get("shapeParams", {}),
        "lapLength": round(arc_len, 1), "lapEstimateSec": round(lap_sec, 1),
        "samples": n, "sampleStep": round(arc_len / n, 2),
        "minRadius": round(float(rad.min()), 1), "minSelfClearance": round(min_sep, 1),
        "halfWidth": round(half_width, 2), "widthPx": width_px,
        "bounds": {"x": [round(xmin, 1), round(xmax, 1)], "z": [round(zmin, 1), round(zmax, 1)]},
        "elevation": {"min": r4(route_y.min()), "max": r4(route_y.max()), "range": r4(route_y.max() - route_y.min()),
                      "maxGrade": round(max(float(elev["stats"]["maxGrade"]), step_grade), 5),
                      "terms": spec["elevation"]["terms"]},
        "jumpCount": len(ramps), "barrierCount": len(barriers),
        "arrowCount": len(arrows), "arrowKinds": {k: kinds.count(k) for k in sorted(set(kinds))},
        "outputs": {
            "collision": {"path": f"client/public/hexgl/textures/tracks/{tid}/collision.png",
                          "sha256": hashlib.sha256(coll_path.read_bytes()).hexdigest(),
                          "bytes": coll_path.stat().st_size, **{k: stats[k] for k in ("roadPixels", "ringPixels", "barrierPixels", "rampPixels")}},
            "height": {"path": f"client/public/hexgl/textures/tracks/{tid}/height.png",
                       "sha256": hashlib.sha256(height_path.read_bytes()).hexdigest(),
                       "bytes": height_path.stat().st_size},
        },
    }
    print(f"  jumps={len(ramps)} barriers={len(barriers)} arrows={len(arrows)} kinds={manifest['arrowKinds']}")
    for rp, b in zip(ramps, barriers):
        print(f"    {rp['name']}: lip s={rp['station']:.3f} chord={rp['chord']:.0f} frames={rp['flightFrames']} "
              f"speed={rp['flightSpeed']:.2f} arc={rp['arc']} | barrier s={b['station']:.3f} span=±{b['halfSpan']} px={stats['barrierPixels'][b['id']]}")
    return pack, manifest, arc_len


# --------------------------------------------------------------------------- #
# Outputs
# --------------------------------------------------------------------------- #
def write_outputs(packs, manifests, preview_items):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    EXPORTS.mkdir(parents=True, exist_ok=True)
    PREVIEWS.mkdir(parents=True, exist_ok=True)

    js = [
        "/* AUTO-GENERATED by tools/build-tracks.py — v8 FIVE FUTURE CIRCUIT PACKS. */",
        "/* Do not edit by hand: re-run `python tools/build-tracks.py`. */",
        "window.HEXRUSH_TRACK_PACKS = " + json.dumps({p["id"]: p for p in packs}, separators=(",", ":"), ensure_ascii=False) + ";",
        "",
    ]
    (DATA_DIR / "track-packs.js").write_text("\n".join(js), encoding="utf-8")

    order = [p["id"] for p in packs]
    index = {
        "version": VERSION,
        "default": order[0],
        "order": order,
        "tracks": [{
            "id": p["id"], "order": p["order"], "name": p["name"], "nameZh": p["nameZh"],
            "subtitle": p["subtitle"], "tagline": p["tagline"],
            "lapLength": p["lapLength"], "lapEstimateSec": p["lapEstimateSec"], "halfWidth": p["halfWidth"],
            "style": p["theme"]["pattern"], "backdrop": p["theme"]["backdrop"],
            "accents": ["#" + format(p["theme"]["primary"], "06x"), "#" + format(p["theme"]["secondary"], "06x"), "#" + format(p["theme"]["accent"], "06x")],
            "road": ["#" + format(p["theme"]["roadA"], "06x"), "#" + format(p["theme"]["roadB"], "06x")],
            "sky": ["#" + format(p["theme"]["skyTop"], "06x"), "#" + format(p["theme"]["skyMid"], "06x"), "#" + format(p["theme"]["skyBottom"], "06x")],
            "obstacles": len(p["barriers"]), "jumps": len(p["jumps"]["ramps"]),
            "arrows": len(p["arrows"]), "checkpoints": len(p["checkpoints"]),
            "elevation": {"min": p["elevation"]["min"], "max": p["elevation"]["max"], "range": p["elevation"]["range"]},
            "route": [[round(pt[0], 1), round(pt[1], 1)] for pt in p["route"]],
        } for p in packs],
    }
    (DATA_DIR / "tracks-index.json").write_text(json.dumps(index, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")

    arena = {}
    for p in packs:
        col = lambda key: "#" + format(p["theme"][key], "06x")
        arena[p["id"]] = {
            "version": VERSION, "trackId": p["trackId"], "order": p["order"],
            "name": p["name"], "nameZh": p["nameZh"],
            "subtitle": p["subtitle"], "tagline": p["tagline"],
            "lapLength": p["lapLength"], "lapEstimateSec": p["lapEstimateSec"],
            "style": p["theme"]["pattern"], "backdrop": p["theme"]["backdrop"],
            "accents": [col("primary"), col("secondary"), col("accent")],
            "road": [col("roadA"), col("roadB")],
            "sky": [col("skyTop"), col("skyMid"), col("skyBottom")],
            "obstacles": len(p["barriers"]),
            "stationCount": len(p["checkpoints"]),
            "elevation": {"min": p["elevation"]["min"], "max": p["elevation"]["max"], "range": p["elevation"]["range"]},
            "route": p["route"], "start": p["start"], "finish": p["finish"],
            "checkpoints": p["checkpoints"], "barriers": p["barriers"],
            "barrierStations": [b["station"] for b in p["barriers"]],
            "jumps": [{"id": r["id"], "x": r["foot"]["x"], "z": r["foot"]["z"], "station": r["footStation"]} for r in p["jumps"]["ramps"]],
            "arrows": [{"id": a["id"], "kind": a["kind"], "x": a["x"], "z": a["z"], "yaw": a["yaw"]} for a in p["arrows"]],
            "grid": p["grid"],
            "accent": col("primary"),
        }
    (DATA_DIR / "arena-tracks.json").write_text(json.dumps({"version": VERSION, "default": order[0], "order": order, "tracks": arena}, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")

    for m in manifests:
        (EXPORTS / f"track-{m['id']}.json").write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    summary = {"version": VERSION, "generator": "tools/build-tracks.py", "tracks": manifests}
    (EXPORTS / "tracks-v8.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return order


def draw_preview(preview_items):
    W, H = 1920, 1280
    img = Image.new("RGB", (W, H), (6, 10, 20))
    d = ImageDraw.Draw(img)
    for idx, item in enumerate(preview_items):
        spec, route, pack, m = item
        col = (idx % 3) * 640
        row = (idx // 3) * 640
        ox, oy = col + 320, row + 350
        sc = 0.108
        th = pack["theme"]
        accent = (th["primary"] >> 16 & 255, th["primary"] >> 8 & 255, th["primary"] & 255)
        road = (th["roadB"] >> 16 & 255, th["roadB"] >> 8 & 255, th["roadB"] & 255)
        pts = [(ox + p[0] * sc, oy + p[1] * sc) for p in route]
        d.rectangle([col + 8, row + 8, col + 632, row + 632], outline=(22, 34, 54))
        d.line(pts, fill=road, width=13)
        d.line(pts, fill=accent, width=3)
        # barriers
        for b in pack["barriers"]:
            cxp, cyp = ox + b["x"] * sc, oy + b["z"] * sc
            rx, rz = b["rx"] * sc, b["rz"] * sc
            hw = b["halfSpan"] * sc
            d.line([(cxp - rx * hw, cyp - rz * hw), (cxp + rx * hw, cyp + rz * hw)], fill=(255, 80, 70), width=5)
        # ramps (small triangle)
        for rp in pack["jumps"]["ramps"]:
            fx, fy = ox + rp["foot"]["x"] * sc, oy + rp["foot"]["z"] * sc
            lx, ly = ox + rp["lip"]["x"] * sc, oy + rp["lip"]["z"] * sc
            d.line([(fx, fy), (lx, ly)], fill=(255, 220, 90), width=5)
        # arrows
        for a in pack["arrows"]:
            axp, ayp = ox + a["x"] * sc, oy + a["z"] * sc
            fx, fz = a["fx"], a["fz"]
            tip = (axp + fx * 7, ayp + fz * 7)
            base = (axp - fx * 4, ayp - fz * 4)
            nx, nz = a["gx"] * 3.4, a["gz"] * 3.4
            c = (255, 255, 255) if a["kind"] == "jump" else (150, 235, 255)
            d.polygon([tip, (base[0] + nx, base[1] + nz), (base[0] - nx, base[1] - nz)], fill=c)
        for c in pack["checkpoints"]:
            cxp, cyp = ox + c["x"] * sc, oy + c["z"] * sc
            d.ellipse([cxp - 5, cyp - 5, cxp + 5, cyp + 5], outline=(120, 255, 190), width=2)
        sxp, syp = ox + pack["grid"]["x"] * sc, oy + pack["grid"]["z"] * sc
        d.ellipse([sxp - 7, syp - 7, sxp + 7, syp + 7], fill=(255, 210, 80))
        fxp, fyp = ox + pack["finish"]["x"] * sc, oy + pack["finish"]["z"] * sc
        d.rectangle([fxp - 5, fyp - 5, fxp + 5, fyp + 5], outline=(255, 255, 255), width=2)
        d.text((col + 20, row + 16), f"0{idx + 1}  {spec['name']} / {spec['nameZh']}", fill=(240, 248, 255))
        d.text((col + 20, row + 34), f"len {m['lapLength']:.0f}  est {m['lapEstimateSec']:.0f}s  minR {m['minRadius']:.0f}  jumps {m['jumpCount']}  arrows {m['arrowCount']}  {spec['shape']}", fill=(150, 190, 215))
        # v8.2 elevation profile sparkline (deck height along the lap).
        ry = pack.get("routeY") or []
        if ry:
            e = m["elevation"]
            base_y, span_y = row + 618, 40.0
            lo, hi = e["min"], e["max"]
            npts = len(ry) - 1
            prof = []
            for q in range(0, 301):
                k = int(round(q / 300.0 * npts)) % npts
                yy = base_y - (ry[k] - lo) / max(1.0, hi - lo) * span_y
                prof.append((col + 20 + q, yy))
            d.rectangle([col + 16, base_y - span_y - 6, col + 324, base_y + 8], outline=(22, 34, 54))
            d.line(prof, fill=accent, width=2)
            d.text((col + 332, base_y - span_y - 2), f"elev {e['min']:.0f}-{e['max']:.0f}  {e['range']:.0f}u", fill=(170, 205, 225))
            d.text((col + 332, base_y - span_y + 14), f"grade max {e['maxGrade'] * 100:.1f}%", fill=(120, 160, 185))
    img.save(PREVIEWS / "tracks-v8-overview.png")


def route_overlap(route_a, route_b):
    """Directed route-difference stats: mean nearest distance, near fraction, same-corridor fraction."""
    a = np.asarray(route_a[:-1], dtype=float)
    b = np.asarray(route_b[:-1], dtype=float)
    ta = np.roll(a, -1, axis=0) - a
    ta /= np.maximum(1e-9, np.linalg.norm(ta, axis=1))[:, None]
    tb = np.roll(b, -1, axis=0) - b
    tb /= np.maximum(1e-9, np.linalg.norm(tb, axis=1))[:, None]
    sa, sb = a[::6], b[::4]
    tsa, tsb = ta[::6], tb[::4]
    cos30 = math.cos(math.radians(30.0))
    dists, corridor = [], 0
    for k in range(len(sa)):
        d = np.linalg.norm(sb - sa[k], axis=1)
        m = d < 150.0
        dists.append(float(d.min()))
        if bool(m.any()) and float(np.abs(tsb[m] @ tsa[k]).max()) > cos30:
            corridor += 1
    return float(np.mean(dists)), float(np.mean(np.asarray(dists) < 150.0)), corridor / float(len(sa))


def main():
    packs, manifests, previews = [], [], []
    for spec in sorted(TRACKS, key=lambda s: s["order"]):
        pack, manifest, _arc = build_track(spec)
        packs.append(pack)
        manifests.append(manifest)
        previews.append((spec, pack["route"], pack, manifest))
    order = write_outputs(packs, manifests, previews)
    draw_preview(previews)

    # Cross-track uniqueness: different ids, different routes.
    for i in range(len(packs)):
        for j in range(i + 1, len(packs)):
            a, b = packs[i], packs[j]
            assert a["id"] != b["id"]
            mean_d, near_frac, corridor = route_overlap(a["route"], b["route"])
            print(f"pair {a['id']} vs {b['id']}: mean nearest {mean_d:.1f}  near(<150) {near_frac * 100:.1f}%  "
                  f"same-corridor {corridor * 100:.1f}%")
            assert mean_d > 200.0, f"{a['id']} and {b['id']} routes are too similar ({mean_d:.1f})"
            # "Same corridor" = within 150 world units AND heading within 30 degrees; crossing at an
            # angle is a legitimately different route, running along the same lane is not.
            assert corridor < 0.30, f"{a['id']} and {b['id']} routes share too much roadway ({corridor * 100:.1f}%)"

    print("\nwrote", len(packs), "tracks:", ", ".join(order))
    print("  client/public/hexgl/data/track-packs.js")
    print("  client/public/hexgl/data/tracks-index.json")
    print("  client/public/hexgl/data/arena-tracks.json")
    print("  design/exports/tracks-v8.json (+ per-track manifests)")
    print("  design/previews/tracks-v8-overview.png")


if __name__ == "__main__":
    main()
