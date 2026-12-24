# v7 AURORA PARTY · 赛道改版、检查点、全局地图与手机同场联机

> **历史文档（v7.0）**：本文描述的手机直接渲染/驾驶版联机已在 v7.1 被替换。当前版本是 **电脑端显示并驾驶、手机只做本机玩家的纯体感手柄**，并包含外圈边界一体化与真实可见对手船修复。请以 [v7.1 电脑联机与纯手柄说明](v7.1-pc-arena.md) 和根 [README](../README.md) 为准；本文仅保留 v7.0 的调研/历史证据。

版本：`7.0`（Git `main`）。旧版 `/game/index.html` 与 `/controller` 留作 v6 历史入口；v7 主入口是 `/game/arena/index.html`。

## 1. 需求与实现对照

| 用户要求 | v7 实现 |
|---|---|
| 道路和障碍物有明显分隔，将两者结合更加紧密 | 退役 v6 的三根悬空胶囊管道。两座低矮分流岛顶面是带铆钉的分段琥珀警示甲板、两侧有冰蓝嵌入灯轨、底部为贴地合金裙边；外侧端从内圈延伸到 `anchorOuter=64` 的路肩护栏处。障碍周围铺装直接绘制斜纹警示区（`apron=7`）并随地面高度起伏，路障与道路共用铺装语言、位置、高度和护栏锚点。 |
| 删除起点的障碍物 | `weave-1`（旧路线索引 1.25，在发车格正前约 146 单位）完全删除，不生成碰撞像素/数据/渲染。新第一座 `divider-1` 位于路线索引约 3.05，距发车格超过 350 世界单位；派生脚本仅允许在发车格 300 半径之外生成新碰撞像素并断言。 |
| 在道路中间加入检查点 | 在环道 25% / 50% / 75%（路线索引 67 / 134 / 201）中心线上设置三个几何计时平面及三座横跨路面的发光门架，门架端柱位于加宽路肩外，光幕穿过路面中央；HUD 显示三个菱形进度和 `CHECKPOINT 01/02/03` 提示；遗漏、逆穿不计，必须按序。 |
| 起点终点都标注出来 | 发车格前方约 130 单位、同一发车直道上设置带中文“起点 / START LINE”的 START 门架；霜冠终点处悬挂金色“终点 / FINISH LINE”标牌及发光柱，路面有黑白格计时线，地图上有 `S`/`F` 标记和中文图例。 |
| 页面合适地方加入全局地图显示飞船位置 | HUD 右上角常驻 `GLOBAL MAP`：整条闭合中心线、3 个编号检查点、S/F 起终点；本地飞船为带方向的高亮白箭头，对手为不同颜色光点。地图每帧重绘，本地位置来自实时遥测，对手来自服务器快照；首页也有装饰性的动态赛道蓝图。 |
| 多人在线联机竞技，同一赛道比赛，都用手机连接 | 新零构建手机优先客户端 `/game/arena/` 与 `ArenaService`/`ArenaController`/网关 `role=arena`：2–8 人免注册房间，6 位房间码+二维码，预热/准备、服务器统一 GO 时钟、约 15–20Hz 白名单位置/进度广播、对手 Feisar 渲染与名牌、实时名次、DNF/完赛、最终结果、重赛与房主迁移。 |
| 加 Git 版本控制 | 在既有 `SnowRush/.git` 的 `main` 历史基础上提交 v7；离线派生脚本、核心源码、自动测试、文档、截图可复现。 |

## 2. 赛道与计圈改造

### 2.1 派生资产

`tools/build-v7-circuit.py` 只读 `client/public/hexgl/data/aurora-vertigo.js`、v5 的 `collision-wide.png` 作为输入派生：

- `client/public/hexgl/textures/tracks/cityscape/collision-aurora.png`
- `client/public/hexgl/textures.full/tracks/cityscape/collision-aurora.png`
- `client/public/hexgl/data/aurora-v7.js`（运行时 `window.HEXRUSH_CIRCUIT_V7`）
- `client/public/hexgl/data/arena-track.json`（手机首页/全局地图数据）
- `design/exports/circuit-v7.json`（SHA-256 清单、数据、输出统计）

两套碰撞图均只在已有铺装上用 RGB `(160,0,0)` 刻出 234 个像素（`divider-1` 117、`divider-2` 117；v6 为三处合计 548 像素）。R=160 被 `ShipControls` 视为非致命护栏碰撞，不会进入 `R<128` 的坠落销毁分支。新图与 v5 `collision-wide.png` 的差异只来自两座新分流岛；高度图仍用 `height-wide.png` 未改，所以原有坡度/跳跃物理保持一致。

### 2.2 分流岛几何

| 参数 | 值 | 含义 |
|---|---:|---|
| `inner` / `outer` | 24 / 62 | 胶囊轴沿径向从内侧 24 到外肩 62；碰撞在铺装范围内还覆盖半圆端帽（最内约 13） |
| `radius` | 11 | 物理半宽；v6 旧管为 13 |
| `topHeight` | 3.35 | 视觉顶面高出路面，v6 圆管半径 11.8、中心浮高 2.35，观感像独立道具 |
| `apron` | 7 | 沿路面的警示铺装比障碍上半宽再多出约 7 单位 |
| `anchorOuter` | 64 | 外端延伸越过外肩护栏位置，形成与路肩相接的端头 |
| `divider-1` | 路线索引 3.05，`side=-1` | 起点后的第一处分流，位于一侧 |
| `divider-2` | 路线索引 4.85，`side=+1` | 其后的反向分流 |

渲染 `hexrush-roadworks.js`：

- 截面沿护栏轴采样；每个顶面/裙边/灯轨顶点高度都从当前（已加地形抬升的）路面高度图取样，路外端帽回退至路障轴脚高度，不悬空。
- 顶面 `hazardDeckTexture`：深蓝合金底 + 琥珀/浅金斜纹、分段接缝、铆钉、中脊冰蓝导光带。
- `apronTexture`：半透明铺装警示斜纹、暗色边带、琥珀/冰蓝嵌线，直接压在路肩表面（`apronLift=1.16`）。
- 两侧 `buildRails` 为随顶面起伏的冰蓝灯轨，`ns.update` 让亮度缓慢呼吸；内端鼻尖有琥珀八面体告警灯。
- 旧 `CylinderGeometry` 装饰实现、`aurora-chicanes.js`、图片 `collision-apex.png` 和 `build-apex-circuit.py` 全部移除。

机位截图：[集成式分流岛](../docs/screenshots/v7-integrated-divider.jpg)。

### 2.3 三座检查点 + 起终点

`HEXRUSH_CIRCUIT_V7`：

| 元素 | 环道比例 | 路线索引 | 主色 | 视觉 |
|---|---:|---:|---|---|
| START 标识 | 0.4% | 1.072 | 冰青 `#4cecff` | 前移约 129 世界单位到发车直道可视位置；完整门架 + START/起点标牌 |
| CHECKPOINT 01 极光门 AURORA GATE | 25% | 67 | 青 `#4cecff` | 双立柱、顶梁、灯刃、悬浮菱形、中央全息牌、半透明光幕与光束 |
| CHECKPOINT 02 日冕门 HELION GATE | 50% | 134 | 金 `#ffb454` | 同上，下一目标金色脉冲 |
| CHECKPOINT 03 暮星门 VESPER GATE | 75% | 201 | 紫 `#b79aff` | 同上 |
| FINISH | 2.5% | 6.7 | 金 `#ffd36b` | 霜冠拱内金色 FINISH 标牌/菱形灯/两侧光柱 + 横跨路面的黑白格线 |

实际发车格（`grid≈(-2269.46,-880.14)`）与计时门位置分开记录；START 门只是标识，不参与计圈。所有门的横向向右/切向数据由中心线相邻采样生成，判定半宽 60，覆盖实际加宽铺装约 ±60 的中心线范围。原先七座装饰性 Aegis 光环不再保留，避免与功能门架混淆；Aurora Crown 主门仍保留。

### 2.4 引擎计圈与共享时钟

- `hexrush-sectors.js` 暴露纯函数式 `createTracker(data)`：`reset(x,z)`；`update(x,z,atMs)` 返回 `checkpoint` 或 `lap` 事件；`current()` 给出已通过数量/已完成圈数。判定条件：飞船轨迹从前一帧到当前帧沿门切向由负穿到非负，且当前横向偏移在 `±halfWidth` 内；只有通过 01→02→03 后下一次正向穿过 FINISH 才会发出 `lap`，然后下一圈进度清零。
- 渲染状态 `ns.updateVisual(state,ctx,time)`：当前要过的检查点为门主色呼吸/光幕明亮，已过的转薄荷绿，未到的压暗；全门通过后 FINISH 灯阵由暗金转亮。
- `Gameplay.timeattack` 优先调用 `hexrushSectors.update(self)`；旧颜色检查点只作无 v7 数据时的兼容回退。`Gameplay.start` 会重置进度。事件通过 `engine.gameplay.onHexRushSector` → `race-bridge` `post('sector')` → 主客户端 toast/HUD 更新。
- `Gameplay.startSynced(goAt, nowFn)` / `updateSynced()`：`remain = goAt - now`，>3000 为待命，3001→2000 显示3，2000→1000 显示2，1000→0 显示1，到点先 `timer.start()` 并把 `shipControls.active=true` 再执行计时/计圈。未到点不消耗比赛计时。旧本地单人倒计时路径未改。
- r53 渲染细节：主客户端隐藏候场时 iframe 的 `innerWidth=0`，故 `EngineHost` 计算横屏预加载视口 `max(innerWidth,innerHeight) × min(...)` 随 `boot` 下发；`race-bridge` 用该尺寸创建 HexGL。标牌/名牌用自建 XY 竖直几何，UV 按面保存，避免 r53 `PlaneGeometry` 为水平面而侧对相机。

## 3. 全局地图与触控 HUD

- `arena-track.json` 由与碰撞图同一路线数据生成：268 段闭合中心线、起点、终点、3 门、2 障碍。`js/map.js` 的 `buildTrackLayout(track,w,h,padding)` 是纯投影：等比缩放到画布内部并留 padding；`sampleRoute` 用于首页装饰飞船沿真实中心线运动。
- `TrackMap.draw(players,time)` 在每帧 `requestAnimationFrame` 中绘制：深色路肩→发光冰蓝主路径→亮色中心虚线、三个带 1/2/3 的检查点及 S/F 图标；对手用彩色圆点+发光，本地用白箭头+圆环，箭头方向由最新 `yaw` 计算；DNF/离线变暗。
- 本地位置 `a.telemetry.{x,z,yaw}` 直接取引擎 20Hz 遥测以覆盖快照中自己的旧坐标（降低手感延迟）；对手渲染 `EngineHost.rivals(list)` → iframe `postMessage('rivals')` → `hexrush-rivals.sync` 创建/更新幽灵 Feisar、车底光环、信标和始终朝向相机的名牌；每帧指数插值，跳变超过 650 单位直接吸附。
- 手机竖屏扫码首页：隐藏大幅地图、压缩 Hero，让昵称、创建、房间码输入首屏可见。横屏 844×390 游戏画面：右下三圆形动作键，左下双转向键，支持多指各自 pointerId；Camera/Canvas 自适应。手机静音或断线时 HUD 显示重连遮罩并可退出本局。

地图/控制纯逻辑 Node 测试：`client/tests/arena.test.mjs`（服务器时钟偏移、低 RTT 样本优先、格式时间、多源控制模型/自动推进与刹车优先级、全部中心线和门在画布内、三检查点 25/50/75% 投影、所有 app.js 引用的 DOM id 存在、二维码脚本/引擎参数接线）。

## 4. 手机多人房间实现

### 4.1 REST

| 方法 | 路径 | 请求 | 响应要点 |
|---|---|---|---|
| POST | `/api/arena/rooms` | `{name, laps:1|3, difficulty:0|1}` | `serverNow, room, player{id,name,color,token,isHost,slot}, wsUrl, inviteBaseUrl` |
| POST | `/api/arena/rooms/{code}/join` | `{name}` | 同上（新 player） |
| GET | `/api/arena/rooms/{code}` | — | `serverNow, room`（公开视图，不含 token） |

昵称：trim、去控制字符、合并空白、按 code point 1–12 字符、房间内大小写不敏感唯一。房间码 6 位，从 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` 加密随机取，避开 0/O/1/I。新房等待最多 8 人，颜色与发车格 slot（0..7，空位复用）自动分配。

`wsUrl` 主机跟随实际请求主机，端口取 Netty 实际绑定端口；`inviteBaseUrl` 若请求主机为 loopback 则改用 `GATEWAY_PUBLIC_HOST` 或探测到的 Wi-Fi/以太网私网 IPv4（排除 docker/virtual/VPN，优先 192.168 > 10 > 172.16），这样电脑用 localhost 打开时手机二维码仍可访问。邀请地址形如 `https://<LAN-IP>:8443/game/arena/index.html?room=CODE`；不含 token。

### 4.2 WebSocket 消息白名单

握手路径 `/ws`，查询 `role=arena&room=CODE&player=ID&token=TOKEN`。令牌/房间错误返回 `{"type":"error","message":"..."}` 后关闭；连接成功先发 `arena_hello`（含自己 id、room 公开状态、服务器时间）。

| 方向 | type | 说明 |
|---|---|---|
| C→S | `ping` | `{t}`，服务器回 `pong{t,serverNow}`；浏览器每 2.5s 发送并用于时钟采样 |
| C→S | `prepared` | `{ready:true}` 仅等待阶段；预热完成后上报；断开/重赛清空 |
| C→S | `ready` | `{ready}` 仅等待阶段且必须 prepared 才能为 true |
| C→S | `start` | 仅房主；≥2 名在线且全部在线选手 ready&prepared；清除等待阶段已离线座位后进入 COUNTDOWN，`startAt=now+countdownMs` |
| C→S | `state` | 仅 RACING 且 status=racing；旧 seq 丢弃，数值钳制，只保存白名单字段；触发节流快照 |
| C→S | `finish` | 仅 RACING/racing；`totalMs` 必须≥`max(2000,2000*laps)` 且≤`elapsed+5000`；official=`min(reported,elapsed)` 并不低于 minTotal；记录 bestLap/topSpeed/collisions/lapTimes，状态 finished，广播快照，若全员终结则结算 |
| C→S | `retire` | 护盾耗尽等主动 DNF |
| C→S | `rematch` | 仅 FINISHED 且房主；移除已离线者、状态回 waiting、ready/prepared 清空，广播 room_state |
| C→S | `leave` | 等待/结算阶段真正移除座位并关闭通道；比赛中标 DNF/LEFT；房主迁移；空房删除 |
| S→C | `room_state` | 候场/重赛/房主变更后房间公开视图 |
| S→C | `race_started` | `raceId,startAt,laps,difficulty,room` |
| S→C | `race_live` | GO 时刻广播，`phase=racing` |
| S→C | `snapshot` | `raceId,phase,startAt?,players,results`；约 15Hz 心跳 + 状态触发节流 50ms；含位置/速度/圈/检查点/进度/排名/完赛时间 |
| S→C | `race_finished` | 最终 `results` 排序数组 + room；每人含 rank/id/name/color/status/totalMs/bestLapMs/topSpeedKph/collisions/lapTimesMs/lapsCompleted/reason |
| S→C | `pong` / `error` | 时钟 / 可读错误信息 |

### 4.3 并发、排序与生命周期

- `ArenaService` 房间存 `ConcurrentHashMap`；对单房间所有状态修改、校验、广播快照都在 `synchronized(room)` 中，避免多 Netty EventLoop 与 Spring 调度线程竞争；`GatewayHandler.channelInactive` 只在该玩家通道仍是当前通道时断开，重连同 token 关闭旧重复通道。
- `@Scheduled(fixedDelay=50)` `tick()`：COUNTDOWN 到点 `goLive`；RACING 中将断线超过 `disconnectGraceMs`（默认 15s）者标 DNF/DISCONNECTED；超过 `maxRaceMs`（默认 10min）未完赛者 DNF/TIMEOUT；全员终结 `finalizeIfDone`；无人且久置、等待超 30min、创建超 4h 的房间清理。每一步都可以通过注入 `LongSupplier` 时钟和 `tick(now)` 做确定性单测。
- 排名：finished 在前，按 official totalMs 升序；dnf 在后；同分由 finishAt/id 等稳定排序兜底。进度值 `(lap-1)*(3+1)+checkpoint`。排行榜直播快照中的 `rank` 每次从当前玩家状态重新计算。
- 预算/并发：每帧序列化一次广播字符串；最多 8 人、消息均小型 JSON。上公网需加长期持久化、限流、认证/匿名滥用控制、房间重放等。

### 4.4 手机客户端状态机

`js/app.js` 的 `phase`：`home → lobby → countdown → racing → result → lobby(rematch) → home`。

- 进入候场马上 `_prepareEngine()` 在隐藏 iframe 预热（首屏不卡顿），完成后自动 `prepared`；只有在线/已预热/未断线才能点准备。
- `race_started` → `_prepareRaceVisuals` + iframe `start`；`_startLocalRace` 带上 `gridSlot`。`race-bridge` 临时将 `engine.track.spawn` 平移到两列交错发车格（列横向 ±18，行后移 23），结束后恢复；行0/1同排、后续行依次靠后，避免所有飞船重叠于同一点。r53 `Gameplay.startSynced` 使用 `Date.now()+clockOffsetMs` 作为对时后的 GO。
- 本地每 50ms 遥测（速度/护盾/漂移/圈/检查点/坐标/朝向/时间）→ HUD 与 `state`；每帧按控制模型发送输入。自动推进默认开，按刹车时 cut；漂移仍必须同时转向。
- `sector` 事件即时显示“检查点 0X 已通过 / 第 N 圈完成”；完成最后 FINISH 后引擎 `onFinish` → 上报 finish → 显示已冲线等结算条；护盾耗尽 → retire DNF。服务端 `race_finished` → 结果模态。
- 异常关闭自动指数退避重连（0.4/0.8/1.6/3.2/5s 封顶），显示重连遮罩；重连后 `arena_hello` 恢复房间/阶段/自己的 DNF 或 finished 状态，补发未送达的 finish；候场/重赛重新 prepared。断线时客户端向引擎发中立输入，避免卡键。`leave`/退出后可取消计时器、abort 引擎、清空控制源。
- 多标签/切后台：`visibilitychange` 清空控制模型，但不直接退出房间；手机切后台可能被系统挂起，由服务器断线宽限与重连处理。

## 5. 验证与证据

### 5.1 自动化测试

最终运行结果（见提交前输出）：

- `client`: **28/28 pass**。新增 `tests/v7-sector.test.mjs`（6 项）+ `tests/arena.test.mjs`（4 项）= v7 相关 10 项；原 18 项 v4–v6 回归保持通过（vitest→Node test）。其中 `v7-sector.test.mjs` 修正旧 v5/v6 测试对新碰撞图和模块清单的期望，原 v6 障碍测试被 v7 测试取代。
- `backend`: **37 tests, 0 failures/errors**：原 30 + `ArenaServiceTest` 5 + `ArenaGatewayIntegrationTest` 2。真实 Spring 随机端口 + Netty WS 集成测试用 2 个 Java-WebSocket 客户端覆盖 REST 建房/加入、serverNow/wsUrl、准备预热、房主权限、服务器 GO、实时状态白名单/坐标广播、先后 finish 结算排序、rematch 权限、无效 token 握手拒绝。
- `controller`: **54/54 pass**，旧体感手柄未破坏。

### 5.2 浏览器实测（非实体手机）

环境：Windows，Chrome136 headless，`--enable-unsafe-swiftshader --use-angle=swiftshader` 软件 WebGL；后端 `h2,dev` HTTP18080 / WS19443，`ARENA_COUNTDOWN_MS=6500`（最终 HTTP 联调端口仅测试用）。

- **双进程联机**：独立浏览器进程 9222 桌面房主 1440×900、9223 手机模拟 844×390 mobile+touch；真实 UI 输入创建/加入房间后，`room.code=…`，slot `[队长阿极:0:#39f3d2, 弯道小橘:1:#59b9ff]`。候场两端 `engineReady=true` 自动 prepared，点击准备后 `canStart=true`、房主按钮解锁。点击开始后两端进入倒计时；GO 前 host 帧 `phase=countdown,timeMs=0,speed=0,z≈-885.85`，到 GO 后正常帧 speed211/160–420、时间递增。真实 CDP `Input.dispatchKeyEvent(KeyA)` 使 host `controls.isHeld('left')=true`；真实 `Input.dispatchTouchEvent(touchStart)` 在 #btnLeft 中心使 guest held=true、`aria-pressed=true`、class 含 `is-held`；释放后均归零。服务端快照同时包含两端位置与速度（如 host x=-2286,z=-740.49,speed211；guest x=-2250,z=-774.59,speed160），`__hexRushFrame.snapshot().rivals=1` 两端一致，UI `2 艘`、地图 Canvas 非零像素、无 console/runtime 异常。
- **手机竖屏**：390×844 viewport 下扫描 `?room=` 链接预填 6 位码；`scrollWidth==innerWidth==390`，昵称输入与加入按钮首屏可见；进入候场 `scrollY=0`，候选房间码/QR/名单正常（见截图）。
- **结算/重赛/房主迁移**：独立流程真实 WS 房间完成后，两端调用 `_onEngineFinish` 发送真实 `finish` WS（elapsed 已超过 3.6s，遥测值 3200/3400ms 为浏览器流程夹具；不是实际跑完整圈），服务端 `race_finished` 名次 host1 3.200s、guest2 3.400s；桌面结果标题“冠军冲线！”，手机“银翼登台”，赢家页显示“再来一局”，非房主隐藏按钮并显示等待房主；房主点击重赛，两端回 lobby/waiting、ready=false、自动重新 prepared=true、canStart=false；房主返回首页，服务端迁移 hostId，访客成为房主。无 JS 异常。
- **真实驾驶的边界**：E2E 中飞船确实由手机/桌面输入模型推进，但航向一直手动保持到完整赛道一圈未在软件渲染浏览器里执行；完整圈计时正确性由纯 tracker 逐点两圈仿真及引擎接线/浏览器 HUD 验证覆盖。`v7-race-phone-hud.jpg` 是单进程手机 UI 视觉夹具：真实引擎在赛道上以 156km/h 行驶，客户端 `_onSnapshot` 注入 2 个虚构对手以展示 3 艘船时的地图/排行榜布局，不代表真实匹配结果。`v7-live-race-desktop.jpg` 是真实双进程所见（地图2艘、双方速度均来自真实快照）。实体手机、真机陀螺仪/振动、硬件 GPU 帧率及 HTTPS 证书安装仍需现场复核。

### 5.3 局限与后续

1. **不存在强反作弊**：本地客户端可伪造遥测 finish，只有时间和范围合理性校验；服务端不重放物理。正式竞技应做服务器权威模拟或确定性固定步长 + 输入日志，最好按 60Hz 固定物理 tick。
2. **非持久化**：内存房间/结果重启即空，无跨局积分/历史对手录像；如需要可加 DB 结果表和账号绑定，本次沿用免注册低摩擦。
3. **对手无碰撞**：可见但只是幽灵船，同位置可重叠；发车格分列减少重叠但不代替车辆碰撞。若要做真实对抗推挤，必须服务端权威物理避免不同步。
4. **帧率依赖**：HexGL r53 每帧 `delta/16.6` 步进，低端手机可能影响本地模拟速度/冲线用时；本版本未做固定 step 重写，仅建议主用中低画质默认移动档并在实体机验收。
5. **CP01/CP02 相机上缘**：在部分上坡/极近机位门架顶端可能出画（截图 QA 机位），通过光幕和 HUD/地图仍可辨识；建议后续按实际手机 FOV 微调门高或增加屏幕方向箭头。
6. **证书/网络**：仓库旧开发证书的 LAN SAN 不一定匹配你当前网络；务必用 `setup-https.ps1` 重签、重启并在手机信任本地 CA。不能保证访客 Wi-Fi 隔离/企业代理环境。
7. **v6 旧客户端说明**：`client/README.md`、`controller/README.md` 中的旧构建/测试计数（22/54）为历史入口文档；v7 当前计数和入口以根 README 为准。

## 6. 复现派生与运行

```powershell
cd F:\snow\SnowRush
$py = "C:\Users\LENOVO\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"  # 任意带 Pillow+numpy 的 Python
& $py tools\build-v7-circuit.py       # 重写碰撞图、manifest、runtime JS、arena-track.json

$node = "C:\Users\LENOVO\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
cd client
& $node --test tests/*.test.mjs
& $node node_modules\vite\bin\vite.js build
& $node ..\tools\sync-static.mjs

cd ..\backend
mvn test
```

HTTP 本地联调参数、真实手机 HTTPS 配置与界面操作见根 [README](../README.md)。
