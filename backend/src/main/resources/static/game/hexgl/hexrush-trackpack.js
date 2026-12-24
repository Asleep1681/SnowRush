/*
 * HexRush v8 · FIVE FUTURE CIRCUITS — runtime track pack.
 *
 * Loaded after the legacy aurora data scripts and BEFORE jumps/runway/
 * roadworks/sectors/arena. It selects one of five offline-baked packs
 * (window.HEXRUSH_TRACK_PACKS["aurora"|"magma"|"neon"|"cryo"|"solar"]) from
 * the `?track=` query, converts it into the legacy runtime data globals, and
 * renders the pack-specific road, sky backdrop, direction arrows and energy
 * jump barriers on top of the vendored HexGL renderer.
 *
 * Collision / height physics maps are baked by tools/build-tracks.py; this
 * module never changes physics at runtime for prebaked tracks.
 */
(function (root) {
  'use strict';
  var bk = root.bkcore = root.bkcore || {};
  var hexgl = bk.hexgl = bk.hexgl || {};
  var ns = hexgl.hexrushTrackPack = {};
  var PACKS = root.HEXRUSH_TRACK_PACKS || {};
  var ORDER = ['aurora', 'magma', 'neon', 'cryo', 'solar'];
  var TAU = Math.PI * 2;
  var RING_WIDTH = 9.0;

  function queryTrackId() {
    var search = '';
    try { search = String((root.location && root.location.search) || ''); } catch (e) { search = ''; }
    var m = /[?&]track=([a-z0-9_-]+)/i.exec(search);
    if (m && PACKS[m[1].toLowerCase()]) return m[1].toLowerCase();
    if (PACKS.aurora) return 'aurora';
    for (var i = 0; i < ORDER.length; i++) if (PACKS[ORDER[i]]) return ORDER[i];
    for (var k in PACKS) if (Object.prototype.hasOwnProperty.call(PACKS, k)) return k;
    return '';
  }

  var trackId = queryTrackId();
  var pack = PACKS[trackId] || null;
  ns.id = trackId;
  ns.pack = pack;
  ns.available = function () { return !!pack; };
  if (!pack) return;

  var theme = pack.theme;
  ns.theme = theme;
  root.HEXRUSH_TRACK_ID = trackId;
  root.HEXRUSH_ACTIVE_TRACK = pack;
  // Cityscape.load() reads these instead of the legacy Aurora maps.
  root.HEXRUSH_PHYSICS_URLS = { collision: pack.collisionUrl, height: pack.heightUrl };

  /* ------------------------------------------------------------------ *
   * Legacy runtime data adapters
   * ------------------------------------------------------------------ */

  var ROUTE3 = null; // pack.route with deck elevation appended: [x, z, y, halfWidth]
  function buildCircuitData(p) {
    var route = [], ry = p.routeY || [];
    for (var i = 0; i < p.route.length; i++) route.push([p.route[i][0], p.route[i][1], Number(ry[i]) || 0, p.halfWidth]);
    ROUTE3 = route;
    var features = [];
    for (i = 0; i < p.terrain.features.length; i++) {
      var f = p.terrain.features[i];
      features.push({ id: 'terrain-' + i, name: 'RIDGE ' + (i + 1), nameZh: '地形隆起', kind: 'ridge',
        x: f.x, z: f.z, amount: f.amount, rx: f.rx, rz: f.rz, color: theme.primary });
    }
    return {
      version: 8, name: p.name, subtitle: p.subtitle, source: 'track-packs',
      lapLength: p.lapLength, quality: 'pack', route: route, features: features,
      shortcuts: [], gates: [{ s: p.start.station, r: 96, color: theme.primary }]
    };
  }

  function buildV7Data(p) {
    return {
      version: 8, name: p.name, trackId: p.id, stationCount: p.checkpoints.length,
      start: p.start, finish: p.finish, checkpoints: p.checkpoints,
      // Legacy lane-island roadworks would misinterpret the new bulwark schema;
      // the v8 trackpack module renders these barriers itself.
      barriers: [], grid: p.grid
    };
  }

  function buildJumpData(p) {
    var cfg = p.jumps.config;
    return {
      version: 8, name: 'MAGLEAP', subtitle: p.name, trackId: p.id, prebaked: true,
      note: 'Pre-baked kicker ramps + energy bulwarks; no runtime repaint.',
      ramp: {
        length: 64, halfWidth: 17, rise: 12, landingInset: 28, lipScan: 55,
        minLaunchSpeed: cfg.minLaunchSpeed, cruiseSpeed: cfg.cruiseSpeed,
        minFlightFrames: cfg.minFlightFrames, maxFlightFrames: cfg.maxFlightFrames
      },
      jumps: p.jumps.ramps, ramps: p.jumps.ramps
    };
  }

  root.HEXRUSH_CIRCUIT = buildCircuitData(pack);
  root.HEXRUSH_CIRCUIT_V7 = buildV7Data(pack);
  root.HEXRUSH_JUMPS = buildJumpData(pack);

  /* ------------------------------------------------------------------ *
   * Colour + small helpers
   * ------------------------------------------------------------------ */

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hex(n) { return '#' + ('000000' + (Number(n) >>> 0).toString(16)).slice(-6); }
  function rgb(n) { return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }; }
  function shade(n, f) {
    var c = rgb(n);
    return 'rgb(' + clamp(Math.round(c.r * f), 0, 255) + ',' + clamp(Math.round(c.g * f), 0, 255) + ',' + clamp(Math.round(c.b * f), 0, 255) + ')';
  }
  function rgba(n, a) { var c = rgb(n); return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + a + ')'; }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b); return ((Math.round(lerp(x.r, y.r, t)) << 16) | (Math.round(lerp(x.g, y.g, t)) << 8) | Math.round(lerp(x.b, y.b, t))) >>> 0; }
  function seeded(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  ns.terrainHeight = function (x, z) {
    var t = pack.terrain, y = t.base;
    for (var i = 0; i < t.features.length; i++) {
      var f = t.features[i];
      var dx = (x - f.x) / f.rx, dz = (z - f.z) / f.rz;
      y += f.amount * Math.exp(-(dx * dx + dz * dz));
    }
    var h = Math.max(60, Math.round((y + 1) * 10)) / 10 - 1;
    // v8.2: carve a canyon/embankment under the elevated viaduct so the ground
    // never pokes through low deck sections and tall sections float on piers.
    var route = pack.route, ry = pack.routeY;
    if (route && ry) {
      var limit = pack.halfWidth + 205, lim2 = limit * limit;
      for (var k = 0; k < route.length - 1; k += 2) {
        var rx = x - route[k][0], rz = z - route[k][1], d2 = rx * rx + rz * rz;
        if (d2 < lim2) {
          var carve = ry[k] - 22 - 0.85 * Math.sqrt(d2);
          if (carve < h) h = carve;
        }
      }
    }
    return h < 5 ? 5 : h;
  };

  function decodeHeight(data, i) { return data[i] + data[i + 1] * 255 + data[i + 2] * 65025; }
  function deckAt(heightData, maps, x, z) {
    if (!heightData || !maps) return ns.terrainHeight(x, z);
    var px = Math.round(maps.width / 2 + x * maps.ratio);
    var py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return ns.terrainHeight(x, z);
    var v = decodeHeight(heightData, (py * maps.width + px) * 4);
    return v < 16777 ? v / 10 - 1 : ns.terrainHeight(x, z);
  }

  function canvasTexture(c, wrapS, wrapT) {
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = wrapS;
    tex.wrapT = wrapT;
    tex.minFilter = THREE.LinearMipMapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 16;
    return tex;
  }

  /* ------------------------------------------------------------------ *
   * Procedural road + shoulder textures
   * ------------------------------------------------------------------ */

  function roadTexture(p, th) {
    // Authored in a 512x1024 logical space and rasterised at 2x so the deck
    // stays crisp on large/hi-dpi windows where the road fills much of the view.
    var W = 512, H = 1024, SS = 2;
    var c = document.createElement('canvas'); c.width = W * SS; c.height = H * SS;
    var g = c.getContext('2d');
    g.scale(SS, SS);
    var base = g.createLinearGradient(0, 0, W, 0);
    base.addColorStop(0, hex(th.roadA));
    base.addColorStop(0.22, shade(th.roadB, 0.88));
    base.addColorStop(0.5, hex(th.roadB));
    base.addColorStop(0.78, shade(th.roadB, 0.88));
    base.addColorStop(1, hex(th.roadA));
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    var rnd = seeded(p.order * 7919 + 13);
    var i, x, y, wrap;
    var edge = rgb(th.edge), line = rgb(th.roadLine), prim = rgb(th.primary), sec = rgb(th.secondary);

    // Per-track deck pattern, tiled vertically with wrap copies for seamless V.
    g.save();
    if (th.pattern === 'hex') {
      g.strokeStyle = rgba(th.roadLine, 0.11); g.lineWidth = 1.4;
      var r = 34, dx = r * Math.sqrt(3), dy = r * 1.5;
      for (var row = -1; row < H / dy + 2; row++) {
        for (var col = -1; col < W / dx + 2; col++) {
          var cx = col * dx + (row % 2 ? dx / 2 : 0), cy = row * dy;
          g.beginPath();
          for (i = 0; i < 6; i++) {
            var a = Math.PI / 6 + i * Math.PI / 3;
            var px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
            if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
          }
          g.closePath(); g.stroke();
        }
      }
    } else if (th.pattern === 'lava') {
      for (i = 0; i < 26; i++) {
        var sx = 28 + rnd() * (W - 56), sy = rnd() * H, len = 50 + rnd() * 170;
        g.strokeStyle = i % 4 === 0 ? rgba(th.warn, 0.42) : rgba(th.secondary, 0.30);
        g.shadowColor = hex(th.accent); g.shadowBlur = 10; g.lineWidth = 1 + rnd() * 2.6;
        for (wrap = -H; wrap <= H; wrap += H) {
          g.beginPath(); g.moveTo(sx, sy + wrap);
          var lx = sx, ly = sy + wrap;
          for (var seg = 0; seg < 5; seg++) {
            lx = clamp(lx + (rnd() - 0.5) * 46, 6, W - 6); ly += len / 5;
            g.lineTo(lx, ly);
          }
          g.stroke();
        }
      }
      g.shadowBlur = 0;
      for (i = 0; i < 16; i++) {
        var bx = rnd() * W, by = rnd() * H;
        g.fillStyle = rgba(th.roadA, 0.35);
        for (wrap = -H; wrap <= H; wrap += H) { g.beginPath(); g.ellipse(bx, by + wrap, 22 + rnd() * 34, 12 + rnd() * 24, rnd() * 3, 0, TAU); g.fill(); }
      }
    } else if (th.pattern === 'circuit') {
      g.strokeStyle = rgba(th.primary, 0.16); g.lineWidth = 1.5;
      g.fillStyle = rgba(th.accent, 0.28);
      for (i = 0; i < 22; i++) {
        var tx = 40 + Math.floor(rnd() * 8) * 54, ty = Math.floor(rnd() * 16) * 64;
        var pts = [[tx, ty]];
        var dir = rnd() < 0.5 ? 1 : 0;
        for (var step = 0; step < 3; step++) {
          if ((step + dir) % 2 === 0) pts.push([clamp(pts[pts.length - 1][0] + (rnd() < 0.5 ? -1 : 1) * 54, 24, W - 24), pts[pts.length - 1][1]]);
          else pts.push([pts[pts.length - 1][0], pts[pts.length - 1][1] + 64]);
        }
        for (wrap = -H; wrap <= H; wrap += H) {
          g.beginPath(); g.moveTo(pts[0][0], pts[0][1] + wrap);
          for (step = 1; step < pts.length; step++) g.lineTo(pts[step][0], pts[step][1] + wrap);
          g.stroke();
          g.beginPath(); g.arc(pts[pts.length - 1][0], pts[pts.length - 1][1] + wrap, 4, 0, TAU); g.fill();
        }
      }
    } else if (th.pattern === 'crystal') {
      for (i = 0; i < 30; i++) {
        var fx = rnd() * W, fy = rnd() * H, fw = 40 + rnd() * 90, fh = 40 + rnd() * 110;
        var poly = [[fx, fy], [fx + fw, fy + fh * 0.2], [fx + fw * 0.6, fy + fh], [fx - fw * 0.2, fy + fh * 0.72]];
        for (wrap = -H; wrap <= H; wrap += H) {
          g.beginPath();
          g.moveTo(poly[0][0], poly[0][1] + wrap);
          for (var q = 1; q < poly.length; q++) g.lineTo(poly[q][0], poly[q][1] + wrap);
          g.closePath();
          g.fillStyle = rgba(i % 2 ? th.accent : th.primary, 0.035 + rnd() * 0.045); g.fill();
          g.strokeStyle = rgba(th.edge, 0.13); g.lineWidth = 1.2; g.stroke();
        }
      }
    } else if (th.pattern === 'solar') {
      g.strokeStyle = rgba(th.secondary, 0.20); g.lineWidth = 1.4;
      for (i = -W; i < H + W; i += 56) {
        g.beginPath(); g.moveTo(0, i); g.lineTo(W, i + W * 0.65); g.stroke();
        g.beginPath(); g.moveTo(0, i + W * 0.325); g.lineTo(W, i - W * 0.325); g.stroke();
      }
      g.strokeStyle = rgba(th.edge, 0.16); g.lineWidth = 2.2;
      for (i = 0; i < 4; i++) {
        g.beginPath(); g.arc(W / 2, H * 0.25 + i * H * 0.25, 120 + i * 28, 0.2, Math.PI - 0.2); g.stroke();
      }
    }
    g.restore();

    // Brushed surface scratches + energy pores.
    for (i = 0; i < 260; i++) {
      var gx = rnd() * W, gy = rnd() * H, glen = 10 + rnd() * 54;
      g.strokeStyle = i % 3 === 0 ? 'rgba(235,248,255,' + (0.025 + rnd() * 0.045) + ')' : 'rgba(0,0,0,' + (0.04 + rnd() * 0.09) + ')';
      g.lineWidth = 0.6 + rnd() * 0.9;
      g.beginPath(); g.moveTo(gx, gy); g.lineTo(gx + (rnd() - 0.5) * 2.4, gy + glen); g.stroke();
    }

    // Recessed lane channels + centre dashes + edge light strips.
    g.fillStyle = 'rgba(0,0,0,0.26)'; g.fillRect(W / 2 - 5, 0, 10, H);
    g.fillStyle = rgba(th.roadLine, 0.20); g.fillRect(W / 2 - 1.2, 0, 2.4, H);
    g.save();
    g.shadowColor = hex(th.roadLine); g.shadowBlur = 14; g.fillStyle = rgba(th.roadLine, 0.86);
    for (y = -40; y < H + 80; y += 128) g.fillRect(W / 2 - 4, y, 8, 72);
    g.restore();
    g.fillStyle = rgba(th.roadLine, 0.82); g.fillRect(26, 0, 4, H); g.fillRect(W - 30, 0, 4, H);
    g.fillStyle = rgba(th.roadLine, 0.24); g.fillRect(34, 0, 12, H); g.fillRect(W - 46, 0, 12, H);
    // Thin quarter-lane guide ticks.
    g.fillStyle = 'rgba(235,250,255,0.20)';
    for (y = 0; y < H; y += 64) { g.fillRect(W * 0.26 - 1.5, y + 18, 3, 26); g.fillRect(W * 0.74 - 1.5, y + 18, 3, 26); }
    // Edge light channels = physical deck edge.
    var el = g.createLinearGradient(0, 0, 22, 0);
    el.addColorStop(0, rgba(th.edge, 0.92)); el.addColorStop(0.45, rgba(th.primary, 0.32)); el.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = el; g.fillRect(0, 0, 22, H);
    var er = g.createLinearGradient(W, 0, W - 22, 0);
    er.addColorStop(0, rgba(th.edge, 0.92)); er.addColorStop(0.45, rgba(th.primary, 0.32)); er.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = er; g.fillRect(W - 22, 0, 22, H);
    // top/bottom vignette to add depth to the deck tile.
    var vg = g.createLinearGradient(0, 0, 0, H);
    vg.addColorStop(0, 'rgba(255,255,255,0.04)'); vg.addColorStop(0.5, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.08)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);

    return canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping);
  }

  function shoulderTexture(p, th) {
    var W = 128, H = 512, SS = 2;
    var c = document.createElement('canvas'); c.width = W * SS; c.height = H * SS;
    var g = c.getContext('2d');
    g.scale(SS, SS);
    var grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, shade(th.armor, 0.72));
    grad.addColorStop(0.18, shade(th.armor, 1.12));
    grad.addColorStop(0.52, shade(th.armor, 1.42));
    grad.addColorStop(0.84, shade(th.armor, 1.05));
    grad.addColorStop(1, shade(th.armor, 0.62));
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    var rnd = seeded(p.order * 3301 + 7);
    for (var i = 0; i < 170; i++) {
      var x = rnd() * W, y = rnd() * H, len = 18 + rnd() * 90;
      g.strokeStyle = i % 3 === 0 ? rgba(th.edge, 0.05 + rnd() * 0.07) : 'rgba(0,0,0,' + (0.07 + rnd() * 0.12) + ')';
      g.lineWidth = 0.6 + rnd() * 1.1;
      for (var wrap = -H; wrap <= H; wrap += H) { g.beginPath(); g.moveTo(x, y + wrap); g.lineTo(x + (rnd() - 0.5) * 1.5, y + wrap + len); g.stroke(); }
    }
    // Alloy plate seams with a forward chevron.
    g.lineJoin = 'bevel';
    for (var sy = -64; sy < H; sy += 128) {
      g.strokeStyle = rgba(th.edge, 0.22); g.lineWidth = 2;
      g.beginPath(); g.moveTo(10, sy + 84); g.lineTo(64, sy + 24); g.lineTo(118, sy + 84); g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(10, sy + 90); g.lineTo(64, sy + 30); g.lineTo(118, sy + 90); g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.32)'; g.fillRect(40, 0, 3, H); g.fillRect(88, 0, 3, H);
    g.fillStyle = rgba(th.primary, 0.72);
    for (var dy = -20; dy < H; dy += 96) g.fillRect(60, dy + 20, 7, 42);
    // Outer kerb + luminous boundary line.
    g.fillStyle = shade(th.armor, 0.58); g.fillRect(106, 0, 22, H);
    g.fillStyle = rgba(th.primary, 0.58); g.fillRect(112, 0, 10, H);
    g.fillStyle = rgba(th.edge, 0.92); g.fillRect(115, 0, 3, H);
    g.fillStyle = rgba(th.edge, 0.55); g.fillRect(2, 0, 2, H);
    return canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping);
  }

  /* ------------------------------------------------------------------ *
   * Direction arrow textures
   * ------------------------------------------------------------------ */

  function drawChevron(g, cx, tipY, halfW, depth, color, width) {
    // Points UP the canvas (tip above the arms).
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round';
    g.shadowColor = color; g.shadowBlur = 18;
    g.beginPath(); g.moveTo(cx - halfW, tipY + depth); g.lineTo(cx, tipY); g.lineTo(cx + halfW, tipY + depth); g.stroke();
    g.shadowBlur = 0;
  }

  function arrowTexture(kind, th) {
    var W = 256, H = 384;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    g.clearRect(0, 0, W, H);
    // r53 PlaneGeometry lies in XZ (normal +Y) and its UVs put canvas TOP at local -Z,
    // so with yaw = atan2(-tx,-tz) canvas top = heading, canvas right = driver's right.
    var main = kind === 'jump' ? hex(th.warn) : hex(th.edge || th.roadLine);
    var glow = kind === 'jump' ? hex(th.accent) : hex(th.primary);
    if (kind === 'straight') {
      drawChevron(g, W / 2, H * 0.70, 80, 58, rgba(th.primary, 0.55), 26);
      drawChevron(g, W / 2, H * 0.68, 72, 58, main, 18);
      drawChevron(g, W / 2, H * 0.46, 72, 58, rgba(th.primary, 0.80), 15);
      drawChevron(g, W / 2, H * 0.24, 72, 58, rgba(th.edge, 0.88), 12);
    } else if (kind === 'jump') {
      g.strokeStyle = rgba(th.warn, 0.9); g.lineWidth = 9; g.shadowColor = glow; g.shadowBlur = 20;
      g.strokeRect(22, 18, W - 44, H - 36);
      g.shadowBlur = 0;
      drawChevron(g, W / 2, H * 0.72, 90, 66, rgba(th.warn, 0.55), 32);
      drawChevron(g, W / 2, H * 0.70, 82, 64, main, 22);
      drawChevron(g, W / 2, H * 0.47, 82, 64, glow, 18);
      drawChevron(g, W / 2, H * 0.26, 82, 64, rgba(th.edge, 0.92), 14);
      g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 46px "Arial Black", Arial, sans-serif';
      g.shadowColor = glow; g.shadowBlur = 14;
      g.fillText('JUMP', W / 2, H - 46);
      g.shadowBlur = 0;
    } else {
      var sgn = kind === 'left' ? -1 : 1;
      var cx = W / 2;
      // Curved turning arrow: enters from the bottom centre, sweeps to the turn side.
      g.strokeStyle = rgba(th.primary, 0.55); g.lineWidth = 34; g.lineCap = 'round'; g.lineJoin = 'round';
      g.shadowColor = glow; g.shadowBlur = 18;
      g.beginPath(); g.moveTo(cx - sgn * 24, H * 0.88);
      g.quadraticCurveTo(cx - sgn * 24, H * 0.50, cx + sgn * 64, H * 0.46); g.stroke();
      g.shadowBlur = 0;
      g.strokeStyle = main; g.lineWidth = 22;
      g.beginPath(); g.moveTo(cx - sgn * 24, H * 0.88);
      g.quadraticCurveTo(cx - sgn * 24, H * 0.50, cx + sgn * 62, H * 0.46); g.stroke();
      // Arrow head pointing sideways.
      g.fillStyle = main; g.shadowColor = glow; g.shadowBlur = 16;
      var hx = cx + sgn * 74, hy = H * 0.46;
      g.beginPath();
      g.moveTo(hx + sgn * 40, hy); g.lineTo(hx - sgn * 8, hy - 46); g.lineTo(hx - sgn * 8, hy + 46); g.closePath(); g.fill();
      g.shadowBlur = 0;
      // Leading hint chevrons on the approach side.
      g.save();
      g.translate(cx - sgn * 2, H * 0.72); g.rotate(sgn * 0.42);
      drawChevron(g, 0, 20, 42, 30, rgba(th.edge, 0.86), 11);
      drawChevron(g, 0, 0, 42, 30, rgba(th.primary, 0.72), 9);
      g.restore();
      g.fillStyle = rgba(th.edge, 0.94); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 34px "Arial Black", Arial, sans-serif';
      g.fillText(kind === 'left' ? 'LEFT' : 'RIGHT', W / 2, 38);
    }
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipMapLinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  /* ------------------------------------------------------------------ *
   * Barrier (energy bulwark) texture
   * ------------------------------------------------------------------ */

  function barrierTexture(p, th) {
    var W = 1024, H = 256;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, shade(th.armor, 0.62)); bg.addColorStop(0.5, shade(th.armor, 1.15)); bg.addColorStop(1, shade(th.armor, 0.55));
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // Hazard diagonal stripes on the upper and lower bands.
    g.save();
    g.beginPath(); g.rect(0, 0, W, 52); g.rect(0, H - 52, W, 52); g.clip();
    for (var x = -120; x < W + 120; x += 72) {
      g.fillStyle = rgba(th.warn, 0.92);
      g.beginPath(); g.moveTo(x, 52); g.lineTo(x + 34, 52); g.lineTo(x + 86, 0); g.lineTo(x + 52, 0); g.closePath(); g.fill();
      g.fillStyle = rgba(th.primary, 0.82);
      g.beginPath(); g.moveTo(x + 36, 52); g.lineTo(x + 46, 52); g.lineTo(x + 98, 0); g.lineTo(x + 88, 0); g.closePath(); g.fill();
      g.fillStyle = rgba(th.warn, 0.92);
      g.beginPath(); g.moveTo(x, H); g.lineTo(x + 34, H); g.lineTo(x + 86, H - 52); g.lineTo(x + 52, H - 52); g.closePath(); g.fill();
      g.fillStyle = rgba(th.primary, 0.82);
      g.beginPath(); g.moveTo(x + 36, H); g.lineTo(x + 46, H); g.lineTo(x + 98, H - 52); g.lineTo(x + 88, H - 52); g.closePath(); g.fill();
    }
    g.restore();
    // Central energy band + big warning chevrons.
    g.fillStyle = 'rgba(3,10,18,0.72)'; g.fillRect(0, 62, W, H - 124);
    g.fillStyle = rgba(th.primary, 0.9); g.fillRect(0, 62, W, 5); g.fillRect(0, H - 67, W, 5);
    for (x = 40; x < W; x += 128) {
      g.strokeStyle = rgba(th.warn, 0.86); g.lineWidth = 9; g.lineJoin = 'miter';
      g.beginPath(); g.moveTo(x, 128 - 34); g.lineTo(x + 34, 128); g.lineTo(x, 128 + 34); g.stroke();
      g.strokeStyle = rgba(th.edge, 0.55); g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 14, 128 - 34); g.lineTo(x + 48, 128); g.lineTo(x + 14, 128 + 34); g.stroke();
    }
    // Armour bolts along both borders.
    for (x = 24; x < W; x += 64) {
      g.fillStyle = rgba(th.edge, 0.72); g.beginPath(); g.arc(x, 20, 4, 0, TAU); g.fill();
      g.beginPath(); g.arc(x, H - 20, 4, 0, TAU); g.fill();
    }
    return canvasTexture(c, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping);
  }

  /* ------------------------------------------------------------------ *
   * Sky backdrop (replaces the stock dawn-cloud cube for each pack)
   * ------------------------------------------------------------------ */

  function skyTexture(p, th) {
    var W = 1024, H = 512;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var rnd = seeded(p.order * 9973 + 5);
    // Equirectangular dome: v=0.5 is eye level, so the painted horizon sits on the equator.
    var horizon = 256;
    function glow(x, y, r, color, alpha) {
      var gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(color, alpha)); gr.addColorStop(0.45, rgba(color, alpha * 0.38)); gr.addColorStop(1, rgba(color, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    var sky = g.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, hex(th.skyTop)); sky.addColorStop(0.55, hex(th.skyMid)); sky.addColorStop(1, hex(th.skyBottom));
    g.fillStyle = sky; g.fillRect(0, 0, W, horizon);
    var ground = g.createLinearGradient(0, horizon, 0, H);
    ground.addColorStop(0, shade(th.fog, 1.12)); ground.addColorStop(0.35, hex(th.fog)); ground.addColorStop(1, shade(th.skyTop, 0.7));
    g.fillStyle = ground; g.fillRect(0, horizon, W, H - horizon);
    // Subtle horizon haze line.
    var hz = g.createLinearGradient(0, horizon - 46, 0, horizon + 24);
    hz.addColorStop(0, rgba(th.skyBottom, 0)); hz.addColorStop(0.68, rgba(th.skyBottom, 0.55)); hz.addColorStop(1, rgba(th.fog, 0.9));
    g.fillStyle = hz; g.fillRect(0, horizon - 46, W, 70);

    var i, x, y;
    // Stars above the horizon (every theme is a deep-space/after-dark circuit).
    for (i = 0; i < 210; i++) {
      x = rnd() * W; y = rnd() * (horizon - 34);
      var sr = 0.6 + rnd() * 1.8;
      g.fillStyle = rgba(i % 5 === 0 ? th.primary : 0xffffff, 0.22 + rnd() * 0.62);
      g.beginPath(); g.arc(x, y, sr, 0, TAU); g.fill();
    }

    if (th.backdrop === 'aurora') {
      for (var band = 0; band < 7; band++) {
        var bx = 40 + band * 150 + rnd() * 40, amp = 26 + rnd() * 28;
        g.save();
        g.globalCompositeOperation = 'lighter';
        for (var k = 0; k < 4; k++) {
          g.strokeStyle = rgba(k % 2 ? th.secondary : th.accent, 0.16 - k * 0.025);
          g.lineWidth = 26 + k * 16; g.lineCap = 'round';
          g.shadowColor = hex(th.accent); g.shadowBlur = 24;
          g.beginPath();
          for (x = 0; x <= W; x += 24) {
            y = 120 + Math.sin((x + band * 90) / 130 + band) * amp + band * 9;
            if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          g.stroke();
        }
        g.restore();
      }
      glow(790, 118, 210, th.primary, 0.26);
    } else if (th.backdrop === 'magma') {
      glow(W * 0.5, horizon, 420, th.secondary, 0.36);
      glow(W * 0.5, horizon + 6, 160, th.warn, 0.50);
      for (i = 0; i < 9; i++) {
        var mx = i * 130 - 30, mh = 26 + rnd() * 58;
        g.fillStyle = shade(th.skyTop, 1.45);
        g.beginPath(); g.moveTo(mx - 90, horizon + 6); g.lineTo(mx, horizon - mh); g.lineTo(mx + 96, horizon + 6); g.closePath(); g.fill();
        g.fillStyle = rgba(th.secondary, 0.55);
        g.beginPath(); g.moveTo(mx - 5, horizon - mh + 8); g.lineTo(mx + 6, horizon - mh + 8); g.lineTo(mx + 22, horizon + 4); g.lineTo(mx - 2, horizon + 4); g.closePath(); g.fill();
      }
      for (i = 0; i < 70; i++) {
        x = rnd() * W; y = 90 + rnd() * (horizon - 60);
        g.fillStyle = rgba(i % 3 ? th.warn : th.primary, 0.30 + rnd() * 0.5);
        g.beginPath(); g.arc(x, y, 0.8 + rnd() * 2.0, 0, TAU); g.fill();
      }
    } else if (th.backdrop === 'neon') {
      // Striped synthwave sun.
      var sunX = W * 0.5, sunY = horizon - 62, sunR = 122;
      g.save();
      g.beginPath(); g.arc(sunX, sunY, sunR, 0, TAU); g.clip();
      var sg = g.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
      sg.addColorStop(0, hex(th.warn)); sg.addColorStop(0.5, hex(th.primary)); sg.addColorStop(1, hex(th.secondary));
      g.fillStyle = sg; g.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);
      g.fillStyle = hex(th.skyMid);
      for (i = 0; i < 7; i++) g.fillRect(sunX - sunR, sunY + 6 + i * 18, sunR * 2, 5 + i * 1.4);
      g.restore();
      glow(sunX, sunY, 260, th.primary, 0.28);
      // Neon city skyline blocks.
      for (i = 0; i < 34; i++) {
        var bw = 16 + rnd() * 38, bh = 20 + rnd() * 88, bx2 = rnd() * W;
        g.fillStyle = shade(th.skyTop, 1.9 + rnd() * 0.8);
        g.fillRect(bx2, horizon - bh, bw, bh + 4);
        g.fillStyle = rgba(i % 2 ? th.accent : th.primary, 0.72);
        for (y = horizon - bh + 8; y < horizon - 4; y += 13) for (x = bx2 + 4; x < bx2 + bw - 4; x += 9) if (rnd() < 0.42) g.fillRect(x, y, 4, 5);
      }
      // Perspective ground grid.
      g.strokeStyle = rgba(th.primary, 0.44); g.lineWidth = 1.6;
      for (i = 0; i < 16; i++) { g.beginPath(); g.moveTo(W / 2, horizon); g.lineTo(i * 88 - 220, H); g.stroke(); }
      for (i = 1; i < 8; i++) { var gy = horizon + (i * i * 3.2); g.beginPath(); g.moveTo(0, gy); g.lineTo(W, gy); g.stroke(); }
    } else if (th.backdrop === 'crystal') {
      glow(255, 100, 220, th.accent, 0.26);
      // Frozen moon.
      g.fillStyle = rgba(th.edge, 0.92); g.beginPath(); g.arc(255, 100, 44, 0, TAU); g.fill();
      g.fillStyle = rgba(th.secondary, 0.35); g.beginPath(); g.arc(239, 90, 9, 0, TAU); g.arc(268, 116, 6, 0, TAU); g.arc(263, 82, 4, 0, TAU); g.fill();
      // Faceted ice-crystal mountain spires.
      for (i = 0; i < 26; i++) {
        var cx = i * 42 + rnd() * 30 - 20, ch = 34 + rnd() * 106, cw = 34 + rnd() * 38;
        g.beginPath(); g.moveTo(cx, horizon + 8); g.lineTo(cx + cw * 0.5, horizon - ch); g.lineTo(cx + cw, horizon + 8); g.closePath();
        g.fillStyle = rgba(i % 2 ? th.skyMid : th.primary, 0.25 + rnd() * 0.16); g.fill();
        g.strokeStyle = rgba(th.edge, 0.22); g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(cx + cw * 0.5, horizon - ch); g.lineTo(cx + cw * 0.46, horizon + 8); g.stroke();
        g.fillStyle = rgba(th.edge, 0.12);
        g.beginPath(); g.moveTo(cx + cw * 0.5, horizon - ch); g.lineTo(cx + cw * 0.5, horizon + 8); g.lineTo(cx + cw, horizon + 8); g.closePath(); g.fill();
      }
      for (i = 0; i < 46; i++) { x = rnd() * W; y = 60 + rnd() * (horizon - 80); g.fillStyle = rgba(th.edge, 0.5); g.fillRect(x, y, 2 + rnd() * 2, 2 + rnd() * 2); }
    } else if (th.backdrop === 'solar') {
      // Huge golden star + orbital rings.
      var sx2 = W * 0.72, sy2 = 170;
      glow(sx2, sy2, 290, th.primary, 0.34);
      var sunGrad = g.createRadialGradient(sx2 - 26, sy2 - 30, 8, sx2, sy2, 112);
      sunGrad.addColorStop(0, '#fff8dd'); sunGrad.addColorStop(0.45, hex(th.warn)); sunGrad.addColorStop(0.82, hex(th.primary)); sunGrad.addColorStop(1, rgba(th.primary, 0.05));
      g.fillStyle = sunGrad; g.beginPath(); g.arc(sx2, sy2, 112, 0, TAU); g.fill();
      g.save(); g.translate(sx2, sy2); g.rotate(-0.32);
      g.strokeStyle = rgba(th.edge, 0.56); g.lineWidth = 7; g.beginPath(); g.ellipse(0, 0, 196, 50, 0, 0, TAU); g.stroke();
      g.strokeStyle = rgba(th.warn, 0.62); g.lineWidth = 4; g.beginPath(); g.ellipse(0, 0, 242, 66, 0, 0, TAU); g.stroke();
      g.restore();
      // Orbital station arcs and solar flares.
      g.strokeStyle = rgba(th.primary, 0.42); g.lineWidth = 2;
      for (i = 0; i < 4; i++) { g.beginPath(); g.ellipse(210, horizon - 20, 160 + i * 120, 46 + i * 24, -0.12, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); }
      for (i = 0; i < 26; i++) {
        var fx2 = 40 + rnd() * 420; g.fillStyle = shade(th.skyTop, 2.0);
        g.fillRect(fx2, horizon - 20 - rnd() * 26, 20 + rnd() * 46, 30);
        g.fillStyle = rgba(th.primary, 0.7); g.fillRect(fx2 + 4, horizon - 22 - rnd() * 18, 6, 2);
      }
      g.fillStyle = rgba(th.warn, 0.22);
      g.beginPath(); g.moveTo(0, horizon); g.lineTo(0, H); g.lineTo(W, H); g.lineTo(W, horizon); g.closePath(); g.fill();
      for (i = 0; i < 12; i++) { g.beginPath(); g.moveTo(W / 2, horizon); g.lineTo(i * 92 - 40, H); g.strokeStyle = rgba(th.secondary, 0.22); g.lineWidth = 2; g.stroke(); }
    }
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipMapLinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  /* ------------------------------------------------------------------ *
   * Geometry builders
   * ------------------------------------------------------------------ */

  function ribbonGeometry(route, offsetInner, offsetOuter, lift, texture, name) {
    var N = route.length - 1, geo = new THREE.Geometry();
    geo.faceVertexUvs = [[]];
    var v = 0, total = 0;
    var i;
    for (i = 0; i < N; i++) {
      var prev = route[(i - 1 + N) % N], cur = route[i], next = route[(i + 1) % N];
      var tx = next[0] - prev[0], tz = next[1] - prev[1], tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      var rx = -tz, rz = tx; // right_of(tangent)
      var a = { x: cur[0] - rx * offsetOuter, z: cur[1] - rz * offsetOuter };
      var b = { x: cur[0] + rx * offsetOuter, z: cur[1] + rz * offsetOuter };
      if (offsetInner > 0) {
        // Shoulder strip: built for the requested side only via sign of offsets.
        a = { x: cur[0] - rx * offsetInner, z: cur[1] - rz * offsetInner };
        b = { x: cur[0] + rx * offsetInner, z: cur[1] + rz * offsetInner };
      }
      var cy = Number(cur[2]) || 0;
      geo.vertices.push(new THREE.Vector3(a.x, cy + lift, a.z));
      geo.vertices.push(new THREE.Vector3(b.x, cy + lift, b.z));
      if (i > 0) total += Math.sqrt((cur[0] - route[i - 1][0]) * (cur[0] - route[i - 1][0]) + (cur[1] - route[i - 1][1]) * (cur[1] - route[i - 1][1]));
      cur._v = total / 62.0;
    }
    for (i = 0; i < N; i++) {
      var j = (i + 1) % N;
      var a0 = i * 2, b0 = a0 + 1, a1 = j * 2, b1 = a1 + 1;
      var v0 = route[i]._v, v1 = j === 0 ? total / 62.0 : route[j]._v;
      geo.faces.push(new THREE.Face3(a0, b0, b1)); geo.faces.push(new THREE.Face3(a0, b1, a1));
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v0), new THREE.UV(1, v1)]);
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v1), new THREE.UV(0, v1)]);
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ map: texture, color: 0xffffff, side: THREE.DoubleSide, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = name;
    return mesh;
  }

  function buildDeck(route, offsetA, offsetB, lift, texture, name, sideChoice) {
    // General two-rail ribbon between lateral offsets offsetA and offsetB on the signed side.
    var N = route.length - 1, geo = new THREE.Geometry();
    geo.faceVertexUvs = [[]];
    var total = 0, vs = [];
    var i;
    for (i = 0; i < N; i++) {
      if (i > 0) total += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
      vs.push(total / 62.0);
    }
    function pt(i, off) {
      var prev = route[(i - 1 + N) % N], cur = route[i], next = route[(i + 1) % N];
      var tx = next[0] - prev[0], tz = next[1] - prev[1], tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      var rx = -tz * off, rz = tx * off;
      return { x: cur[0] + rx, z: cur[1] + rz };
    }
    for (i = 0; i < N; i++) {
      var p0 = pt(i, offsetA), p1 = pt(i, offsetB);
      var dy = Number(route[i][2]) || 0; // v8.2 elevated viaduct deck height
      geo.vertices.push(new THREE.Vector3(p0.x, dy + lift, p0.z));
      geo.vertices.push(new THREE.Vector3(p1.x, dy + lift, p1.z));
    }
    for (i = 0; i < N; i++) {
      var j = (i + 1) % N, a0 = i * 2, b0 = a0 + 1, a1 = j * 2, b1 = a1 + 1;
      var v0 = vs[i], v1 = j === 0 ? total / 62.0 : vs[j];
      geo.faces.push(new THREE.Face3(a0, b0, b1)); geo.faces.push(new THREE.Face3(a0, b1, a1));
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v0), new THREE.UV(1, v1)]);
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v1), new THREE.UV(0, v1)]);
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ map: texture, color: 0xffffff, side: THREE.DoubleSide, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = name;
    return mesh;
  }

  function buildSkirts(route, halfEdge, depth, color) {
    var N = route.length - 1, geo = new THREE.Geometry(), i;
    for (i = 0; i < N; i++) {
      var prev = route[(i - 1 + N) % N], cur = route[i], next = route[(i + 1) % N];
      var tx = next[0] - prev[0], tz = next[1] - prev[1], tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      var rx = -tz, rz = tx;
      for (var side = -1; side <= 1; side += 2) {
        var px = cur[0] + rx * halfEdge * side, pz = cur[1] + rz * halfEdge * side;
        var top = (Number(cur[2]) || 0) + 0.05;
        geo.vertices.push(new THREE.Vector3(px, top, pz));
        geo.vertices.push(new THREE.Vector3(px, top - depth, pz));
      }
    }
    for (i = 0; i < N; i++) {
      var j = (i + 1) % N, a = i * 4, b = j * 4;
      // side -1 wall then side +1 wall (double sided material covers winding).
      geo.faces.push(new THREE.Face3(a, a + 1, b + 1)); geo.faces.push(new THREE.Face3(a, b + 1, b));
      geo.faces.push(new THREE.Face3(a + 2, b + 2, b + 3)); geo.faces.push(new THREE.Face3(a + 2, b + 3, a + 3));
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = 'trackpack:skirt';
    return mesh;
  }

  function buildSky(env) {
    var setup = env.ctx && env.ctx.manager && env.ctx.manager.get('sky');
    if (!setup || !setup.scene) return null;
    var scene = setup.scene, camera = setup.camera;
    for (var i = scene.children.length - 1; i >= 0; i--) {
      if (scene.children[i] !== camera) scene.remove(scene.children[i]);
    }
    var tex = skyTexture(pack, theme);
    var mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, depthWrite: false, depthTest: true, side: THREE.BackSide });
    var dome = new THREE.Mesh(new THREE.SphereGeometry(82, 36, 24), mat);
    dome.flipSided = true; dome.doubleSided = true; dome.frustumCulled = false; dome.name = 'trackpack:sky';
    scene.add(dome);
    return dome;
  }

  /**
   * v8.2 viaduct substructure: one bent (cap beam + two legs) every 8 stations,
   * rising from the carved ground to the underside of the elevated deck.
   */
  function buildPiers(route, half, edge, color) {
    var N = route.length - 1, group = new THREE.Object3D();
    group.name = 'trackpack:piers';
    var box = new THREE.CubeGeometry(1, 1, 1);
    var legMat = new THREE.MeshBasicMaterial({ color: shade(color, 1.35), fog: false });
    var capMat = new THREE.MeshBasicMaterial({ color: shade(color, 1.85), fog: false });
    var bandMat = glowMat(theme.primary, 0.55, true);
    var step = 8, count = 0;
    for (var i = 3; i < N; i += step) {
      var cur = route[i], y = Number(cur[2]) || 0;
      var base = ns.terrainHeight(cur[0], cur[1]) - 2.0;
      var depth = y - 9.0 - base;
      if (depth < 6) continue;
      var prev = route[(i - 1 + N) % N], next = route[(i + 1) % N];
      var tx = next[0] - prev[0], tz = next[1] - prev[1], tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      var rx = -tz, rz = tx, yaw = Math.atan2(tx, tz);
      // Cap beam just under the deck slab.
      var cap = new THREE.Mesh(box, capMat);
      cap.position.set(cur[0], y - 7.4, cur[1]);
      cap.scale.set((edge + 1.5) * 2 * 0.94, 4.4, 13.5);
      cap.rotation.y = yaw; cap.doubleSided = true; cap.frustumCulled = false;
      group.add(cap);
      for (var s = -1; s <= 1; s += 2) {
        var lx = cur[0] + rx * s * half * 0.52, lz = cur[1] + rz * s * half * 0.52;
        var leg = new THREE.Mesh(box, legMat);
        leg.position.set(lx, base + depth * 0.5, lz);
        leg.scale.set(10.5, depth, 13.5);
        leg.rotation.y = yaw; leg.doubleSided = true; leg.frustumCulled = false;
        group.add(leg);
        // Luminous collar on tall piers only (keeps draw calls down).
        if (depth > 120 && (count % 2 === 0)) {
          var collar = new THREE.Mesh(box, bandMat);
          collar.position.set(lx, base + depth * 0.74, lz);
          collar.scale.set(12.2, 2.6, 15.4);
          collar.rotation.y = yaw; collar.doubleSided = true; collar.frustumCulled = false;
          group.add(collar);
        }
      }
      count++;
    }
    return group;
  }

  ns.buildRoad = function (env) {
    var route = ROUTE3 || pack.route, half = pack.halfWidth, edge = half + RING_WIDTH, i;
    var group = new THREE.Object3D(); group.name = 'trackpack:road';
    var roadTex = roadTexture(pack, theme);
    var shTex = shoulderTexture(pack, theme);
    // Offset convention: buildDeck(offA, offB) places two rails at signed lateral offsets.
    group.add(buildDeck(route, -half, half, 0.08, roadTex, 'trackpack:deck'));
    group.add(buildDeck(route, -edge, -half, 0.10, shTex, 'trackpack:shoulder-left'));
    group.add(buildDeck(route, half, edge, 0.10, shTex, 'trackpack:shoulder-right'));
    group.add(buildSkirts(route, edge, 9.5, theme.armor));
    // Two thin edge light rails (additive) make the deck boundary readable at speed.
    group.add(buildDeck(route, edge - 0.45, edge + 0.15, 0.72, edgeStripTexture(theme), 'trackpack:edge-left'));
    group.add(buildDeck(route, -edge - 0.15, -edge + 0.45, 0.72, edgeStripTexture(theme), 'trackpack:edge-right'));
    var root = new THREE.Object3D(); root.name = 'trackpack:viaduct';
    root.add(group);
    root.add(buildPiers(route, half, edge, theme.armor));
    env.scene.add(root);
    return root;
  };

  var _edgeMatTex = null;
  function edgeStripTexture(th) {
    if (_edgeMatTex) return _edgeMatTex;
    var c = document.createElement('canvas'); c.width = 8; c.height = 64;
    var g = c.getContext('2d');
    var gr = g.createLinearGradient(0, 0, 8, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, hex(th.edge)); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 8, 64);
    _edgeMatTex = canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping);
    return _edgeMatTex;
  }

  ns.buildArrows = function (env, heightData, maps) {
    var out = [], tex = {};
    for (var i = 0; i < pack.arrows.length; i++) {
      var a = pack.arrows[i];
      if (!tex[a.kind]) tex[a.kind] = arrowTexture(a.kind, theme);
      var size = Number(a.size) || 1;
      var w = (a.kind === 'jump' ? 34 : 25) * size;
      var len = (a.kind === 'jump' ? 48 : 37) * size;
      var mat = new THREE.MeshBasicMaterial({ map: tex[a.kind], color: 0xffffff, transparent: true, opacity: a.kind === 'jump' ? 0.96 : 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
      var mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, len), mat);
      var y = deckAt(heightData, maps, a.x, a.z);
      mesh.position.set(a.x, y + 0.82, a.z);
      // r53 PlaneGeometry already lies in XZ; canvas top faces local -Z, so this yaw
      // points the painted arrow tip along the route tangent.
      mesh.rotation.y = Math.atan2(-a.tx, -a.tz);
      mesh.doubleSided = true; mesh.frustumCulled = false; mesh.name = 'trackpack:arrow:' + a.kind;
      env.scene.add(mesh);
      out.push({ mesh: mesh, mat: mat, kind: a.kind, phase: i * 0.73, baseOpacity: mat.opacity, baseY: y + 0.82 });
    }
    return out;
  };

  ns.buildBarriers = function (env, heightData, maps) {
    var out = [], tex = barrierTexture(pack, theme);
    var route = pack.route;
    for (var i = 0; i < pack.barriers.length; i++) {
      var b = pack.barriers[i];
      var baseY = deckAt(heightData, maps, b.x, b.z);
      var group = new THREE.Object3D(); group.name = 'trackpack:bulwark:' + b.id;
      var width = b.halfSpan * 2;
      var depth = Math.max(3.6, b.thickness * 2);
      var mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, fog: false, side: THREE.DoubleSide });
      var wall = new THREE.Mesh(new THREE.CubeGeometry(width, b.height, depth), mat);
      wall.position.set(b.x, baseY + b.height * 0.5 + 0.12, b.z);
      wall.rotation.y = Math.atan2(b.tx, b.tz);
      wall.doubleSided = true; wall.name = 'bulwark-wall';
      group.add(wall);
      // Top energy rail.
      var topMat = new THREE.MeshBasicMaterial({ color: theme.warn, transparent: true, opacity: 0.92, fog: false });
      var rail = new THREE.Mesh(new THREE.CubeGeometry(width + 1.2, 0.72, depth + 0.8), topMat);
      rail.position.set(b.x, baseY + b.height + 0.42, b.z);
      rail.rotation.y = wall.rotation.y; rail.doubleSided = true;
      group.add(rail);
      // Edge pylons sit at the ends of the blocked span (not in the bypass lanes).
      var beacons = [];
      var postMat = new THREE.MeshBasicMaterial({ color: mix(theme.armor, theme.primary, 0.35), fog: false });
      var beaconMat = new THREE.MeshBasicMaterial({ color: theme.warn, transparent: true, opacity: 0.95, fog: false });
      for (var s = -1; s <= 1; s += 2) {
        var off = s * (b.halfSpan - 0.9);
        var px = b.x + b.rx * off, pz = b.z + b.rz * off;
        var post = new THREE.Mesh(new THREE.CubeGeometry(1.8, b.height + 7.0, depth + 2.2), postMat);
        post.position.set(px, baseY + (b.height + 7.0) * 0.5, pz);
        post.rotation.y = wall.rotation.y; post.doubleSided = true;
        group.add(post);
        var beacon = new THREE.Mesh(new THREE.OctahedronGeometry(2.2, 0), beaconMat);
        beacon.position.set(px, baseY + b.height + 8.4, pz);
        beacon.scale.set(1.0, 1.25, 1.0); beacon.doubleSided = true;
        group.add(beacon);
        beacons.push(beacon);
      }
      // Painted bypass hints between the blocked span and the road edge.
      var laneMat = new THREE.MeshBasicMaterial({ color: theme.accent, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
      for (s = -1; s <= 1; s += 2) {
        var lo = Math.min(b.halfSpan + 0.6, b.roadHalfWidth - 0.6);
        var gap = b.roadHalfWidth - b.halfSpan;
        var laneOff = s * (b.halfSpan + Math.max(2.0, gap * 0.5));
        var lx = b.x + b.rx * laneOff, lz = b.z + b.rz * laneOff;
        var strip = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(2.2, gap * 0.62), 22), laneMat);
        strip.position.set(lx, deckAt(heightData, maps, lx, lz) + 0.55, lz);
        strip.rotation.y = Math.atan2(-b.tx, -b.tz);
        strip.doubleSided = true;
        group.add(strip);
      }
      env.scene.add(group);
      out.push({ group: group, topMat: topMat, beacons: beacons, phase: i * 1.9, x: b.x, z: b.z, baseY: baseY });
    }
    return out;
  };

  function groundTexture(p, th) {
    var W = 512, H = 512;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var rnd = seeded(p.order * 6151 + 29);
    var base = g.createLinearGradient(0, 0, W, H);
    base.addColorStop(0, shade(th.fog, 0.82)); base.addColorStop(0.5, shade(th.armor, 0.72)); base.addColorStop(1, shade(th.skyTop, 1.15));
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    // Tileable survey grid.
    g.strokeStyle = rgba(th.primary, 0.16); g.lineWidth = 1.6;
    for (var k = 0; k <= 8; k++) {
      var q = k * 64 + 0.5;
      g.beginPath(); g.moveTo(q, 0); g.lineTo(q, H); g.stroke();
      g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke();
    }
    g.strokeStyle = rgba(th.edge, 0.10); g.lineWidth = 1;
    for (k = 0; k < 8; k++) {
      var q2 = k * 64 + 32.5;
      g.beginPath(); g.moveTo(q2, 0); g.lineTo(q2, H); g.stroke();
      g.beginPath(); g.moveTo(0, q2); g.lineTo(W, q2); g.stroke();
    }
    // Pattern-specific terrain motif stamped inside tiles (kept faint: it scrolls fast).
    var i, x, y;
    if (th.pattern === 'hex') {
      g.strokeStyle = rgba(th.accent, 0.10); g.lineWidth = 1.2;
      for (y = 0; y < 4; y++) for (x = 0; x < 4; x++) {
        var hx = x * 128 + (y % 2 ? 64 : 0), hy = y * 128 + 64, r = 30;
        g.beginPath();
        for (i = 0; i < 6; i++) { var a = Math.PI / 6 + i * Math.PI / 3; var px = hx + Math.cos(a) * r, py = hy + Math.sin(a) * r; if (i === 0) g.moveTo(px, py); else g.lineTo(px, py); }
        g.closePath(); g.stroke();
      }
    } else if (th.pattern === 'lava') {
      for (i = 0; i < 46; i++) {
        var lx = rnd() * W, ly = rnd() * H, len = 20 + rnd() * 70;
        g.strokeStyle = rgba(i % 3 === 0 ? th.warn : th.secondary, 0.10 + rnd() * 0.12);
        g.lineWidth = 1 + rnd() * 2.4;
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + (rnd() - 0.5) * 40, ly + len); g.lineTo(lx + (rnd() - 0.5) * 60, ly + len + 30); g.stroke();
      }
    } else if (th.pattern === 'circuit') {
      g.strokeStyle = rgba(th.accent, 0.12); g.lineWidth = 2;
      for (i = 0; i < 14; i++) {
        var tx = Math.floor(rnd() * 8) * 64 + 8, ty = Math.floor(rnd() * 8) * 64 + 8;
        g.beginPath(); g.moveTo(tx, ty); g.lineTo(tx + 48, ty); g.lineTo(tx + 48, ty + (rnd() < 0.5 ? 48 : -48)); g.stroke();
      }
    } else if (th.pattern === 'crystal') {
      for (i = 0; i < 22; i++) {
        var fx = rnd() * W, fy = rnd() * H, fs = 14 + rnd() * 34;
        g.fillStyle = rgba(i % 2 ? th.accent : th.secondary, 0.07 + rnd() * 0.06);
        g.beginPath(); g.moveTo(fx, fy - fs); g.lineTo(fx + fs * 0.5, fy); g.lineTo(fx, fy + fs); g.lineTo(fx - fs * 0.5, fy); g.closePath(); g.fill();
      }
    } else if (th.pattern === 'solar') {
      g.strokeStyle = rgba(th.secondary, 0.14); g.lineWidth = 2;
      for (i = 0; i < 4; i++) { g.beginPath(); g.arc(256, 256, 60 + i * 56, 0, TAU); g.stroke(); }
      g.strokeStyle = rgba(th.warn, 0.12);
      for (i = 0; i < 8; i++) { var sa = i * Math.PI / 4; g.beginPath(); g.moveTo(256 + Math.cos(sa) * 60, 256 + Math.sin(sa) * 60); g.lineTo(256 + Math.cos(sa) * 256, 256 + Math.sin(sa) * 256); g.stroke(); }
    }
    for (i = 0; i < 240; i++) {
      x = rnd() * W; y = rnd() * H;
      g.fillStyle = i % 4 === 0 ? rgba(th.primary, 0.18 + rnd() * 0.2) : 'rgba(0,0,0,' + (0.08 + rnd() * 0.16) + ')';
      var s2 = 0.8 + rnd() * 2.0;
      g.fillRect(x, y, s2, s2);
    }
    var tex = canvasTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping);
    tex.repeat.set(18, 18);
    return tex;
  }

  /** Rolling themed terrain under the circuit (the stock Cityscape mesh is hidden). */
  ns.buildGround = function (env) {
    var SPAN = 9800, SEG = 160;
    var geo = new THREE.PlaneGeometry(SPAN, SPAN, SEG, SEG);
    for (var i = 0; i < geo.vertices.length; i++) {
      var v = geo.vertices[i];
      v.y = ns.terrainHeight(v.x, v.z) - 1.1;
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    var mat = new THREE.MeshBasicMaterial({ map: groundTexture(pack, theme), color: 0xffffff, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.name = 'trackpack:ground';
    env.scene.add(mesh);
    return mesh;
  };

  /* ------------------------------------------------------------------ *
   * Off-circuit scenery: themed skyline, landmarks and atmosphere
   * ------------------------------------------------------------------ */

  var _sceneryRoute = null;
  function routeSamples() {
    if (_sceneryRoute) return _sceneryRoute;
    var r = pack.route, out = [], i;
    for (i = 0; i < r.length - 1; i += 2) out.push([r[i][0], r[i][1]]);
    _sceneryRoute = out;
    return out;
  }

  function clearOfRoad(x, z, margin) {
    var pts = routeSamples(), lim = pack.halfWidth + margin + 34, lim2 = lim * lim, i;
    for (i = 0; i < pts.length; i++) {
      var dx = x - pts[i][0], dz = z - pts[i][1];
      if (dx * dx + dz * dz < lim2) return false;
    }
    return true;
  }

  function scatterSpots(rnd, count, minR, maxR, margin, spacing, tries) {
    var spots = [], guard = 0, i;
    tries = tries || count * 60;
    while (spots.length < count && guard < tries) {
      guard++;
      var ang = rnd() * TAU, rad = minR + Math.sqrt(rnd()) * (maxR - minR);
      var x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      if (!clearOfRoad(x, z, margin)) continue;
      var ok = true;
      for (i = 0; i < spots.length; i++) {
        var dx = spots[i].x - x, dz = spots[i].z - z;
        if (dx * dx + dz * dz < spacing * spacing) { ok = false; break; }
      }
      if (ok) spots.push({ x: x, z: z });
    }
    return spots;
  }

  function facadeTexture(th, variant) {
    var W = 128, H = 256, c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d'), rnd = seeded((variant + 1) * 811 + (th.primary & 0xffff));
    var body = g.createLinearGradient(0, 0, 0, H);
    body.addColorStop(0, shade(th.skyMid, 1.35));
    body.addColorStop(0.55, shade(th.armor, 1.15));
    body.addColorStop(1, shade(th.fog, 1.05));
    g.fillStyle = body; g.fillRect(0, 0, W, H);
    g.strokeStyle = rgba(th.edge, 0.14); g.lineWidth = 1;
    for (var x = 8; x < W; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    var pal = [th.primary, th.secondary, th.accent, th.warn, th.edge];
    for (var row = 0; row < 22; row++) {
      var y = 10 + row * 11;
      for (var col = 0; col < 6; col++) {
        if (rnd() < 0.42) {
          g.fillStyle = rgba(pal[Math.floor(rnd() * pal.length)], 0.35 + rnd() * 0.55);
          g.fillRect(6 + col * 20, y, 12 + (rnd() < 0.3 ? 8 : 0), 4);
        }
      }
    }
    g.fillStyle = rgba(th.primary, 0.8); g.fillRect(0, 0, W, 5);
    g.fillStyle = rgba(th.accent, 0.45); g.fillRect(0, 0, 4, H); g.fillRect(W - 4, 0, 4, H);
    if (variant % 2 === 1) { g.fillStyle = rgba(th.warn, 0.35); g.fillRect(0, H * 0.62, W, 3); }
    return canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping);
  }

  function holoTexture(th, variant) {
    var W = 256, H = 128, c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d'), rnd = seeded(variant * 733 + 19);
    g.fillStyle = rgba(th.fog, 0.82); g.fillRect(0, 0, W, H);
    g.strokeStyle = rgba(th.primary, 0.55); g.lineWidth = 2;
    for (var x = 16; x < W; x += 32) { g.beginPath(); g.moveTo(x, 6); g.lineTo(x, H - 6); g.stroke(); }
    for (var y = 16; y < H; y += 24) { g.beginPath(); g.moveTo(6, y); g.lineTo(W - 6, y); g.stroke(); }
    g.strokeStyle = rgba(th.accent, 0.95); g.lineWidth = 5; g.strokeRect(5, 5, W - 10, H - 10);
    for (var i = 0; i < 7; i++) {
      var bx = 24 + rnd() * 170, bh = 14 + rnd() * 54;
      g.fillStyle = rgba(i % 2 ? th.secondary : th.primary, 0.55 + rnd() * 0.4);
      g.fillRect(bx, H - 22 - bh, 12 + rnd() * 18, bh);
    }
    g.fillStyle = rgba(th.warn, 0.9);
    g.beginPath(); g.moveTo(198, 26); g.lineTo(236, 54); g.lineTo(198, 82); g.lineTo(218, 54); g.closePath(); g.fill();
    g.fillStyle = rgba(th.primary, 0.3);
    for (y = 8; y < H; y += 8) g.fillRect(0, y, W, 2);
    return canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping);
  }

  function ribbonTexture(th) {
    var W = 512, H = 96, c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d'), cols = [th.primary, th.secondary, th.accent];
    g.clearRect(0, 0, W, H);
    for (var k = 0; k < 5; k++) {
      g.strokeStyle = rgba(cols[k % 3], 0.34 + k * 0.08);
      g.lineWidth = 10 + k * 5; g.lineCap = 'round';
      g.shadowColor = hex(cols[k % 3]); g.shadowBlur = 22;
      g.beginPath();
      for (var x = 0; x <= W; x += 16) {
        var y = H * 0.5 + Math.sin(x / 54 + k * 1.1) * (12 + k * 4) + Math.cos(x / 29 + k) * 6;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
    return canvasTexture(c, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping);
  }

  function solarPanelTexture(th) {
    var W = 128, H = 128, c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d');
    g.fillStyle = shade(th.fog, 1.0); g.fillRect(0, 0, W, H);
    g.fillStyle = rgba(th.secondary, 0.28); g.fillRect(6, 6, W - 12, H - 12);
    g.strokeStyle = rgba(th.primary, 0.85); g.lineWidth = 2;
    for (var i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(6 + i * 29, 6); g.lineTo(6 + i * 29, H - 6); g.stroke();
      g.beginPath(); g.moveTo(6, 6 + i * 29); g.lineTo(W - 6, 6 + i * 29); g.stroke();
    }
    g.strokeStyle = rgba(th.warn, 0.9); g.lineWidth = 4; g.strokeRect(3, 3, W - 6, H - 6);
    return canvasTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping);
  }

  function glowMat(color, opacity, additive) {
    return new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: !additive, side: THREE.DoubleSide
    });
  }

  function addRing(group, sc, x, y, z, radius, tube, tiltX, tiltZ, color, opacity, spin, bob) {
    var pivot = new THREE.Object3D();
    pivot.position.set(x, y, z); pivot.rotation.x = tiltX; pivot.rotation.z = tiltZ || 0;
    var mat = glowMat(color, opacity, true);
    var mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 6, 34), mat);
    mesh.rotation.x = Math.PI / 2; mesh.doubleSided = true; mesh.frustumCulled = false;
    pivot.add(mesh); group.add(pivot);
    sc.rings.push({ pivot: pivot, mat: mat, baseY: y, baseOp: opacity, phase: sc.rings.length * 1.37, spin: spin, bob: bob || 0 });
    return pivot;
  }

  function addFloater(group, sc, geo, mat, x, y, z, sx, sy, sz, spin, bob) {
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.doubleSided = true;
    mesh.rotation.set((x % 7) * 0.13, (z % 11) * 0.11, (y % 5) * 0.09);
    group.add(mesh);
    sc.floaters.push({ mesh: mesh, baseY: y, phase: sc.floaters.length * 0.91, spin: spin, bob: bob });
    return mesh;
  }

  function buildTowers(env, group, sc, rnd) {
    var th = theme, box = new THREE.CubeGeometry(1, 1, 1);
    var matA = new THREE.MeshBasicMaterial({ map: facadeTexture(th, 0), color: 0xffffff, fog: false });
    var matB = new THREE.MeshBasicMaterial({ map: facadeTexture(th, 1), color: 0xffffff, fog: false });
    var capMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 1.5), fog: false });
    var stripMat = glowMat(th.accent, 0.72, false);
    var beaconGeo = new THREE.OctahedronGeometry(1, 0);
    var beaconMats = [glowMat(th.warn, 0.9, true), glowMat(th.primary, 0.9, true)];
    var spots = scatterSpots(rnd, 58, 0, 2760, 140, 190, 3400);
    for (var i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z);
      var w = 78 + rnd() * 108, d = 78 + rnd() * 108;
      var h = 170 + Math.pow(rnd(), 1.65) * 560;
      if (th.backdrop === 'neon') h *= 1.12;
      else if (th.backdrop === 'crystal') h *= 0.82;
      var yaw = (Math.floor(rnd() * 4) * Math.PI) / 2 + (rnd() - 0.5) * 0.24;
      var tower = new THREE.Mesh(box, rnd() < 0.5 ? matA : matB);
      tower.position.set(x, baseY + h * 0.5 - 4, z); tower.scale.set(w, h, d);
      tower.rotation.y = yaw; tower.doubleSided = true; tower.name = 'trackpack:tower';
      group.add(tower);
      var cap = new THREE.Mesh(box, capMat);
      cap.position.set(x, baseY + h - 2, z); cap.scale.set(w * 0.64, 10, d * 64 / 100);
      cap.rotation.y = yaw; group.add(cap);
      if (i % 2 === 0) {
        var strip = new THREE.Mesh(box, stripMat);
        strip.position.set(x, baseY + h - 15, z); strip.scale.set(w * 1.015, 3.2, d * 1.015);
        strip.rotation.y = yaw; group.add(strip);
      }
      var beacon = new THREE.Mesh(beaconGeo, beaconMats[i % 2]);
      beacon.position.set(x, baseY + h + 9, z); beacon.scale.set(4.4, 6.5 + rnd() * 4, 4.4);
      beacon.doubleSided = true; beacon.name = 'trackpack:beacon';
      group.add(beacon);
      sc.beacons.push({ mesh: beacon, phase: rnd() * TAU, scale: beacon.scale.x });
    }
  }

  function buildAuroraLandmarks(env, group, sc, rnd) {
    var th = theme, i, k;
    var spireGeo = new THREE.CylinderGeometry(0, 1, 1, 6);
    var spireMats = [
      glowMat(mix(th.secondary, th.edge, 0.45), 0.74, false),
      glowMat(mix(th.accent, th.edge, 0.35), 0.64, false),
      glowMat(shade(th.primary, 1.25), 0.56, false)
    ];
    var spots = scatterSpots(rnd, 22, 520, 2840, 210, 210, 1800);
    for (i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z) - 4;
      var cluster = new THREE.Object3D(); cluster.position.set(x, baseY, z);
      for (k = 0; k < 3 + Math.floor(rnd() * 3); k++) {
        var h = 170 + rnd() * 380, r = 34 + rnd() * 58;
        var spire = new THREE.Mesh(spireGeo, spireMats[k % 3]);
        spire.position.set((rnd() - 0.5) * 90, h * 0.5, (rnd() - 0.5) * 90);
        spire.scale.set(r, h, r); spire.rotation.y = rnd() * TAU; spire.rotation.z = (rnd() - 0.5) * 0.16;
        spire.doubleSided = true; cluster.add(spire);
      }
      group.add(cluster);
    }
    var ribTex = ribbonTexture(th);
    for (i = 0; i < 6; i++) {
      var mat = new THREE.MeshBasicMaterial({ map: ribTex, color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
      var pivot = new THREE.Object3D();
      pivot.position.set((rnd() - 0.5) * 1200, 560 + i * 78 + rnd() * 90, (rnd() - 0.5) * 1200);
      pivot.rotation.y = rnd() * TAU; pivot.rotation.z = (rnd() - 0.5) * 0.35;
      var ribbon = new THREE.Mesh(new THREE.PlaneGeometry(1800 + rnd() * 700, 190 + rnd() * 90), mat);
      ribbon.rotation.x = Math.PI / 2; ribbon.doubleSided = true; ribbon.frustumCulled = false;
      pivot.add(ribbon); group.add(pivot);
      sc.ribbons.push({ pivot: pivot, mat: mat, baseOp: 0.34 + rnd() * 0.26, phase: rnd() * TAU, speed: 0.0005 + rnd() * 0.0006 });
    }
  }

  function buildMagmaLandmarks(env, group, sc, rnd) {
    var th = theme, i, k;
    var coneGeo = new THREE.CylinderGeometry(0.05, 1, 1, 12);
    var rockMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 1.4), fog: false });
    var pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 6);
    var pillarMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 2.0), fog: false });
    var lavaMats = [glowMat(th.secondary, 0.85, true), glowMat(th.warn, 0.85, true), glowMat(th.primary, 0.75, true)];
    var spots = scatterSpots(rnd, 11, 620, 2760, 260, 280, 1400);
    for (i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z) - 8;
      var h = 260 + rnd() * 280, r = 240 + rnd() * 190;
      var cone = new THREE.Mesh(coneGeo, rockMat);
      cone.position.set(x, baseY + h * 0.5, z); cone.scale.set(r, h, r * (0.82 + rnd() * 0.3));
      cone.rotation.y = rnd() * TAU; group.add(cone);
      addRing(group, sc, x, baseY + h - 4, z, r * 0.13, 5.5, 0.12, 0, i % 2 ? th.warn : th.secondary, 0.85, 0.004 + rnd() * 0.004, 4);
      var plumeMat = glowMat(th.secondary, 0.32, true);
      var plume = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.3, 1, 8), plumeMat);
      plume.position.set(x, baseY + h + 70, z); plume.scale.set(34, 150, 34);
      plume.frustumCulled = false; group.add(plume);
      sc.ribbons.push({ pivot: plume, mat: plumeMat, baseOp: 0.24 + rnd() * 0.14, phase: rnd() * TAU, speed: 0.002, plume: true });
    }
    var pillars = scatterSpots(rnd, 26, 380, 2820, 165, 130, 2400);
    for (i = 0; i < pillars.length; i++) {
      x = pillars[i].x; z = pillars[i].z;
      var ph = 120 + rnd() * 300, pr = 22 + rnd() * 34;
      var pil = new THREE.Mesh(pillarGeo, pillarMat);
      pil.position.set(x, ns.terrainHeight(x, z) + ph * 0.5 - 6, z);
      pil.scale.set(pr, ph, pr * (0.8 + rnd() * 0.4));
      pil.rotation.y = rnd() * TAU; pil.rotation.z = (rnd() - 0.5) * 0.18; group.add(pil);
      if (i % 3 === 0) addFloater(group, sc, new THREE.OctahedronGeometry(1, 0), lavaMats[i % 3], x, ns.terrainHeight(x, z) + ph + 34, z, 10, 16, 10, 0.01, 14);
    }
    var emberGeo = new THREE.OctahedronGeometry(1, 0);
    for (i = 0; i < 34; i++) {
      var ea = rnd() * TAU, er = 300 + rnd() * 2500;
      x = Math.cos(ea) * er; z = Math.sin(ea) * er;
      addFloater(group, sc, emberGeo, lavaMats[i % 3], x, ns.terrainHeight(x, z) + 90 + rnd() * 360, z,
        3 + rnd() * 5, 5 + rnd() * 8, 3 + rnd() * 5, 0.012 + rnd() * 0.01, 12 + rnd() * 16);
    }
  }

  function buildNeonLandmarks(env, group, sc, rnd) {
    var th = theme, i;
    var postGeo = new THREE.CubeGeometry(1, 1, 1);
    var postMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 1.8), fog: false });
    var spots = scatterSpots(rnd, 16, 600, 2760, 220, 250, 2000);
    for (i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z);
      var w = 280 + rnd() * 190, h = 120 + rnd() * 100, lift = 120 + rnd() * 190;
      var pivot = new THREE.Object3D();
      pivot.position.set(x, baseY + lift + h * 0.5, z);
      pivot.rotation.y = Math.atan2(-x, -z) + (rnd() - 0.5) * 0.5;
      var mat = new THREE.MeshBasicMaterial({ map: holoTexture(th, i % 3), color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, fog: false });
      var board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      board.rotation.x = Math.PI / 2; board.doubleSided = true; pivot.add(board);
      var post = new THREE.Mesh(postGeo, postMat);
      post.scale.set(w * 0.05, lift, w * 0.05);
      post.position.y = -(lift * 0.5 + h * 0.5);
      pivot.add(post);
      group.add(pivot);
      sc.billboards.push({ mat: mat, baseOp: 0.82 + rnd() * 0.12, phase: rnd() * TAU });
      if (i % 2 === 0) addRing(group, sc, x, baseY + 40 + rnd() * 60, z, 110 + rnd() * 100, 6, 0.95, rnd() * 0.3, i % 4 ? th.primary : th.accent, 0.7, 0.008 + rnd() * 0.008, 10);
    }
    for (i = 0; i < 7; i++) {
      var ra = rnd() * TAU, rr = 700 + rnd() * 1900;
      addRing(group, sc, Math.cos(ra) * rr, ns.terrainHeight(Math.cos(ra) * rr, Math.sin(ra) * rr) + 240 + rnd() * 260, Math.sin(ra) * rr,
        220 + rnd() * 320, 9 + rnd() * 5, 1.15 + rnd() * 0.3, rnd() * 0.6, i % 2 ? th.secondary : th.accent, 0.55, 0.004 + rnd() * 0.005, 14);
    }
  }

  function buildCryoLandmarks(env, group, sc, rnd) {
    var th = theme, i, k;
    var gemGeo = new THREE.OctahedronGeometry(1, 0);
    var gemMats = [
      glowMat(mix(th.accent, th.edge, 0.4), 0.7, false),
      glowMat(mix(th.secondary, th.edge, 0.25), 0.62, false),
      glowMat(shade(th.primary, 1.2), 0.58, false),
      glowMat(th.edge, 0.5, true)
    ];
    var monoMat = new THREE.MeshBasicMaterial({ color: mix(th.skyMid, th.edge, 0.35), transparent: true, opacity: 0.72, fog: false, side: THREE.DoubleSide });
    var spots = scatterSpots(rnd, 24, 460, 2820, 200, 210, 2000);
    for (i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z) - 4;
      var cluster = new THREE.Object3D(); cluster.position.set(x, baseY, z);
      for (k = 0; k < 3 + Math.floor(rnd() * 3); k++) {
        var h = 130 + rnd() * 260, r = 36 + rnd() * 54;
        var gem = new THREE.Mesh(gemGeo, gemMats[(i + k) % 3]);
        gem.position.set((rnd() - 0.5) * 100, h * 0.55, (rnd() - 0.5) * 100);
        gem.scale.set(r, h, r); gem.rotation.y = rnd() * TAU; gem.rotation.z = (rnd() - 0.5) * 0.32;
        cluster.add(gem);
      }
      group.add(cluster);
      if (i % 3 === 0) {
        var mh = 260 + rnd() * 240;
        var mono = new THREE.Mesh(gemGeo, monoMat);
        mono.position.set(x + 110, baseY + mh * 0.5, z - 90); mono.scale.set(46, mh * 0.5, 46);
        mono.rotation.z = (rnd() - 0.5) * 0.16; group.add(mono);
      }
    }
    for (i = 0; i < 28; i++) {
      var a = rnd() * TAU, rad = 420 + rnd() * 2400;
      x = Math.cos(a) * rad; z = Math.sin(a) * rad;
      var s = 12 + rnd() * 20;
      addFloater(group, sc, gemGeo, gemMats[i % 4], x, ns.terrainHeight(x, z) + 120 + rnd() * 420, z, s, s * (1.3 + rnd() * 0.8), s, 0.006 + rnd() * 0.008, 10 + rnd() * 14);
    }
  }

  function buildSolarLandmarks(env, group, sc, rnd) {
    var th = theme, i;
    addRing(group, sc, 0, 640, 0, 1450, 12, 1.18, 0.1, th.primary, 0.5, 0.0025, 0);
    addRing(group, sc, 0, 760, 0, 1750, 15, 1.34, -0.14, th.warn, 0.42, 0.0018, 0);
    addRing(group, sc, 0, 880, 0, 2050, 18, 1.48, 0.06, th.secondary, 0.34, 0.0012, 0);
    var postGeo = new THREE.CylinderGeometry(0.55, 1, 1, 8);
    var postMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 1.9), fog: false });
    var panelGeo = new THREE.PlaneGeometry(1, 1);
    var panelMat = new THREE.MeshBasicMaterial({ map: solarPanelTexture(th), color: 0xffffff, side: THREE.DoubleSide, fog: false });
    var spots = scatterSpots(rnd, 15, 640, 2800, 230, 240, 2200);
    for (i = 0; i < spots.length; i++) {
      var x = spots[i].x, z = spots[i].z, baseY = ns.terrainHeight(x, z);
      var h = 150 + rnd() * 170, tilt = 0.85 + rnd() * 0.3;
      var post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, baseY + h * 0.5, z); post.scale.set(22, h, 22); group.add(post);
      var pivot = new THREE.Object3D(); pivot.position.set(x, baseY + h + 40, z);
      pivot.rotation.y = Math.atan2(-x, -z); pivot.rotation.z = tilt;
      var panel = new THREE.Mesh(panelGeo, panelMat);
      panel.rotation.x = Math.PI / 2; panel.scale.set(150 + rnd() * 50, 1, 105 + rnd() * 30);
      panel.doubleSided = true; pivot.add(panel); group.add(pivot);
      sc.floaters.push({ mesh: pivot, baseY: baseY + h + 40, phase: i * 0.7, spin: 0.0008, bob: 2.5 });
    }
    var satGeo = new THREE.CubeGeometry(1, 1, 1);
    var satMat = new THREE.MeshBasicMaterial({ color: shade(th.edge, 0.85), fog: false });
    var bodyMat = new THREE.MeshBasicMaterial({ color: shade(th.armor, 1.8), fog: false });
    for (i = 0; i < 16; i++) {
      var a = rnd() * TAU, rad = 500 + rnd() * 2300;
      x = Math.cos(a) * rad; z = Math.sin(a) * rad;
      var y = ns.terrainHeight(x, z) + 280 + rnd() * 380;
      var sat = new THREE.Object3D(); sat.position.set(x, y, z);
      var body = new THREE.Mesh(satGeo, bodyMat); body.scale.set(26, 20, 34); sat.add(body);
      for (var s = -1; s <= 1; s += 2) {
        var wing = new THREE.Mesh(satGeo, satMat);
        wing.position.x = s * 40; wing.scale.set(46, 2.4, 22); sat.add(wing);
      }
      sat.rotation.set(rnd() * 0.6, rnd() * TAU, rnd() * 0.4); group.add(sat);
      sc.floaters.push({ mesh: sat, baseY: y, phase: rnd() * TAU, spin: 0.002 + rnd() * 0.002, bob: 8 + rnd() * 8 });
    }
  }

  function buildAtmosphere(env, group, sc, rnd) {
    var th = theme, i;
    var orbGeo = new THREE.SphereGeometry(1, 8, 6);
    var orbCols = [th.primary, th.accent, th.warn];
    for (i = 0; i < 32; i++) {
      var a = rnd() * TAU, rad = 240 + rnd() * 2600;
      var x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      var mat = glowMat(orbCols[i % 3], 0.78, true), r = 4.5 + rnd() * 7;
      var mesh = new THREE.Mesh(orbGeo, mat);
      var baseY = ns.terrainHeight(x, z) + 110 + rnd() * 520;
      mesh.position.set(x, baseY, z); mesh.scale.set(r, r, r); mesh.frustumCulled = false;
      group.add(mesh);
      sc.orbs.push({ mesh: mesh, mat: mesh.material, baseY: baseY, baseOp: 0.45 + rnd() * 0.35, phase: rnd() * TAU, drift: 0.3 + rnd() * 0.8 });
    }
  }

  function makeScenery(env) {
    var rnd = seeded(pack.order * 4201 + 77);
    var sc = { towers: [], beacons: [], floaters: [], orbs: [], rings: [], ribbons: [], billboards: [] };
    var group = new THREE.Object3D(); group.name = 'trackpack:scenery';
    env.scene.add(group);
    buildTowers(env, group, sc, rnd);
    var back = theme.backdrop;
    if (back === 'aurora') buildAuroraLandmarks(env, group, sc, rnd);
    else if (back === 'magma') buildMagmaLandmarks(env, group, sc, rnd);
    else if (back === 'neon') buildNeonLandmarks(env, group, sc, rnd);
    else if (back === 'crystal') buildCryoLandmarks(env, group, sc, rnd);
    else if (back === 'solar') buildSolarLandmarks(env, group, sc, rnd);
    buildAtmosphere(env, group, sc, rnd);
    return sc;
  }

  /* ------------------------------------------------------------------ *
   * Public build/update entry points
   * ------------------------------------------------------------------ */

  ns.buildWorld = function (env) {
    if (!pack || typeof THREE === 'undefined') return null;
    var state = { arrows: [], barriers: [], road: null, sky: null, ground: null, scenery: null, time: 0 };
    state.sky = buildSky(env);
    state.ground = ns.buildGround(env);
    state.road = ns.buildRoad(env);
    var heightData = env.heightData, maps = env.maps;
    state.arrows = ns.buildArrows(env, heightData, maps);
    state.barriers = ns.buildBarriers(env, heightData, maps);
    state.scenery = makeScenery(env);
    return state;
  };

  ns.updateWorld = function (state, time, dt) {
    if (!state) return;
    state.time = time;
    var i;
    for (i = 0; i < state.arrows.length; i++) {
      var a = state.arrows[i];
      var pulse = 0.82 + 0.18 * Math.sin(time * 0.052 + a.phase);
      a.mat.opacity = a.baseOpacity * pulse;
      if (a.kind === 'jump') {
        var sc = 1 + 0.035 * Math.sin(time * 0.09 + a.phase);
        a.mesh.scale.set(sc, sc, sc);
      }
    }
    for (i = 0; i < state.barriers.length; i++) {
      var b = state.barriers[i];
      b.topMat.opacity = 0.74 + 0.24 * Math.sin(time * 0.08 + b.phase);
      for (var k = 0; k < b.beacons.length; k++) {
        var bs = 1.0 + 0.22 * Math.sin(time * 0.1 + b.phase + k * 1.4);
        b.beacons[k].scale.set(bs, 1.25 * bs, bs);
        b.beacons[k].rotation.y = time * 0.035 + k;
      }
    }
    var sc = state.scenery, j, s;
    if (sc) {
      for (j = 0; j < sc.beacons.length; j++) {
        s = sc.beacons[j];
        var pb = 0.84 + 0.16 * Math.sin(time * 0.05 + s.phase);
        s.mesh.scale.x = s.mesh.scale.z = s.scale * pb;
        s.mesh.rotation.y = time * 0.012 + s.phase;
      }
      for (j = 0; j < sc.orbs.length; j++) {
        s = sc.orbs[j];
        s.mesh.position.y = s.baseY + Math.sin(time * 0.018 + s.phase) * 16 * s.drift;
        s.mat.opacity = s.baseOp * (0.62 + 0.38 * Math.sin(time * 0.03 + s.phase));
        s.mesh.rotation.y += dt * 0.005;
      }
      for (j = 0; j < sc.floaters.length; j++) {
        s = sc.floaters[j];
        s.mesh.position.y = s.baseY + Math.sin(time * 0.022 + s.phase) * s.bob;
        s.mesh.rotation.y += dt * s.spin;
      }
      for (j = 0; j < sc.rings.length; j++) {
        s = sc.rings[j];
        s.pivot.position.y = s.baseY + Math.sin(time * 0.012 + s.phase) * s.bob;
        s.pivot.rotation.y += dt * s.spin;
        s.mat.opacity = s.baseOp * (0.74 + 0.26 * Math.sin(time * 0.035 + s.phase));
      }
      for (j = 0; j < sc.ribbons.length; j++) {
        s = sc.ribbons[j];
        s.pivot.rotation.y += dt * s.speed;
        s.mat.opacity = s.baseOp * (0.68 + 0.32 * Math.sin(time * 0.022 + s.phase));
      }
      for (j = 0; j < sc.billboards.length; j++) {
        s = sc.billboards[j];
        s.mat.opacity = s.baseOp * (0.8 + 0.2 * Math.sin(time * 0.055 + s.phase));
      }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
