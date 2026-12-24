# 第三方组件与许可声明

本项目为课程演示，**仅限非商业用途**。原游戏内容并非本项目原创，以下声明随源码与构建产物保留。

## HexGL（竞速引擎）

- 上游：<https://github.com/BKcore/HexGL>，本仓库 vendor 的修订 `6addc95a2fce3bf05f4d751823cc054c61a16d68`（2021-03-21）。
- 作者：Thibaut “BKcore” Despoulain，贡献者 townxelliot、mahesh.kk 等（见上游 README 与源码头）。
- 选取依据：[Trilarion/opensourcegames 的 hexgl.md 条目](https://github.com/Trilarion/opensourcegames/blob/19df36d66a2915d2125fc8c0cf2798685fbb49b1/entries/hexgl.md)。目录标注 State: mature（inactive since 2016）、Platform: Web、Code license: MIT。opensourcegames 本身是游戏目录/元数据项目，不包含 HexGL 可执行源码；实际游戏代码取自 BKcore/HexGL。
- 许可细节：上游根 `LICENSE` 为 MIT；多个 `bkcore/hexgl/*.js` 与 `ShipEffects.js`、`CameraChase.js` 等文件头标注 **Creative Commons Attribution-NonCommercial 3.0 Unported (CC BY-NC 3.0)**。上游 README 写明除文件内另行指定外为 MIT，因此按“具体文件头优先”理解：非商业使用可保留原声明分发；商业使用需另行确认/取得作者许可。本项目不删除这些文件头。
- 上游 `audio/LICENSE`：`boost.ogg` IFartInUrGeneralDirection CC BY 3.0；`crash.ogg` qubodup Public Domain；`wind.ogg` kangaroovindaloo CC BY 3.0（Licson 剪辑）；`bg.ogg` mu6k Public Domain（Licson 调整）；`destroyed.ogg` beman87 CC BY 3.0（Licson 调整）。以上均为原始仓库声明。
- 上游 index 的致谢：HexMKI base model — Charnel；Track texture — Nobiax；原始技术栈 Three.js/WebGL。具体资源权利沿用上游仓库的 `LICENSE`/README/音频许可。
- 本项目保留 `client/public/hexgl/LICENSE`（上游根 MIT）与 `audio/LICENSE`、`README.upstream.md`，并在构建后复制到 `backend/.../static/game/hexgl/`。上游源码的修改点带 “SnowRush / HexRush integration notes” 注释；原创桥接 `race-bridge.js`、`race.html` 不改变原代码的许可。

## Three.js r53 与随 HexGL 分发的库

`libs/Three.dev.js`、`libs/postprocessing/*`、`libs/ShaderExtras.js` 等来自 HexGL 上游仓库（Three.js MIT，postprocessing 原作者 mrdoob/alteredqualia 等，具体头声明保留）。本项目运行 PC 游戏只使用随 HexGL vendor 的 Three.js r53，不再依赖独立 npm `three`。

## Sculta（v4 离线建模工具，不随项目分发）

- 上游：<https://github.com/wrong-nebula/sculta>，release `v0.4.7`（2026-12-14），许可证 GPL-3.0。
- 使用方式：仅在开发机上通过 npm 包 `sculta-3d@0.4.7` 的 WASM CLI 运行 `eval --strict --scene` 建模、导出 GLB 与 PNG 预览。Sculta 的源码、WASM、二进制均未复制进仓库或运行时；游戏运行不依赖 Sculta。
- 原创输入为 `design/sculta/aurora_crown.sculta`、`aegis_gate.sculta`、`frost_sentinel.sculta`、`aurora_citadel.sculta`；`design/exports/glb/` 是对应几何输出，`tools/build-sculpt-kit.mjs` 将其转换为本项目的 r53 网格数据。GPU 渲染材质由本项目的 `hexrush-sculpt.js` 定义，不包含 Sculta 代码。

## NVIDIA SimReady 素材（仅调研，未引入）

检索了 NVIDIA SimReady Central 公开展示页 / Hugging Face 的 `nvidia/simready-assets` 数据集说明。其面向 OpenUSD / Isaac Sim 的机器人、工业与服务类道具比例与浏览器 r53 赛道场景不匹配，本项目**没有下载或分发任何 SimReady 模型、贴图或商标**，所有新增建模资产均为原创。

## 本项目自有部分

HexRush 的登录/大厅/配对 UI、`src/race.js`、网关和 Spring Boot 后端、手机手柄逻辑（基于原课程 SnowRush 改造）、`race-bridge.js` 及文档由本项目成员编写；沿用课程演示定位。未额外引入付费资源、统计 SDK、外部 CDN 字体或运行时代理。

- **v4 原创美术**：`design/sculta/` 四套参数化模型及其 GLB 几何、`client/public/hexgl/hexrush-sculpt.js`、`hexrush-arch.js`、`sculta/hexrush-models.js`、`tools/build-sculpt-kit.mjs` 与本文档中的新截图均为本项目原创。
- **派生贴图**：`client/public/hexgl/textures.full/tracks/cityscape/aurora-diffuse.png` 与 `client/public/hexgl/textures/tracks/cityscape/aurora-diffuse.png` 由 `tools/build-aurora-texture.py` 从上游 HexGL 的 `diffuse.jpg` 调色派生，原文件仍在仓库；派生图沿用上游轨道素材的非商业使用边界，不改变其原始许可。
- **v5 派生宽地图**：`tools/build-wide-circuit.py` 从上游 `collision.png` / `height.png` 计算新的 `collision-wide.png` / `height-wide.png`；脚本只作为离线构建工具使用 SciPy（BSD-3-Clause，不随项目分发），浏览器端只加载派生的 PNG。`tools/build-wide-circuit.py`、`hexrush-jumps.js`、`hexrush-runway.js`、程序生成的踢台/全息/落点纹理与 v5 截图为本项目原创；原地图文件未修改，派生地图沿用上游 HexGL 资源的非商业使用边界。

## 使用限制

- 不得将包含 HexGL 资源/代码的商业产品直接发布；如需商用，请独立评估每个文件的 CC BY-NC 与非商业条款、音效 CC 署名要求并取得必要授权。
- 本项目不是 HexGL 官方续作，也不代表原作者对本课程项目的背书。游戏显示名、中文文案与服务端/手机扩展由本项目提供。

## v7 新增组件与原创内容

- **qrcode-generator 2.0.4**（`client/public/arena/js/vendor/qrcode.js`，随 Vite 原样复制到后端静态目录）：Copyright (c) 2009 Kazuhiko Arase，MIT License，项目主页 <https://github.com/kazuhikoarase/qrcode-generator>。npm registry tarball `qrcode-generator-2.0.4.tgz` 的 `dist/qrcode.js` 未修改引入，文件头保留完整版权与 MIT 声明；`vendor/NOTICE.txt` 另记录来源。仅用于在手机浏览器本地绘制房间邀请二维码，不调用外部二维码服务，不收集/上传房间码以外数据。
- **v7 原创代码/数据**：`tools/build-v7-circuit.py`、`design/exports/circuit-v7.json`、`data/aurora-v7.js`、`data/arena-track.json`、`textures[.full]/.../collision-aurora.png`、`hexrush-roadworks.js`、`hexrush-sectors.js`、`hexrush-rivals.js`、`client/public/arena/` 整套首页/候场/联机 HUD/全局地图/触控交互，以及 `backend/src/main/java/com/snowrush/arena/` 的房间服务与测试。均为本项目原创；v7 截图来自本机浏览器实际渲染，不包含第三方引擎宣传图。
- **v7 运行时无新增外部服务**：字体使用系统 Bahnschrift/Segoe UI/Microsoft YaHei 等，无外部 CDN、分析 SDK 或远程 API。`collision-aurora.png`、地图数据与原创贴图沿用上游 HexGL 的非商业课程演示边界。

## v7.2 新增飞船素材（用户提供的四个素材包）

v7.2 在保留原 Feisar 建模与全部几何/贴图文件不变的前提下，把用户提供的四个素材包各制作为一艘可选飞船（`overtone`、`xstarfighter`、`fighter`、`ship03`）。四个原始包原样解压到 `design/ship-packs/<id>/`，源文件、`.blend`/`.fbx` 与包内许可/署名文件均未被改写；游戏运行时只加载转换后的 r53 几何体与（overtone、xstarfighter 的）原始涂装图集。

| 飞船 id | 原始素材（位于 `design/ship-packs/`） | 运行时派生文件 | 署名与许可 |
| --- | --- | --- | --- |
| `overtone` | `overtone/Overtone.blend`、`Overtone_Default_Diffuse.png` 等（`overtone_sources.zip`） | `client/public/hexgl/geometries/ships/overtone/overtone.js`、`textures/ships/overtone/diffuse.png` | 素材包内**未附**作者/许可文件，来源与授权条款未在包内标明。按用户提供仅用于本项目非商业课程演示；对外分发前需向素材提供方确认授权。 |
| `xstarfighter` | `xstarfighter/xStarFighter.fbx`、`Texture.png`、`front/side/topSprite.png`（`xStarFighter.zip`） | `geometries/ships/xstarfighter/xstarfighter.js`、`textures/ships/xstarfighter/diffuse.png` | 素材包内**未附**作者/许可文件，来源与授权条款未在包内标明。同上，对外分发前需确认授权。 |
| `fighter` | `spaceship_3/spaceship.obj`、`spaceship.mtl`、`spaceship.blend`、`spaceship.fbx`（`spaceship_3.zip`，v7.3 起取代旧 `fighter.blend`） | `geometries/ships/fighter/fighter.js` | 素材包内**未附**作者/许可文件，来源与授权条款未在包内标明。同上，对外分发前需确认授权。 |
| `ship03` | `ship03/ship03/ship03.blend`（`ship03_blend.7z`，包内另附 `credit.txt`、`Attribution 3.0 Unported.txt`、`Attribution-ShareAlike 3.0.txt`） | `geometries/ships/ship03/ship03.js` | **K.L.Jonasson, Winnipeg, Canada · Triki Minut Interactive（www.trikiminut.com）**，为游戏原型 *Space Pioneer* 制作（包内 `credit.txt` 原文）。包内同时附 CC Attribution 3.0 Unported 与 Attribution-ShareAlike 3.0 许可文本，原始文本保留在 `design/ship-packs/ship03/ship03/`。选船界面与 `client/public/hexgl/ships/CREDITS.md` 已显示/保留署名。 |

- **转换方式与改动说明**：`tools/export-ship-packs.py`（Blender 4.2 后台运行）读取上述源文件，合并网格与镜像修改器、三角化、去重后导出为 HexGL 使用的 Three.js r53 OBJConverter JSON 几何体；统一归一化为船头 +Z、底部 `y=0`、水平居中、尺寸上限 `6.2×2.6×8.4`，并烘焙光照顶点色（有原厂贴图的船保留 UV 并叠加顶点色；无贴图的船按原材质槽调色板着色）。**未改动任何源素材文件**；派生物同样仅限非商业课程演示使用。
- `overtone`、`xstarfighter`、`fighter` 三个包因原包未附许可文件，本声明不为其虚构作者或授权；如素材提供方另有说明，以其说明为准。
- 对应船模缩略图 `client/public/hexgl/ships/thumbs/*.png` 由本项目派生：v7.3 起先用 `tools/render-ship-previews.py`（Blender 4.2 Cycles）对上述（含原 Feisar）几何体离线渲染出 1024×1024 透明底图，再由 `tools/build-ship-thumbs.py` 合成 768×768 高科技风格展示图（深空/全息 HUD 背景为本项目程序化生成），属本项目派生展示图；v7.2 的像素化 288×288 版本已退役。
