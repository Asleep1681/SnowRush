/*
 * HexRush v5 · MAGLEAP — wide-deck flight ramps (visuals + flight preparation).
 *
 * Replaces the four v3/v4 narrow sky-bridge shortcuts. Nothing bridges the
 * gap any more: a raised kicker on the wide runway launches the ship along a
 * straight plan chord + parabolic altitude arc onto the opposite road bank.
 * `prepare()` paints only the local ramp footprints into the live maps and
 * attaches a jumpSystem to ShipControls (flight integration lives there).
 * `build()` adds original procedural geometry/textures for ramps, signs and
 * landing pads. Gameplay is optional: missing the ramp leaves the wide road.
 */
(function () {
  var bkcore = window.bkcore = window.bkcore || {};
  var hexgl = bkcore.hexgl = bkcore.hexgl || {};
  var J = window.HEXRUSH_JUMPS || null;
  var ns = hexgl.hexrushJumps = {};
  var TAU = Math.PI * 2;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function decodeHeight(data, i) { return data[i] + data[i + 1] * 255 + data[i + 2] * 65025; }
  function encodeHeight(data, i, value) {
    var v = Math.max(0, Math.min(16777215, Math.round(value)));
    data[i] = v & 255; data[i + 1] = (v >> 8) & 255; data[i + 2] = (v >> 16) & 255;
  }
  function pixelIndex(x, z, maps) {
    var px = Math.round(maps.width / 2 + x * maps.ratio);
    var py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return -1;
    return py * maps.width + px;
  }
  function deckAt(heightData, maps, x, z) {
    var idx = pixelIndex(x, z, maps);
    if (idx < 0) return 400;
    var v = decodeHeight(heightData, idx * 4);
    return v < 16777 ? v / 10 - 1 : 400;
  }
  function bezier(sc, t) {
    var a = 1 - t;
    return {
      x: a * a * sc.entry[0] + 2 * a * t * sc.control[0] + t * t * sc.exit[0],
      z: a * a * sc.entry[1] + 2 * a * t * sc.control[1] + t * t * sc.exit[1]
    };
  }
  function hexColor(n) { return '#' + ('000000' + (n >>> 0).toString(16)).slice(-6); }

  // Direction of travel on the ordered main centreline nearest to (x,z).
  // Landing along this tangent (instead of raw chord heading) is what keeps
  // the ship on the opposite carriageway after touchdown.
  function nearestRouteTangent(route, x, z) {
    var N = route.length - 1, best = 0, bestD = 1e30;
    for (var i = 0; i < N; i++) {
      var dx = route[i][0] - x, dz = route[i][1] - z, d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    var prev = route[(best - 1 + N) % N], next = route[(best + 1) % N];
    var tx = next[0] - prev[0], tz = next[1] - prev[1], l = Math.sqrt(tx * tx + tz * tz) || 1;
    return { x: tx / l, z: tz / l, index: best };
  }

  ns.available = function () { return !!J && Array.isArray(J.jumps); };
  ns.config = J;

  /**
   * v8 track packs ship kicker wedges and landing decks already baked into
   * collision.png / height.png (tools/build-tracks.py), so nothing is painted
   * at runtime: the prebaked ramp descriptors are adapted straight to the
   * ShipControls jump system.
   */
  function preparePrebaked(env) {
    var cfg = J.ramp, src = J.ramps || J.jumps || [], ramps = [];
    for (var i = 0; i < src.length; i++) {
      var jd = src[i];
      ramps.push({
        id: jd.id, def: null, info: jd, index: i, color: jd.color,
        dir: jd.dir, right: jd.right, foot: jd.foot, lip: jd.lip, target: jd.target,
        landingDir: jd.landingDir, cp1: jd.cp1, cp2: jd.cp2, pathLength: jd.pathLength,
        footDeck: jd.footDeck, lipDeck: jd.lipDeck, targetDeck: jd.targetDeck,
        launchDeckY: jd.launchDeckY, halfWidth: jd.halfWidth, length: jd.length, rise: jd.rise,
        arc: jd.arc, chord: jd.chord, oldChord: jd.chord, lipDist: jd.length,
        flightFrames: jd.flightFrames, flightSpeed: jd.flightSpeed, paintedPixels: 0,
        station: jd.station, footStation: jd.footStation, targetStation: jd.targetStation
      });
    }
    if (env.shipControls) {
      env.shipControls.jumpSystem = {
        ramps: ramps, config: cfg, route: env.DATA.route, active: null, cooldown: 0,
        assistFrames: 0, routeIndex: 0,
        previous: { x: env.shipControls.dummy.position.x, z: env.shipControls.dummy.position.z },
        previousAlong: -999
      };
    }
    return { config: cfg, jumps: src, ramps: ramps };
  }

  /**
   * Paint four optional kicker footprints into the collision + height maps.
   * env: { ctx, maps, heightData, DATA, shipControls }
   */
  ns.prepare = function (env) {
    if (!ns.available()) return null;
    if (J.prebaked) return preparePrebaked(env);
    var cfg = J.ramp, maps = env.maps, heightData = env.heightData;
    var collision = env.ctx.track.analyser.pixels.data;
    var ramps = [], i, k;

    for (i = 0; i < J.jumps.length; i++) {
      var jd = J.jumps[i], sc = null;
      for (k = 0; k < env.DATA.shortcuts.length; k++) if (env.DATA.shortcuts[k].id === jd.id) sc = env.DATA.shortcuts[k];
      if (!sc) continue;
      var leave = bezier(sc, jd.tLeave), merge = bezier(sc, jd.tMerge);
      var dx = merge.x - leave.x, dz = merge.z - leave.z;
      var chordOld = Math.sqrt(dx * dx + dz * dz);
      var dir = { x: dx / chordOld, z: dz / chordOld };
      var right = { x: dir.z, z: -dir.x };

      // The lip sits at the outer edge of the *widened* deck along the chord.
      var lipDist = 0;
      for (var t = 0; t <= J.ramp.lipScan; t += 0.25) {
        var p = { x: leave.x + dir.x * t, z: leave.z + dir.z * t };
        var pi = pixelIndex(p.x, p.z, maps);
        if (pi >= 0 && collision[pi * 4] === 255) lipDist = t;
        else if (t > 2) break;
      }
      var lip = { x: leave.x + dir.x * lipDist, z: leave.z + dir.z * lipDist };
      var foot = { x: lip.x - dir.x * cfg.length, z: lip.z - dir.z * cfg.length };
      var footDeck = deckAt(heightData, maps, foot.x, foot.z);
      var lipDeck = deckAt(heightData, maps, lip.x, lip.z);
      var target = { x: merge.x + dir.x * cfg.landingInset, z: merge.z + dir.z * cfg.landingInset };
      var targetDeck = deckAt(heightData, maps, target.x, target.z);
      // Fallback for a float-rounding outlier: step back toward the merge until valid.
      if (targetDeck >= 400) {
        target = { x: merge.x + dir.x * 18, z: merge.z + dir.z * 18 };
        targetDeck = deckAt(heightData, maps, target.x, target.z);
      }
      var landDir = nearestRouteTangent(env.DATA.route, target.x, target.z);
      // New tangent-aware cubic plan path:
      //   start tangent = kicker/chord direction, end tangent = road flow.
      // Straight-chord arrival used to point up to >100° away from the local
      // carriageway, so ships flew off the opposite edge right after landing.
      var cp1 = { x: lip.x + dir.x * chordOld * 0.34, z: lip.z + dir.z * chordOld * 0.34 };
      var cp2 = { x: target.x - landDir.x * chordOld * 0.40, z: target.z - landDir.z * chordOld * 0.40 };

      // Bounding box of the oriented kicker footprint.
      var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (var sx = -1; sx <= 1; sx += 2) for (var sl = -1; sl <= 1; sl += 2) {
        var cx = (sx < 0 ? foot.x : lip.x) + right.x * sl * (cfg.halfWidth + 1);
        var cz = (sx < 0 ? foot.z : lip.z) + right.z * sl * (cfg.halfWidth + 1);
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
        minZ = Math.min(minZ, cz); maxZ = Math.max(maxZ, cz);
      }
      var x0 = Math.max(0, Math.floor(maps.width / 2 + minX * maps.ratio) - 1);
      var x1 = Math.min(maps.width - 1, Math.ceil(maps.width / 2 + maxX * maps.ratio) + 1);
      var z0 = Math.max(0, Math.floor(maps.height / 2 + minZ * maps.ratio) - 1);
      var z1 = Math.min(maps.height - 1, Math.ceil(maps.height / 2 + maxZ * maps.ratio) + 1);
      var painted = 0;
      for (var pz = z0; pz <= z1; pz++) {
        var wz = (pz - maps.height / 2) / maps.ratio;
        for (var px = x0; px <= x1; px++) {
          var wx = (px - maps.width / 2) / maps.ratio;
          var vx = wx - foot.x, vz = wz - foot.z;
          var s = vx * dir.x + vz * dir.z;
          var lat = vx * right.x + vz * right.z;
          // Bleed the painted footprint by >1 world unit: collision/height
          // sampling rounds to map pixels, so a hard geometric edge otherwise
          // leaves a one-pixel non-drivable rim right at the launch lip.
          var edgePad = 1.4;
          if (s < -edgePad || s > cfg.length + edgePad || Math.abs(lat) > cfg.halfWidth + edgePad) continue;
          var u = clamp(s / cfg.length, 0, 1);
          var base = lerp(footDeck, lipDeck, u);
          var surface = base + cfg.rise * u + 0.18;
          var idx = pz * maps.width + px;
          encodeHeight(heightData, idx * 4, (surface + 1) * 10);
          // The kicker deck is solid/drivable, including the overhanging lip.
          if (collision[idx * 4] < 250) {
            collision[idx * 4] = 255; collision[idx * 4 + 1] = 255;
            collision[idx * 4 + 2] = 255; collision[idx * 4 + 3] = 255;
          }
          painted++;
        }
      }

      var chord = Math.sqrt((target.x - lip.x) * (target.x - lip.x) + (target.z - lip.z) * (target.z - lip.z));
      // Estimate curved path length and choose an even-duration flight.
      var pathLength = 0, ppx = lip.x, ppz = lip.z;
      for (var si = 1; si <= 24; si++) {
        var su = si / 24, sv = 1 - su;
        var bx = sv*sv*sv*lip.x + 3*sv*sv*su*cp1.x + 3*sv*su*su*cp2.x + su*su*su*target.x;
        var bz = sv*sv*sv*lip.z + 3*sv*sv*su*cp1.z + 3*sv*su*su*cp2.z + su*su*su*target.z;
        pathLength += Math.sqrt((bx - ppx) * (bx - ppx) + (bz - ppz) * (bz - ppz));
        ppx = bx; ppz = bz;
      }
      var duration = Math.round(clamp(pathLength / cfg.cruiseSpeed, cfg.minFlightFrames, cfg.maxFlightFrames));
      ramps.push({
        id: jd.id, def: sc, info: jd, index: i, color: sc.color,
        dir: dir, right: right, foot: foot, lip: lip, target: target,
        landingDir: landDir, cp1: cp1, cp2: cp2, pathLength: pathLength,
        footDeck: footDeck, lipDeck: lipDeck, targetDeck: targetDeck,
        launchDeckY: lipDeck + cfg.rise + 0.18,
        halfWidth: cfg.halfWidth, length: cfg.length, rise: cfg.rise,
        arc: jd.arc, chord: chord, oldChord: chordOld, lipDist: lipDist,
        flightFrames: duration, flightSpeed: pathLength / duration, paintedPixels: painted
      });
    }

    if (env.shipControls) {
      env.shipControls.jumpSystem = {
        ramps: ramps, config: cfg, route: env.DATA.route, active: null, cooldown: 0,
        assistFrames: 0, routeIndex: 0,
        previous: { x: env.shipControls.dummy.position.x, z: env.shipControls.dummy.position.z },
        previousAlong: -999
      };
    }
    return { config: cfg, jumps: J.jumps, ramps: ramps };
  };

  /* ─────────────────────────── procedural visuals ─────────────────────────── */

  function rampTexture(accentHex) {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 512;
    var g = c.getContext('2d');
    var grad = g.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, '#071a2c'); grad.addColorStop(0.5, '#124568'); grad.addColorStop(1, '#071a2c');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 512);
    // Brushed ice-metal streaks and segmented plate seams.
    var seed = 1731;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    for (var i = 0; i < 190; i++) {
      var y = rnd() * 512, x = rnd() * 256, len = 18 + rnd() * 110;
      g.strokeStyle = i % 3 === 0 ? 'rgba(186,236,255,' + (0.035 + rnd() * 0.08) + ')' : 'rgba(3,12,24,' + (0.08 + rnd() * 0.16) + ')';
      g.lineWidth = 0.6 + rnd() * 1.0;
      g.beginPath(); g.moveTo(x, y); g.lineTo(Math.min(256, x + len), y + (rnd() - 0.5) * 1.2); g.stroke();
    }
    g.strokeStyle = 'rgba(151,220,255,0.22)'; g.lineWidth = 1.3;
    for (var sy = 0; sy < 512; sy += 64) {
      g.beginPath(); g.moveTo(22, sy + 0.5); g.lineTo(234, sy + 0.5); g.stroke();
    }
    // Edge guide channels.
    g.fillStyle = accentHex; g.globalAlpha = 0.9;
    g.fillRect(18, 0, 4, 512); g.fillRect(234, 0, 4, 512);
    g.globalAlpha = 0.22; g.fillRect(22, 0, 9, 512); g.fillRect(225, 0, 9, 512);
    g.globalAlpha = 1;
    // Forward chevrons: canvas top = launch lip, so arrows point towards the sky jump.
    g.lineJoin = 'bevel';
    for (var ay = 76; ay <= 456; ay += 76) {
      g.strokeStyle = accentHex; g.globalAlpha = 0.86; g.lineWidth = 9;
      g.beginPath(); g.moveTo(62, ay + 22); g.lineTo(128, ay - 26); g.lineTo(194, ay + 22); g.stroke();
      g.strokeStyle = '#eefcff'; g.globalAlpha = 0.45; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(80, ay + 16); g.lineTo(128, ay - 20); g.lineTo(176, ay + 16); g.stroke();
    }
    g.globalAlpha = 1;
    // Bright grit/launch band at the lip.
    var lipGrad = g.createLinearGradient(0, 0, 0, 24);
    lipGrad.addColorStop(0, accentHex); lipGrad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = lipGrad; g.fillRect(4, 0, 248, 24);
    // Foot intake marks.
    g.fillStyle = accentHex; g.globalAlpha = 0.8;
    for (var fx = 46; fx < 220; fx += 28) g.fillRect(fx, 488, 16, 5);
    g.globalAlpha = 1;
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearMipMapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    return tex;
  }

  function targetTexture(accentHex) {
    var c = document.createElement('canvas');
    c.width = c.height = 512;
    var g = c.getContext('2d');
    g.clearRect(0, 0, 512, 512);
    g.translate(256, 256);
    // Soft dark disc improves contrast over the glowing frost deck.
    var fill = g.createRadialGradient(0, 0, 20, 0, 0, 246);
    fill.addColorStop(0, 'rgba(3,14,28,0.36)'); fill.addColorStop(0.72, 'rgba(4,17,31,0.28)'); fill.addColorStop(1, 'rgba(3,12,24,0)');
    g.fillStyle = fill; g.beginPath(); g.arc(0, 0, 248, 0, TAU); g.fill();
    g.strokeStyle = accentHex; g.shadowColor = accentHex; g.shadowBlur = 14;
    // Broken outer acquisition ring.
    g.globalAlpha = 0.92; g.lineWidth = 7;
    for (var q = 0; q < 4; q++) { g.beginPath(); g.arc(0, 0, 228, q * Math.PI / 2 + 0.15, q * Math.PI / 2 + Math.PI / 2 - 0.15); g.stroke(); }
    // Main concentric bullseye.
    g.globalAlpha = 0.95; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 168, 0, TAU); g.stroke();
    g.globalAlpha = 0.55; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 132, 0, TAU); g.stroke();
    g.globalAlpha = 0.85; g.lineWidth = 4;
    g.beginPath(); g.moveTo(-44, 0); g.lineTo(-12, -32); g.lineTo(20, 0); g.lineTo(52, 32); g.stroke();
    g.beginPath(); g.moveTo(-52, -36); g.lineTo(-84, -36); g.lineTo(-84, -68); g.stroke();
    g.beginPath(); g.moveTo(52, 36); g.lineTo(84, 36); g.lineTo(84, 68); g.stroke();
    // Central hex landing jewel.
    g.fillStyle = accentHex; g.globalAlpha = 0.9;
    g.beginPath(); g.moveTo(0, -20); g.lineTo(18, -10); g.lineTo(18, 10); g.lineTo(0, 20); g.lineTo(-18, 10); g.lineTo(-18, -10); g.closePath(); g.fill();
    g.shadowBlur = 0; g.fillStyle = '#effcff'; g.globalAlpha = 0.9;
    g.beginPath(); g.moveTo(0, -8); g.lineTo(7, 0); g.lineTo(0, 8); g.lineTo(-7, 0); g.closePath(); g.fill();
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true; tex.minFilter = THREE.LinearMipMapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  function holoTexture(r, accentHex, index) {
    var c = document.createElement('canvas'); c.width = 640; c.height = 180;
    var g = c.getContext('2d');
    g.clearRect(0, 0, 640, 180);
    g.fillStyle = 'rgba(4,15,29,0.80)';
    g.beginPath(); g.moveTo(20, 10); g.lineTo(620, 10); g.lineTo(640, 36); g.lineTo(640, 146); g.lineTo(620, 170); g.lineTo(20, 170); g.lineTo(4, 146); g.lineTo(4, 36); g.closePath(); g.fill();
    g.strokeStyle = accentHex; g.lineWidth = 4; g.stroke();
    g.fillStyle = accentHex; g.fillRect(24, 28, 7, 124);
    g.fillStyle = '#f2fbff'; g.font = '800 54px "Arial Black", Arial, sans-serif'; g.textBaseline = 'middle';
    g.fillText(r.info.name, 48, 70);
    g.fillStyle = accentHex; g.font = '700 25px "Microsoft YaHei", Arial, sans-serif';
    g.fillText(r.info.nameZh + '  //  ' + r.info.tip, 50, 127);
    g.fillStyle = 'rgba(255,255,255,0.62)'; g.font = '600 16px Consolas, monospace'; g.textAlign = 'right';
    g.fillText('MAGLEAP 0' + (index + 1) + ' // AIRBORNE', 620, 148);
    var tex = new THREE.Texture(c); tex.needsUpdate = true; tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  function solidWireMaterial(color, specular, shininess) {
    var m = new THREE.MeshPhongMaterial({ color: color, ambient: color, specular: specular, shininess: shininess || 48 });
    m.side = THREE.DoubleSide;
    return m;
  }

  function deckGeometry(r) {
    var rows = 20, i, geo = new THREE.Geometry();
    geo.faceVertexUvs = [[]];
    for (i = 0; i <= rows; i++) {
      var u = i / rows, s = u * r.length;
      var cx = r.foot.x + r.dir.x * s, cz = r.foot.z + r.dir.z * s;
      var y = lerp(r.footDeck, r.lipDeck, u) + r.rise * u + 0.82;
      geo.vertices.push(new THREE.Vector3(cx - r.right.x * r.halfWidth, y, cz - r.right.z * r.halfWidth));
      geo.vertices.push(new THREE.Vector3(cx + r.right.x * r.halfWidth, y, cz + r.right.z * r.halfWidth));
    }
    for (i = 0; i < rows; i++) {
      var a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      var v0 = i / rows, v1 = (i + 1) / rows;
      geo.faces.push(new THREE.Face3(a, b, d)); geo.faces.push(new THREE.Face3(a, d, c));
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v0), new THREE.UV(1, v1)]);
      geo.faceVertexUvs[0].push([new THREE.UV(0, v0), new THREE.UV(1, v1), new THREE.UV(0, v1)]);
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    return geo;
  }

  function stripGeometry(r, insetFromCenter, width, yLift) {
    var rows = 20, i, geo = new THREE.Geometry();
    for (i = 0; i <= rows; i++) {
      var u = i / rows, s = u * r.length;
      var cx = r.foot.x + r.dir.x * s, cz = r.foot.z + r.dir.z * s;
      var y = lerp(r.footDeck, r.lipDeck, u) + r.rise * u + yLift;
      for (var side = -1; side <= 1; side += 2) {
        var from = side * (insetFromCenter - width * 0.5), to = side * (insetFromCenter + width * 0.5);
        geo.vertices.push(new THREE.Vector3(cx + r.right.x * from, y, cz + r.right.z * from));
        geo.vertices.push(new THREE.Vector3(cx + r.right.x * to, y, cz + r.right.z * to));
      }
    }
    // 4 vertices per row: -inner,-outer,+inner,+outer.
    for (i = 0; i < rows; i++) {
      var a = i * 4, b = a + 4;
      geo.faces.push(new THREE.Face3(a, a + 1, b + 1)); geo.faces.push(new THREE.Face3(a, b + 1, b));
      geo.faces.push(new THREE.Face3(a + 2, b + 3, a + 3)); geo.faces.push(new THREE.Face3(a + 2, b + 2, b + 3));
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    return geo;
  }

  function wallGeometry(r) {
    var rows = 20, i, geo = new THREE.Geometry();
    for (i = 0; i <= rows; i++) {
      var u = i / rows, s = u * r.length;
      var cx = r.foot.x + r.dir.x * s, cz = r.foot.z + r.dir.z * s;
      var base = lerp(r.footDeck, r.lipDeck, u);
      var top = base + r.rise * u + 0.82;
      for (var side = -1; side <= 1; side += 2) {
        var tx = cx + r.right.x * side * (r.halfWidth + 0.25), tz = cz + r.right.z * side * (r.halfWidth + 0.25);
        var bx = cx + r.right.x * side * (r.halfWidth + 1.35), bz = cz + r.right.z * side * (r.halfWidth + 1.35);
        // outer bottom, outer top, inner top for a bevelled armour skirt
        geo.vertices.push(new THREE.Vector3(bx, base - 4.2, bz));
        geo.vertices.push(new THREE.Vector3(tx, top, tz));
        geo.vertices.push(new THREE.Vector3(cx + r.right.x * side * (r.halfWidth - 1.3), top + 0.28, cz + r.right.z * side * (r.halfWidth - 1.3)));
      }
    }
    // 6 vertices per row: side- triple, side+ triple.
    for (i = 0; i < rows; i++) {
      var a = i * 6, b = a + 6;
      for (var k = 0; k < 2; k++) {
        var o = k * 3;
        geo.faces.push(new THREE.Face3(a + o, a + o + 1, b + o + 1)); geo.faces.push(new THREE.Face3(a + o, b + o + 1, b + o));
        geo.faces.push(new THREE.Face3(a + o + 1, a + o + 2, b + o + 2)); geo.faces.push(new THREE.Face3(a + o + 1, b + o + 2, b + o + 1));
      }
    }
    geo.computeFaceNormals(); geo.computeVertexNormals();
    return geo;
  }

  function basic(color, extra) {
    var opts = { color: color, fog: false };
    if (extra) for (var k in extra) opts[k] = extra[k];
    var m = new THREE.MeshBasicMaterial(opts);
    m.side = THREE.DoubleSide;
    return m;
  }

  ns.build = function (env) {
    if (!ns.available() || !env.world) return null;
    var out = { ramps: [], targets: [], signs: [], rampsInfo: env.world.ramps };
    var armorMat = solidWireMaterial(0x0a2135, 0x6ab5dd, 60);
    var ceramicMat = solidWireMaterial(0x6da9c8, 0xd6efff, 62);
    for (var i = 0; i < env.world.ramps.length; i++) {
      var r = env.world.ramps[i], accent = hexColor(r.color);
      var group = new THREE.Object3D(); group.name = 'magleap:' + r.id;
      var deckTex = rampTexture(accent);
      var deck = new THREE.Mesh(deckGeometry(r), basic(0xffffff, { map: deckTex }));
      deck.doubleSided = true; deck.name = 'kicker-deck'; group.add(deck);
      var wallMat = armorMat;
      var walls = new THREE.Mesh(wallGeometry(r), wallMat); walls.doubleSided = true; walls.name = 'kicker-armor'; group.add(walls);
      // Brushed ceramic outer rails, luminous accent guide line inboard.
      var outer = new THREE.Mesh(stripGeometry(r, r.halfWidth - 1.35, 2.7, 1.55), ceramicMat); outer.doubleSided = true; outer.name = 'kicker-rail'; group.add(outer);
      var guideMat = basic(r.color);
      var guideL = new THREE.Mesh(stripGeometry(r, r.halfWidth - 4.2, 0.9, 1.35), guideMat); guideL.doubleSided = true; group.add(guideL);
      // Rear / side chase strips add depth at speed.
      var cool = basic(0x92e3ff);
      var lipY = r.launchDeckY + 1.0;
      var bar = new THREE.Mesh(new THREE.CubeGeometry(r.halfWidth * 1.55, 1.25, 2.8), guideMat);
      bar.position.set(r.lip.x, lipY, r.lip.z);
      bar.rotation.y = Math.atan2(r.dir.x, r.dir.z);
      bar.doubleSided = true; bar.name = 'lip-light'; group.add(bar);
      var bar2 = new THREE.Mesh(new THREE.CubeGeometry(r.halfWidth * 0.9, 0.48, 1.05), cool);
      bar2.position.set(r.lip.x - r.dir.x * 2.3, lipY + 0.72, r.lip.z - r.dir.z * 2.3);
      bar2.rotation.y = bar.rotation.y; bar2.doubleSided = true; group.add(bar2);
      // Two cold ceramic launch cleats near the lip.
      for (var sgn = -1; sgn <= 1; sgn += 2) {
        var cleat = new THREE.Mesh(new THREE.CubeGeometry(3.4, 0.9, 8.5), ceramicMat);
        cleat.position.set(r.lip.x - r.dir.x * 12 + r.right.x * sgn * (r.halfWidth - 6.0), r.launchDeckY - r.rise * (12 / r.length) + 0.55, r.lip.z - r.dir.z * 12 + r.right.z * sgn * (r.halfWidth - 6.0));
        cleat.rotation.y = bar.rotation.y; cleat.doubleSided = true; group.add(cleat);
      }
      env.scene.add(group); out.ramps.push(group);

      // Landing target painted just above the road at the opposite bank.
      var tMat = basic(0xffffff, { map: targetTexture(accent), transparent: true, opacity: 0.92, depthWrite: false });
      var pad = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), tMat);
      pad.position.set(r.target.x, r.targetDeck + 1.45, r.target.z);
      pad.rotation.y = Math.atan2(r.dir.x, r.dir.z);
      pad.doubleSided = true; pad.renderOrder = 3; pad.name = 'magleap-landing:' + r.id; env.scene.add(pad);
      out.targets.push(pad);

      // Holographic billboard before the ramp, upright and single-sided.
      var signMat = new THREE.MeshBasicMaterial({ map: holoTexture(r, accent, i), transparent: true, side: THREE.FrontSide, depthWrite: false, opacity: 0.95, fog: false });
      var sign = new THREE.Mesh(new THREE.PlaneGeometry(104, 29.25), signMat);
      sign.position.set(r.foot.x - r.dir.x * 38, r.footDeck + 66, r.foot.z - r.dir.z * 38);
      // r53 PlaneGeometry is XZ (horizontal). Build an explicit upright
      // billboard basis instead of stacking Euler X/Y angles: local +Y normal
      // → -dir (towards the approaching pilot), local -Z → world up.
      // Columns: local X → (-dz,0,dx), local Y → (-dx,0,-dz), local Z → (0,-1,0).
      var billboard = new THREE.Matrix4();
      billboard.set(
        -r.dir.z, -r.dir.x, 0, 0,
         0,        0,      -1, 0,
         r.dir.x, -r.dir.z, 0, 0,
         0,        0,       0, 1
      );
      sign.useQuaternion = true;
      sign.quaternion.setFromRotationMatrix(billboard);
      sign.doubleSided = false; env.scene.add(sign);
      out.signs.push(sign); r.sign = sign;
    }
    return out;
  };

  /** Lights travel slightly with a gentle breath; no gameplay data changed. */
  ns.update = function (state, time, dt) {
    if (!state) return;
    for (var i = 0; i < state.targets.length; i++) {
      var m = state.targets[i];
      m.material.opacity = 0.80 + 0.12 * Math.sin(time * 0.045 + i * 1.3);
    }
    for (var k = 0; k < state.signs.length; k++) {
      var s = state.signs[k], r = state.rampsInfo && state.rampsInfo[k];
      if (r) s.position.y = r.footDeck + 66 + Math.sin(time * 0.026 + k * 1.1) * 0.75;
    }
  };
})();
