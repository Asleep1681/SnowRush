#!/usr/bin/env python3
"""HexRush v5 — widened Aurora Vertigo drivable circuit (offline maps).

Reads the untouched upstream Cityscape maps and writes:
  textures[.full]/tracks/cityscape/collision-wide.png   (2048² RGB)
  textures[.full]/tracks/cityscape/height-wide.png      (2048² 24-bit RGB height)

The collision map's R=255 pixels are the drivable roadway. We grow that mask
by a Euclidean radius of WIDEN_RADIUS world units (rounded caps), then give
each new pixel a valid height copied from the nearest original drivable pixel
so ShipControls.heightCheck follows the same deck smoothly on the shoulders.
Original files are never modified. Deterministic; requires numpy + Pillow +
scipy (only at build time, the browser just loads the PNGs).
"""
from pathlib import Path
import hashlib
import json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "client" / "public" / "hexgl"
MAP_SIZE = 2048
WORLD_SIZE = 6000.0
WIDEN_RADIUS = 24.0  # world units added on every side
RATIO = MAP_SIZE / WORLD_SIZE


def srgb_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    outputs = {}
    for folder in ("textures.full", "textures"):
        src_dir = PUBLIC / folder / "tracks" / "cityscape"
        collision = np.array(Image.open(src_dir / "collision.png").convert("RGB"))
        height = np.array(Image.open(src_dir / "height.png").convert("RGB"))
        assert collision.shape == (MAP_SIZE, MAP_SIZE, 3)
        assert height.shape == (MAP_SIZE, MAP_SIZE, 3)

        road = collision[..., 0] == 255
        decoded = height[..., 0].astype(np.int64) + height[..., 1].astype(np.int64) * 255 + height[..., 2].astype(np.int64) * 65025
        valid = road & (decoded < 16777)
        print(f"{folder}: drivable px={int(road.sum())}, valid-height px={int(valid.sum())}, overlap-missing={int((road & ~valid).sum())}")

        # Distance from every pixel to the original drivable set.
        dist = ndi.distance_transform_edt(~road)
        radius_px = WIDEN_RADIUS * RATIO
        grown = dist <= radius_px
        added = grown & ~road
        # Extend height from the nearest original valid roadway pixel.
        _dists, (iy, ix) = ndi.distance_transform_edt(~valid, return_indices=True)
        new_height = height.copy()
        new_height[added] = height[iy[added], ix[added]]
        new_collision = collision.copy()
        new_collision[added] = (255, 255, 255)

        c_out = src_dir / "collision-wide.png"
        h_out = src_dir / "height-wide.png"
        Image.fromarray(new_collision).save(c_out, optimize=True)
        Image.fromarray(new_height).save(h_out, optimize=True)
        outputs[folder] = {
            "collision": str(c_out.relative_to(ROOT)).replace("\\", "/"),
            "collisionSha256": srgb_hash(c_out),
            "collisionBytes": c_out.stat().st_size,
            "height": str(h_out.relative_to(ROOT)).replace("\\", "/"),
            "heightSha256": srgb_hash(h_out),
            "heightBytes": h_out.stat().st_size,
            "addedPixels": int(added.sum()),
            "totalDrivablePixels": int(grown.sum()),
        }
        print(f"  added {int(added.sum())} drivable px (radius {WIDEN_RADIUS} world = {radius_px:.3f} px), "
              f"new width ~= {80 + 2 * WIDEN_RADIUS} world; sizes {c_out.stat().st_size} / {h_out.stat().st_size} bytes")

    manifest = {
        "version": 5,
        "generator": "tools/build-wide-circuit.py",
        "source": ["textures.full/tracks/cityscape/{collision,height}.png", "textures/tracks/cityscape/{collision,height}.png"],
        "mapSize": MAP_SIZE,
        "worldSize": WORLD_SIZE,
        "widenRadiusWorld": WIDEN_RADIUS,
        "widenRadiusPx": round(WIDEN_RADIUS * RATIO, 6),
        "nominalWidthWorld": 80 + 2 * WIDEN_RADIUS,
        "note": "Offline-derived maps; originals untouched. New pixels: collision RGB(255,255,255); height copied from nearest original drivable pixel.",
        "outputs": outputs,
    }
    target = ROOT / "design" / "exports" / "wide-circuit.json"
    target.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print("wrote", target.relative_to(ROOT))


if __name__ == "__main__":
    main()
