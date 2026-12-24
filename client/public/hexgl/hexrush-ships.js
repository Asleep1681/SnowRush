/*
 * HexRush v7.2 · selectable ship registry (Feisar + 4 ship-pack hulls).
 *
 * Visuals only: swapping the geometry/material of the ship mesh never touches
 * ShipControls physics, collision, speed, drift, shield or jump logic. All
 * hulls are normalized at export time (nose +Z, bottom y=0, centered) so the
 * chase camera and the existing Feisar Aero Kit anchors stay valid.
 */
(function () {
  'use strict';
  var bk = window.bkcore = window.bkcore || {};
  bk.hexgl = bk.hexgl || {};
  var ns = bk.hexgl.hexrushShips = {};

  // Keep ids in sync with backend ArenaService.SHIP_IDS and both UI catalogs.
  var SHIPS = {
    feisar: {
      id: 'feisar', order: 1, original: true, kit: true,
      geometryKey: 'ship.feisar', textureKey: null, vertexColors: false,
      accent: 0x39f3d2, booster: [0, 0.665, -3.8], boosterScale: 1
    },
    overtone: {
      id: 'overtone', order: 2, original: false, kit: false,
      geometryKey: 'ship.overtone', textureKey: 'ship.overtone.diffuse', vertexColors: true,
      accent: 0xffa53a, booster: [0, 0.967, -3.435], boosterScale: 0.86
    },
    xstarfighter: {
      id: 'xstarfighter', order: 3, original: false, kit: false,
      geometryKey: 'ship.xstarfighter', textureKey: 'ship.xstarfighter.diffuse', vertexColors: true,
      accent: 0xff7a50, booster: [0, 0.592, -2.437], boosterScale: 0.8
    },
    fighter: {
      id: 'fighter', order: 4, original: false, kit: false,
      geometryKey: 'ship.fighter', textureKey: null, vertexColors: true,
      accent: 0x8cc8ff, booster: [0, 0.64, -1.413], boosterScale: 0.72
    },
    ship03: {
      id: 'ship03', order: 5, original: false, kit: false,
      geometryKey: 'ship.ship03', textureKey: null, vertexColors: true,
      accent: 0x5ce8ff, booster: [0, 0.52, -3.52], boosterScale: 0.86
    }
  };
  var ORDER = ['feisar', 'overtone', 'xstarfighter', 'fighter', 'ship03'];

  ns.ids = ORDER.slice();
  ns.currentId = 'feisar';

  ns.normalize = function (raw) {
    var s = String(raw == null ? '' : raw).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(SHIPS, s) ? s : 'feisar';
  };

  ns.get = function (id) {
    return SHIPS[ns.normalize(id)];
  };

  ns.list = function () {
    return ORDER.map(function (id) { return SHIPS[id]; });
  };

  function libGet(lib, type, key) {
    if (!lib || !key) return null;
    try {
      return lib.get(type, key) || null;
    } catch (e) {
      return null;
    }
  }

  ns.geometryFor = function (ctx, shipId) {
    var def = ns.get(shipId);
    var lib = ctx && ctx.track && ctx.track.lib;
    var geo = libGet(lib, 'geometries', def.geometryKey);
    if (!geo) geo = libGet(lib, 'geometries', 'ship.feisar');
    return geo;
  };

  /**
   * Build a fresh MeshBasicMaterial for a hull. r53's arena lighting is mostly
   * ambient/emissive, so baked vertex shading + Basic keeps every hull readable.
   * Rival holders dispose their own material, hence no shared cache here.
   */
  ns.createMaterial = function (ctx, shipId) {
    var def = ns.get(shipId);
    if (def.original) {
      var lib = ctx && ctx.track && ctx.track.lib;
      var diffuse = libGet(lib, 'textures', 'ship.feisar.diffuse');
      return new THREE.MeshBasicMaterial({
        map: diffuse, color: 0xffffff, side: THREE.DoubleSide, fog: true
      });
    }
    var material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      fog: true,
      vertexColors: def.vertexColors ? THREE.VertexColors : THREE.NoColors
    });
    if (def.textureKey) {
      var map = libGet(ctx && ctx.track && ctx.track.lib, 'textures', def.textureKey);
      if (map) {
        // v7.4: smooth trilinear sampling for the sci-fi livery atlases.
        map.magFilter = THREE.LinearFilter;
        map.needsUpdate = true;
        material.map = map;
      }
    }
    return material;
  };

  function cachedMaterial(ctx, def) {
    if (!ctx) return null;
    if (!ctx._hrShipMaterials) ctx._hrShipMaterials = {};
    if (!ctx._hrShipMaterials[def.id]) {
      ctx._hrShipMaterials[def.id] = ns.createMaterial(ctx, def.id);
    }
    return ctx._hrShipMaterials[def.id];
  }

  function findBooster(ship, ctx) {
    var boosterGeo = libGet(ctx && ctx.track && ctx.track.lib, 'geometries', 'booster');
    if (!boosterGeo || !ship || !ship.children) return null;
    for (var i = 0; i < ship.children.length; i++) {
      var c = ship.children[i];
      if (c && c.geometry === boosterGeo) return c;
    }
    return null;
  }

  // r53's WebGLRenderer builds geometryGroups (per-material draw batches) lazily
  // the first time a mesh is added to a scene. Geometries loaded through the
  // asset lib never went through that path, so a runtime hull swap must build
  // the same structures and re-queue the mesh, otherwise Frustum.contains()
  // reads a null boundingSphere and initWebGLObjects() reads an undefined
  // geometryGroupsList.
  var groupSeq = 0;

  function buildGeometryGroups(geo) {
    var groups = {};
    var counters = {};
    var D = (geo.morphTargets && geo.morphTargets.length) || 0;
    var B = (geo.morphNormals && geo.morphNormals.length) || 0;
    var faces = geo.faces || [];
    for (var s = 0; s < faces.length; s++) {
      var face = faces[s];
      var v = face.materialIndex;
      var x = v !== undefined ? v : -1;
      if (counters[x] === undefined) counters[x] = { hash: x, counter: 0 };
      var z = counters[x].hash + '_' + counters[x].counter;
      if (groups[z] === undefined) {
        groups[z] = {
          faces3: [], faces4: [], materialIndex: v, vertices: 0,
          numMorphTargets: D, numMorphNormals: B
        };
      }
      var w = face instanceof THREE.Face3 ? 3 : 4;
      if (groups[z].vertices + w > 65535) {
        counters[x].counter += 1;
        z = counters[x].hash + '_' + counters[x].counter;
        if (groups[z] === undefined) {
          groups[z] = {
            faces3: [], faces4: [], materialIndex: v, vertices: 0,
            numMorphTargets: D, numMorphNormals: B
          };
        }
      }
      if (face instanceof THREE.Face3) groups[z].faces3.push(s);
      else groups[z].faces4.push(s);
      groups[z].vertices += w;
    }
    geo.geometryGroups = groups;
    geo.geometryGroupsList = [];
    for (var k in groups) {
      groups[k].id = groupSeq++;
      geo.geometryGroupsList.push(groups[k]);
    }
  }

  /** Make a lib geometry acceptable to r53's frustum culling and renderer. */
  ns.prepareGeometry = function (geo) {
    if (!geo) return geo;
    if (!geo.boundingSphere && typeof geo.computeBoundingSphere === 'function') geo.computeBoundingSphere();
    if (!geo.boundingBox && typeof geo.computeBoundingBox === 'function') geo.computeBoundingBox();
    if (geo.geometryGroups === undefined) buildGeometryGroups(geo);
    return geo;
  };

  function findScene(node) {
    var cur = node;
    while (cur) {
      if (cur.__objects && cur.__objectsAdded) return cur;
      cur = cur.parent;
    }
    return null;
  }

  function setKitVisible(arena, visible) {
    var kit = arena && arena.shipKit && arena.shipKit.group;
    if (!kit) return;
    kit.visible = !!visible;
    // r53's renderer walks a flat object list and checks each object's own
    // visible flag, so hiding the parent group does not hide its children.
    // Flag every kit mesh explicitly; Feisar restores them all to visible.
    var stack = (kit.children || []).slice();
    while (stack.length) {
      var node = stack.pop();
      if (!node) continue;
      node.visible = !!visible;
      if (node.children && node.children.length) {
        for (var i = 0; i < node.children.length; i++) stack.push(node.children[i]);
      }
    }
  }

  function attachGeometry(mesh, geo) {
    if (!mesh || !geo) return;
    ns.prepareGeometry(geo);
    if (mesh.geometry !== geo) return;
    mesh.boundRadius = geo.boundingSphere ? geo.boundingSphere.radius : mesh.boundRadius;
    if (mesh._hrLiveGeometry === geo && mesh.__webglInit) return;
    mesh._hrLiveGeometry = geo;
    // A fresh mesh that has not been rendered yet is initialised by the normal
    // scene.add -> __objectsAdded path; nothing to re-queue.
    if (!mesh.__webglInit) return;
    var scene = findScene(mesh);
    if (!scene) return;
    // Drop __webglObjects rows that still point at the previous hull's groups.
    var rows = scene.__webglObjects;
    if (rows && rows.length) {
      for (var i = rows.length - 1; i >= 0; i--) {
        if (rows[i] && rows[i].object === mesh) rows.splice(i, 1);
      }
    }
    mesh.__webglInit = false;
    mesh.__webglActive = false;
    if (scene.__objectsAdded.indexOf(mesh) === -1) scene.__objectsAdded.push(mesh);
  }

  /**
   * Apply a hull to the local player's ship mesh and refresh the Aero Kit /
   * booster anchors. Called from Cityscape.buildScenes (via applyHexRushUpgrade)
   * and again from race-bridge on every race start.
   */
  ns.apply = function (ctx, arena, refs, shipId) {
    var def = ns.get(shipId);
    var ship = (refs && refs.ship) || (arena && arena.ship) || null;
    if (!ship || !ctx || !ctx.track || !ctx.track.lib) {
      ns.currentId = def.id;
      return def.id;
    }
    if (!ship._hrShipBase) {
      ship._hrShipBase = {
        geometry: ship.geometry,
        material: ship.material,
        booster: null,
        boosterPosition: null,
        boosterScale: null
      };
    }
    var base = ship._hrShipBase;

    // Resolve requested hull; fall back to the untouched original Feisar.
    var geo = null;
    if (!def.original) geo = libGet(ctx.track.lib, 'geometries', def.geometryKey);
    if (def.original || !geo) {
      def = SHIPS.feisar;
      geo = base.geometry;
    }
    ship.geometry = geo;
    ship.material = def.original ? base.material : cachedMaterial(ctx, def);
    if (ship.material) ship.material.needsUpdate = true;
    attachGeometry(ship, geo);

    // Booster flame follows the hull's actual tail; hide nothing gameplay-wise.
    var booster = base.booster || (base.booster = findBooster(ship, ctx));
    if (booster) {
      if (!base.boosterPosition) {
        base.boosterPosition = [booster.position.x, booster.position.y, booster.position.z];
        base.boosterScale = [booster.scale.x, booster.scale.y, booster.scale.z];
      }
      if (def.original) {
        booster.position.set(base.boosterPosition[0], base.boosterPosition[1], base.boosterPosition[2]);
        booster.scale.set(base.boosterScale[0], base.boosterScale[1], base.boosterScale[2]);
      } else {
        booster.position.set(def.booster[0], def.booster[1], def.booster[2]);
        var bs = def.boosterScale || 1;
        booster.scale.set(bs, bs, bs);
      }
    }

    // The Feisar Aero Kit is dimensioned for the original hull only.
    if (arena && arena.shipKit && arena.shipKit.group) {
      setKitVisible(arena, !!def.kit);
    }
    if (arena) arena.shipId = def.id;
    ns.currentId = def.id;
    window.HEXRUSH_SHIP_ID = def.id;
    return def.id;
  };

  /** Convenience wrapper used by race-bridge before every start. */
  ns.select = function (engine, shipId) {
    if (!engine) return ns.normalize(shipId);
    var shipControls = engine.components && engine.components.shipControls;
    var arena = engine.components && engine.components.arena;
    var ship = (shipControls && shipControls.mesh) || (arena && arena.ship) || null;
    return ns.apply(engine, arena, { ship: ship }, shipId);
  };
})();
