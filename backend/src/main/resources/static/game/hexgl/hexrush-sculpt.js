/*
 * HexRush · Aurora Vertigo — Sculta sculpture runtime.
 *
 * Turns the generated window.HEXRUSH_SCULTA_KIT (see tools/build-sculpt-kit.mjs)
 * into legacy Three.js r53 geometry + Phong/emissive materials. Only meshes
 * are built here; layout, animation and physics remain in hexrush-arena.js.
 */
(function () {
  var bk = window.bkcore = window.bkcore || {};
  var hexgl = bk.hexgl = bk.hexgl || {};
  var hr = hexgl.hexrushSculpt = {};
  var KIT = window.HEXRUSH_SCULTA_KIT || null;
  var geometryCache = {};
  var materialCache = {};

  /**
   * Linear-ish colour palette tuned against the stock snow-dawn lighting.
   * The Sculta models use four hard-surface finishes; luminous parts are
   * MeshBasicMaterial so they stay crisp without an HDR post pipeline.
   */
  // MeshPhongMaterial.ambient is a *second* reflectance colour that gets
  // multiplied by the scene ambient. Keep it close to the diffuse colour so
  // the heavy stock ambient (0xbbbbbb) does not wash the dark armour out.
  var FINISHES = {
    'hr.obsidian': { color: 0x091626, ambient: 0x081624, specular: 0x386684, emissive: 0x01050b, shininess: 72 },
    'hr.titanium': { color: 0x153b57, ambient: 0x10293d, specular: 0x6ab5dd, emissive: 0x020a12, shininess: 54 },
    'hr.ceramic': { color: 0x6da9c8, ambient: 0x284b60, specular: 0xd6efff, emissive: 0x06141f, shininess: 62 },
    'hr.gold': { color: 0xb38848, ambient: 0x38280f, specular: 0xffd996, emissive: 0x100902, shininess: 74 }
  };
  // Named emissive finishes baked into the models; "hr.glow" itself is tinted
  // per instance via options.accent (hex numbers become hr.glow_<rrggbb>).
  var NAMED_GLOW = {
    'hr.glow_amber': 0xffa550,
    'hr.glow_ice': 0xd6f6ff,
    'hr.glow_mint': 0x64ffd6,
    'hr.glow_violet': 0xa88aff
  };

  function accentKey(accent) {
    if (accent === undefined || accent === null) return 'hr.glow_cyan';
    if (typeof accent === 'number') return 'hr.glow_' + ('000000' + (accent >>> 0).toString(16)).slice(-6);
    if (typeof accent === 'string') {
      var css = accent.replace(/^#/, '').toLowerCase();
      return /^[0-9a-f]{6}$/.test(css) ? 'hr.glow_' + css : accent;
    }
    if (accent instanceof THREE.Color) return accentKey(accent.getHex());
    return 'hr.glow_cyan';
  }

  function finish(name, accent) {
    var key = name === 'hr.glow' ? accentKey(accent) : name;
    if (materialCache[key]) return materialCache[key];
    var f = FINISHES[key];
    var mat;
    var glowHex = key.indexOf('hr.glow_') === 0 ? parseInt(key.slice(8), 16) : NaN;
    if (f) {
      mat = new THREE.MeshPhongMaterial({
        color: f.color, ambient: f.ambient, specular: f.specular, emissive: f.emissive,
        shininess: f.shininess, perPixel: false
      });
    } else if (key.indexOf('hr.glow_') === 0) {
      if (NAMED_GLOW[key] !== undefined) glowHex = NAMED_GLOW[key];
      if (!isFinite(glowHex)) glowHex = 0x55e8ff;
      // Emissive inlays: unlit, full-strength colour, readable at race speed.
      mat = new THREE.MeshBasicMaterial({ color: glowHex, fog: false });
    } else {
      mat = new THREE.MeshPhongMaterial({ color: 0x2c617f, ambient: 0x5c8da8, specular: 0xd7f4ff, shininess: 60 });
    }
    mat.name = key;
    // r53 stores double-sidedness on Object3D; also set the newer property for clarity.
    mat.side = THREE.DoubleSide;
    materialCache[key] = mat;
    return mat;
  }

  function geometryFor(modelName, materialName, part) {
    var key = modelName + '/' + materialName;
    if (geometryCache[key]) return geometryCache[key];
    var pos = part.p, nor = part.n, idx = part.i;
    var vertices = [], normals = [], faces = [], i;
    for (i = 0; i < pos.length; i += 3) {
      vertices.push(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
      normals.push(new THREE.Vector3(nor[i], nor[i + 1], nor[i + 2]));
    }
    for (i = 0; i < idx.length; i += 3) {
      var a = idx[i], b = idx[i + 1], c = idx[i + 2];
      // Keep Sculta's split vertex normals so bevels and chamfers stay crisp.
      faces.push(new THREE.Face3(a, b, c, [normals[a], normals[b], normals[c]]));
    }
    var geo = new THREE.Geometry();
    geo.vertices = vertices;
    geo.faces = faces;
    geo.computeFaceNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    geo.dynamic = false;
    geometryCache[key] = geo;
    return geo;
  }

  hr.available = function () { return !!(KIT && KIT.models); };

  hr.catalog = function () { return KIT && KIT.models ? KIT.models : {}; };

  /**
   * Build one modeled assembly. All sub-meshes share cached geometry and
   * finish materials, so many instances on the circuit are inexpensive.
   * options.accent: numeric hex / CSS string used for parts named "hr.glow".
   */
  hr.build = function (modelName, options) {
    if (!KIT || !KIT.models || !KIT.models[modelName]) return null;
    options = options || {};
    var def = KIT.models[modelName];
    var group = new THREE.Object3D();
    group.name = 'sculta:' + modelName;
    var names = Object.keys(def.parts);
    for (var i = 0; i < names.length; i++) {
      var matName = names[i];
      var mesh = new THREE.Mesh(geometryFor(modelName, matName, def.parts[matName]), finish(matName, options.accent));
      mesh.name = modelName + '/' + matName;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.doubleSided = true;
      mesh.frustumCulled = true;
      if (options.renderOrder !== undefined) mesh.renderOrder = options.renderOrder;
      group.add(mesh);
    }
    if (options.scale !== undefined) {
      if (typeof options.scale === 'number') group.scale.set(options.scale, options.scale, options.scale);
      else group.scale.set(options.scale[0], options.scale[1], options.scale[2]);
    }
    return group;
  };

  /** Slightly warmed/cooled accent helpers for alternating trackside lights. */
  hr.mixAccent = function (a, b, t) {
    var ca = new THREE.Color(a), cb = new THREE.Color(b), out = new THREE.Color();
    out.setRGB(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
    return out.getHex();
  };
})();
