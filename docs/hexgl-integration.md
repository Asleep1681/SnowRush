# HexGL 集成说明（雪境滑雪 → 极速光轨）

## 选型

从 `Trilarion/opensourcegames` 的 `entries/*.md` 检索 Keyword 含 racing 的条目，并在浏览器可运行、源码开放、能嵌入现有 Spring Boot+Vite+手机手柄架构的候选中选择 **HexGL**（另一个浏览器候选 `javascript_racer` 为街机伪3D教程）。HexGL 是成熟、MIT/非商业可用的 WebGL 反重力竞速游戏，自带赛道、赛艇、音效、HUD、物理与三圈 timeattack，可直接替换滑雪玩法而无需安装本地原生游戏。

## Vendored 内容

来源 `BKcore/HexGL@6addc95`，复制到 `client/public/hexgl/`（构建时由 Vite 复制到 `dist/hexgl`，再由 `tools/sync-static.mjs` 同步后端）：

- `bkcore/`、`bkcore.coffee/controllers/*.js`、`Timer.js`、`ImageData.js`、`Utils.js`：游戏运行库、Cityscape 场景、ShipControls、ShipEffects、HUD 等。
- `libs/Three.dev.js`、`ShaderExtras.js`、`Detector.js`、`Stats.js`、`DAT.GUI.min.js`、`postprocessing/*`；保留原库文件。
- `geometries/`、`textures/`、`textures.full/`、`audio/`、`css/fonts.css` 与 Bebas 字体：实际运行所需资源与原始许可。
- `LICENSE`、`README.upstream.md` 原样保留。
- 未复制原版根 `index.html`、`launch.js`、分析/社交脚本、`libs/Editor_files`、`replays/`、`package.zip`、帮助/宣传截图等；避免外链跟踪与无关大文件。

## 原代码修改点

1. `ShipControls.js`
   - 新增 `externalInput` 模拟输入路径（steer、throttle、brake、airbrake），保留上游键盘/触摸/Leap/Gamepad 分支。
   - 原 `key.backward` 只声明未生效，现补上原生刹车；模拟路径采用 `0.055*brake*dt` 减速。airbrake 沿用原 ltrigger/rtrigger 的降速、附加角速度、漂移侧移/滚转公式按模拟量缩放。
   - `stats {topSpeed,boostCount,collisions}`：更新时记录 `speed+boost` 峰值；进入氮气带上升沿计数；碰撞从非碰撞到碰撞计数。`reset()` 清空统计与碰撞状态。
2. `HexGL.js`
   - 新增 `paused`, `_pausedAt`, `raceConfig`, `onRaceFinish`。暂停时不更新 gameplay/渲染状态；恢复时把 wall-clock Timer 起点后移暂停时长，保证计时不增长。
   - **重启卡死修复**：原 `start()` 的 raf 只有在 `active=true` 时才预约下一帧，完赛把 active 置 false 后循环永久停止；`reset()` 却只把 active 置 true，导致再来一局、暂停重开、退出后重进都静止。现新增 `_ensureRenderLoop()`/`stopRenderLoop()` 管理单一持久 RAF；`start/reset` 只 ensure，不重复创建循环；回大厅 `abort` 调用 stop，之后 start/reset 会重新启动。实测结算后重开倒计时正常、计时增长并响应油门。
   - `initGameplay()` 从 `raceConfig.maxLaps` 写入圈数；`onFinish` 不再走原版静态 `displayScore`（依赖已省略的 finish DOM/社交链接），改为停止 RAF、terminate 特效并回调桥接；桥接收集 finishTime/lapTimes/stats。
3. `Gameplay.js`
   - `start()` 增补清空 `lapTimes`、`lapTimeElapsed`、`result`，修复原版重开累计旧圈速的隐患；其余计时/检查点/撞击规则不变。
4. `HUD.js`
   - 增加 `disableTelemetryText` 开关，桥接设为 true，跳过原生左上时间/右上圈数文字（原版白字在亮天空下难辨且会与 DOM HUD 重叠）；保留倒计时/Get ready/GO/Finish 等 message 绘制与底部速度、护盾 HUD。

所有改动都保留原文件许可见文件头；升级上游时需重做/复核以上补丁。

## 桥接层（本项目原创）

`race.html` 只加载必要脚本与两个 div，不加载 analytics/Twitter/Facebook/Leap 等；`race-bridge.js` 用 `postMessage` 与父页面通信，消息带 `source:'hexrush-host'|'hexgl-frame'`：

- 主机→iframe：boot(quality)、start(config laps/difficulty)、input(4 模拟量)、pause(bool)、abort。开始前调用 `engine.tweakShipControls()` 按 difficulty 重配车辆；首次 `engine.start()`，之后 `engine.reset()` 复用已加载纹理但不复用圈速/统计。
- iframe→主机：loading(0..100)、ready、error、telemetry（50ms）、finish。`onRaceFinish` 发 finish：`{finished,result:'FINISH'|'DESTROYED',totalMs,lapTimesMs,bestLapMs,topSpeedKph,boostCount,collisions,shield}`。
- 主机 `RacePage` 逻辑在 `client/src/main.js`：本地 requestAnimationFrame 从 InputManager 读键盘/手机合并输入传给 iframe；收到 finish 后 `buildScorePayload` 并通过玩家 WS 上传成绩。手机暂停是显式事件，恢复时关闭 DOM 遮罩；重开/退出用 `start/abort`。

## 赛制映射

HexGL 原生只有 timeattack 三圈实现；本项目不伪造其未实现的 survival/replay。通过原引擎圈数与调校配置组合：

- sprint：maxLaps=1，difficulty=0（casual）。
- circuit：maxLaps=3，difficulty=0。
- grandprix：maxLaps=3，difficulty=1（hard：maxSpeed 9.6、更强角速度/加速、更少护盾损伤）。

后端 `GameService.MODES` 与 `CONFIG.modes` 同步维护；新增第四赛制需同时修改两处及前端文案。

## 验证边界与后续改进

- 实际浏览器已验证场景渲染、倒计时、键盘/手机触摸输入改变速度/角速度、暂停计时冻结与恢复、完赛回调/成绩结算/后端入库。
- 由于软件 WebGL 下自动行驶完整三圈需要赛道 AI/视觉识别，自动化完赛测试采用真实运行引擎中注入合理圈速并调用 `gameplay.end(FINISH)` 的夹具完成；手游玩法平衡、真人整圈完成度与耐久性仍需在真实 GPU/手机上人工验收。
- 后续可做：手机端同步实时速度/圈数/排名看板、增加显式氮气按钮或空气制动触控、服务端权威回放校验、多赛道/多车辆。

## v3 升级：Aurora Vertigo 极光回旋

在不改动上游渲染管线和原始 PNG 资源的前提下，新增 `client/public/hexgl/data/aurora-vertigo.js`（由 Cityscape 碰撞图提取的顺序中心线、4 条近道曲线定义、山脊参数、门架位置）与 `hexrush-arena.js`（运行时升级层）。`Cityscape.buildScenes()` 在创建 ship/track 网格后调用 `bkcore.hexgl.applyHexRushUpgrade(ctx, refs)`，并在渲染循环中调用返回的 `arenaUpdate(dt)`；若升级脚本不存在则原版 Cityscape 仍可运行。

### 漂移物理（`ShipControls.js`）

- 外部输入新增 `drift ∈ [0,1]`（PC `Space`、手机紫色按钮均映射为 1）。
- 按住漂移且 `|steer| > 0.08`、速度 > 0.8、非碰撞状态：额外施加 `angularSpeed * driftYawBoost` 的 yaw，提高转向响应；外侧滑移由 `drift`、`driftSlide`、`driftSideVelocity` 写入 `movement.x/z`；伴随小幅 drag 与更明显侧倾。没有转向输入时漂移键不产生任何收益（不会直线蓄力）。
- 漂移中按 `driftChargeRate * dt * (0.35 + 0.65|steer|)` 累积至 1；**松开或打直方向的帧**若充能 ≥ `driftMinCharge` 且未碰撞，则 `boost = max(boost, boosterSpeed * driftBoostRatio * charge)`，`stats.driftBoosts++`；撞墙会清零充能、结束漂移并取消奖励。`stats.driftBoosts` 随遥测到主机 HUD，但不参与后端分数载荷。
- 仅视觉上叠加 `visualYaw = -drift * 1.15` 的滑移角，物理碰撞体仍沿真实速度方向；`getDriftChargeRatio()/isDrifting()` 供桥接遥测。高难调校（difficulty=1）拥有更强的 yaw/slip boost 与 drag，见 `HexGL.tweakShipControls()`。

### 地形：高低差、坡度与近道

- **高度场**（`elevationDelta(x,z)`，4 个平滑高斯场，单位与 Cityscape 高度图一致）：
  - `FROST CROWN / 霜冠天脊`：顶部直线 `+230`，中心 `(-680,-2300)`，σ `(650,300)`；
  - `AURORA RIDGE / 极光山脊`：中央高地 `+220`，中心 `(1050,10)`，σ `(620,470)`，把原约 850 的峰推到约 1040；
  - `NEON TROUGH / 霓虹低槽`：东北低谷 `-65`，中心 `(1280,-760)`，σ `(470,320)`；
  - `TITAN CREST / 泰坦高台`：西南高台 `+55`，中心 `(-1950,1950)`，σ `(360,430)`。
- 启动时对 Cityscape 轨道网格 4800 个顶点按同一 `elevationDelta` 调整 Y 并重算面/顶点法线；对高度图 2048² 中有效道路像素（低端序 24-bit RGB，`value < 16777`）加上 `round(delta*10)`。这样 `ShipControls.heightCheck` 的跟随、坡度梯度/倾斜与渲染网格严格同步。实测物理高度范围由约 40..868 扩展到约 4..1065（相对高差约 +28%），最大单步坡度也增大。
- **4 条窄口近道**由 `DATA.shortcuts` 的二次 Bezier `entry/control/exit` 定义，入口为 `throat=13` 世界单位的细喉管，随后平滑拓宽到 `width=24`（主赛道约 80–105），远窄于主路且入口切线相对来车方向约 80°–115°，需刹车或漂移精准切入：

| id | 名称 | 入口 → 出口（world x,z） | 相对主路 | 纵断面（入口高→出口高 + 中段 bump） |
|---|---|---|---|---|
| `aurora` | 极光针道 AURORA NEEDLE | `(503.6,608.2) → (1274.9,1153.7)` | 切掉中央东侧大回环 | 约 863 → 610，`+85` 拱桥 |
| `titan` | 泰坦深谷 TITAN TRENCH | `(-1195.3,674.4) → (-1074.9,1722.7)` | 跨越西南灯泡区 | 约 382 → 823，`-110` 先下潜再爬升 |
| `polar` | 极地裂隙 POLAR RIFT | `(-1099.2,-468.9) → (-566.7,-1541.6)` | 穿西北内场 | 约 585 → 220，`+110` 鞍桥 |
| `zenith` | 天顶近道 ZENITH CUT | `(922.9,-1074.6) → (540.7,-2201.1)` | 飞越东北低槽上空的回钩 | 约 43 → 362，`+180` 陡坡 |

  `prepareShortcuts()` 先沿曲线采样原始碰撞图，找到离开主路的 `tLeave` 和汇回主路的 `tMerge`，读取两处**修改后**的主路高度作为锚点；只对非原始道路像素绘入白色碰撞通道（保留主路检查点/加速带颜色），并把内段高度图更新为 `lerp(h0,h1,u)+bump*sin(πu)`。渲染端生成贴图桥面、双侧霓虹轨、侧裙、虚线嵌条、入口针环（Torus radius16 + halo23）与朝向驶来车手的全息标牌。入口/出口继续使用主路高度，主路物理不变；没有新增检查点，所以跳过若干检查点仍按原 `Gameplay.checkPoint` 的 start↔last 逻辑计圈，不会把近道当新终点。

### 场景与车辆美化（同为自定义原创资源）

- **Feisar Aero Kit**：在 `ship` 上挂 30 个自建几何子件——左右后掠刀锋翼 + 发光嵌条、下稳定翼、散热槽、双引擎青色/琥珀色环、加宽后扰流翼与发光端板、支撑柱、背脊能量条、座舱光环条；使用独立深蓝金属 Phong 材质与青/琥珀/白基本材质，不替换原机体的贴图/法线。注意 r53 的 `Material.side` 不存在：双面材质需设置 `mesh.doubleSided = true`（本项目已在所有自定义单层几何上显式设置）；`THREE.Color` 只接受 hex 或 `setRGB`，不能直接以 Color 实例作为材质 `color`。
- **能量门**：`DATA.gates` 8 个位置，每处主线门由主环、外晕环、4 个绕行八面体卫星组成并持续旋转/呼吸；`gates.length` 统计主线8 + 近道入口针环4 = 12。位置高度从修改后高度图读取。
- **天空**：4 条跟随相机平移的极光帷幕（青绿、紫、粉、蓝，法线混合、起伏波形并各自缓慢旋转/呼吸）、一颗带云带 Canvas 贴图的环状行星及 3 层光环、150 个合并为单几何的八面体星点。原 Cityscape 天空盒/大楼/起始门保留。
- **车体漂移拖尾**：`arena.trails` 78 个复用加法混合 Sprite（r53 归一化屏幕尺度仅 `0.0055–0.017`），漂移时左右引擎交替发射青/橙光点并淡出；松开 mini-boost 时加发一圈青/橙/金庆祝光粒。首版误用世界尺度导致全屏泛白，已通过对比实战截图调到小范围光晕。
- **赛道贴图**：近道桥面使用 `deckTexture()` 运行时 Canvas 纹理（128×256 可重复合金菱形板、青蓝槽线），`generateMipmaps=false` 保持掠视清晰；颜色由每条近道的 `color` 生成。

### 验证

- `node --test tests/race.test.mjs tests/input.test.mjs`（client）、`node --test tests/*.test.mjs`（controller 54）、`mvn test`（backend 30）均通过。
- 无头 Chrome 136（SwiftShader）实测：`components.arena` 初始化正常；物理高度与网格范围一致；四条近道中段碰撞图为 `(255,255,255)`、宽度 24（入口附近随喉管插值）、偏离 80 世界单位即回到非道路；确定性物理夹具中漂移 yaw 约为普通转向的 1.83 倍、有侧滑/侧倾，直线按 Space 无充能，松开后 `driftBoosts=1`、boost≈0.634，无碰撞。
- 通过真实后端（隔离端口 18080/19443，内存 H2）实测浏览器：注册→扫码配对→单人冲刺→iframe arena 就绪；手机经网关发送 `drift:1` 的输入被 PC 消费，HUD 显示“漂移中 32%”，松开后 `driftBoosts=1`；真实撞墙计数上升沿被主机转成 `race_state{impact:true}` 到手机 WS。独立手机页（模拟 844×390 横屏、方向传感器）实测无 joystick 节点、体感映射到 steer、按下漂移按钮发送 `drift:1`，收到撞击帧调用 `navigator.vibrate` 并在 HUD 计数。
- 无头截图视觉检查：四条近道的合金桥面/彩色边轨、霜冠/极光山脊坡度、极光帷幕、行星、能量门与升级后的 Feisar Aero Kit 正常，无 JS 异常。真实手机 GPU、实际手机振动马达与完整人工跑圈仍需实体设备验收。

## v4 场景美术升级：Sculta 原创建筑套件（2026-12-22）

v3 的几何/物理逻辑保持不变，`Cityscape.buildScenes()` 现在额外把 `scrapers1/2`（以及原有 `start/startbanner`）通过 refs 交给 `applyHexRushUpgrade`，仅当 `hexrushSculpt.available()` 时隐藏旧天际线并加载原创门架/航标/圣所；无 kit 时自动回退旧环门。

- 模型源与导出：`design/sculta/*.sculta` → Sculta 0.4.7 `eval --strict --scene` → `design/exports/glb/*.glb`；`design/exports/manifest.json` 记录 SHA-256/材质组/三角面。运行时生成物 `client/public/hexgl/sculta/hexrush-models.js` 由 `tools/build-sculpt-kit.mjs` 编译，勿手改。
- r53 适配：`race.html` 在 `hexrush-arena.js` 前按序加载 `sculta/hexrush-models.js`、`hexrush-sculpt.js`、`hexrush-arch.js`。`hexrush-sculpt.js` 按材质组把 GLB 顶点/法线/索引重建为 `THREE.Geometry`（保留硬边拆分法线），并创建 Phong 装甲/金属材质与 unlit 自发光材质。几何按模型/材质缓存，多实例共享。
- 编排：`hexrush-arch.js` 在 8 个主线门位放 1 座 `aurora_crown`（第 0 位，按实时高度落地）+ 7 座 `aegis_gate`（半径比缩放、门色 tint），在 4 条近道入口放同模型 0.168 倍针冠，沿环道外侧每 8 个采样点避障成对放置 40 座 `frost_sentinel`，并放置 5 座不同尺度/色相的 `aurora_citadel`。仅装饰，不写入碰撞/高度图。`updateArena` 负责门/针冠/航标/圣所的轻量悬浮呼吸；`arena.gates.length` 仍为 12（含 4 针冠）。
- 呈现：`tools/build-aurora-texture.py` 从原 Cityscape diffuse 派生 `aurora-diffuse.png`（蓝黑钛/冰蓝 + 香槟金暖镶边），高/低画质均指向新图；`hexrush-arena.js` 的极光帷幕改用程序 alpha 丝幕 + Additive；原本被 r53 以水平面渲染的全息标牌改为 `rotation.x=+π/2` 竖直单面、缩小到 104×29.25 并降低悬浮高度，避免背面倒读。
- 详细美术参数、重建命令和 v4 验证见 [aurora-v4-sculpt.md](aurora-v4-sculpt.md)。

## v5 宽体赛道 / MAGLEAP / 600 限速 / 超采样（当前）

- **地图**：`tools/build-wide-circuit.py` 从原 Cityscape `collision.png`/`height.png` 派生 `collision-wide.png`/`height-wide.png`（各向同性外扩24世界单位、+176,321可行驶像素、高度从最近有效路面复制）；`Cityscape.js` 高低画质 analyser 均指向宽图，原图未改。首次构建后运行时不再需要 scipy。
- **旧近道退役**：`hexrush-arena.js` 不再调用 `prepareShortcuts`，不再绘制任何窄桥/边轨/针冠；`hexrush-arch.js` 只建8个主线门（Crown+7 Aegis），霜卫偏移量随宽路+24。旧 helper 仅留作源码历史参考。
- **新增模块**：`race.html` 依次加载 `data/aurora-jumps.js` → `hexrush-jumps.js` → `hexrush-runway.js` → `hexrush-arena.js`。`hexrushJumps.prepare()` 在 `applyHexRushUpgrade` 中抬高4个台面（长64宽30升12）并在宽图上定位唇口/落点，挂接 `shipControls.jumpSystem` 与 `ShipControls.hardSpeedCap`；`build()` 添加程序纹理斜坡、发光唇口、全息牌（显式四元数朝向）和落地靶。`hexrushRunway.build()` 在主场场景添加1,072采样×双侧的肩道/护栏/护裙，仅视觉，物理宽度由宽碰撞图负责。
- **飞行状态机**：`ShipControls.update()` 开头调用 `updateJumpSystem(dt)`；capture窗 `along∈[-12.5,7]` 且 liveSpeed≥1.15，`launchJump()` 进入锁定航迹，`flyJumpFrame()` 跳过地面高度吸附/碰墙并沿XZ直线+抛物线更新dummy/matrix/视觉俯仰侧倾；u=1焊接到落点高度、恢复普通物理并冷却26帧。`reset()` 清空 active/cooldown/排斥力等；`boosterCheck()` 按 `hardSpeedCap-speed` 截断boost，`getRealSpeed()`/stats因此≤600。
- **速度**：`HexGL.tweakShipControls()` 新秀 maxSpeed5.3 booster1.6 thrust.023；专业5.4/1.5/.033，两者hardSpeedCap6.0。
- **高清**：`HexGL` r53无setPixelRatio，因此质量≥2时renderWidth/Height=逻辑视口×1.5–2.0，`renderer.setSize(renderW,renderH)`（race.html的canvas CSS100%负责缩小显示），`antialias:true`；`initGameComposer` RenderTarget与hex shader uniform同步；`HUD`按pixelRatio放大背衬并ctx.scale逻辑坐标；`init()`对track.lib纹理设anisotropy8。host其他场景未改。
- 完整实测、速度/飞行表和截图见 [v5-wide-circuit.md](v5-wide-circuit.md)。
