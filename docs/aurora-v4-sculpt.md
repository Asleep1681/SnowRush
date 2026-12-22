# v4 场景美术升级：Sculta 原创「霜锻极光」建筑套件

> **历史版本说明（v5 现状）**：v4 的 Sculta 四套原创模型、8 个主线门位、40 座霜卫、5 座圣所、冷锻贴图与丝幕极光仍在使用。v5 已删除 v4 放在四条近道入口的缩小针冠及其窄桥，把近道改为可选 MAGLEAP 磁跃飞坡，并将可行驶路面加宽约58.5%、限速600、默认画质超采样。本文中 `arena.gates.length=12`、四条针冠、窄桥与旧速度等描述仅为 v4 历史记录；当前行为以 [v5 宽体赛道说明](v5-wide-circuit.md) 和根 README 为准。

v4 的目标是让 **Aurora Vertigo 极光回旋** 从「老 Cityscape 上叠加霓虹与极光」变成一座完整、统一、可近看也经得起远景构图的未来冰晶竞速圣殿。v3 的物理、四条近道、载具 Aero Kit、成绩与配对协议全部保留；v4 只改视觉资产、装饰几何与呈现。

![Aurora Crown 与整条环道](screenshots/v4-aurora-crown.jpg)

*实机 WebGL 画面的自由机位构图：前景是 levitating 的 Aurora Crown 起点门，中间是莲冠形 AURORA NEXUS 圣所，旧 Cityscape 的方盒楼群已由新套件替代。*

## 1. 选材：为什么自己建模

- 检索了 [NVIDIA SimReady Central](https://huggingface.co/spaces/nvidia/simready-central) / [nvidia/simready-assets](https://huggingface.co/datasets/nvidia/simready-assets) 与相关镜像索引：它主要是面向 Isaac Sim / Omniverse 的 OpenUSD 仿真就绪资产（机器人、工业与服务类道具）。本项目运行时是浏览器内 vendored **Three.js r53**，没有 USD 渲染管线，且赛道需要的是尺度极大的原创科幻门架/建筑，而不是桌面道具。因此没有硬塞 SimReady 素材，也没有把任何外部模型或贴图冒充原创。
- 按用户建议使用 GitHub 开源建模软件 **[wrong-nebula/sculta](https://github.com/wrong-nebula/sculta)**（v0.4.7，GPL-3.0，仅作为离线建模工具，不随项目分发）从零编写 `design/sculta/*.sculta`。通过 npm 包 `sculta-3d@0.4.7` 的 CLI 严格模式建模、检查闭合流形并导出标准 GLB 与纯 Rust 工作室预览。
- 所有新建筑、门架、灯柱与图样都是本项目原创；旧 Cityscape 贴图仅在 `tools/build-aurora-texture.py` 中派生一张新的冷锻色 diffuse 贴图，原文件未覆盖。详见 [第三方声明](third-party-notices.md)。

## 2. 四套原创硬表面模型

所有 GLB 在 `design/exports/glb/`，源脚本在 `design/sculta/`，可复现清单（SHA-256、三角面、材质组）在 `design/exports/manifest.json`。Sculta 生成的预览在 `design/previews/`。

| 模型 / 源脚本 | 角色 | 运行时材质分组 | 顶点 | 三角面 | Y-up 包围尺寸（X×Y×Z） |
|---|---|---|---:|---:|---|
| `aurora_crown.sculta` | **极光之冠**：开场/终点主门 | 7（黑曜石、钛、陶瓷、金、主发光、琥珀、冰白） | 12,944 | 8,352 | 340 × 237.87 × 30.1 |
| `aegis_gate.sculta` | **神盾光环**：检查点能量门 + 近道入口针冠 | 6（黑曜石、钛、陶瓷、主发光、琥珀、冰白） | 6,688 | 5,040 | 300 × 300 × 18.95 |
| `frost_sentinel.sculta` | **霜卫航标**：赛道两侧悬浮灯柱 | 7（黑曜石、钛、陶瓷、金、主发光、琥珀、冰白） | 1,968 | 1,504 | 82 × 177 × 14.6 |
| `aurora_citadel.sculta` | **极光圣所**：空中莲冠反应堆地标 | 6（黑曜石、钛、陶瓷、金、主发光、琥珀） | 12,595 | 10,956 | 196.2 × 474 × 196.2 |
| **合计** | 4 个原创可复用装配体 | 7 种渲染材质 | **34,195** | **25,852** | — |

> 顶点数来自 GLB 的硬边顶点拆分，因此高于 CAD 拓扑顶点数；运行时按材质合并每个模型的多个闭合体，降低 draw call 并复用缓存几何。

### 2.1 AURORA CROWN · 极光之冠（起点/终点主门）

![Sculta 原生预览：Aurora Crown](../design/previews/aurora_crown.png)

23 个闭合零件合成双翼悬浮门：后掠刀锋塔柱采用黑曜石主壳，前面叠钛合金中甲、冰瓷前缘、青色能量流线、金色遥测刻线，塔脚是带琥珀线圈的悬浮涡轮。悬空顶梁是一块倒置三角翼面，陶瓷 V 形滚边沿下缘收束，正面有三层字标：

- `AURORA VERTIGO` — 冰白发光的立体矢量大字；
- `HEXRUSH GRAND PRIX` — 琥珀副标；
- 顶端光环与琥珀「日核」— 呼应极光天空与六边形品牌语言。

运行时 1 座，位于第一个门位 `s=0.025`，随悬浮引擎做极轻微的上下浮动。它替代了旧版低清 START 广告牌与旧起点门架；面朝向迎面而来的飞行员，因此发车即可读到标题。

### 2.2 AEGIS GATE · 神盾光环（检查点 + 近道入口）

![Aegis Halo in-engine](screenshots/v4-aegis-halo.jpg)

12 个闭合零件：外圈黑曜石主环、钛内环、陶瓷密封圈、四周「王冠尖刺」甲片与陶瓷肩甲、四枚对角陶瓷晶片/蓝黑鞍座、琥珀状态灯，以及一圈由检查点颜色驱动的主发光封条。名义半径 100，运行时不重新建模，直接按每个门的实测半径 `r/100` 缩放；阵列保留原来的 7 个彩色检查点门，并把同一模型以 `0.168` 缩放成 4 条近道的入口针冠，配色取各自近道色（青/橙/紫/绿）。因此 `arena.gates.length` 仍为 **12**（1 Crown + 7 Aegis + 4 Needle）。

### 2.3 FROST SENTINEL · 霜卫航标（路侧灯柱）

![Sculta 原生预览：Frost Sentinel](../design/previews/frost_sentinel.png)

三叉冰晶兰灯柱：八边形悬浮龙骨、倒垂推进水晶、双翼刀锋与内嵌发光羽线、尖端冰白枪晶、颈部能量光环、翼尖琥珀宝石、陶瓷/金散热肋。沿主环道每 8 个采样点成对布置，避开检查点门和近道口的安全距离，共 **20 对 / 40 座**；每对镜像朝向赛道内侧，三种强调色轮换。实际尺度约 0.66 倍，按路线切线/宽度与实时高度图落地，不写入碰撞与高度图。

### 2.4 AURORA CITADEL · 极光圣所（空中地标）

![Aurora Nexus in-engine](screenshots/v4-aurora-nexus.jpg)

21 个 Sculta 闭合体：八边黑曜石龙骨、锥形反应堆轴、三层规则环台（下环、腰环、上冠）、多圈钛/陶瓷/金箍环、六面发光核心柱、四片大陶瓷晶瓣、四片斜向钛晶瓣、金叶片根脊、水平轨道光环与八颗琥珀轨道碎片。运行时使用同一缓存几何放置 **5 座**，只改变位置、缩放、朝向、悬浮呼吸节奏与强调色：

| 名称 | 世界坐标 (x, y, z) | 缩放 | 强调色 | 构图作用 |
|---|---|---:|---|---|
| `nexus` | (30, 300, −20) | 2.05 | 冰青 | 环道中心的轴心地标 |
| `vesper` | (−2380, 350, 640) | 1.42 | 紫晶 | 起点前方天际 |
| `helion` | (2360, 640, −1040) | 1.54 | 天青 | 东侧山脊远景，多个路段可见 |
| `solaris` | (2400, 310, −2280) | 1.78 | 琥珀 | 东南暖色落日圣所 |
| `borealis` | (1820, 500, 2280) | 1.34 | 薄荷 | 北侧冷绿地平线 |

五处坐标是依据环道中心线对「与道路的最小平面净空」及「沿行驶方向可见性」筛选后手工确定的；不参与碰撞，因此不会改变任何圈速或近道难度。

## 3. 材质、纹理与照明呈现

- `hexrush-sculpt.js`：Sculta GLB 被离线抽取成 r53 友好的顶点/法线/索引组，运行时重建 `THREE.Geometry` 并保留拆分法线；黑曜石/钛/陶瓷/金为带独立环境色、镜面高光、光泽度的 `MeshPhongMaterial`，自发光件为不受雾影响的 `MeshBasicMaterial`。`hr.glow` 接受每个实例的十六进制强调色，`hr.glow_amber / ice` 是模型内固定命名光色。材质和几何全局缓存，同模型多实例共享。
- **霜锻导轨（新贴图）**：`tools/build-aurora-texture.py` 保留上游 Cityscape `diffuse` 的每一道蚀刻、格栅、磨损与布局，只把色调重塑为蓝黑钛—冰蓝拉丝钢，并把真正偏暖的镶边单独映射为克制的香槟金。原 `diffuse.jpg`（1024² / 512²）未修改；新 `aurora-diffuse.png` 同步用于 `quality=2` 与低画质路径。高画质仍使用原法线/高光贴图，金属纹理由光照显现。
- **极光帷幕**：把原来两排顶点、硬边半透明色块改为程序生成的白丝 alpha 纹理 + 加色混合；竖向光帘下亮上淡、两端羽化，随使用原四条幕布的呼吸/旋转节奏，不再出现矩形截断。这是运行时呈现改进，不是外部图片。
- **全息近道牌**：修复 r53 `PlaneGeometry` 实际位于 XZ 平面的历史问题。现在 `rotation.x = +π/2` 竖立、仅正面渲染，尺寸收至 104×29.25 悬浮于针冠上方；驶入近道时能读到 `POLAR RIFT / 极地裂隙 · 锐角变线` 等正向标题，而不是从背面看到倒置黑板。
- **光照**：保留原雪晨主光与环境光，继续叠加 v3 的冷青轮廓光、粉紫轮廓光、晨昏暖补光，与新冷色轨道形成冷暖对照。没有新增付费 HDR、后处理或外部 CDN。

## 4. 构建与集成管线

```
design/sculta/*.sculta              原创参数化建模源
        │  Sculta 0.4.7 eval --strict --scene
        ▼
design/exports/glb/*.glb  + design/previews/*.png + manifest.json
        │  node tools/build-sculpt-kit.mjs
        ▼
client/public/hexgl/sculta/hexrush-models.js   （生成物，约1.5 MiB，不要手改）
        │  <script> 顺序加载
        ▼
hexrush-models.js → hexrush-sculpt.js（r53 网格/材质适配）→ hexrush-arch.js（布局/动画）
        │
hexrush-arena.js（接入 buildArena / updateArena；v3 环门保留为 kit 不可用时的回退）
        │
Cityscape.js（只读引用 stock start/scrapers 以便有 kit 时隐藏；贴图库指向新 diffuse）
```

重建方法（在仓库根目录）：

```powershell
# 1) 重生成任一模型（示例：起点门）；需要 Sculta 0.4.7 CLI
npx -y sculta-3d@0.4.7 eval --strict --scene `
  --out design/exports/glb/aurora_crown.glb `
  --render design/previews/aurora_crown.png --view front design/sculta/aurora_crown.sculta
# 其余三个脚本同理；citadel / sentinel 预览使用 --view iso，aegis_gate 使用 --view front

# 2) GLB → r53 运行库 + 溯源清单
node tools/build-sculpt-kit.mjs

# 3) 新赛道贴图（Python + Pillow + numpy）
python tools/build-aurora-texture.py

# 4) 构建并同步到后端静态目录
cd client; npm run build; cd ..
node tools/sync-static.mjs
```

运行时入口没有网络请求：`sculta/hexrush-models.js` 是自包含经典脚本，可直接被 `race.html` 的 `<script>` 顺序加载。`backend/src/main/resources/static/game/` 中保存同步后的构建产物，克隆仓库启动 Spring Boot 即可看到 v4。

## 5. 工程边界与验证

- **不改玩法**：只新增场景对象与材质；`elevationDelta`、近道碰撞烘焙、ShipControls、计分网关未改。v3 确定性物理回归结果不变：漂移 yaw 增强、`driftBoosts=1`、直线漂移不充能、四条近道碰撞/道路外探针全通过。
- **回退**：若 `sculta/hexrush-models.js` 未加载 / 为空，`hexrush-arch.js` 返回 null，旧 Cityscape 天际线、旧 START 门架和 v3 环门仍正常运行；不会因缺资产白屏。
- **Sculta 严格闭合**：每个导出用 `eval --strict --scene`，四次均 `WT=ok NM=0 B=0`；总计 25,852 三角面。模型完整性自动测试检查所有顶点/法线有限、法线单位化、索引合法、无退化三角形、尺寸符合 Y-up 及 GLB SHA-256 与清单一致。
- **浏览器实测（Chrome 136 headless / SwiftShader，1440×900，开发服务器）**：
  - `quality=2`：成功 boot → countdown → racing；`arena.arch.stats = {gates:12,sentinels:40,citadels:5,models:4}`；场景 266 个子对象；57 个新装配实例（12 门位含 4 针冠 + 40 灯柱 + 5 圣所）；旧楼群/旧 START 隐藏；无 JS 异常。
  - 真实 HUD 发车截图见 [v4-race-ready-hud.jpg](screenshots/v4-race-ready-hud.jpg)。渲染内存统计含整场景共 188 个 geometry / 19 个 texture / 13 个 shader program；这是软件光栅环境的计数，不是 GPU 帧率基准。
  - `quality=1` 低画质路径：成功 boot/start，512² 新 diffuse 被加载，Aegis 等 Phong 模型正常渲染，无异常。
  - v3 场景夹具 `arena-feature-test.mjs` 全通过：`gates=12, auroras=4, planet/stars/trails/shipKit/shortcuts` 计数与原来一致；网格高度范围 4.52–1065.21，四条近道贴图/高度/宽度探针保持。
- **自动测试**：`cd client && npm test` 现有纯逻辑 8 项 + 新增 Sculta 套件 5 项，共 **13 / 13** 通过；`controller` **54 / 54**、`backend` Maven Surefire **30 / 30**（0 failures / 0 errors / 0 skipped）通过；Vite 生产构建成功并已同步，生产 preview 端口上的 v4 套件加载、场景统计与物理夹具再次通过。
- **未改变的边界**：旧 HexGL 的 HUD 六边形描边、物理/碰撞逻辑、音效和手机端不在本次美术重构范围；软件 WebGL 截图不代替真实 GPU 帧率测试，v4 高密度场景在低端集显上的长期稳定性仍建议实机复核。

## 6. 截图与预览

| 文件 | 内容 |
|---|---|
| `docs/screenshots/v4-aurora-crown.jpg` | 起点门、圣所与全环道构图 |
| `docs/screenshots/v4-aurora-nexus.jpg` | 中央莲冠反应堆与环道缆线 |
| `docs/screenshots/v4-aegis-halo.jpg` | 琥珀强调色 Aegis 检查点 |
| `docs/screenshots/v4-polar-rift-billboard.jpg` | 霜卫灯柱、极光帷幕、正向全息 `POLAR RIFT` |
| `docs/screenshots/v4-aurora-needle.jpg` | 极光针道入口实战视角（新冷锻导轨 + 圣所 + 航标） |
| `docs/screenshots/v4-race-ready-hud.jpg` | 带原生 HUD 的发车画面 |
| `design/previews/*.png` | Sculta 纯 Rust 工作室四模型原图 |

截图均来自最终代码的实际 WebGL 渲染；两张建筑主视觉用引擎内自由机位构图（关闭 HUD 便于检查建模），其余为正常追尾机位 / 原生 HUD。
