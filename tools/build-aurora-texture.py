#!/usr/bin/env python3
"""HexRush v4 — frost-forged guideway diffuse texture.

Derives two new diffuse maps from the untouched upstream Cityscape textures
(original files stay in place for provenance / easy fallback):

  textures.full/tracks/cityscape/aurora-diffuse.png   (high quality, 1024²)
  textures/tracks/cityscape/aurora-diffuse.png        (low quality source, 512²)

The upstream plates are dark charcoal steel with rusty bronze inlays. We keep
every original etched line, vent and wear mark (luminance is untouched in
layout) and remap the tonal ramp to blue-black titanium, ice-blue brushed
hues and a restrained champagne accent on the genuinely warm inlay pixels.
Deterministic; requires Pillow + numpy.
"""
from pathlib import Path
import os
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "client" / "public" / "hexgl"

# Tonal gradient maps (display sRGB).
COOL = [
    (0.00, (2, 7, 15)), (0.14, (5, 17, 30)), (0.30, (10, 36, 58)),
    (0.47, (24, 74, 104)), (0.64, (55, 129, 164)), (0.80, (125, 198, 224)),
    (0.92, (197, 235, 248)), (1.00, (242, 252, 255)),
]
WARM = [
    (0.00, (5, 9, 16)), (0.14, (14, 20, 29)), (0.30, (29, 33, 40)),
    (0.47, (62, 58, 59)), (0.64, (119, 104, 88)), (0.80, (189, 164, 124)),
    (0.92, (236, 213, 160)), (1.00, (255, 242, 205)),
]


def gradient(t, stops):
    xs = np.array([p[0] for p in stops])
    cols = np.array([p[1] for p in stops], dtype=np.float64) / 255.0
    out = np.zeros(t.shape + (3,), dtype=np.float64)
    for c in range(3):
        out[..., c] = np.interp(t, xs, cols[:, c])
    return out


def recolor(src, dst):
    a = np.asarray(Image.open(src).convert("RGB"), dtype=np.float64) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    lo, hi = np.percentile(luma, 1), np.percentile(luma, 99.4)
    t = np.clip((luma - lo) / (hi - lo), 0, 1)
    # Slight shadow lift reveals etched mechanical detail without crushing blacks.
    t = np.power(t, 0.88)
    cold = gradient(t, COOL)
    champagne = gradient(t, WARM)
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    chroma = (mx - mn) / (mx + 1e-4)
    # Warm-inlay mask from original R>B chroma, so only bronze/gold pixels
    # receive the champagne gradient; charcoal plates stay cold steel.
    warm_hue = np.clip((r - b) / (r + b + 1e-4) * 3.0, 0, 1)
    warm_mask = np.clip(warm_hue * (0.25 + chroma * 1.5), 0, 1)
    blend = (warm_mask * 0.78)[..., None]
    out = np.clip(cold * (1 - blend) + champagne * blend, 0, 1)
    dst.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((out * 255 + 0.5).astype(np.uint8), "RGB").save(dst, optimize=True)
    print(f"{dst.relative_to(ROOT)}  {dst.stat().st_size / 1024:.1f} KiB  (from {src.relative_to(ROOT)})")


if __name__ == "__main__":
    recolor(PUBLIC / "textures.full/tracks/cityscape/diffuse.jpg",
            PUBLIC / "textures.full/tracks/cityscape/aurora-diffuse.png")
    recolor(PUBLIC / "textures/tracks/cityscape/diffuse.jpg",
            PUBLIC / "textures/tracks/cityscape/aurora-diffuse.png")
