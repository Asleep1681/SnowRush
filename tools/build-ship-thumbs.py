"""
将 design/ship-previews/raw/<id>.png（Blender Cycles 1024×1024 透明底渲染）制作为
高科技未来感选船卡片缩略图（768×768）：
  client/public/hexgl/ships/thumbs/<id>.png

视觉：深空渐变 + 星点 + 透视全息地格 + 反重力光环 + 船体辉光/悬浮光斑 + 细扫描线 + 角标。

用法（仓库根目录）：
  python tools/build-ship-thumbs.py
"""
from pathlib import Path
import math
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'design' / 'ship-previews' / 'raw'
OUT = ROOT / 'client' / 'public' / 'hexgl' / 'ships' / 'thumbs'
SIZE = 768
IDS = ['feisar', 'overtone', 'xstarfighter', 'fighter', 'ship03']
ACCENTS = {
    'feisar': (57, 243, 210),
    'overtone': (255, 165, 58),
    'xstarfighter': (255, 122, 80),
    'fighter': (120, 176, 255),
    'ship03': (92, 232, 255),
}
SEEDS = {'feisar': 11, 'overtone': 23, 'xstarfighter': 37, 'fighter': 41, 'ship03': 59}


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def backdrop(accent, seed):
    """Deep-space gradient + nebula + accent glow. Returns float32 HxWx3 in 0..1."""
    W = H = SIZE
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / (W - 1)
    v = yy / (H - 1)

    top = np.array([5, 12, 26], dtype=np.float32) / 255.0
    mid = np.array([8, 28, 52], dtype=np.float32) / 255.0
    bot = np.array([3, 8, 18], dtype=np.float32) / 255.0
    k1 = smoothstep(0.0, 0.52, v)[..., None]
    k2 = smoothstep(0.5, 1.0, v)[..., None]
    img = top * (1 - k1) + mid * k1
    img = img * (1 - k2) + bot * k2

    ac = np.array(accent, dtype=np.float32) / 255.0
    # central accent aura, wider than tall
    d = np.sqrt(((u - 0.50) * 1.0) ** 2 + ((v - 0.435) * 1.35) ** 2)
    aura = np.exp(-(d / 0.36) ** 2)
    img += ac[None, None, :] * (aura * 0.30)[..., None]

    # cool blue nebula top-right + a faint second tint bottom-left
    d2 = np.sqrt(((u - 0.80) * 1.0) ** 2 + ((v - 0.14) * 1.25) ** 2)
    img += np.array([0.10, 0.32, 0.62], dtype=np.float32)[None, None, :] * (np.exp(-(d2 / 0.34) ** 2) * 0.30)[..., None]
    d3 = np.sqrt(((u - 0.14) * 1.0) ** 2 + ((v - 0.86) * 1.3) ** 2)
    img += (ac * 0.55 + 0.1)[None, None, :] * (np.exp(-(d3 / 0.30) ** 2) * 0.16)[..., None]

    # diagonal light shaft behind the hull
    band = np.exp(-(((u * 0.85 + v * 0.55) - 0.78) / 0.075) ** 2)
    img += np.array([0.55, 0.80, 1.0], dtype=np.float32)[None, None, :] * (band * 0.07 * (1 - v))[..., None]

    # star field
    rng = random.Random(seed)
    stars = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(stars)
    for _ in range(150):
        x = rng.uniform(0, W)
        y = rng.uniform(0, H * 0.86)
        if rng.random() < 0.55 and math.hypot(x - W * 0.5, y - H * 0.435) < W * 0.30:
            continue  # keep the hull silhouette clean
        r = 0.6 + rng.random() * 1.1
        a = int(40 + rng.random() * 150)
        col = (255, 255, 255, a) if rng.random() > 0.28 else (accent[0], accent[1], accent[2], a)
        sd.ellipse([x - r, y - r, x + r, y + r], fill=col)
        if rng.random() < 0.10:
            sd.line([(x - 4.5, y), (x + 4.5, y)], fill=(255, 255, 255, 80), width=1)
            sd.line([(x, y - 4.5), (x, y + 4.5)], fill=(255, 255, 255, 80), width=1)
    img = np.clip(img, 0, 1)
    star_np = np.asarray(stars, dtype=np.float32) / 255.0
    img = 1 - (1 - img) * (1 - star_np[..., :3] * star_np[..., 3:4])
    return np.clip(img, 0, 1).astype(np.float32)


def holo_layer(accent, W, H):
    """Perspective holo floor grid + orbital HUD ring, drawn at 2x for clean AA."""
    SS = 2
    W2, H2 = W * SS, H * SS
    ac = tuple(accent)
    layer = Image.new('RGBA', (W2, H2), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    # ---- perspective floor grid (below the horizon) ----
    horizon = 0.655 * H2
    cx = 0.5 * W2
    N = 11
    for k in range(1, N + 1):
        t = (k / N) ** 2.05
        y = horizon + (H2 - horizon) * t
        a = int(14 + 86 * t)
        d.line([(0, y), (W2, y)], fill=ac + (a,), width=max(1, int(1.2 * SS)))
    for j in range(-11, 12):
        xb = cx + j * 0.098 * W2
        a = int(20 + 46 * min(1.0, abs(j) / 8.0))
        d.line([(cx, horizon), (xb, H2 + 10)], fill=ac + (a,), width=max(1, int(1.0 * SS)))
    # fade the grid out above the horizon using an alpha ramp
    grid_np = np.asarray(layer, dtype=np.float32).copy()
    yy = np.arange(H2, dtype=np.float32)[:, None]
    ramp = np.clip((yy - horizon + 0.02 * H2) / (0.20 * H2), 0, 1) ** 1.3
    grid_np[..., 3] *= ramp
    layer = Image.fromarray(grid_np.astype(np.uint8), 'RGBA')

    # ---- orbital HUD rings behind the ship ----
    rings = Image.new('RGBA', (W2, H2), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rings)
    ox, oy = 0.5 * W2, 0.435 * H2

    def circle(r, alpha, width, fill=None):
        box = [ox - r, oy - r, ox + r, oy + r]
        if fill is not None:
            rd.ellipse(box, fill=fill)
        else:
            rd.ellipse(box, outline=ac + (alpha,), width=width)

    # soft translucent disc
    circle(0.30 * W2, 0, 0, fill=ac + (16,))
    circle(0.235 * W2, 0, 0, fill=(255, 255, 255, 8))
    R1, R2, R3 = 0.286 * W2, 0.322 * W2, 0.352 * W2
    circle(R1, 70, max(1, SS))
    circle(R2, 115, max(1, SS))
    # outer thick arcs (bright accent segments)
    for start, end in ((-52, -8), (28, 74), (118, 154), (205, 236)):
        rd.arc([ox - R3, oy - R3, ox + R3, oy + R3], start=start, end=end, fill=ac + (215,), width=int(2.6 * SS))
    # tick marks around R2
    for deg in range(0, 360, 6):
        ang = math.radians(deg)
        r_out = R2 + (0.022 if deg % 30 == 0 else 0.012) * W2
        x0, y0 = ox + math.cos(ang) * R2, oy + math.sin(ang) * R2
        x1, y1 = ox + math.cos(ang) * r_out, oy + math.sin(ang) * r_out
        rd.line([(x0, y0), (x1, y1)], fill=ac + (150 if deg % 30 == 0 else 80,), width=max(1, int(1.0 * SS)))
    # dashed inner orbit
    for deg in range(0, 360, 12):
        rd.arc([ox - 0.246 * W2, oy - 0.246 * W2, ox + 0.246 * W2, oy + 0.246 * W2],
               start=deg, end=deg + 6, fill=(235, 248, 255, 85), width=max(1, SS))
    # node dots
    for ang_deg, rr, col in ((-18, R3, ac + (255,)), (152, R3, (235, 250, 255, 220)), (255, R1, ac + (210,))):
        ang = math.radians(ang_deg)
        px, py = ox + math.cos(ang) * rr, oy + math.sin(ang) * rr
        rd.ellipse([px - 3.2 * SS, py - 3.2 * SS, px + 3.2 * SS, py + 3.2 * SS], fill=col)

    layer = Image.alpha_composite(layer, rings)
    # glow copy
    glow = layer.filter(ImageFilter.GaussianBlur(5.5 * SS))
    out = Image.alpha_composite(glow, layer)
    return out.resize((W, H), Image.Resampling.LANCZOS)


def add_ship(img, sid, accent, seed):
    """Composite the raw Blender render with aura, hover light, shadow and reflection."""
    W = H = SIZE
    raw = Image.open(RAW / f'{sid}.png').convert('RGBA')
    bbox = raw.getbbox()
    if bbox:
        raw = raw.crop(bbox)
    # fit into a generous box while keeping the ship centred
    box_w, box_h = int(W * 0.86), int(H * 0.75)
    scale = min(box_w / raw.width, box_h / raw.height)
    new_size = (max(1, round(raw.width * scale)), max(1, round(raw.height * scale)))
    ship = raw.resize(new_size, Image.Resampling.LANCZOS)
    ship = ImageEnhance.Color(ship).enhance(1.10)
    ship = ImageEnhance.Contrast(ship).enhance(1.05)
    ship = ImageEnhance.Sharpness(ship).enhance(1.20)

    cx = W // 2
    cy = int(H * 0.435)
    x0 = cx - ship.width // 2
    y0 = cy - ship.height // 2
    y0 -= int(H * 0.012)

    base = img.convert('RGB').convert('RGBA')

    ac = np.array(accent, dtype=np.float32) / 255.0
    ship_np = np.asarray(ship, dtype=np.float32) / 255.0
    alpha = ship_np[..., 3]

    # ---- ship aura: two blurred silhouettes (wide accent + tight cool white) ----
    aura_pad = 60
    aura_a = np.pad(alpha, aura_pad)
    for blur, color, strength in ((26.0, ac * 0.85 + 0.15, 0.62), (9.0, np.array([0.86, 0.95, 1.0]), 0.34)):
        a_img = Image.fromarray(np.clip(aura_a * 255, 0, 255).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(blur))
        a_np = np.asarray(a_img, dtype=np.float32) / 255.0 * strength
        glow = np.zeros((H, W, 4), dtype=np.float32)
        gx0, gy0 = x0 - aura_pad, y0 - aura_pad
        ys0, ys1 = max(0, gy0), min(H, gy0 + a_np.shape[0])
        xs0, xs1 = max(0, gx0), min(W, gx0 + a_np.shape[1])
        sub = a_np[ys0 - gy0:ys1 - gy0, xs0 - gx0:xs1 - gx0]
        glow[ys0:ys1, xs0:xs1, :3] = color[None, None, :]
        glow[ys0:ys1, xs0:xs1, 3] = sub
        layer = Image.fromarray(np.clip(glow * 255, 0, 255).astype(np.uint8), 'RGBA')
        base = Image.alpha_composite(base, layer)

    # ---- hover light + soft shadow below the hull ----
    base_np = np.asarray(base.convert('RGB'), dtype=np.float32) / 255.0
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / (W - 1)
    v = yy / (H - 1)
    hover_y = 0.855
    hd = ((u - 0.5) / 0.40) ** 2 + ((v - hover_y) / 0.045) ** 2
    hover = np.exp(-hd * 1.6) * 0.55
    hl = ac[None, None, :] * hover[..., None]
    base_np = 1 - (1 - base_np) * (1 - hl)
    sd = ((u - 0.5) / 0.27) ** 2 + ((v - (hover_y - 0.01)) / 0.026) ** 2
    shadow = np.exp(-sd * 1.8) * 0.50
    base_np = base_np * (1 - shadow[..., None] * 0.75)
    base = Image.fromarray((np.clip(base_np, 0, 1) * 255).astype(np.uint8), 'RGB').convert('RGBA')

    # ---- glossy floor reflection (flipped, blurred, faded) ----
    refl = ship.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    refl_h = min(refl.height, int(H * 0.30))
    refl = refl.crop((0, 0, refl.width, refl_h)).filter(ImageFilter.GaussianBlur(3.0))
    r_np = np.asarray(refl, dtype=np.float32) / 255.0
    fade = np.linspace(1.0, 0.0, refl_h, dtype=np.float32) ** 2.2
    r_np[..., 3] *= fade[:, None] * 0.30
    r_np[..., 0] = r_np[..., 0] * 0.75 + ac[0] * 0.25
    r_np[..., 1] = r_np[..., 1] * 0.75 + ac[1] * 0.25
    r_np[..., 2] = r_np[..., 2] * 0.75 + ac[2] * 0.25
    refl_img = Image.fromarray(np.clip(r_np * 255, 0, 255).astype(np.uint8), 'RGBA')
    ry = y0 + ship.height - 6
    base.alpha_composite(refl_img, (x0, min(H - 1, ry)))

    # ---- the hull itself ----
    base.alpha_composite(ship, (x0, y0))
    return base


def finish(img, accent, seed):
    """Scanlines, HUD corner brackets, bloom and vignette. Returns RGBA PIL image."""
    W = H = SIZE
    arr = np.asarray(img.convert('RGB'), dtype=np.float32) / 255.0

    # subtle bloom on bright highlights
    lum = arr @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    bright = np.clip((lum - 0.70) / 0.30, 0, 1)[..., None] * arr
    b_img = Image.fromarray((np.clip(bright, 0, 1) * 255).astype(np.uint8), 'RGB').filter(ImageFilter.GaussianBlur(11))
    b_np = np.asarray(b_img, dtype=np.float32) / 255.0
    arr = 1 - (1 - arr) * (1 - b_np * 0.30)

    # scanlines + vignette
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    scan = (np.sin(yy * math.pi / 2.0) * 0.5 + 0.5)
    arr *= (1 - 0.055 * scan)[..., None]
    d = np.sqrt(((xx / W - 0.5) * 1.05) ** 2 + ((yy / H - 0.5) * 1.05) ** 2) / 0.72
    vig = 1 - 0.42 * smoothstep(0.55, 1.05, d)
    arr *= vig[..., None]
    arr = np.clip(arr, 0, 1)

    out = Image.fromarray((arr * 255).astype(np.uint8), 'RGB').convert('RGBA')

    # HUD corner brackets + edge ticks at 2x for crisp AA
    SS = 2
    ov = Image.new('RGBA', (W * SS, H * SS), (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    ac = tuple(accent)
    m = 24 * SS
    L = 26 * SS
    w = 2 * SS
    # top-left
    dr.line([(m, m + L), (m, m), (m + L, m)], fill=ac + (235,), width=w)
    # bottom-right
    dr.line([(W * SS - m - L, H * SS - m), (W * SS - m, H * SS - m), (W * SS - m, H * SS - m - L)], fill=ac + (235,), width=w)
    # top-right mini ticks
    for i in range(3):
        x = W * SS - m - i * 8 * SS
        dr.line([(x, m), (x, m + 6 * SS)], fill=(235, 248, 255, 150), width=SS)
    # bottom-left data bars
    xs = m
    for bw in (18, 10, 24, 8):
        dr.rectangle([xs, H * SS - m - 3 * SS, xs + bw * SS, H * SS - m], fill=ac + (170,))
        xs += (bw + 5) * SS
    # bottom accent rail
    dr.line([(m + 2 * SS, H * SS - m + 5 * SS), (m + 74 * SS, H * SS - m + 5 * SS)], fill=ac + (150,), width=SS)
    ov = ov.filter(ImageFilter.GaussianBlur(0.6 * SS)).resize((W, H), Image.Resampling.LANCZOS)
    out = Image.alpha_composite(out, ov)
    return out


def build_one(sid):
    accent = ACCENTS[sid]
    seed = SEEDS[sid]
    bg = backdrop(accent, seed)
    base = Image.fromarray((bg * 255).astype(np.uint8), 'RGB').convert('RGBA')
    holo = holo_layer(accent, SIZE, SIZE)
    base = Image.alpha_composite(base, holo)
    base = add_ship(base, sid, accent, seed)
    final = finish(base, accent, seed).convert('RGB')
    OUT.mkdir(parents=True, exist_ok=True)
    final.save(OUT / f'{sid}.png', optimize=True)
    print('thumb', sid, final.size, (OUT / f'{sid}.png').stat().st_size)
    return final


def main():
    thumbs = [build_one(sid) for sid in IDS]
    # contact sheet for visual QA (5 x 384px)
    cell = 384
    gap = 12
    sheet = Image.new('RGB', (cell * 5 + gap * 4, cell), (3, 8, 16))
    for i, im in enumerate(thumbs):
        sheet.paste(im.resize((cell, cell), Image.Resampling.LANCZOS), (i * (cell + gap), 0))
    sheet.save(ROOT / 'design' / 'ship-previews' / 'contact-sheet.png', optimize=True)
    print('contact sheet saved')


if __name__ == '__main__':
    main()
