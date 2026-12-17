// 3D 场景：雪坡/雪道、天空/雪山远景、树、岩石、旗门、金币、滑雪角色、第三人称跟随镜头。
// 低多边形优先；纹理优先加载 assets/textures/，失败回退纯色材质。
import * as THREE from 'three';
import { CONFIG } from '../config.js';

export class GameScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xbfe3ff); // 雪天天空
    this.scene.fog = new THREE.Fog(0xcfe8ff, 80, 320);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = false; // 低多边形性能优先

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.1, 600);
    this.camera.position.set(0, CONFIG.camera.height, CONFIG.camera.distance);

    this.clock = new THREE.Clock();
    this._buildLights();
    this._buildSky();
    this._buildTerrain();
    this._buildDecorPool();   // 树/岩石/金币 复用池
    this._resizeHandler = () => this.onResize();
    window.addEventListener('resize', this._resizeHandler);
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xffffff, 0xdfe9f5, 1.0);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.2);
    sun.position.set(40, 80, -30);
    this.scene.add(sun);
  }

  _buildSky() {
    // 渐变天空：大球 + 顶点色（低多边形）
    const skyGeo = new THREE.SphereGeometry(400, 16, 10);
    const pos = skyGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const top = new THREE.Color(0x7db8f0);
    const bottom = new THREE.Color(0xeaf5ff);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 400; // -1..1
      const c = bottom.clone().lerp(top, Math.max(0, y));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
    this.sky = sky;
    this.scene.add(sky);

    // 远处雪山剪影（两层低多边形山脊）
    this._mountains = new THREE.Group();
    for (let layer = 0; layer < 2; layer++) {
      const segs = 24;
      const geo = new THREE.PlaneGeometry(900, 60, segs, 1);
      const posAttr = geo.attributes.position;
      for (let i = 0; i <= segs; i++) {
        const h = 18 + Math.sin(i * 1.7 + layer * 3) * 10 + Math.sin(i * 0.6 + layer) * 14;
        posAttr.setZ(i, h * (1 - layer * 0.35));
      }
      geo.computeVertexNormals();
      const mat = new THREE.MeshBasicMaterial({
        color: layer === 0 ? 0xb9d4ea : 0xd3e6f5,
        transparent: true,
        opacity: 0.9 - layer * 0.3,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 8 - layer * 6, -160 - layer * 60);
      this._mountains.add(mesh);
    }
    this.scene.add(this._mountains);
  }

  _buildTerrain() {
    // 雪道：大平面 + 顶点起伏（低多边形起伏雪坡）
    const len = 1600;
    const geo = new THREE.PlaneGeometry(140, len, 46, 220);
    geo.rotateX(-Math.PI / 2);
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      // 道外起伏更大，道内轻微起伏
      const edgeFactor = Math.min(1, Math.abs(x) / (CONFIG.physics.laneHalfWidth + 6));
      const h =
        Math.sin(x * 0.08) * Math.cos(z * 0.05) * 1.6 * edgeFactor +
        Math.sin(z * 0.13) * 0.5 +
        (Math.random() - 0.5) * 0.35 * edgeFactor;
      posAttr.setY(i, h);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ color: 0xf2f8ff });
    this.terrain = new THREE.Mesh(geo, mat);
    this.terrain.position.z = len / 2 - 100;
    this.scene.add(this.terrain);

    // 道侧雪墙（视觉边界）
    const wallMat = new THREE.MeshLambertMaterial({ color: 0xe4eefb });
    const wallGeo = new THREE.BoxGeometry(1.2, 1.6, len);
    const left = new THREE.Mesh(wallGeo, wallMat);
    left.position.set(-(CONFIG.physics.laneHalfWidth + 1.2), 0.6, this.terrain.position.z);
    const right = new THREE.Mesh(wallGeo, wallMat);
    right.position.set(CONFIG.physics.laneHalfWidth + 1.2, 0.6, this.terrain.position.z);
    this.scene.add(left, right);

    // 起点拱门
    const gateMat = new THREE.MeshLambertMaterial({ color: 0x2f6fed });
    const arch = new THREE.Group();
    const poleGeo = new THREE.CylinderGeometry(0.18, 0.18, 4, 6);
    const lp = new THREE.Mesh(poleGeo, gateMat);
    lp.position.set(-CONFIG.physics.laneHalfWidth, 2, 0);
    const rp = new THREE.Mesh(poleGeo, gateMat);
    rp.position.set(CONFIG.physics.laneHalfWidth, 2, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(CONFIG.physics.laneHalfWidth * 2 + 0.5, 0.5, 0.4), gateMat);
    bar.position.set(0, 4, 0);
    arch.add(lp, rp, bar);
    arch.position.z = 0;
    this.scene.add(arch);
  }

  // ---- 装饰物对象池：树 / 岩石 / 金币 ----
  _buildDecorPool() {
    this.treePool = [];
    this.rockPool = [];
    this.coinPool = [];
    this.gatePool = [];
    this.activeDecor = [];   // 当前激活的装饰 {kind, mesh, x, z, passed}
    this.keys = {};          // 纹理缓存

    // 树：低多边形锥形雪松
    const treeGeo = new THREE.ConeGeometry(1.6, 4.5, 6);
    const treeMat = new THREE.MeshLambertMaterial({ color: 0x2d6a3f });
    this._treeGeo = treeGeo;
    this._treeMat = treeMat;

    const rockGeo = new THREE.DodecahedronGeometry(1.1, 0);
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x8d99ae });
    this._rockGeo = rockGeo;
    this._rockMat = rockMat;

    // 金币：金色圆柱
    const coinGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.12, 12);
    const coinMat = new THREE.MeshLambertMaterial({ color: 0xffc53d, emissive: 0x6b4a00 });
    this._coinGeo = coinGeo;
    this._coinMat = coinMat;
  }

  // 异步加载纹理（失败回退纯色）
  async loadTextures() {
    const urls = {
      snow: './assets/textures/tex_snow.png',
      rock: './assets/textures/tex_rock.png',
      tree: './assets/textures/tex_tree.png',
      wood: './assets/textures/tex_wood.png',
    };
    const loader = new THREE.TextureLoader();
    for (const [name, url] of Object.entries(urls)) {
      try {
        const tex = await loader.loadAsync(url);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        this.keys[name] = tex;
      } catch (e) {
        console.warn(`[scene] 纹理加载失败 ${name}，使用纯色`);
      }
    }
    if (this.keys.snow) {
      this.terrain.material = new THREE.MeshLambertMaterial({ map: this.keys.snow });
      this.terrain.material.map.repeat.set(20, 200);
    }
  }

  // 生成一圈装饰物（程序化，种子固定保证每次一致）
  spawnDecor(zStart, zEnd, { trees = 0, rocks = 0, coins = 0, gateSpec = null } = {}) {
    const rnd = mulberry32(1234);
    const half = CONFIG.physics.laneHalfWidth;

    for (let i = 0; i < trees; i++) {
      const x = (rnd() * 2 - 1) * (half + 3 + rnd() * 10);
      const z = zStart + rnd() * (zEnd - zStart);
      const m = this._spawnFromPool('tree');
      m.position.set(x, 2.2, z);
      m.rotation.y = rnd() * Math.PI * 2;
      const s = 0.8 + rnd() * 0.9;
      m.scale.setScalar(s);
      this.activeDecor.push({ kind: 'tree', mesh: m, x, z, passed: false, solid: false });
    }
    for (let i = 0; i < rocks; i++) {
      const x = (rnd() * 2 - 1) * (half - 0.5);
      const z = zStart + rnd() * (zEnd - zStart);
      const m = this._spawnFromPool('rock');
      m.position.set(x, 0.7, z);
      m.rotation.set(rnd() * 0.4, rnd() * Math.PI * 2, rnd() * 0.4);
      const s = 0.7 + rnd() * 0.8;
      m.scale.setScalar(s);
      this.activeDecor.push({ kind: 'rock', mesh: m, x, z, passed: false, solid: true });
    }
    for (let i = 0; i < coins; i++) {
      const x = (rnd() * 2 - 1) * (half - 1.5);
      const z = zStart + (i / coins) * (zEnd - zStart) + rnd() * 4;
      const m = this._spawnFromPool('coin');
      m.position.set(x, 1.1, z);
      this.activeDecor.push({ kind: 'coin', mesh: m, x, z, passed: false, solid: false });
    }
    // 旗门：gateSpec = [{x, z, dir}, ...]
    if (gateSpec) {
      for (const g of gateSpec) {
        const gate = this._makeGate();
        gate.position.set(g.x, 0, g.z);
        this.activeDecor.push({ kind: 'gate', mesh: gate, x: g.x, z: g.z, passed: false, solid: false, dir: g.dir });
      }
    }
  }

  _spawnFromPool(kind) {
    const pool = kind === 'tree' ? this.treePool : kind === 'rock' ? this.rockPool : this.coinPool;
    let mesh = pool.pop();
    if (!mesh) {
      if (kind === 'tree') {
        mesh = new THREE.Mesh(this._treeGeo, this._treeMat);
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 1.2, 5), new THREE.MeshLambertMaterial({ color: 0x6b4a2f }));
        trunk.position.y = -1.7;
        mesh.add(trunk);
      } else if (kind === 'rock') {
        mesh = new THREE.Mesh(this._rockGeo, this._rockMat);
      } else {
        mesh = new THREE.Mesh(this._coinGeo, this._coinMat);
      }
    }
    mesh.visible = true;
    this.scene.add(mesh);
    return mesh;
  }

  _makeGate() {
    // 旗门：两根红蓝杆 + 横杆
    const g = new THREE.Group();
    const poleMatA = new THREE.MeshLambertMaterial({ color: 0xe03131 });
    const poleMatB = new THREE.MeshLambertMaterial({ color: 0x1c7ed6 });
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.6, 6);
    const a = new THREE.Mesh(poleGeo, poleMatA);
    a.position.set(-1.6, 1.3, 0);
    const b = new THREE.Mesh(poleGeo, poleMatB);
    b.position.set(1.6, 1.3, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.28, 0.2), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    bar.position.set(0, 2.6, 0);
    g.add(a, b, bar);
    this.scene.add(g);
    return g;
  }

  // 回收已滑过的装饰（无尽模式滚动复用）
  recycleDecor(playerZ, behindDist = 60) {
    for (let i = this.activeDecor.length - 1; i >= 0; i--) {
      const d = this.activeDecor[i];
      if (d.z < playerZ - behindDist) {
        this.scene.remove(d.mesh);
        if (d.kind === 'tree') this.treePool.push(d.mesh);
        else if (d.kind === 'rock') this.rockPool.push(d.mesh);
        else if (d.kind === 'coin') this.coinPool.push(d.mesh);
        else if (d.kind === 'gate') this.gatePool.push(d.mesh);
        this.activeDecor.splice(i, 1);
      }
    }
  }

  // 金币旋转动画
  update(dt, playerZ) {
    for (const d of this.activeDecor) {
      if (d.kind === 'coin') {
        d.mesh.rotation.y += dt * 3;
        d.mesh.position.y = 1.1 + Math.sin(d.mesh.rotation.y * 0.7) * 0.12;
      }
    }
    // 天空与山随玩家平移（无限远景）
    if (this.sky) {
      this.sky.position.z = playerZ;
      this._mountains.position.z = playerZ - 150;
    }
  }

  // 玩家角色（滑雪者）
  buildPlayer() {
    const g = new THREE.Group();
    const skin = new THREE.MeshLambertMaterial({ color: 0xf8c9a0 });
    const suit = new THREE.MeshLambertMaterial({ color: 0xe8590c });
    const board = new THREE.MeshLambertMaterial({ color: 0x2b2f36 });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.6, 4, 8), suit);
    body.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), skin);
    head.position.y = 1.68;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x1864ab }));
    helmet.position.y = 1.7;
    const boardMesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 1.9), board);
    boardMesh.position.y = 0.09;
    const ski1 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 1.9), board);
    ski1.position.set(-0.14, 0.05, 0);
    const ski2 = ski1.clone();
    ski2.position.x = 0.14;

    g.add(body, head, helmet, boardMesh, ski1, ski2);
    g.castShadow = false;
    this.player = g;
    this.scene.add(g);
    return g;
  }

  // 第三人称跟随镜头
  updateCamera(playerPos, dt) {
    const cfg = CONFIG.camera;
    const target = new THREE.Vector3(
      playerPos.x * 0.55,
      playerPos.y + cfg.height,
      playerPos.z + cfg.distance
    );
    const k = 1 - Math.exp(-cfg.followLerp * dt);
    this.camera.position.lerp(target, k);
    const look = new THREE.Vector3(playerPos.x * 0.55, playerPos.y + 1.5, playerPos.z + cfg.lookAhead);
    this.camera.lookAt(look);
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener('resize', this._resizeHandler);
    this.renderer.dispose();
  }
}

// 固定种子随机数（保证赛道布局一致）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
