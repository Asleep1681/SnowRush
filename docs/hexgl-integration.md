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
