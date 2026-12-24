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
