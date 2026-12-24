/*
 * HexRush v7 · checkpoint timing + physical-looking sector gantries.
 *
 * The tracker is pure geometry and has no THREE dependency, so Node tests can
 * drive a ship around the whole lap deterministically. A lap only counts after
 * crossing CHECKPOINT 01 → 02 → 03 in order and then the FINISH plane beneath
 * the Aurora Crown. The START grid is explicitly signposted and obstacle-free.
 *
 * Gameplay.js owns lap/timer state and calls ns.update(gameplay); arena build
 * calls ns.build(env) for the gantry artwork and ns.updateVisual() per frame.
 */
(function (root) {
  'use strict';
  var bk = root.bkcore = root.bkcore || {};
  if (!bk.hexgl) bk.hexgl = {};
  var ns = bk.hexgl.hexrushSectors = {};
  var DATA = root.HEXRUSH_CIRCUIT_V7 || null;
  var TAU = Math.PI * 2;
  var PASSED = 0x63ffc6;

  function trackTitle() {
    var t = root.HEXRUSH_ACTIVE_TRACK;
    return (t && t.name) ? String(t.name) : 'AURORA VERTIGO';
  }

  function gateMath(g) {
    return {
      id: g.id, label: g.label, halfWidth: g.halfWidth,
      archHalfWidth: g.archHalfWidth || g.halfWidth,
      x: g.x, z: g.z, tx: g.tx, tz: g.tz, rx: g.rx, rz: g.rz
    };
  }

  function forward(g, p) {
    return (p.x - g.x) * g.tx + (p.z - g.z) * g.tz;
  }
  function lateral(g, p) {
    return (p.x - g.x) * g.rx + (p.z - g.z) * g.rz;
  }
  function forwardCrossed(g, prev, cur) {
    // Crossing from strictly behind to on/over the plane in travel direction.
    return forward(g, prev) < 0 && forward(g, cur) >= 0;
  }

  /** Pure, deterministic checkpoint state machine. */
  ns.createTracker = function (data) {
    if (!data) throw new Error('HEXRUSH_CIRCUIT_V7 is not loaded');
    var cps = (data.checkpoints || []).map(gateMath);
    var finish = gateMath(data.finish);
    var total = cps.length;
    var state = { nextCheckpoint: 0, next: 0, lapsCompleted: 0, nextLap: 1, prev: null };
    var tracker = {
      reset: function (x, z) {
        state.nextCheckpoint = 0; state.next = 0; state.lapsCompleted = 0; state.nextLap = 1;
        state.prev = { x: Number(x) || 0, z: Number(z) || 0 };
      },
      /**
       * Move from previous position to (x,z). Returns null or one event:
       *   { type: 'checkpoint', checkpoint: 1..N, index: 0..N-1, id, atMs }
       *   { type: 'lap', lap, atMs }
       */
      update: function (x, z, atMs) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
        var cur = { x: x, z: z };
        if (!state.prev) { state.prev = cur; return null; }
        var prev = state.prev;
        var event = null;
        if (state.nextCheckpoint < total) {
          var cp = cps[state.nextCheckpoint];
          if (forwardCrossed(cp, prev, cur) && Math.abs(lateral(cp, cur)) <= cp.halfWidth) {
            event = {
              type: 'checkpoint', checkpoint: state.nextCheckpoint + 1,
              index: state.nextCheckpoint, id: cp.id, label: cp.label, atMs: Number(atMs) || 0
            };
            state.nextCheckpoint++;
            state.next = state.nextCheckpoint;
          }
        } else if (forwardCrossed(finish, prev, cur) && Math.abs(lateral(finish, cur)) <= finish.halfWidth) {
          state.lapsCompleted++;
          event = {
            type: 'lap', lap: state.lapsCompleted, id: finish.id, label: finish.label,
            atMs: Number(atMs) || 0
          };
          state.nextLap = state.nextCheckpoint = state.next = 0;
          // nextCheckpoint resets to zero while nextLap's completed counter
          // keeps the total. `nextLap` is derived below for clarity.
          state.nextLap = state.lapsCompleted + 1;
        }
        state.prev = cur;
        return event;
      },
      current: function () {
        return {
          nextCheckpoint: state.nextCheckpoint,
          next: state.nextCheckpoint,
          checkpointsPassed: state.nextCheckpoint,
          lapsCompleted: state.lapsCompleted,
          nextLap: state.lapsCompleted + 1
        };
      }
    };
    return tracker;
  };

  function ensure(gameplay) {
    if (!gameplay._hrSectors) gameplay._hrSectors = ns.createTracker(DATA);
    return gameplay._hrSectors;
  }

  /** Called on every racing physics tick by Gameplay.timeattack. */
  ns.reset = function (gameplay) {
    var ship = gameplay.shipControls;
    var p = ship && ship.dummy && ship.dummy.position;
    var tr = ensure(gameplay);
    tr.reset(p ? p.x : DATA.start.x, p ? p.z : DATA.start.z);
    gameplay._hrLastSector = null;
  };

  ns.update = function (gameplay) {
    var tr = ensure(gameplay);
    var p = gameplay.shipControls.dummy.position;
    var evt = tr.update(p.x, p.z, gameplay.timer.time.elapsed);
    if (evt) {
      gameplay._hrLastSector = evt;
      if (typeof gameplay.onHexRushSector === 'function') gameplay.onHexRushSector(evt);
    }
    return evt;
  };

  /* ------------------------------------------------------------------ *
   * Browser-only gantry artwork (skipped entirely in Node tests)
   * ------------------------------------------------------------------ */

  function cssHex(n) { return '#' + ('000000' + Number(n).toString(16)).slice(-6); }
  function rawDeck(heightData, maps, x, z) {
    var px = Math.round(maps.width / 2 + x * maps.ratio);
    var py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return null;
    var i = (py * maps.width + px) * 4;
    var v = heightData[i] + heightData[i + 1] * 255 + heightData[i + 2] * 65025;
    return v < 16777 ? v / 10 - 1 : null;
  }

  /** Lateral reach of the pavement from a gate centre along its right vector. */
  function deckReach(gd, sign, heightData, maps) {
    var last = 0, gap = 0;
    for (var o = 0.25; o <= 110; o += 0.25) {
      var y = rawDeck(heightData, maps, gd.x + gd.rx * sign * o, gd.z + gd.rz * sign * o);
      if (y !== null) { last = o; gap = 0; }
      else {
        gap += 0.25;
        if (gap > 3.0) break; // bridge one quantised pixel, stop at the sky
      }
    }
    return last;
  }

  function signTexture(gd, accent, kind) {
    var c = document.createElement('canvas');
    c.width = 1024; c.height = 256;
    var g = c.getContext('2d');
    var col = cssHex(accent);
    g.clearRect(0, 0, c.width, c.height);
    // Chamfered holographic plate. Gradient fill is opaque enough to read
    // over bright clouds and dark architecture alike.
    g.beginPath();
    g.moveTo(34, 5); g.lineTo(958, 5); g.lineTo(1019, 66); g.lineTo(1019, 190);
    g.lineTo(958, 251); g.lineTo(34, 251); g.lineTo(5, 190); g.lineTo(5, 66); g.closePath();
    var bg = g.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, 'rgba(7,25,44,0.97)'); bg.addColorStop(0.5, 'rgba(4,15,31,0.98)'); bg.addColorStop(1, 'rgba(8,26,43,0.97)');
    g.fillStyle = bg; g.fill();
    g.lineWidth = 5; g.strokeStyle = col; g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(211,246,255,0.65)';
    g.beginPath(); g.moveTo(42, 16); g.lineTo(952, 16); g.moveTo(42, 240); g.lineTo(952, 240); g.stroke();
    // Corner hazard bars in the gate's accent colour.
    g.fillStyle = col;
    g.beginPath(); g.moveTo(23, 65); g.lineTo(40, 48); g.lineTo(40, 209); g.lineTo(23, 192); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(1001, 65); g.lineTo(984, 48); g.lineTo(984, 209); g.lineTo(1001, 192); g.closePath(); g.fill();
    // Eyebrow
    var title = trackTitle();
    var eyebrow = kind === 'start' ? title + '  //  LAUNCH GRID'
      : kind === 'finish' ? title + '  //  TIMING PLANE' : title + '  //  SECTOR TIMING';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 23px "Bahnschrift", "Segoe UI", sans-serif';
    g.fillStyle = 'rgba(163,229,249,0.82)';
    g.fillText(eyebrow, 512, 46);
    // Main word
    var isCJK = kind === 'sector';
    g.save();
    g.shadowColor = col; g.shadowBlur = 18;
    g.font = '900 103px "Bahnschrift", "Arial Narrow", "Microsoft YaHei", sans-serif';
    g.fillStyle = '#f5fcff';
    var main = gd.label || 'CHECKPOINT';
    if (main.length > 12) g.font = '900 94px "Bahnschrift", "Arial Narrow", sans-serif';
    g.fillText(main, 512, 126);
    g.restore();
    // Subtitle (Chinese + English). CJK glyphs fall back to Microsoft YaHei.
    g.font = '600 28px "Microsoft YaHei", "Bahnschrift", sans-serif';
    g.fillStyle = col;
    g.fillText(gd.labelZh + '   ·   ' + (gd.nameEn || (kind === 'start' ? 'START LINE' : kind === 'finish' ? 'FINISH LINE' : 'SECTOR')), 512, 204);
    // accent dots
    g.fillStyle = col;
    g.beginPath(); g.arc(103, 46, 3.5, 0, TAU); g.fill();
    g.beginPath(); g.arc(921, 46, 3.5, 0, TAU); g.fill();
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  function checkerTexture() {
    var c = document.createElement('canvas');
    c.width = 1024; c.height = 96;
    var g = c.getContext('2d');
    var cols = 32, rows = 3;
    for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 === 0 ? 'rgba(245,252,255,0.96)' : 'rgba(5,18,32,0.95)';
      g.fillRect(x * 1024 / cols, y * 96 / rows, 1024 / cols + 1, 96 / rows + 1);
    }
    g.strokeStyle = '#ffd36b'; g.lineWidth = 4;
    g.strokeRect(2, 2, 1020, 92);
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  /**
   * r53's PlaneGeometry is horizontal (XZ), which made transparent signs
   * edge-on to the chase camera. Build an upright XY billboard instead.
   * In gate-local space the pilot's screen-right is -X, so U increases
   * along -X; the face normal points toward the approaching pilot (-Z).
   */
  function signGeometry(width, height) {
    var hw = width * 0.5, hh = height * 0.5;
    var geo = new THREE.Geometry();
    geo.vertices.push(
      new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(-hw, hh, 0), new THREE.Vector3(hw, hh, 0)
    );
    geo.faces.push(new THREE.Face3(0, 1, 2), new THREE.Face3(0, 2, 3));
    geo.faceVertexUvs = [[
      [new THREE.UV(0, 0), new THREE.UV(1, 0), new THREE.UV(1, 1)],
      [new THREE.UV(0, 0), new THREE.UV(1, 1), new THREE.UV(0, 1)]
    ]];
    geo.computeFaceNormals();
    return geo;
  }

  function buildGate(scene, gd, kind, index, shared, heightData, maps) {
    var deckY = rawDeck(heightData, maps, gd.x, gd.z);
    var gy = deckY === null ? 0 : deckY;
    // v7.2: the visual arch is wider than the old 60 half-width so the pylon
    // feet stand beside the real deck edge instead of inside the outer lane.
    var archHW = gd.archHalfWidth || gd.halfWidth;
    var group = new THREE.Object3D();
    group.name = 'v7-gate:' + gd.id;
    group.position.set(gd.x, gy, gd.z);
    group.rotation.y = Math.atan2(gd.tx, gd.tz);
    scene.add(group);

    var accent = gd.color;
    var lightMat = new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0.92, fog: false,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    var gemMat = new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0.98, fog: false, depthWrite: false
    });
    var curtainMat = new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0.06, fog: false, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    var out = { kind: kind, index: index, accent: accent, lightMat: lightMat, gemMat: gemMat, curtainMat: curtainMat, group: group, gems: [], signMat: null, active: true };

    if (kind === 'finish') {
      // The Aurora Crown is the finish monument. A hanging luminous plate
      // makes the timing line unmistakable without burying its silhouette.
      var signMatF = new THREE.MeshBasicMaterial({
        map: signTexture(gd, accent, 'finish'), transparent: true, side: THREE.DoubleSide,
        depthWrite: false, fog: false
      });
      var plate = new THREE.Mesh(signGeometry(62, 15.5), signMatF);
      plate.position.set(0, 34, -5.2);
      plate.doubleSided = true;
      group.add(plate);
      out.signMat = signMatF;

      // Crown centre jewel: warm golden beacon which pulses when the final
      // sector is cleared and the finish becomes the active target.
      var finGem = new THREE.Mesh(new THREE.OctahedronGeometry(5.3, 0), gemMat);
      finGem.position.set(0, 49, -5.0); finGem.doubleSided = true;
      group.add(finGem); out.gems.push(finGem);
      for (var fg = -1; fg <= 1; fg += 2) {
        var finBar = new THREE.Mesh(new THREE.CubeGeometry(1.1, 20, 1.1), lightMat);
        finBar.position.set(fg * 33, 39, -5.1); finBar.doubleSided = true; group.add(finBar);
      }
      // Checkered timing line across the complete drivable width.
      var stripe = buildFinishStripe(gd, gy, heightData, maps);
      if (stripe) group.add(stripe);
      return out;
    }

    var pylonX = archHW + 6.6;
    // Kept low enough that the whole arch + sign stay in the chase-camera
    // frame even on uphill bends, while leaving >20 units for the ship.
    var pylonH = 34;
    for (var side = -1; side <= 1; side += 2) {
      var foot = new THREE.Mesh(new THREE.CubeGeometry(13.5, 10, 17), shared.foot);
      foot.position.set(side * pylonX, -1.6, 0); group.add(foot);
      var pylon = new THREE.Mesh(new THREE.CubeGeometry(6.8, pylonH, 9.2), shared.armor);
      pylon.position.set(side * pylonX, pylonH / 2 + 2.0, 0); group.add(pylon);
      var ceramic = new THREE.Mesh(new THREE.CubeGeometry(3.6, pylonH - 12, 1.1), shared.ice);
      ceramic.position.set(side * pylonX, pylonH / 2 + 2.4, -4.85); group.add(ceramic);
      // Incoming-face vertical light blade + inner-edge guide strip.
      var blade = new THREE.Mesh(new THREE.CubeGeometry(1.05, pylonH - 20, 0.5), lightMat);
      blade.position.set(side * pylonX, pylonH / 2 + 1.2, -5.55); blade.doubleSided = true; group.add(blade);
      var inner = new THREE.Mesh(new THREE.CubeGeometry(0.65, pylonH - 13, 1.6), lightMat);
      inner.position.set(side * (pylonX - 3.55), pylonH / 2 + 2.1, -2.4); inner.doubleSided = true; group.add(inner);
      // Hovering diamond crown above each pylon.
      var gem = new THREE.Mesh(new THREE.OctahedronGeometry(3.7, 0), gemMat);
      gem.position.set(side * pylonX, pylonH + 11.5, 0); gem.doubleSided = true; gem.scale.set(0.76, 1.25, 0.76);
      group.add(gem); out.gems.push(gem);
    }
    var beamW = (pylonX + 3.4) * 2;
    var beamY = pylonH + 2.4;
    var beam = new THREE.Mesh(new THREE.CubeGeometry(beamW, 4.2, 6.7), shared.armor);
    beam.position.set(0, beamY, 0); group.add(beam);
    var beamIce = new THREE.Mesh(new THREE.CubeGeometry(beamW - 10, 0.7, 0.38), shared.ice);
    beamIce.position.set(0, beamY + 1.2, -3.5); group.add(beamIce);
    var bar = new THREE.Mesh(new THREE.CubeGeometry(beamW - 20, 0.62, 0.42), lightMat);
    bar.position.set(0, beamY - 1.45, -3.55); bar.doubleSided = true; group.add(bar);
    var signMat = new THREE.MeshBasicMaterial({
      map: signTexture(gd, accent, kind === 'start' ? 'start' : 'sector'), transparent: true,
      side: THREE.DoubleSide, depthWrite: false, fog: false
    });
    var sign = new THREE.Mesh(signGeometry(62, 15.5), signMat);
    sign.position.set(0, beamY - 10.1, -3.75);
    sign.doubleSided = true;
    group.add(sign);
    out.signMat = signMat;

    // Light curtain across the middle of the road; brighter on the next
    // required checkpoint, green once its timing plane has been cleared.
    if (kind === 'sector') {
      var curtain = new THREE.Mesh(new THREE.PlaneGeometry(archHW * 2 - 6, 32), curtainMat);
      curtain.position.set(0, 16.9, 0.6); curtain.doubleSided = true; curtain.frustumCulled = false;
      group.add(curtain); out.curtain = curtain;
      for (var li = -3; li <= 3; li++) {
        var strand = new THREE.Mesh(new THREE.CubeGeometry(0.28, 30, 0.28), lightMat);
        strand.position.set(li * (archHW * 2 - 12) / 7, 16.9, 0.62);
        strand.doubleSided = true; group.add(strand);
      }
    }
    return out;
  }

  function buildFinishStripe(gd, gy, heightData, maps) {
    var geo = new THREE.Geometry();
    var uvs = [];
    geo.faceVertexUvs = [uvs];
    // v7.2: span the measured finish deck (it is asymmetric: ~70 on the left,
    // ~55 on the right) instead of a fixed +/-57 that left the outer lane bare.
    var leftReach = deckReach(gd, -1, heightData, maps);
    var rightReach = deckReach(gd, 1, heightData, maps);
    var lo = -(leftReach > 1 ? leftReach - 0.3 : 57);
    var hi = rightReach > 1 ? rightReach - 0.3 : 57;
    var cols = 30, halfL = 3.0, i, j;
    var lxAt = [], yAt = [];
    for (i = 0; i <= cols; i++) {
      var lx = lo + (hi - lo) * (i / cols);
      var wy0 = rawDeck(heightData, maps, gd.x + gd.rx * lx - gd.tx * halfL, gd.z + gd.rz * lx - gd.tz * halfL);
      var wy1 = rawDeck(heightData, maps, gd.x + gd.rx * lx + gd.tx * halfL, gd.z + gd.rz * lx + gd.tz * halfL);
      lxAt.push(lx); yAt.push(wy0 === null ? null : wy0); yAt.push(wy1 === null ? null : wy1);
    }
    for (i = 0; i <= cols; i++) {
      lx = lxAt[i];
      for (j = 0; j < 2; j++) {
        var lz = j === 0 ? -halfL : halfL;
        var wy = yAt[i * 2 + j];
        var y = (wy === null ? gy - 1.0 : wy) + 1.21 - gy;
        geo.vertices.push(new THREE.Vector3(lx, y, lz));
      }
    }
    for (i = 0; i < cols; i++) {
      var a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      var u0 = i / cols, u1 = (i + 1) / cols;
      geo.faces.push(new THREE.Face3(a, b, d)); uvs.push([new THREE.UV(u0, 0), new THREE.UV(u0, 1), new THREE.UV(u1, 1)]);
      geo.faces.push(new THREE.Face3(a, d, c)); uvs.push([new THREE.UV(u0, 0), new THREE.UV(u1, 1), new THREE.UV(u1, 0)]);
    }
    geo.computeFaceNormals();
    var mat = new THREE.MeshBasicMaterial({ map: checkerTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.doubleSided = true; mesh.frustumCulled = false;
    return mesh;
  }

  ns.build = function (env) {
    if (!DATA || typeof THREE === 'undefined') return null;
    var heightData = env.heightData, maps = env.maps, scene = env.scene;
    var armor = new THREE.MeshPhongMaterial({ color: 0x0c2238, ambient: 0x17344d, emissive: 0x030a14, specular: 0x88cff4, shininess: 66 });
    armor.side = THREE.DoubleSide;
    var ice = new THREE.MeshPhongMaterial({ color: 0x74b7d6, ambient: 0x315d74, emissive: 0x071722, specular: 0xe7f8ff, shininess: 86 });
    ice.side = THREE.DoubleSide;
    var foot = new THREE.MeshPhongMaterial({ color: 0x071726, ambient: 0x143048, specular: 0x7fc3e0, shininess: 36 });
    foot.side = THREE.DoubleSide;
    var shared = { armor: armor, ice: ice, foot: foot };
    var state = { gates: [], sectors: [], finish: null, start: null, time: 0 };
    state.start = buildGate(scene, DATA.start, 'start', -1, shared, heightData, maps);
    state.gates.push(state.start);
    for (var i = 0; i < DATA.checkpoints.length; i++) {
      var g = buildGate(scene, DATA.checkpoints[i], 'sector', i, shared, heightData, maps);
      state.sectors.push(g); state.gates.push(g);
    }
    state.finish = buildGate(scene, DATA.finish, 'finish', DATA.checkpoints.length, shared, heightData, maps);
    state.gates.push(state.finish);
    return state;
  };

  /** Update light state from the local checkpoint tracker. */
  ns.updateVisual = function (state, ctx, time) {
    if (!state || !ctx) return;
    var gameplay = ctx.gameplay;
    var tracker = gameplay && gameplay._hrSectors;
    var next = tracker ? tracker.current().nextCheckpoint : 0;
    var total = state.sectors.length;
    var pulse = 0.5 + 0.5 * Math.sin(time * 0.06);
    var running = gameplay && gameplay.step >= 4 && gameplay.step < 100;
    for (var i = 0; i < state.gates.length; i++) {
      var g = state.gates[i];
      var lit, color, opacity;
      if (g.kind === 'start') {
        color = 0x62eaff; lit = true; opacity = 0.76 + 0.13 * pulse;
      } else if (g.kind === 'finish') {
        color = g.accent; lit = next >= total; opacity = lit ? 0.94 + 0.06 * pulse : 0.42;
      } else if (g.index < next) {
        color = PASSED; lit = true; opacity = 0.66;
      } else if (g.index === next) {
        color = g.accent; lit = true; opacity = 0.90 + 0.10 * pulse;
      } else {
        color = g.accent; lit = false; opacity = 0.34;
      }
      g.lightMat.color.setHex(color);
      g.lightMat.opacity = opacity;
      g.gemMat.color.setHex(color);
      g.gemMat.opacity = lit ? 0.92 : 0.38;
      if (g.curtainMat) {
        g.curtainMat.color.setHex(color);
        g.curtainMat.opacity = g.index === next ? (running ? 0.055 + 0.05 * pulse : 0.055) : (g.index < next ? 0.014 : 0.012);
      }
      for (var k = 0; k < g.gems.length; k++) {
        var gem = g.gems[k];
        gem.rotation.y = time * 0.012 + i * 0.8;
        var sc = 0.88 + (g.index === next || g.kind !== 'sector' ? 0.16 * pulse : 0.03 * pulse);
        gem.scale.set(0.76 * sc, 1.25 * sc, 0.76 * sc);
      }
    }
  };

  /** Read-only helper for tests and browser automation. */
  ns.describe = function () {
    if (!DATA) return null;
    return { start: DATA.start.label, finish: DATA.finish.label, checkpoints: DATA.checkpoints.map(function (c) { return c.label; }) };
  };
})(typeof window !== 'undefined' ? window : globalThis);
