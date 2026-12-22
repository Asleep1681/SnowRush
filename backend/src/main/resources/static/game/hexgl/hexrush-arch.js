/*
 * HexRush · Aurora Vertigo — Sculta architecture art direction.
 *
 * Places the original hard-surface models built in design/sculta/:
 *   aurora_crown    → hero start / finish monument at gate 0
 *   aegis_gate      → 7 armoured checkpoint halos + 4 short-cut needle crowns
 *   frost_sentinel  → paired anti-grav trackside beacons around the lap
 *   aurora_citadel  → five floating lotus-reactor sanctuaries in the skyline
 *
 * Purely decorative: no collision / height-map data is modified here.
 */
(function () {
  var bk = window.bkcore = window.bkcore || {};
  var hexgl = bk.hexgl = bk.hexgl || {};
  var arch = hexgl.hexrushArchitecture = {};
  var TAU = Math.PI * 2;

  // Five hand-placed sanctuaries. Positions were chosen from the live route
  // centreline for open sky, strong forward visibility and varied elevation.
  var CITADELS = [
    { id: 'nexus',      x: 30,    z: -20,   baseY: 300, scale: 2.05, accent: 0x53eaff, yaw: 0.25, phase: 0.3, bob: 2.2, bobSpeed: 0.020, swaySpeed: 0.00016, sway: 0.10 },
    { id: 'vesper',     x: -2380, z: 640,   baseY: 350, scale: 1.42, accent: 0xa58cff, yaw: 0.52, phase: 1.8, bob: 1.6, bobSpeed: 0.024, swaySpeed: 0.00012, sway: -0.08 },
    { id: 'helion',     x: 2360,  z: -1040, baseY: 640, scale: 1.54, accent: 0x5bdcff, yaw: 0.12, phase: 3.4, bob: 2.0, bobSpeed: 0.018, swaySpeed: 0.00014, sway: 0.09 },
    { id: 'solaris',    x: 2400,  z: -2280, baseY: 310, scale: 1.78, accent: 0xffb35a, yaw: 0.36, phase: 4.9, bob: 2.4, bobSpeed: 0.017, swaySpeed: 0.00011, sway: -0.06 },
    { id: 'borealis',   x: 1820,  z: 2280,  baseY: 500, scale: 1.34, accent: 0x61ffd1, yaw: 0.08, phase: 2.6, bob: 1.5, bobSpeed: 0.023, swaySpeed: 0.00013, sway: 0.07 }
  ];

  // Sentinel rows: every 8th route sample unless it crowds a gate or a
  // shortcut mouth. Both sides receive a beacon, face turned inward.
  var SENTINEL_STEP = 8;
  var SENTINEL_START = 13;
  var SENTINEL_SCALE = 0.66;
  var SENTINEL_OFFSET = 23.5;
  var SENTINEL_ACCENTS = [0x4cecff, 0xffb35c, 0x62e6ff];

  function angularDistance(a, b) {
    var d = Math.abs(a - b) % TAU;
    return d > Math.PI ? TAU - d : d;
  }

  arch.sites = CITADELS;
  arch.sentinelConfig = { step: SENTINEL_STEP, start: SENTINEL_START, scale: SENTINEL_SCALE, offset: SENTINEL_OFFSET };

  /**
   * env: { scene, ctx, refs, DATA, shortcuts, routeAt, meshHeightAt, heightData, maps, quality }
   */
  arch.build = function (env) {
    var sculpt = hexgl.hexrushSculpt;
    if (!sculpt || !sculpt.available()) return null;
    var scene = env.scene, refs = env.refs, DATA = env.DATA, shortcuts = env.shortcuts;
    var routeAt = env.routeAt, heightAt = env.meshHeightAt, heightData = env.heightData, maps = env.maps;
    var out = { gates: [], sentinels: [], citadels: [], crown: null, shortcutOrnaments: [], stats: {} };
    var i, side;

    // The 2000s Cityscape blocks and START billboard are retired only when the
    // original replacement architecture is present; stock fallback stays intact.
    ['scrapers1', 'scrapers2', 'start', 'startbanner'].forEach(function (key) {
      if (refs[key]) refs[key].visible = false;
    });

    // ── 8 main-line gates: first is the Crown monument, others Aegis halos ──
    for (i = 0; i < DATA.gates.length; i++) {
      var gd = DATA.gates[i];
      var gp = routeAt(gd.s);
      var gp2 = routeAt((gd.s + 0.012) % 1);
      var gx = gp2.x - gp.x, gz = gp2.z - gp.z;
      var gl = Math.sqrt(gx * gx + gz * gz) || 1;
      gx /= gl; gz /= gl;
      var gy = heightAt(heightData, maps, gp.x, gp.z);
      var gate = new THREE.Object3D();
      gate.name = i === 0 ? 'sculta:crown-monument' : 'sculta:aegis-gate-' + i;
      // Local +Z carries the detailed face; aim it against travel so the
      // incoming pilot sees the luminous inlays and typography.
      gate.rotation.y = Math.atan2(-gx, -gz);
      if (i === 0) {
        var crown = sculpt.build('aurora_crown', { accent: gd.color });
        gate.position.set(gp.x, gy, gp.z);
        gate.add(crown);
        scene.add(gate);
        out.crown = crown;
        out.gates.push({ group: gate, crown: true, sculpt: true, ring: null, halo: null, pivot: null, baseY: gy, phase: 0.4 });
      } else {
        var gateScale = gd.r / 100;
        var armor = sculpt.build('aegis_gate', { accent: gd.color, scale: gateScale });
        gate.position.set(gp.x, gy + gd.r * 0.52, gp.z);
        gate.add(armor);
        scene.add(gate);
        out.gates.push({ group: gate, crown: false, sculpt: true, ring: null, halo: null, pivot: null, baseScale: gateScale, baseY: gate.position.y, phase: i * 0.77, speed: 0.55 + (i % 3) * 0.12 });
      }
    }

    // ── four short-cut mouths get a scaled-down Aegis needle crown ──────────
    for (i = 0; i < shortcuts.length; i++) {
      var s = shortcuts[i], def = s.def, entry = s.world[0];
      var ornScale = 0.168;
      var ornament = sculpt.build('aegis_gate', { accent: def.color, scale: ornScale });
      ornament.name = 'sculta:needle-' + def.id;
      // bezierTangent points into the bridge; the detail side looks back out
      // toward the main-line pilot approaching the throat.
      var dt = (function () {
        var a = 1 - 0.1;
        var tx = 2 * a * (def.control[0] - def.entry[0]) + 2 * 0.1 * (def.exit[0] - def.control[0]);
        var tz = 2 * a * (def.control[1] - def.entry[1]) + 2 * 0.1 * (def.exit[1] - def.control[1]);
        var l = Math.sqrt(tx * tx + tz * tz) || 1;
        return { x: tx / l, z: tz / l };
      })();
      ornament.rotation.y = Math.atan2(-dt.x, -dt.z);
      ornament.position.set(entry.x, entry.y + 22.5, entry.z);
      scene.add(ornament);
      s.needle = ornament;
      out.shortcutOrnaments.push(ornament);
      out.gates.push({ ornament: ornament, baseScale: ornScale, baseY: ornament.position.y, phase: i * 1.43, speed: 0.75 + i * 0.09 });
    }

    // ── Frost Sentinel pairs along the main guideway ─────────────────────────
    var route = DATA.route, routeN = route.length - 1;
    var gateIdx = DATA.gates.map(function (g) { return g.s * routeN; });
    function crowdsGate(idx) {
      for (var g = 0; g < gateIdx.length; g++) {
        var d = Math.abs(idx - gateIdx[g]);
        d = Math.min(d, routeN - d);
        if (d < 6.8) return true;
      }
      return false;
    }
    function crowdsShortcut(x, z) {
      for (var k = 0; k < shortcuts.length; k++) {
        var d = shortcuts[k].def;
        var checks = [d.entry, d.control, d.exit];
        for (var c = 0; c < checks.length; c++) {
          if (Math.hypot(x - checks[c][0], z - checks[c][1]) < 95) return true;
        }
      }
      return false;
    }
    var pair = 0;
    for (var ri = SENTINEL_START; ri < routeN; ri += SENTINEL_STEP) {
      if (crowdsGate(ri)) continue;
      var rp = routeAt(ri / routeN);
      var ra = route[Math.max(0, ri - 1)], rb = route[(ri + 1) % routeN];
      var rtx = rb[0] - ra[0], rtz = rb[1] - ra[1];
      var rl = Math.sqrt(rtx * rtx + rtz * rtz) || 1;
      rtx /= rl; rtz /= rl;
      var ry = heightAt(heightData, maps, rp.x, rp.z);
      // Skip a sample if either side is too close to a shortcut mouth.
      var pL = { x: rp.x - rtz * (rp.w * 0.5 + SENTINEL_OFFSET), z: rp.z + rtx * (rp.w * 0.5 + SENTINEL_OFFSET) };
      var pR = { x: rp.x + rtz * (rp.w * 0.5 + SENTINEL_OFFSET), z: rp.z - rtx * (rp.w * 0.5 + SENTINEL_OFFSET) };
      if (crowdsShortcut(pL.x, pL.z) || crowdsShortcut(pR.x, pR.z)) continue;
      var accent = SENTINEL_ACCENTS[pair % SENTINEL_ACCENTS.length];
      for (side = -1; side <= 1; side += 2) {
        var px = side < 0 ? pL.x : pR.x, pz = side < 0 ? pL.z : pR.z;
        var beacon = sculpt.build('frost_sentinel', { accent: accent, scale: SENTINEL_SCALE });
        beacon.name = 'sculta:frost-sentinel-' + pair + (side < 0 ? 'L' : 'R');
        beacon.position.set(px, ry + 8.2, pz);
        // Face the approaching pilot, canted gently toward the racing line.
        beacon.rotation.y = Math.atan2(-rtx, -rtz) + side * 0.12;
        scene.add(beacon);
        out.sentinels.push({ group: beacon, baseY: beacon.position.y, phase: pair * 0.73 + (side > 0 ? 1.1 : 0), speed: 0.82 + (pair % 4) * 0.07 });
      }
      pair++;
    }

    // ── floating lotus-reactor sanctuaries ───────────────────────────────────
    for (i = 0; i < CITADELS.length; i++) {
      var c = CITADELS[i];
      var tower = sculpt.build('aurora_citadel', { accent: c.accent, scale: c.scale });
      tower.name = 'sculta:citadel-' + c.id;
      tower.position.set(c.x, c.baseY, c.z);
      tower.rotation.y = c.yaw;
      scene.add(tower);
      out.citadels.push({ group: tower, baseY: c.baseY, baseYaw: c.yaw, phase: c.phase, bob: c.bob, bobSpeed: c.bobSpeed, sway: c.sway, swaySpeed: c.swaySpeed });
    }

    out.stats = { gates: out.gates.length, sentinels: out.sentinels.length, citadels: out.citadels.length, models: 4 };
    return out;
  };

  /** Subtle levitation / pulse motion. Called once per rendered frame. */
  arch.update = function (state, time, dt) {
    var s, i;
    if (state.sentinels) {
      for (i = 0; i < state.sentinels.length; i++) {
        s = state.sentinels[i];
        s.group.position.y = s.baseY + Math.sin(time * 0.035 * s.speed + s.phase) * 0.9;
      }
    }
    if (state.citadels) {
      for (i = 0; i < state.citadels.length; i++) {
        s = state.citadels[i];
        s.group.position.y = s.baseY + Math.sin(time * s.bobSpeed + s.phase) * s.bob;
        s.group.rotation.y = s.baseYaw + Math.sin(time * s.swaySpeed + s.phase) * s.sway;
      }
    }
  };

  /** Read-only light helper used by the HUD/gallery, returns null when absent. */
  arch.summary = function (state) {
    if (!state) return null;
    return { gates: state.gates.length, sentinels: state.sentinels.length, citadels: state.citadels.length };
  };
})();
