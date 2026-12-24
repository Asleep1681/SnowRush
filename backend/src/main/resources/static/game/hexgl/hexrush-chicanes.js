/*
 * HexRush v6 · AURORA WEAVE — physical apex barriers for the new S-bend complex.
 *
 * Collision geometry is already painted into collision-apex.png by
 * tools/build-apex-circuit.py (RGB 160,0,0: solid obstacle, non-fatal).
 * This module renders matching low-profile armoured centipede/guard pipes
 * with amber warning rings along the start straight. Purely decorative;
 * no extra collision maths are added here.
 */
(function () {
  var bk = window.bkcore = window.bkcore || {};
  var hexgl = bk.hexgl = bk.hexgl || {};
  var DATA = window.HEXRUSH_CHICANES || null;
  var ns = hexgl.hexrushChicanes = {};
  function decode(data, i) { return data[i] + data[i + 1] * 255 + data[i + 2] * 65025; }
  function deckAt(heightData, maps, x, z) {
    var px = Math.round(maps.width / 2 + x * maps.ratio), py = Math.round(maps.height / 2 + z * maps.ratio);
    if (px < 0 || py < 0 || px >= maps.width || py >= maps.height) return 0;
    var v = decode(heightData, (py * maps.width + px) * 4);
    return v < 16777 ? v / 10 - 1 : 0;
  }
  ns.available = function () { return !!(DATA && DATA.barriers && DATA.barriers.length); };

  ns.build = function (env) {
    if (!ns.available()) return null;
    var out = { barriers: [], rings: 0 };
    var armor = new THREE.MeshPhongMaterial({ color: 0x0c263c, ambient: 0x12324a, specular: 0x8bdcff, emissive: 0x02080f, shininess: 64 });
    armor.side = THREE.DoubleSide;
    var ice = new THREE.MeshPhongMaterial({ color: 0x69b6da, ambient: 0x3b6b85, specular: 0xe2f7ff, emissive: 0x071722, shininess: 72 });
    ice.side = THREE.DoubleSide;
    var amber = new THREE.MeshBasicMaterial({ color: 0xffb253, fog: false });
    var hot = new THREE.MeshBasicMaterial({ color: 0xffe3ae, fog: false });
    var up = new THREE.Vector3(0, 1, 0);
    for (var i = 0; i < DATA.barriers.length; i++) {
      var b = DATA.barriers[i];
      var side = b.side, mid = (b.inner + b.outer) * 0.5;
      var cx = b.x + b.rx * side * mid, cz = b.z + b.rz * side * mid;
      var deck = deckAt(env.heightData, env.maps, cx, cz);
      var group = new THREE.Object3D();
      group.name = 'chicane:' + b.id;
      group.position.set(cx, deck + 2.35, cz);
      // r53 has no Quaternion.setFromUnitVectors: rotate +Y by +90° around
      // the horizontal axis perpendicular to the desired lateral direction.
      var armX = b.rx * side, armZ = b.rz * side;
      group.useQuaternion = true;
      group.quaternion.setFromAxisAngle(new THREE.Vector3(armZ, 0, -armX), Math.PI / 2);
      var length = (b.outer - b.inner) + b.visualRadius * 2;
      var body = new THREE.Mesh(new THREE.CylinderGeometry(b.visualRadius, b.visualRadius, length, 20, 1, false), armor);
      body.doubleSided = true; group.add(body);
      // Ice-ceramic end collars and alternating amber hazard stripes.
      for (var k = -4; k <= 4; k++) {
        var pos = k * (length * 0.5 - 5.5) / 4;
        var isCollar = Math.abs(k) === 4;
        var ring = new THREE.Mesh(new THREE.TorusGeometry(b.visualRadius + 0.15, isCollar ? 1.55 : 0.72, 8, 28), isCollar ? ice : ((k + i) % 2 === 0 ? hot : amber));
        ring.rotation.x = Math.PI / 2;
        ring.position.y = pos;
        ring.doubleSided = true;
        group.add(ring);
        out.rings++;
      }
      // Twin amber jewel caps on the blunt inner tip.
      var cap = new THREE.Mesh(new THREE.TorusGeometry(b.visualRadius * 0.56, 0.65, 8, 24), amber);
      cap.rotation.x = Math.PI / 2;
      cap.position.y = -length * 0.5 - 0.15;
      cap.doubleSided = true; group.add(cap);
      env.scene.add(group);
      out.barriers.push({ group: group, baseY: group.position.y, phase: i * 1.1, source: b });
    }
    return out;
  };

  ns.update = function (state, time) {
    if (!state) return;
    for (var i = 0; i < state.barriers.length; i++) {
      var b = state.barriers[i];
      // Physically fixed hazard: only a tiny warning shimmer in height.
      b.group.position.y = b.baseY + Math.sin(time * 0.05 + b.phase) * 0.12;
    }
  };
})();
