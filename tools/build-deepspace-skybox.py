"""HexRush · 深空科幻天空盒生成器（纯 Python / numpy / Pillow）。

用法（仓库根目录）：
  python tools/build-deepspace-skybox.py

输出：
  client/public/hexgl/textures/skybox/deepspace/{px,nx,py,ny,pz,nz}.jpg         (512²)
  client/public/hexgl/textures.full/skybox/deepspace/{px,nx,py,ny,pz,nz}.jpg    (1024²)

风格目标（对齐参考图）：深青蓝宇宙底色 + 青/蓝/紫星云带 + 地平线青色大气辉光 + 星点，
替换原版暖黄色晨曦云天空盒 dawnclouds。
"""
import os
import random
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz']


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def face_dirs(face, n):
    """Return (n, n, 3) unit direction vectors for a cube face in row-major order."""
    lin = np.linspace(-1.0, 1.0, n, dtype=np.float32)
    u, v = np.meshgrid(lin, lin)  # u: x right, v: y down (image rows)
    if face == 'px':
        d = np.stack([np.ones_like(u), -v, -u], axis=-1)
    elif face == 'nx':
        d = np.stack([-np.ones_like(u), -v, u], axis=-1)
    elif face == 'py':
        d = np.stack([u, np.ones_like(u), v], axis=-1)
    elif face == 'ny':
        d = np.stack([u, -np.ones_like(u), -v], axis=-1)
    elif face == 'pz':
        d = np.stack([u, -v, np.ones_like(u)], axis=-1)
    else:  # nz
        d = np.stack([-u, -v, -np.ones_like(u)], axis=-1)
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    return d


def build_equirect(W=2048, H=1024):
    rng = random.Random(20261224)
    xx, yy = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
    lon = (xx / W) * 2 * np.pi - np.pi          # -pi..pi
    lat = (0.5 - yy / H) * np.pi                # +pi/2 .. -pi/2
    clat = np.cos(lat)
    dx = clat * np.sin(lon)
    dy = np.sin(lat) * np.cos(0)                # up component
    dz = clat * np.cos(lon)

    # --- base vertical gradient: deep space indigo top, teal horizon, near-black nadir
    up = np.clip(dy, 0, 1)
    down = np.clip(-dy, 0, 1)
    img = np.zeros((H, W, 3), dtype=np.float32)
    img[..., 0] = 0.012 + 0.010 * (1 - np.abs(dy))
    img[..., 1] = 0.020 + 0.040 * (1 - np.abs(dy))
    img[..., 2] = 0.045 + 0.085 * (1 - np.abs(dy))
    # zenith: deep indigo-blue
    img += np.stack([0.020 * up, 0.020 * up, 0.055 * up], axis=-1)
    # nadir: cold dark navy
    img += np.stack([0.004 * down, 0.020 * down, 0.034 * down], axis=-1)

    # --- horizon atmosphere glow (teal/cyan band hugging y=0)
    hor = np.exp(-(dy / 0.16) ** 2)
    img += np.stack([0.020 * hor, 0.150 * hor, 0.190 * hor], axis=-1)
    hor2 = np.exp(-(dy / 0.055) ** 2)
    img += np.stack([0.030 * hor2, 0.090 * hor2, 0.110 * hor2], axis=-1)

    # --- nebula clouds: layered direction-space trig noise, teal + blue + violet
    n1 = 0.5 + 0.5 * np.sin(dx * 3.1 + 1.3 * np.sin(dz * 2.7 + 0.4) + dy * 1.9)
    n2 = 0.5 + 0.5 * np.sin(dz * 4.3 - 1.1 * np.sin(dx * 3.7) + dy * 2.6 + 1.7)
    n3 = 0.5 + 0.5 * np.sin(dx * 7.3 + dz * 5.1 + np.sin(dy * 6.1) * 1.4 + 0.6)
    cloud = np.clip(n1 * 0.55 + n2 * 0.35 + n3 * 0.22 - 0.28, 0, 1) ** 1.6
    # keep clouds mostly above horizon, stronger in a band across the sky
    band = np.exp(-((dy - 0.22) / 0.42) ** 2)
    cloud *= 0.35 + 0.65 * band

    teal = np.stack([0.030, 0.300, 0.360], axis=-1)
    blue = np.stack([0.050, 0.140, 0.420], axis=-1)
    violet = np.stack([0.240, 0.120, 0.520], axis=-1)
    w_teal = np.clip(n2 * 1.2 - 0.15, 0, 1)[..., None]
    w_vio = np.clip(n3 * 1.1 - 0.35, 0, 1)[..., None]
    col = teal * (1 - w_vio) + violet * w_vio
    col = col * (1 - w_teal * 0.45) + blue * (w_teal * 0.45)
    img += col * (cloud * 0.95)[..., None]

    # a second wispy high layer for depth
    wisp = np.clip(np.sin(dx * 11.0 + np.sin(dz * 6.0) * 1.8 + dy * 4.0) * 0.5 + 0.5, 0, 1) ** 5
    wisp *= np.exp(-((dy - 0.38) / 0.30) ** 2)
    img += np.array([0.10, 0.50, 0.62], dtype=np.float32) * (wisp * 0.46)[..., None]

    # --- star field drawn directly on the equirect (consistent across cube faces)
    star_layer = np.zeros((H, W), dtype=np.float32)
    star_tint = np.zeros((H, W, 3), dtype=np.float32)
    star_count = 1500
    for _ in range(star_count):
        # uniform on sphere
        z = rng.uniform(-1, 1)
        phi = rng.uniform(0, 2 * np.pi)
        r = (1 - z * z) ** 0.5
        sx, sy, sz = r * np.cos(phi), z, r * np.sin(phi)
        # convert to equirect pixel
        slat = np.arcsin(np.clip(sy, -1, 1))
        slon = np.arctan2(sx, sz)
        px = int(round((slon + np.pi) / (2 * np.pi) * W)) % W
        py = int(np.clip((0.5 - slat / np.pi) * H, 0, H - 1))
        bright = 0.30 + rng.random() ** 2.4 * 0.9
        rad = 0.55 + rng.random() ** 2.6 * 1.15
        tint = (0.82, 0.92, 1.0) if rng.random() > 0.3 else ((0.55, 0.92, 1.0) if rng.random() > 0.5 else (0.78, 0.70, 1.0))
        # draw a smooth sub-pixel gaussian (continuous in equirect pixel space)
        fx = (slon + np.pi) / (2 * np.pi) * W
        fy = (0.5 - slat / np.pi) * H
        x0 = int(np.floor(fx)); y0 = int(np.floor(fy))
        for oy in range(max(0, y0 - 2), min(H, y0 + 3)):
            for ox in range(x0 - 2, x0 + 3):
                cx = ox % W
                # toroidal wrap in x for seamlessness
                ddx = ox - fx
                if ddx > W / 2: ddx -= W
                if ddx < -W / 2: ddx += W
                ddy = oy - fy
                g = bright * np.exp(-((ddx * ddx + ddy * ddy) / (2.0 * rad * rad)))
                if g > star_layer[oy, cx]:
                    star_layer[oy, cx] = g
                    star_tint[oy, cx] = tint
    # gentle cross-pixel spill so downsampling to 512 keeps stars as soft points
    spill = (star_layer + np.roll(star_layer, 1, 0) * 0.35 + np.roll(star_layer, -1, 0) * 0.35
             + np.roll(star_layer, 1, 1) * 0.35 + np.roll(star_layer, -1, 1) * 0.35) / 2.4
    img += star_tint * spill[..., None] * 1.15

    # subtle digital grain to avoid banding
    grain = (np.random.default_rng(7).random((H, W, 1)).astype(np.float32) - 0.5) * 0.012
    img = np.clip(img + grain, 0, 1)
    return img


def sample_equirect(eq, dirs):
    H, W, _ = eq.shape
    dx, dy, dz = dirs[..., 0], dirs[..., 1], dirs[..., 2]
    slat = np.arcsin(np.clip(dy, -1, 1))
    slon = np.arctan2(dx, dz)
    fx = (slon + np.pi) / (2 * np.pi) * W
    fy = (0.5 - slat / np.pi) * H
    x0 = np.floor(fx).astype(np.int32) % W
    x1 = (x0 + 1) % W
    y0 = np.clip(np.floor(fy).astype(np.int32), 0, H - 1)
    y1 = np.clip(y0 + 1, 0, H - 1)
    tx = (fx - np.floor(fx))[..., None]
    ty = (fy - np.floor(fy))[..., None]
    c00 = eq[y0, x0]; c10 = eq[y0, x1]; c01 = eq[y1, x0]; c11 = eq[y1, x1]
    top = c00 * (1 - tx) + c10 * tx
    bot = c01 * (1 - tx) + c11 * tx
    return top * (1 - ty) + bot * ty


def main():
    eq = build_equirect()
    for folder, size, q in [('textures', 512, 86), ('textures.full', 1024, 90)]:
        out_dir = os.path.join(ROOT, 'client', 'public', 'hexgl', folder, 'skybox', 'deepspace')
        os.makedirs(out_dir, exist_ok=True)
        for face in FACES:
            dirs = face_dirs(face, size)
            face_img = sample_equirect(eq, dirs)
            arr = (np.clip(face_img, 0, 1) * 255).astype(np.uint8)
            Image.fromarray(arr, 'RGB').save(os.path.join(out_dir, face + '.jpg'), quality=q, subsampling=1)
        print('wrote', out_dir, size)


if __name__ == '__main__':
    main()
