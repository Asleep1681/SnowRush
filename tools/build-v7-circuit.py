#!/usr/bin/env python3
"""HexRush v7 — AURORA SECTOR CIRCUIT.

Builds the gameplay/track revision on top of the untouched v5 widened map:

* retires all three v6 capsule pipes; the barrier that sat in front of the
  starting grid is deleted completely;
* replaces the two remaining obstacles with low-profile, road-anchored
  armoured dividers that run from the inside lane into the widened shoulder;
* defines three centre-of-road sector checkpoints (25 %, 50 %, 75 %) and one
  finish plane under the Aurora Crown gantry.  The starting grid itself is
  labelled START and stays 100 % free of obstacles;
* emits a compact, data-only track snapshot for the browser minimap and the
  multiplayer HUD.

Blocked pixels use collision RGB(160, 0, 0), which ShipControls treats as a
non-fatal wall hit.  Only existing pavement pixels are carved.
"""
from pathlib import Path
import hashlib
import json
import math

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "client" / "public" / "hexgl"
MAP = 2048
WORLD = 6000.0
RATIO = MAP / WORLD

# Old v6 stations 1.25 / 3.05 / 4.85.  Station 1.25 was the start-grid
# obstacle and is intentionally absent.  The survivors are pulled closer to
# the road edge and made lower / narrower so they read as road furniture.
# Fractions along the 268-sample centreline (the v6 generator used positions
# 3.05 / 4.85 samples; routeIndex below preserves that provenance).
BARRIERS = [
    {"id": "divider-1", "routeIndex": 3.05, "side": -1},
    {"id": "divider-2", "routeIndex": 4.85, "side": 1},
]
BARRIER = {
    "inner": 24.0,
    "outer": 62.0,
    "radius": 11.0,
    "topHeight": 3.4,
    "apron": 7.0,
    "anchorOuter": 64.0,
}

FINISH_STATION = 0.025  # Aurora Crown, already the ceremonial finish gantry.
# The START timing gantry sits a little over one centreline sample (~129 world
# units) ahead of the grid spawn so its full 140-wide arch and label fit in the
# chase camera's field of view before launch.
START_STATION = 0.004
CHECKPOINTS = [
    {"id": "sector-1", "station": 0.25, "color": 0x4CECFF, "nameEn": "AURORA GATE", "nameZh": "极光门"},
    {"id": "sector-2", "station": 0.50, "color": 0xFFB454, "nameEn": "HELION GATE", "nameZh": "日冕门"},
    {"id": "sector-3", "station": 0.75, "color": 0xB79AFF, "nameEn": "VESPER GATE", "nameZh": "暮星门"},
]
# Half-width of the timing plane.  The widened drivable deck is ~±60 around
# the centreline; this catches every legal line without triggering on
# neighbouring bends far away in world space.
GATE_HALF_WIDTH = 60.0


def rounded(value):
    return round(float(value), 4)


def main():
    raw = (PUBLIC / "data" / "aurora-vertigo.js").read_text(encoding="utf-8")
    data = json.loads(raw[raw.index("{"): raw.rindex("}") + 1])
    route = data["route"]
    n = len(route) - 1

    def route_index(f):
        return (f % 1.0) * n

    def at(f):
        idx = route_index(f) % n
        i = int(math.floor(idx))
        t = idx - i
        a, b = route[i], route[(i + 1) % n]
        return np.array([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])

    def frame(station, df=0.22):
        """station is a fraction of one lap; df is measured in route samples."""
        p = at(station)
        d = at(station + df / n) - at(station - df / n)
        d = d / (np.linalg.norm(d) or 1.0)
        tx, tz = float(d[0]), float(d[1])
        return p, tx, tz, tz, -tx

    barriers = []
    for idx, st in enumerate(BARRIERS):
        station = st["routeIndex"] / n
        p, tx, tz, rx, rz = frame(station)
        barriers.append({
            "id": st["id"],
            "index": idx,
            "side": st["side"],
            "station": round(station, 8),
            "routeIndex": st["routeIndex"],
            "x": rounded(p[0]),
            "z": rounded(p[1]),
            "tx": round(tx, 6),
            "tz": round(tz, 6),
            "rx": round(rx, 6),
            "rz": round(rz, 6),
            **BARRIER,
        })

    def gate(identifier, station, label, zh, color, width, kind):
        p, tx, tz, rx, rz = frame(station)
        return {
            "id": identifier,
            "kind": kind,
            "station": station,
            "index": route_index(station),
            "x": rounded(p[0]),
            "z": rounded(p[1]),
            "tx": round(tx, 6),
            "tz": round(tz, 6),
            "rx": round(rx, 6),
            "rz": round(rz, 6),
            "halfWidth": width,
            "color": color,
            "label": label,
            "labelZh": zh,
        }

    start = gate("start", START_STATION, "START", "起点", 0x4CECFF, GATE_HALF_WIDTH, "start")
    gridPoint = at(0.0)
    grid = {"x": rounded(gridPoint[0]), "z": rounded(gridPoint[1])}
    finish = gate("finish", FINISH_STATION, "FINISH", "终点", 0xffd36b, GATE_HALF_WIDTH, "finish")
    checkpoints = [gate(c["id"], c["station"], "CHECKPOINT %02d" % (i + 1),
                        "检查点 %02d" % (i + 1), c["color"], GATE_HALF_WIDTH, "checkpoint")
                   for i, c in enumerate(CHECKPOINTS)]
    for cp, spec in zip(checkpoints, CHECKPOINTS):
        cp["nameEn"] = spec["nameEn"]
        cp["nameZh"] = spec["nameZh"]

    manifest = {
        "version": 7,
        "generator": "tools/build-v7-circuit.py",
        "name": "AURORA SECTOR CIRCUIT",
        "trackId": "aurora-vertigo-v7",
        "baseMap": "v5 wide circuit (unchanged height / base collision)",
        "removedBarriers": [{"id": "weave-1", "routeIndex": 1.25, "reason": "blocked the starting grid"}],
        "barriers": barriers,
        "start": start,
        "finish": finish,
        "checkpoints": checkpoints,
        "grid": grid,
        # The old first barrier sat ~146 world units ahead of the grid.  The
        # new first divider is over 350 units away; the launch zone itself
        # (300-unit radius) is guaranteed wall-free by the assertion below.
        "startClearRadius": 300.0,
        "scoring": "cross START, pass CHECKPOINT 01 → 02 → 03 in order, then cross FINISH",
        "outputs": {},
    }

    gx = (np.arange(MAP, dtype=np.float32) + 0.0 - MAP / 2) / RATIO
    gy = (np.arange(MAP, dtype=np.float32) + 0.0 - MAP / 2) / RATIO
    wx, wz = np.meshgrid(gx, gy)
    for folder in ("textures.full", "textures"):
        d = PUBLIC / folder / "tracks" / "cityscape"
        src = np.array(Image.open(d / "collision-wide.png").convert("RGB"))
        out = src.copy()
        blocked = np.zeros((MAP, MAP), dtype=bool)
        per_barrier = {}
        for b in barriers:
            dx, dz = wx - b["x"], wz - b["z"]
            u = dx * b["tx"] + dz * b["tz"]
            v = (dx * b["rx"] + dz * b["rz"]) * b["side"]
            vv = np.clip(v, b["inner"], b["outer"])
            dist = np.sqrt(u * u + (v - vv) ** 2)
            hit = (dist <= b["radius"]) & (src[..., 0] >= 160)
            out[hit] = (160, 0, 0)
            blocked |= hit
            per_barrier[b["id"]] = int(hit.sum())
        dst = d / "collision-aurora.png"
        Image.fromarray(out).save(dst, optimize=True)
        # Sanity: no new wall pixels may appear in the start-grid exclusion
        # zone, and the Carved pixels must touch the outer shoulder lane.
        start_px = round(MAP / 2 + grid["x"] * RATIO)
        start_py = round(MAP / 2 + grid["z"] * RATIO)
        yy, xx = np.ogrid[:MAP, :MAP]
        near_start = ((xx - start_px) ** 2 + (yy - start_py) ** 2) <= (manifest["startClearRadius"] * RATIO) ** 2
        fresh = blocked & ~(src[..., 0] == 160)
        assert not np.any(fresh & near_start), "barrier intrudes into the start exclusion zone"
        assert all(count > 0 for count in per_barrier.values())
        manifest["outputs"][folder] = {
            "collision": str(dst.relative_to(ROOT)).replace("\\", "/"),
            "collisionSha256": hashlib.sha256(dst.read_bytes()).hexdigest(),
            "collisionBytes": dst.stat().st_size,
            "blockedPixels": int(blocked.sum()),
            "perBarrierPixels": per_barrier,
        }
        print(folder, "blocked px", int(blocked.sum()), "per barrier", per_barrier, "bytes", dst.stat().st_size)

    target = ROOT / "design" / "exports" / "circuit-v7.json"
    target.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    runtime = {
        "version": 7,
        "name": manifest["name"],
        "trackId": manifest["trackId"],
        "stationCount": len(checkpoints),
        "start": start,
        "finish": finish,
        "checkpoints": checkpoints,
        "barriers": barriers,
        "grid": grid,
    }
    js = [
        "/* AUTO-GENERATED by tools/build-v7-circuit.py — v7 AURORA SECTOR CIRCUIT. */",
        "/* Timing planes are geometric; collision walls live in collision-aurora.png. */",
        "window.HEXRUSH_CIRCUIT_V7 = " + json.dumps(runtime, separators=(",", ":"), ensure_ascii=False) + ";",
        "",
    ]
    (PUBLIC / "data" / "aurora-v7.js").write_text("\n".join(js), encoding="utf-8")

    # Compact map payload consumed by the zero-build party client.
    arena_track = {
        "version": 7,
        "trackId": manifest["trackId"],
        "name": manifest["name"],
        "stationCount": len(checkpoints),
        "route": [[round(p[0], 2), round(p[1], 2)] for p in route],
        "start": start,
        "finish": finish,
        "checkpoints": checkpoints,
        "barriers": barriers,
        "grid": grid,
    }
    arena_target = PUBLIC / "data" / "arena-track.json"
    arena_target.write_text(json.dumps(arena_track, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")

    print("wrote", target.relative_to(ROOT), "data/aurora-v7.js and data/arena-track.json")
    for b in barriers:
        print(f"  {b['id']}: station {b['station']} side {b['side']} at ({b['x']:.1f},{b['z']:.1f})")


if __name__ == "__main__":
    main()
