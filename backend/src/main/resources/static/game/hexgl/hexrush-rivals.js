/*
 * HexRush v7/v7.1 · online rivals. Lightweight ghost ships for other PC racers.
 *
 * The host posts sanitised snapshots into the iframe (type: "rivals"). This
 * module instantiates a recoloured Feisar per opponent, smoothly interpolates
 * between ~15 Hz server updates, and keeps a high-contrast nameplate facing
 * the chase camera. It has no collision authority over the local ship.
 */
(function () {
  var bk = window.bkcore = window.bkcore || {};
  bk.hexgl = bk.hexgl || {};
  var ns = bk.hexgl.hexrushRivals = {};
  var MAX_RIVALS = 7;

  function cssColor(n) { return '#' + ('000000' + (Number(n) & 0xffffff).toString(16)).slice(-6); }
  function asInt(value, fallback) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value) & 0xffffff;
    var s = String(value || '').replace('#', '');
    var n = parseInt(s, 16);
    return Number.isFinite(n) ? n & 0xffffff : fallback;
  }
  function darkColor(hex, factor) {
    var r = Math.floor(((hex >> 16) & 255) * factor) << 16;
    var g = Math.floor(((hex >> 8) & 255) * factor) << 8;
    var b = Math.floor((hex & 255) * factor);
    return r | g | b;
  }
  function truncate(str, max) {
    var chars = Array.from ? Array.from(String(str || '')) : String(str || '').split('');
    return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
  }

  function labelTexture(name, colorHex) {
    var c = document.createElement('canvas'); c.width = 512; c.height = 112;
    var g = c.getContext('2d');
    var col = cssColor(colorHex);
    g.clearRect(0, 0, c.width, c.height);
    g.beginPath();
    g.moveTo(38, 8); g.lineTo(475, 8); g.lineTo(502, 35); g.lineTo(502, 77);
    g.lineTo(475, 104); g.lineTo(38, 104); g.lineTo(10, 77); g.lineTo(10, 35); g.closePath();
    g.fillStyle = 'rgba(3,14,27,0.86)'; g.fill();
    g.lineWidth = 4; g.strokeStyle = col; g.stroke();
    g.fillStyle = col;
    g.beginPath(); g.moveTo(24, 44); g.lineTo(42, 26); g.lineTo(42, 86); g.lineTo(24, 68); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(489, 44); g.lineTo(471, 26); g.lineTo(471, 86); g.lineTo(489, 68); g.closePath(); g.fill();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 47px "Microsoft YaHei", "Bahnschrift", "Segoe UI", sans-serif';
    g.fillStyle = '#f5fcff';
    g.fillText(truncate(name, 10), 258, 58);
    var tex = new THREE.Texture(c); tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  /** Upright XY nameplate (r53 PlaneGeometry is horizontal XZ). */
  function labelGeometry(width, height) {
    var hw = width * 0.5, hh = height * 0.5;
    var geo = new THREE.Geometry();
    geo.vertices.push(
      new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(hw, hh, 0), new THREE.Vector3(-hw, hh, 0)
    );
    geo.faces.push(new THREE.Face3(0, 1, 2), new THREE.Face3(0, 2, 3));
    geo.faceVertexUvs = [[
      [new THREE.UV(0, 0), new THREE.UV(1, 0), new THREE.UV(1, 1)],
      [new THREE.UV(0, 0), new THREE.UV(1, 1), new THREE.UV(0, 1)]
    ]];
    geo.computeFaceNormals();
    return geo;
  }

  ns.build = function (env) {
    var geometry = null, diffuse = null;
    try {
      geometry = env.ctx.track.lib.get('geometries', 'ship.feisar');
      diffuse = env.ctx.track.lib.get('textures', 'ship.feisar.diffuse');
    } catch (e) { /* a late boot can leave the lib empty; sync fills these in */ }
    return {
      scene: env.scene, ctx: env.ctx, geometry: geometry, diffuse: diffuse,
      holders: {}, order: [], count: 0
    };
  };

  function shipRegistry() {
    return bk.hexgl.hexrushShips || null;
  }

  function normalizeShipId(raw) {
    var reg = shipRegistry();
    if (reg && typeof reg.normalize === 'function') return reg.normalize(raw);
    return 'feisar';
  }

  function geometryFor(state, shipId) {
    var reg = shipRegistry();
    if (reg && typeof reg.geometryFor === 'function' && state.ctx) {
      var geo = reg.geometryFor(state.ctx, shipId);
      if (geo) return geo;
    }
    return state.geometry || state.ctx.track.lib.get('geometries', 'ship.feisar');
  }

  function materialFor(state, shipId) {
    var reg = shipRegistry();
    if (reg && typeof reg.createMaterial === 'function' && state.ctx) {
      var mat = reg.createMaterial(state.ctx, shipId);
      mat.fog = false; // rivals stay readable at long range, like before
      return mat;
    }
    return new THREE.MeshBasicMaterial({
      map: state.diffuse, color: 0xffffff, side: THREE.DoubleSide, fog: false
    });
  }

  function safeDispose(resource) {
    // Three r53 has no Material/Texture.dispose(); later builds do. Keep the
    // removal path compatible with both without throwing during a rival swap.
    if (resource && typeof resource.dispose === 'function') {
      try { resource.dispose(); } catch (e) { /* non-fatal: r53 frees on GC */ }
    }
  }

  function disposeHolder(state, holder) {
    if (!holder) return;
    if (holder.ship) state.scene.remove(holder.ship);
    if (holder.label) state.scene.remove(holder.label);
    if (holder.ring && holder.ring.material) safeDispose(holder.ring.material);
    if (holder.label && holder.label.material) {
      if (holder.label.material.map) safeDispose(holder.label.material.map);
      safeDispose(holder.label.material);
    }
    if (holder.ship && holder.ship.material) safeDispose(holder.ship.material);
  }

  function makeHolder(state, info) {
    var shipId = normalizeShipId(info.shipId);
    var hex = asInt(info.color, 0x39f3d2);
    // The arena scene is lit by emissive/Basic materials rather than classic
    // light sources, so MeshPhong rivals were effectively unlit and invisible
    // on a real computer viewport. A fog-independent Basic material keeps the
    // selected hull readable at every distance and on every GPU.
    var mat = materialFor(state, shipId);
    var mesh = new THREE.Mesh(geometryFor(state, shipId), mat);
    mesh.name = 'v7-rival:' + info.id;
    mesh.scale.set(1.06, 1.06, 1.06);
    mesh.position.set(Number(info.x) || 0, Number(info.y) || 400, Number(info.z) || 0);
    mesh.frustumCulled = false;

    // A low additive ring under each rival + a thin vertical locator beam
    // make opponents readable on computer screens even at 600–700 km/h.
    var glowMat = new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false
    });
    var ring = new THREE.Mesh(new THREE.TorusGeometry(5.8, 0.48, 6, 26), glowMat);
    ring.rotation.x = Math.PI / 2; ring.position.set(0, 0.6, -1.0); ring.doubleSided = true;
    ring.frustumCulled = false;
    mesh.add(ring);
    var beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 1.9, 24, 6, 1, true), glowMat);
    beacon.position.set(0, 19, -0.6); beacon.doubleSided = true;
    beacon.frustumCulled = false;
    mesh.add(beacon);

    var labelMat = new THREE.MeshBasicMaterial({
      map: labelTexture(info.name, hex), transparent: true, opacity: 0.96,
      side: THREE.DoubleSide, depthWrite: false, depthTest: false, fog: false
    });
    var label = new THREE.Mesh(labelGeometry(44, 9.6), labelMat);
    label.position.set(Number(info.x) || 0, (Number(info.y) || 400) + 23, Number(info.z) || 0);
    label.doubleSided = true; label.renderOrder = 20;
    state.scene.add(mesh); state.scene.add(label);
    var holder = {
      id: info.id, color: hex, shipId: shipId, ship: mesh, ring: ring, beacon: beacon, label: label,
      target: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, yaw: Number(info.yaw) || 0 },
      currentYaw: Number(info.yaw) || 0, visible: true, phase: (state.count++) * 1.37
    };
    return holder;
  }

  /** Replace the active rival set. Called from race-bridge when WS snapshots arrive. */
  ns.sync = function (state, list) {
    if (!state) return;
    var incoming = Array.isArray(list) ? list.slice(0, MAX_RIVALS) : [];
    var wanted = {};
    for (var i = 0; i < incoming.length; i++) {
      var info = incoming[i];
      if (!info || !info.id) continue;
      wanted[info.id] = true;
      var wantedShip = normalizeShipId(info.shipId);
      var holder = state.holders[info.id];
      if (holder && holder.shipId !== wantedShip) {
        // Hull changed between lobby/rematch: rebuild this rival with the new ship.
        disposeHolder(state, holder);
        delete state.holders[info.id];
        holder = null;
      }
      if (!holder) holder = state.holders[info.id] = makeHolder(state, info);
      if (info.color && asInt(info.color, holder.color) !== holder.color) {
        // Colour is assigned once on join by the server; labels remain cached.
        holder.color = asInt(info.color, holder.color);
      }
      var visible = info.status !== 'dnf' && info.status !== 'disconnected';
      holder.ship.visible = visible;
      holder.label.visible = visible && info.connected !== false;
      holder.visible = holder.ship.visible;
      var tx = Number(info.x), ty = Number(info.y), tz = Number(info.z), tyaw = Number(info.yaw) || 0;
      if (Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz)) {
        var jumped = Math.hypot(tx - holder.target.x, tz - holder.target.z) > 650;
        holder.target.x = tx; holder.target.y = ty; holder.target.z = tz; holder.target.yaw = tyaw;
        if (jumped) {
          holder.ship.position.set(tx, ty, tz);
          holder.label.position.set(tx, ty + 23, tz);
          holder.currentYaw = tyaw;
          holder.ship.rotation.y = tyaw;
        }
      }
    }
    Object.keys(state.holders).forEach(function (id) {
      if (wanted[id]) return;
      disposeHolder(state, state.holders[id]);
      delete state.holders[id];
    });
  };

  function lerpAngle(a, b, t) {
    var d = (b - a + Math.PI) % (Math.PI * 2);
    if (d < 0) d += Math.PI * 2;
    return a + (d - Math.PI) * t;
  }

  /** Called once per rendered frame from updateArena. */
  ns.update = function (state, dt, camera, time) {
    if (!state) return;
    var ids = Object.keys(state.holders);
    var alpha = Math.min(1, 0.24 * dt);
    for (var i = 0; i < ids.length; i++) {
      var h = state.holders[ids[i]];
      if (!h.visible) continue;
      h.ship.position.x += (h.target.x - h.ship.position.x) * alpha;
      h.ship.position.y += (h.target.y - h.ship.position.y) * alpha;
      h.ship.position.z += (h.target.z - h.ship.position.z) * alpha;
      h.currentYaw = lerpAngle(h.currentYaw, h.target.yaw, alpha);
      h.ship.rotation.y = h.currentYaw;
      var bob = Math.sin(time * 0.075 + h.phase) * 0.35;
      h.label.position.set(h.ship.position.x, h.ship.position.y + 23 + bob, h.ship.position.z);
      // XY nameplate is authored front-facing (+Z); copying the camera's
      // orientation billboards it while keeping the Chinese name readable.
      if (camera) h.label.quaternion.copy(camera.quaternion);
      var pulse = 0.88 + 0.12 * Math.sin(time * 0.14 + h.phase);
      h.ring.scale.set(pulse, pulse, pulse);
      h.beacon.material.opacity = 0.28 + 0.12 * Math.sin(time * 0.1 + h.phase);
    }
  };

  ns.count = function (state) {
    if (!state) return 0;
    return Object.keys(state.holders).filter(function (id) { return state.holders[id].visible; }).length;
  };
})();
