/*
 * HexRush v5/v7.1 · WIDE RUNWAY — frost-alloy shoulders with an integrated edge.
 *
 * The v5 collision/height maps grow the drivable deck by 24 world units on
 * both sides. This module renders that extra width along the live centreline:
 *   · densified closed Catmull-Rom route (smooth at speed)
 *   · two dark-steel shoulder ribbons textured procedurally in the same cold
 *     navy palette as the original v4 frost-forged Cityscape centre deck
 *   · the outer boundary line is painted into the road ribbon as a bevelled
 *     gutter, followed by a low armour skirt — there is no separate floating
 *     neon guard rail or detached inner seam mesh any more.
 * The boundary therefore reads as the embedded edge of one continuous road.
 */
(function () {
  var bkcore = window.bkcore = window.bkcore || {};
  var hexgl = bkcore.hexgl = bkcore.hexgl || {};
  var ns = hexgl.hexrushRunway = {};
  var TAU = Math.PI * 2;

  ns.SETTINGS = {
    innerOffset: 30.0,   // overlaps the original top deck (~40 half-width) by ~10
    // v7.2: the drivable deck is NOT a constant half-width. It follows the
    // dilated v5 collision map and reaches 54..72 world units either side of
    // the centreline. The outer kerb is therefore measured per sample from
    // the live height map (pavement == height-valid pixels) instead of being
    // frozen at 62.5, which used to leave a band of invisible "road" outside
    // the painted kerb and a skirt floating in mid-air.
    outerOffset: 62.5,   // legacy nominal value (kept for docs / fallbacks)
    minOuterOffset: 47.0, maxOuterOffset: 88.0,
    edgeStep: 0.75,      // lateral scan step (world units)
    edgeGap: 3.0,        // wider than one quantised pixel (2.93 u) → real edge
    kerbInset: 0.8,      // keep the painted kerb just inside the physical edge
    kerbOverhang: 0.0,   // the kerb never overhangs the physical edge (max outside = 0)
    kerbInsetMax: 1.25,   // smoothing may tuck the kerb in by at most this much
    edgeSmooth: 3,       // moving-average radius in densified samples
    lift: 0.96,
    subdivisions: 4,
    repeatV: 210,
    boundaryMode: 'embedded-kerb'
  };

  function decodeHeight(data, i) { return data[i] + data[i + 1] * 255 + data[i + 2] * 65025; }
  function sampleDeck(heightData, maps, x, z) {
    var px = Math.round(maps.width / 2 + x * maps.ratio);
    var py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return null;
    var v = decodeHeight(heightData, (py * maps.width + px) * 4);
    return v < 16777 ? v / 10 - 1 : null;
  }
  function catmull(p0, p1, p2, p3, t) {
    var t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  // Largest lateral offset (measured from the centreline towards `side`) whose
  // whole segment stays on the pavement. "Pavement" is exactly where the live
  // height map holds a valid sample: ShipControls reads that same map both for
  // the ground height and (via the shared v5 collision map) for wall hits, so
  // the measured edge is the real physical edge of the road.
  function reachAt(heightData, maps, p, side, cfg) {
    var dx = p.tz * side, dz = -p.tx * side;
    var last = cfg.innerOffset, o = cfg.innerOffset + cfg.edgeStep;
    while (o <= cfg.maxOuterOffset) {
      var h = sampleDeck(heightData, maps, p.x + dx * o, p.z + dz * o);
      if (h !== null) last = o;
      else if (o - last > cfg.edgeGap) break;
      o += cfg.edgeStep;
    }
    return Math.min(cfg.maxOuterOffset, Math.max(cfg.innerOffset + 1, last - cfg.kerbInset));
  }

  // Circular moving average that removes the single-pixel stair-stepping of
  // the collision map, then clamps the result around the raw measured edge:
  // the kerb may overhang the physical edge by at most kerbOverhang (half a
  // pixel, unreachable by the ship) and may tuck in by at most kerbInsetMax,
  // so the lane is always fully covered and never shows invisible off-road.
  function smoothReach(pts, key, cfg) {
    var n = pts.length, raw = new Array(n), out = new Array(n), i, k, w = cfg.edgeSmooth;
    for (i = 0; i < n; i++) raw[i] = pts[i][key];
    for (i = 0; i < n; i++) {
      var sum = 0, cnt = 0;
      for (k = -w; k <= w; k++) { sum += raw[(i + k + n) % n]; cnt++; }
      out[i] = Math.min(raw[i] + cfg.kerbOverhang, Math.max(raw[i] - cfg.kerbInsetMax, sum / cnt));
    }
    for (i = 0; i < n; i++) pts[i][key] = out[i];
  }

  function densify(route, heightData, maps, cfg) {
    var N = route.length - 1; // last sample duplicates the first
    var pts = [], i, k;
    for (i = 0; i < N; i++) {
      var p0 = route[(i - 1 + N) % N], p1 = route[i], p2 = route[(i + 1) % N], p3 = route[(i + 2) % N];
      for (k = 0; k < cfg.subdivisions; k++) {
        var t = k / cfg.subdivisions;
        pts.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), z: catmull(p0[1], p1[1], p2[1], p3[1], t) });
      }
    }
    var n = pts.length;
    for (i = 0; i < n; i++) {
      var a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
      var tx = b.x - a.x, tz = b.z - a.z, l = Math.sqrt(tx * tx + tz * tz) || 1;
      pts[i].tx = tx / l; pts[i].tz = tz / l;
      var cy = sampleDeck(heightData, maps, pts[i].x, pts[i].z);
      pts[i].cy = cy === null ? 0 : cy;
    }
    for (i = 0; i < n; i++) {
      pts[i].outL = reachAt(heightData, maps, pts[i], -1, cfg);
      pts[i].outR = reachAt(heightData, maps, pts[i], 1, cfg);
    }
    smoothReach(pts, 'outL', cfg);
    smoothReach(pts, 'outR', cfg);
    return pts;
  }

  function outerEdge(p, side, cfg, heightData, maps) {
    var rx = p.tz * side, rz = -p.tx * side;
    var off = side < 0 ? p.outL : p.outR;
    var x = p.x + rx * off, z = p.z + rz * off;
    var y = sampleDeck(heightData, maps, x, z);
    return { x: x, z: z, y: y === null ? p.cy : y, off: off };
  }

  function shoulderTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 1024;
    var g = c.getContext('2d');
    // Cold brushed alloy across one widened lane (inner x=0 → outer x=256).
    var grad = g.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0.0, '#061523');
    grad.addColorStop(0.12, '#0a2236');
    grad.addColorStop(0.36, '#12415f');
    grad.addColorStop(0.50, '#175172');
    grad.addColorStop(0.64, '#12415f');
    grad.addColorStop(0.88, '#0a2236');
    grad.addColorStop(1.0, '#061523');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 1024);
    var seed = 90817;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    // Long brushed-metal fibres (toroidal in V so repeats stay seamless).
    for (var i = 0; i < 360; i++) {
      var x = 10 + rnd() * 236, y = rnd() * 1024, len = 35 + rnd() * 240;
      g.strokeStyle = i % 3 === 0 ? 'rgba(188,233,255,' + (0.035 + rnd() * 0.10) + ')' : 'rgba(2,12,24,' + (0.06 + rnd() * 0.18) + ')';
      g.lineWidth = 0.55 + rnd() * 1.25;
      for (var wrap = -1024; wrap <= 1024; wrap += 1024) {
        if (y + wrap + len < 0 || y + wrap > 1024) continue;
        g.beginPath(); g.moveTo(x, y + wrap); g.lineTo(x + (rnd() - 0.5) * 1.5, y + wrap + len); g.stroke();
      }
    }
    // Expandable alloy plates: subtle chevron seams repeat every 128 px.
    g.lineJoin = 'bevel';
    for (var sy = -64; sy < 1024; sy += 128) {
      g.strokeStyle = 'rgba(152,219,255,0.24)'; g.lineWidth = 2.0;
      g.beginPath(); g.moveTo(8, sy + 92); g.lineTo(128, sy + 24); g.lineTo(248, sy + 92); g.stroke();
      g.strokeStyle = 'rgba(2,11,22,0.55)'; g.lineWidth = 3.0;
      g.beginPath(); g.moveTo(8, sy + 98); g.lineTo(128, sy + 30); g.lineTo(248, sy + 98); g.stroke();
    }
    // Fine cross seams & integrated conduits.
    g.strokeStyle = 'rgba(169,225,255,0.12)'; g.lineWidth = 1;
    for (var cx = 32; cx < 256; cx += 32) { g.beginPath(); g.moveTo(cx + 0.5, 0); g.lineTo(cx + 0.5, 1024); g.stroke(); }
    g.fillStyle = 'rgba(5,18,32,0.55)'; g.fillRect(42, 0, 3, 1024); g.fillRect(211, 0, 3, 1024);
    g.fillStyle = 'rgba(107,207,255,0.18)'; g.fillRect(46, 0, 1.5, 1024); g.fillRect(214, 0, 1.5, 1024);
    // Dashed luminous lane divider.
    g.fillStyle = '#8ee8ff'; g.globalAlpha = 0.85;
    for (var dy = 0; dy < 1024; dy += 128) { g.fillRect(126.5, dy + 16, 3, 58); }
    g.globalAlpha = 0.21; g.fillStyle = '#70e7ff'; g.fillRect(122, 0, 12, 1024);
    g.globalAlpha = 1;
    // Inner light strip is painted flush into the same brushed-alloy surface
    // (it also overlaps the original deck, so no second mesh seam is visible).
    g.fillStyle = 'rgba(160,225,244,0.46)'; g.fillRect(5, 0, 1.8, 1024);
    g.fillStyle = 'rgba(87,228,255,0.23)'; g.fillRect(7.5, 0, 4, 1024);
    // Outer boundary: a painted gutter with a soft icy highlight, physically
    // part of this ribbon rather than a separate glowing rail floating above it.
    g.fillStyle = '#082034'; g.fillRect(233, 0, 23, 1024);
    g.fillStyle = '#124b68'; g.fillRect(239, 0, 15, 1024);
    g.fillStyle = 'rgba(174,238,252,0.72)'; g.fillRect(244.5, 0, 2.4, 1024);
    g.fillStyle = 'rgba(47,181,221,0.26)'; g.fillRect(239.5, 0, 12.5, 1024);
    g.fillStyle = 'rgba(4,17,30,0.7)'; g.fillRect(251.5, 0, 4.5, 1024);
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipMapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    return tex;
  }

  function buildSide(pts, side, cfg, tex) {
    var n = pts.length, i, geo = new THREE.Geometry();
    geo.faceVertexUvs = [[]];
    for (i = 0; i < n; i++) {
      var p = pts[i], rx = p.tz * side, rz = -p.tx * side;
      var ix = p.x + rx * cfg.innerOffset, iz = p.z + rz * cfg.innerOffset;
      var iy = sampleDeck(pts._heightData, pts._maps, ix, iz);
      if (iy === null) iy = p.cy;
      // Outer edge follows the measured pavement; its height is sampled at
      // that exact vertex so the ribbon never floats above or sinks into it.
      var e = outerEdge(p, side, cfg, pts._heightData, pts._maps);
      var ox = e.x, oy = e.y, oz = e.z;
      // Soft visual lap: lift both seams just above the original textured mesh.
      geo.vertices.push(new THREE.Vector3(ix, iy + cfg.lift, iz));
      geo.vertices.push(new THREE.Vector3(ox, oy + cfg.lift, oz));
    }
    for (i = 0; i < n; i++) {
      var j = (i + 1) % n;
      var a = i * 2, b = a + 1, c = j * 2, d = c + 1;
      // Closed loop: when j wraps to 0, V wraps from repeatV to 0 on the
      // duplicated seam. Shared vertices are kept; texture wrap handles the join.
      var v0 = (i / n) * cfg.repeatV, v1 = ((i + 1) / n) * cfg.repeatV;
      geo.faces.push(new THREE.Face3(a, b, d)); geo.faces.push(new THREE.Face3(a, d, c));
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v0), new THREE.UV(1, v1)]);
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v1), new THREE.UV(0, v1)]);
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, side: THREE.DoubleSide, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doublesided = true; mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = 'wide-runway-' + (side < 0 ? 'left' : 'right');
    return mesh;
  }

  // v7.2: the armour skirt hangs from the SAME outer edge vertices (and the
  // same sampled edge height) as the shoulder ribbon. Previously it used the
  // centreline height p.cy and a fixed 63.1 offset, so on banked or widened
  // sections its top edge poked through the ribbon or dropped below it,
  // leaving an open seam under the kerb.
  function skirt(pts, cfg) {
    var n = pts.length, i, geo = new THREE.Geometry();
    for (i = 0; i < n; i++) {
      var p = pts[i];
      for (var side = -1; side <= 1; side += 2) {
        var e = outerEdge(p, side, cfg, pts._heightData, pts._maps);
        var kx = p.tz * side * 0.04, kz = -p.tx * side * 0.04;
        var x = e.x + kx, z = e.z + kz;
        geo.vertices.push(new THREE.Vector3(x, e.y + cfg.lift - 0.02, z));
        geo.vertices.push(new THREE.Vector3(x, e.y - 6.2, z));
      }
    }
    for (i = 0; i < n; i++) {
      var j = (i + 1) % n, a = i * 4, b = j * 4;
      geo.faces.push(new THREE.Face3(a, a + 1, b + 1)); geo.faces.push(new THREE.Face3(a, b + 1, b));
      geo.faces.push(new THREE.Face3(a + 2, b + 3, a + 3)); geo.faces.push(new THREE.Face3(a + 2, b + 2, b + 3));
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ color: 0x081a2b, side: THREE.DoubleSide });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = 'wide-runway-skirt';
    return mesh;
  }

  /** env: { scene, DATA, heightData, maps } → visuals added to the existing scene. */
  ns.build = function (env) {
    var cfg = ns.SETTINGS;
    var pts = densify(env.DATA.route, env.heightData, env.maps, cfg);
    pts._heightData = env.heightData; pts._maps = env.maps;
    var group = new THREE.Object3D(); group.name = 'hexrush:wide-runway';
    var tex = shoulderTexture();
    group.add(buildSide(pts, -1, cfg, tex));
    group.add(buildSide(pts, 1, cfg, tex));
    // v7.1: the gutter line, ice highlight and inner seam are painted into the
    // shoulder ribbons above. Only the low armour skirt remains below the
    // asphalt edge, meeting the deck flush instead of hovering as a neon rail.
    group.add(skirt(pts, cfg));
    env.scene.add(group);
    return { group: group, settings: cfg, samples: pts.length, shoulders: 2, boundary: cfg.boundaryMode };
  };
})();
