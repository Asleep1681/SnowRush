/*
 * HexRush v7 · AURORA SECTOR CIRCUIT — road-integrated armoured dividers.
 *
 * v6 rendered three tall capsule pipes; the first stood in front of the start
 * grid and the tubes looked detached from the deck. v7 removes the first
 * obstacle and rebuilds the remaining two as low, textured lane islands:
 *   · flush hazard-hatched road apron painted around each divider;
 *   · chamfered dark alloy hull whose top is sampled from the live road height;
 *   · warm amber hazard deck + ice-cyan inset edge rails;
 *   · geometry runs from the inner lane through the shoulder guard at u=62 so
 *     the obstacle reads as part of the road, not as a floating prop.
 *
 * Collision pixels are already in collision-aurora.png. This module is purely
 * visual and never changes the physics maps.
 */
(function () {
  var bk = window.bkcore = window.bkcore || {};
  bk.hexgl = bk.hexgl || {};
  var ns = bk.hexgl.hexrushRoadworks = {};
  var DATA = window.HEXRUSH_CIRCUIT_V7 || null;

  function decode(data, i) { return data[i] + data[i + 1] * 255 + data[i + 2] * 65025; }
  function rawDeck(heightData, maps, x, z) {
    var px = Math.round(maps.width / 2 + x * maps.ratio);
    var py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return null;
    var v = decode(heightData, (py * maps.width + px) * 4);
    return v < 16777 ? v / 10 - 1 : null;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  ns.available = function () { return !!(DATA && DATA.barriers && DATA.barriers.length); };
  // v7.2 reach settings: every divider vertex is clipped to the live pavement
  // (height-valid pixels == drivable collision pixels), so the slab, its hull
  // and the hatched apron never hang over the road edge into the void.
  ns.settings = {
    topLift: 3.35, apronLift: 1.16, footDepth: 0.35, bevelledEdge: 0.98,
    reachLimit: 96.0, reachStep: 0.75, reachGap: 3.0, reachInset: 0.45, clipStep: 0.6
  };

  function hazardDeckTexture() {
    var c = document.createElement('canvas');
    c.width = 1024; c.height = 192;
    var g = c.getContext('2d');
    // Cold graphite-alloy base with alternating warm hazard chevrons. This is
    // the same amber / ice palette as the runway shoulders and Aero Kit.
    g.fillStyle = '#091d30';
    g.fillRect(0, 0, c.width, c.height);
    for (var x = -c.height; x < c.width + c.height; x += 116) {
      g.beginPath();
      g.moveTo(x, c.height); g.lineTo(x + 58, c.height);
      g.lineTo(x + 58 + c.height, 0); g.lineTo(x + c.height, 0); g.closePath();
      g.fillStyle = '#e09b3e'; g.fill();
      g.beginPath();
      g.moveTo(x + 30, c.height); g.lineTo(x + 44, c.height);
      g.lineTo(x + 44 + c.height, 0); g.lineTo(x + 30 + c.height, 0); g.closePath();
      g.fillStyle = '#ffe1a3'; g.fill();
    }
    // Dark resin grooves and rivet seams break the warning pattern into
    // segmented road plates, tying it visually to the runway deck.
    for (var sx = 0; sx <= c.width; sx += 128) {
      g.fillStyle = 'rgba(3,12,24,0.82)'; g.fillRect(sx - 3, 0, 7, c.height);
      g.fillStyle = 'rgba(111,204,242,0.38)'; g.fillRect(sx + 5, 0, 1.5, c.height);
    }
    g.fillStyle = 'rgba(4,15,29,0.48)'; g.fillRect(0, 78, c.width, 36);
    g.fillStyle = '#5de7ff'; g.fillRect(0, 89, c.width, 4);
    g.fillStyle = 'rgba(153,246,255,0.58)'; g.fillRect(0, 95, c.width, 1.5);
    for (var rx = 32; rx < c.width; rx += 128) {
      for (var side = 0; side < 2; side++) {
        var ry = side === 0 ? 23 : c.height - 23;
        g.beginPath(); g.arc(rx, ry, 4.6, 0, Math.PI * 2);
        g.fillStyle = '#ffdf9f'; g.fill();
        g.beginPath(); g.arc(rx - 1, ry - 1.2, 1.5, 0, Math.PI * 2);
        g.fillStyle = '#fff5da'; g.fill();
      }
    }
    var grad = g.createLinearGradient(0, 0, 0, c.height);
    grad.addColorStop(0, 'rgba(155,230,255,0.20)');
    grad.addColorStop(0.10, 'rgba(255,255,255,0)');
    grad.addColorStop(0.88, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.36)');
    g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    return tex;
  }

  function apronTexture() {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    var g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    // Semi-transparent hatched warning paint, laid directly on the pavement.
    g.fillStyle = 'rgba(12,39,61,0.72)';
    g.fillRect(0, 0, c.width, c.height);
    for (var x = -256; x < c.width + 256; x += 58) {
      g.beginPath();
      g.moveTo(x, c.height); g.lineTo(x + 22, c.height);
      g.lineTo(x + 22 + c.height, 0); g.lineTo(x + c.height, 0); g.closePath();
      g.fillStyle = 'rgba(255,176,68,0.88)'; g.fill();
    }
    // Dark tyre-safe edge blocks and inner luminous lane border.
    g.fillStyle = 'rgba(4,17,31,0.94)';
    g.fillRect(0, 0, c.width, 20); g.fillRect(0, c.height - 20, c.width, 20);
    g.fillStyle = '#ffc56e';
    g.fillRect(0, 12, c.width, 4); g.fillRect(0, c.height - 16, c.width, 4);
    g.fillStyle = 'rgba(112,236,255,0.74)';
    g.fillRect(0, 29, c.width, 2); g.fillRect(0, c.height - 31, c.width, 2);
    for (var d = 18; d < c.width; d += 64) {
      g.fillStyle = '#ffe6b5';
      g.fillRect(d, 5, 30, 4); g.fillRect(d + 32, c.height - 9, 30, 4);
    }
    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  /** Last u on the barrier axis that still lies on the pavement. */
  function axisReach(b, env, vOff) {
    var st = ns.settings, last = b.inner, o = b.inner + st.reachStep;
    while (o <= st.reachLimit) {
      var p = toWorld(b, o, vOff);
      if (rawDeck(env.heightData, env.maps, p.x, p.z) !== null) last = o;
      else if (o - last > st.reachGap) break;
      o += st.reachStep;
    }
    return last;
  }

  /**
   * Measure how far the pavement really extends under this divider. The old
   * geometry ran a rounded nose from b.outer to b.outer + radius (73+) and an
   * apron radius+7 beyond it, far past the deck edge (60..64 here), which is
   * exactly the detached tongue that floated beside the road. `outerCenter`
   * now shortens the capsule axis so its rounded tip ends on the pavement
   * edge; the legacy anchorOuter field is superseded by this live measurement.
   */
  function resolveReach(src, env) {
    var b = {}, k;
    for (k in src) b[k] = src[k];
    var r = b.radius, reach = ns.settings.reachLimit;
    var offsets = [-r, -r * 0.5, 0, r * 0.5, r];
    for (k = 0; k < offsets.length; k++) reach = Math.min(reach, axisReach(b, env, offsets[k]));
    reach -= ns.settings.reachInset;
    b.uMax = reach;
    b.outerCenter = Math.min(b.outer, Math.max(b.inner + 0.5, reach - r));
    return b;
  }

  /** Map a barrier-local point (u along radial/SIDE, v along route tangent) to world space. */
  function toWorld(b, u, v) {
    return {
      x: b.x + b.rx * b.side * u + b.tx * v,
      z: b.z + b.rz * b.side * u + b.tz * v
    };
  }

  function deckForVertex(heightData, maps, b, u, v) {
    var p = toWorld(b, u, v);
    var y = rawDeck(heightData, maps, p.x, p.z);
    if (y !== null) return { x: p.x, z: p.z, y: y };
    // Outside the pavement: pull the sample inward along the radial until it
    // lands on solid road again. The vertex itself moves with it, so quads at
    // the outer nose / apron border hug the real kerb line instead of
    // stretching a flat sheet out over empty sky.
    var sign = v < 0 ? -1 : 1, st = ns.settings;
    if (Math.abs(v) > 0.05) {
      for (var step = 1; step <= 48; step++) {
        var vv = v - sign * step * st.clipStep;
        if (sign * vv <= 0) break;
        var q = toWorld(b, u, vv);
        var yy = rawDeck(heightData, maps, q.x, q.z);
        if (yy !== null) return { x: q.x, z: q.z, y: yy };
      }
    }
    var outerLimit = b.outerCenter != null ? b.outerCenter : b.outer;
    var cu = clamp(u, b.inner, outerLimit);
    var pp = toWorld(b, cu, 0);
    var cy = rawDeck(heightData, maps, pp.x, pp.z);
    return { x: p.x, z: p.z, y: cy === null ? 0 : cy };
  }

  function buildPointCloud(b, env, radiusPad, lift, samples) {
    var sections = [];
    var r = b.radius + radiusPad;
    var outerCenter = b.outerCenter != null ? b.outerCenter : b.outer;
    var u0 = b.inner - b.radius - radiusPad + 0.12;
    // The capsule axis ends at outerCenter and the outer cap is hard-clipped at
    // the measured pavement edge uMax (plus a small bleed) instead of running
    // to outer + radius (+ apron pad) into the void.
    var uMax = b.uMax != null ? b.uMax : b.outer + b.radius;
    var u1 = Math.min(uMax + 0.25, outerCenter + r - 0.12);
    for (var i = 0; i <= samples; i++) {
      var u = u0 + (u1 - u0) * (i / samples);
      var c = clamp(u, b.inner, outerCenter);
      var half = Math.sqrt(Math.max(0, r * r - Math.pow(u - c, 2)));
      sections.push({ u: u, half: half, i: i });
    }
    return sections;
  }

  function addFace(geo, uvs, a, b, c, ua, ub, uc) {
    geo.faces.push(new THREE.Face3(a, b, c));
    // r53 stores one [uvA, uvB, uvC] array PER FACE under faceVertexUvs[0].
    if (uvs) uvs.push([ua, ub, uc]);
  }

  function buildTop(b, env, sections) {
    var geo = new THREE.Geometry();
    var uvs = [];
    geo.faceVertexUvs = [uvs];
    var cfg = ns.settings;
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i];
      var edge = Math.max(0.16, s.half * cfg.bevelledEdge * 2);
      var left = deckForVertex(env.heightData, env.maps, b, s.u, -edge);
      var right = deckForVertex(env.heightData, env.maps, b, s.u, edge);
      geo.vertices.push(new THREE.Vector3(left.x, left.y + cfg.topLift, left.z));
      geo.vertices.push(new THREE.Vector3(right.x, right.y + cfg.topLift, right.z));
    }
    for (i = 0; i < sections.length - 1; i++) {
      var a = i * 2, bb = a + 1, c = a + 2, d = a + 3;
      var u0 = (i / (sections.length - 1)) * 2.4;
      var u1 = ((i + 1) / (sections.length - 1)) * 2.4;
      var v0 = 0.04, v1 = 0.96;
      addFace(geo, uvs, a, c, d, new THREE.UV(u0, v0), new THREE.UV(u1, v0), new THREE.UV(u1, v1));
      addFace(geo, uvs, a, d, bb, new THREE.UV(u0, v0), new THREE.UV(u1, v1), new THREE.UV(u0, v1));
    }
    geo.computeFaceNormals();
    return geo;
  }

  function buildHullSides(b, env, sections) {
    var geo = new THREE.Geometry();
    var cfg = ns.settings;
    var i, s, edge, p;
    for (i = 0; i < sections.length; i++) {
      s = sections[i];
      edge = Math.max(0.16, s.half * cfg.bevelledEdge * 2);
      // Two vertices per side: top edge + skirt foot on the pavement.
      for (var side = -1; side <= 1; side += 2) {
        p = deckForVertex(env.heightData, env.maps, b, s.u, edge * side);
        geo.vertices.push(new THREE.Vector3(p.x, p.y + cfg.topLift - 0.05, p.z));
        geo.vertices.push(new THREE.Vector3(p.x, p.y + cfg.footDepth, p.z));
      }
    }
    for (i = 0; i < sections.length - 1; i++) {
      var base = i * 4, next = base + 4;
      // left side
      addFace(geo, null, base, base + 1, next + 1);
      addFace(geo, null, base, next + 1, next);
      // right side
      addFace(geo, null, base + 2, next + 3, base + 3);
      addFace(geo, null, base + 2, next + 2, next + 3);
    }
    geo.computeFaceNormals();
    return geo;
  }

  function buildRails(b, env, sections, material) {
    var geo = new THREE.Geometry();
    var cfg = ns.settings;
    var i, s, w, lat;
    var records = [];
    for (i = 0; i < sections.length; i++) {
      s = sections[i];
      w = s.half;
      records.push([]);
      for (var side = -1; side <= 1; side += 2) {
        lat = side * Math.max(0.12, w - 1.55);
        for (var edge = -1; edge <= 1; edge += 2) {
          var offset = lat + edge * Math.min(0.55, w * 0.2);
          var p = deckForVertex(env.heightData, env.maps, b, s.u, offset);
          var idx = geo.vertices.length;
          geo.vertices.push(new THREE.Vector3(p.x, p.y + cfg.topLift + 0.23, p.z));
          records[i].push(idx);
        }
      }
    }
    for (i = 0; i < sections.length - 1; i++) {
      var r = records[i], n = records[i + 1];
      // r: [leftInner,leftOuter,rightInner,rightOuter]
      addFace(geo, null, r[0], n[0], n[1]); addFace(geo, null, r[0], n[1], r[1]);
      addFace(geo, null, r[2], n[3], n[2]); addFace(geo, null, r[2], r[3], n[3]);
    }
    geo.computeFaceNormals();
    var mesh = new THREE.Mesh(geo, material);
    mesh.doubleSided = true; mesh.frustumCulled = false;
    return mesh;
  }

  function buildApron(b, env, apronMat) {
    var geo = new THREE.Geometry();
    var uvs = [];
    geo.faceVertexUvs = [uvs];
    var pad = b.apron;
    var sections = buildPointCloud(b, env, pad, ns.settings.apronLift, 42);
    var i, s;
    for (i = 0; i < sections.length; i++) {
      s = sections[i];
      var edge = Math.max(0.18, s.half * 0.94);
      var left = deckForVertex(env.heightData, env.maps, b, s.u, -edge);
      var right = deckForVertex(env.heightData, env.maps, b, s.u, edge);
      geo.vertices.push(new THREE.Vector3(left.x, left.y + ns.settings.apronLift, left.z));
      geo.vertices.push(new THREE.Vector3(right.x, right.y + ns.settings.apronLift, right.z));
    }
    for (i = 0; i < sections.length - 1; i++) {
      var a = i * 2, bb = a + 1, c = a + 2, d = a + 3;
      var u0 = (i / (sections.length - 1)) * 2.2, u1 = ((i + 1) / (sections.length - 1)) * 2.2;
      addFace(geo, uvs, a, c, d, new THREE.UV(u0, 0), new THREE.UV(u1, 0), new THREE.UV(u1, 1));
      addFace(geo, uvs, a, d, bb, new THREE.UV(u0, 0), new THREE.UV(u1, 1), new THREE.UV(u0, 1));
    }
    geo.computeFaceNormals();
    var mesh = new THREE.Mesh(geo, apronMat);
    mesh.doubleSided = true; mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    return mesh;
  }

  ns.build = function (env) {
    if (!ns.available()) return null;
    var out = { dividers: [], rails: [], rings: 0 };
    var topMat = new THREE.MeshPhongMaterial({
      map: hazardDeckTexture(), color: 0xffffff, ambient: 0x4c718c,
      emissive: 0x06111c, specular: 0x9cdfff, shininess: 54, side: THREE.DoubleSide
    });
    var hullMat = new THREE.MeshPhongMaterial({
      color: 0x102b44, ambient: 0x1c3f5a, emissive: 0x030b15,
      specular: 0x9bd7ff, shininess: 72, side: THREE.DoubleSide
    });
    var railMat = new THREE.MeshBasicMaterial({
      color: 0x8eeeff, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide
    });
    var apronMat = new THREE.MeshBasicMaterial({
      map: apronTexture(), transparent: true, opacity: 0.92, depthWrite: false,
      side: THREE.DoubleSide, fog: false
    });
    var amberMat = new THREE.MeshBasicMaterial({ color: 0xffcb73, fog: false });
    for (var i = 0; i < DATA.barriers.length; i++) {
      var b = resolveReach(DATA.barriers[i], env);
      var group = new THREE.Object3D();
      group.name = 'v7-roadworks:' + b.id;
      var sections = buildPointCloud(b, env, 0, 0, 30);
      var apron = buildApron(b, env, apronMat);
      var hull = new THREE.Mesh(buildHullSides(b, env, sections), hullMat);
      hull.doubleSided = true; hull.frustumCulled = false;
      var top = new THREE.Mesh(buildTop(b, env, sections), topMat);
      top.doubleSided = true; top.frustumCulled = false;
      var rails = buildRails(b, env, sections, railMat);
      group.add(apron); group.add(hull); group.add(top); group.add(rails);

      // Amber jewel lamps sit flush on the rounded inner nose. They are the
      // same visual language as the Aegis halo lamps on the checkpoints.
      var noseU = b.inner - b.radius + 3.2;
      var nose = deckForVertex(env.heightData, env.maps, b, noseU, 0);
      var gem = new THREE.Mesh(new THREE.OctahedronGeometry(1.9, 0), amberMat);
      gem.doubleSided = true;
      gem.position.set(nose.x, nose.y + ns.settings.topLift + 0.9, nose.z);
      gem.scale.set(1.0, 0.55, 1.15);
      group.add(gem);
      // Two low amber warning strips flank the inner nose on the hatched apron.
      env.scene.add(group);
      out.rails.push(railMat);
      out.dividers.push({ group: group, gem: gem, source: b, phase: i * 1.7 });
    }
    return out;
  };

  ns.update = function (state, time) {
    if (!state) return;
    for (var i = 0; i < state.rails.length; i++) {
      state.rails[i].opacity = 0.80 + 0.16 * Math.sin(time * 0.075 + i * 0.5);
    }
    for (i = 0; i < state.dividers.length; i++) {
      var d = state.dividers[i];
      var glow = 0.88 + 0.12 * Math.sin(time * 0.095 + d.phase);
      d.gem.scale.set(glow, 0.55 * glow, 1.15 * glow);
    }
  };
})();
