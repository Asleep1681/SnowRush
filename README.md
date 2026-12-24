# HexRush 极速光轨 · v7 AURORA PARTY

基于开源 [HexGL](https://github.com/BKcore/HexGL)（上游索引：[opensourcegames/entries/hexgl.md](https://github.com/Trilarion/opensourcegames/blob/master/entries/hexgl.md)）的 **手机优先、同场实时联机竞速游戏**。v7 在原有 Aurora Vertigo 极光回旋赛道上完成四项改造：

1. **道路与障碍结合更紧密**：删除 v6 发车格正前方的 `weave-1` 障碍；剩余两枚不再使用悬空高圆筒，而是重做为低矮的**装甲分流岛**——警示斜纹与冰蓝灯轨成为路面语言，路障底部有金属裙边，外端锚定到加宽路肩护栏，障碍周围直接涂刷琥珀色警示导流铺装，碰撞图与渲染同步更新。
2. **起点清空 + 真实检查点 + 起终点标识**：发车格前方 300 世界单位内不再有任何新增障碍；赛道 **25% / 50% / 75%** 中心线上新增三座发光 **CHECKPOINT 01 / 02 / 03** 门，必须按序通过再冲过金色 **FINISH** 线才计一圈；发车格前方有清晰可读的 **START** 门，霜冠终点前悬挂金色 **FINISH** 标牌与黑白格终点线。
3. **全局地图**：HUD 右上角常驻整条环道的实时地图，自己的飞船是白色高亮箭头，对手是不同颜色的光点；地图同时标出起点、终点和三个检查点。联机时地图与 3D 场景的对手飞船使用同一份服务器位置快照。
4. **真正的多人在线竞技**：手机浏览器免注册、免安装 App；房主创建 6 位房间码，2–8 名选手扫码/输入房间码加入。每台手机**各自运行完整 3D 游戏并本地驾驶**，WebSocket 房间统一进行候场、就绪、服务器时钟对齐的 `3·2·1·GO` 发车、实时位置/圈速/检查点进度广播、冲线排名、结算与“再来一局”。PC 浏览器使用同一页面，也可用键盘同场参赛。

仓库已初始化 Git 并保留 v3–v6 历史提交；v7 的改动以独立提交记录在 `main` 分支。

## 界面预览（真实浏览器渲染）

| v7 手机优先联机首页 | 房间候场：二维码 / 选手就绪 |
|---|---|
| ![v7 首页](docs/screenshots/v7-party-home.jpg) | ![v7 候场](docs/screenshots/v7-party-lobby.jpg) |

| 发车同步倒计时：START 门与清空的发车格 | 与道路一体化的装甲分流岛与警示铺装 |
|---|---|
| ![v7 START](docs/screenshots/v7-start-gantry.jpg) | ![v7 一体化路障](docs/screenshots/v7-integrated-divider.jpg) |

| 道路中央 CHECKPOINT 03 光幕门 | 霜冠终点：FINISH 标牌与格子线 |
|---|---|
| ![v7 检查点](docs/screenshots/v7-checkpoint-gantry.jpg) | ![v7 终点](docs/screenshots/v7-finish-sign.jpg) |

| 两台独立浏览器进程的真实联机比赛中（地图显示 2 艘） | 手机横屏 HUD、全局地图与虚拟按键（三船地图/排名视觉夹具） |
|---|---|
| ![v7 实时竞速](docs/screenshots/v7-live-race-desktop.jpg) | ![v7 手机 HUD](docs/screenshots/v7-race-phone-hud.jpg) |

| 手机竖屏扫码进入首页 | 手机竖屏候场：房间码、二维码、参赛名单 |
|---|---|
| ![v7 手机首页](docs/screenshots/v7-phone-home.jpg) | ![v7 手机候场](docs/screenshots/v7-phone-lobby.jpg) |

手机端结算画面（真实服务端结果）：![v7 手机结算](docs/screenshots/v7-results-phone.jpg)

> 图中 `v7-integrated-divider`、`v7-checkpoint-gantry`、`v7-finish-sign`、START 倒计时为赛道视觉巡检截图（冻结相机位置）；`v7-live-race-desktop` 来自两台独立 Chrome 进程真实加入同一房间并同时驾驶；`v7-race-phone-hud` 的 2 个对手是为检查三名选手时的 HUD/地图排版注入的客户端夹具，并非真实比赛成绩。详见 [v7 实现与验证说明](docs/v7-party-checkpoints.md)。

## 快速启动

### 1. 启动游戏服务（无需 MySQL）

```powershell
cd F:\snow\SnowRush\backend
mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"
```

- 电脑打开 **https://localhost:8443/**，会自动跳转到新版 **`/game/arena/index.html`**。
- 旧版单人 PC 客户端 / 旧版手机体感手柄仍保留在 **`/game/index.html`**、**`/controller`**，不作为 v7 主流程。
- 默认使用 HTTPS 8443 + WSS 9443（房间地址由后端按实际访问主机生成）。首次启动或新环境需信任开发证书，见下节。

#### 仅局域网 HTTP 调试（无需证书）

```powershell
$env:SSL_ENABLED='false'; $env:GATEWAY_SSL_ENABLED='false'
$env:SERVER_PORT='8080'; $env:GATEWAY_PORT='9080'
mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"
```

然后电脑打开 `http://localhost:8080/game/arena/index.html`。房主用 `localhost` 打开时，后端会把二维码里的邀请地址改写为检测到的局域网 IPv4；手机与电脑连同一 Wi-Fi/热点后扫码或输入 6 位房间码即可。若多网卡选错地址，设置 `GATEWAY_PUBLIC_HOST=<电脑局域网 IP>`。本仓库的浏览器验收是在此 HTTP/WSS 调试拓扑下进行的。

### 2. 手机联机步骤

1. 房主在首页输入昵称，选择 **1 圈冲刺 / 3 圈正赛**、**新秀 / 专业调校**，点「创建房间」。
2. 候场页展示 6 位房间码、二维码与邀请链接；其他 2–8 名选手用手机相机/浏览器扫码，输入昵称加入；也可手动输入房间码。
3. 每台手机会在候场时自动预热 3D 赛道引擎（显示百分比与完成状态），预热完成后点击「准备」。
4. 至少 2 名手机在线且所有人完成“预热 + 准备”后，房主的「开始比赛」可用。服务器下发统一 GO 时间戳；各端用 ping/pong 估计服务器时钟偏移，收到 `3·2·1·GO` 同步放行。
5. 手机横屏比赛：左下 ◀ ▶ 转向，右下「刹车 / 漂移 / 推进」。**自动推进默认开启**，可以双手只管转向，也可关闭后用「推进」键手动给油；漂移需同时按住漂移并转向，松开蓄能释放 mini-boost。PC 键盘：`W/↑` 推进、`S/↓` 刹车、`A/D/←/→` 转向、`Space` 漂移。
6. 右上角全局地图实时显示自己和所有对手；左侧为实时名次，上方为圈数、用时、检查点进度与自动推进开关。冲线后等待其他选手；全部完赛/判负后弹出结算，房主可立即「再来一局」，所有人回到原房间并重新预热/准备。

### 3. 默认 HTTPS 与手机证书

- 仓库包含开发服务器证书与本地根证书 `backend/certs/snowrush-local-ca.crt`。证书有固定局域网 IP SAN；**如果电脑当前局域网 IP 与 README 旧记录不同或证书过期，请重新运行** `pwsh -File backend/scripts/setup-https.ps1`，重启后端后再出示二维码。
- 手机需安装并完全信任该本地根证书（Android：设置→安全→加密与凭据→安装 CA 证书；iOS：安装描述文件后到“关于本机→证书信任设置”开启完全信任）。根证书也可从 `https://<PC-IP>:8443/snowrush-local-ca.crt` 下载。
- 手机必须和电脑处于同一局域网/热点，Windows 防火墙允许 Java 的 8443/TCP 与 9443/TCP。不要用微信/QQ 内置浏览器；请用系统 Chrome/Edge/Safari。新版的虚拟按钮本身不依赖陀螺仪权限，但 WSS 仍需信任证书或使用上面的 HTTP 调试拓扑。

## v7 玩法与规则

### AURORA VERTIGO · SECTOR CIRCUIT

- **环道**：沿用 v5 加宽 Cityscape / Aurora Vertigo 立体环道、MAGLEAP 磁跃飞坡、600 km/h 正常极速 / 700 km/h 临时过载、护盾与漂移物理。
- **障碍**：旧 `weave-1 / weave-2 / weave-3` 三根胶囊管道全部退役。`divider-1`（约 11.4% 处，内侧/右侧）和 `divider-2`（约 18.1% 处，另一侧）为半径 11、轴心 24→62、高 3.35 的低矮分流岛；外端延伸到锚定外沿 64 与路肩护栏相接。地面涂刷斜纹警示区宽出障碍 7 单位；顶面是分段警示甲板与铆钉，边缘是冰蓝灯轨。物理碰撞写入 `collision-aurora.png`，非致命 `R160`，只允许覆盖原本可行驶铺装。
- **起终点**：START 门在发车格前方约 130 世界单位（同一发车直道），让追尾相机能看到完整门架与中英标识；实际发车格记录在 `grid`。FINISH 门与格子线位于 Aurora Crown 霜冠处（环道 2.5%）；金色 FINISH 标牌悬于拱门内，三枚检查点通过后才高亮为可计圈目标。
- **检查点**：`CHECKPOINT 01` 极光门（25%）、`CHECKPOINT 02` 日冕门（50%）、`CHECKPOINT 03` 暮星门（75%）。皆为道路中心线上的实际几何平面，门宽 120，端柱在路肩之外；光幕颜色青/金/紫，通过后变绿色。手机无需手动按任何确认键，穿过即由本地引擎记录并由服务端同步进度。
- **计圈**：`Gameplay.js` 中旧的颜色像素检查点仅作为无 v7 数据的回退。v7 使用 `hexrush-sectors.js` 的纯几何跟踪器：`START → CP01 → CP02 → CP03 → FINISH`。漏过检查点、逆穿或倒车均不会计圈；完成最后一圈的 FINISH 即结束并生成圈时。

### 联机房间与协议

| 层 | 实现 |
|---|---|
| REST | `POST /api/arena/rooms` `{name,laps,difficulty}` 创建；`POST /api/arena/rooms/{code}/join` `{name}` 加入；`GET /api/arena/rooms/{code}` 查看公开状态。返回 `player.token`（私有恢复凭证）、`wsUrl`、`inviteBaseUrl`（扫码邀请地址）。临时内存态，**无需账号**。 |
| WebSocket | 复用 Netty 网关 `<wsUrl>?role=arena&room=CODE&player=ID&token=TOKEN`；默认 `wss://<host>:9443/ws`。旧 PC→手柄 `role=player/controller` 协议保持兼容。 |
| 客户端→服务端 | `ping{t}`、`prepared{ready}`、`ready{ready}`、`start`（仅房主）、`state{seq,x,y,z,yaw,roll,speedKph,shield,lap,checkpoint,drifting}`、`finish{totalMs,bestLapMs,topSpeedKph,collisions,lapTimesMs}`、`retire{reason}`、`rematch`（仅房主）、`leave`。 |
| 服务端→客户端 | `arena_hello{serverNow,selfPlayerId,room}`、`room_state{room}`、`race_started{raceId,startAt,laps,difficulty,room}`、`race_live`、`snapshot{raceId,phase,players,results}`、`race_finished{results,room}`、`pong{t,serverNow}`、`error`。 |
| 状态机 | `waiting → countdown → racing → finished → (rematch) waiting`。同一 `Room` 监视器内完成校验/变更；所有广播是服务端重新构造的白名单字段，不反射客户端任意字段。 |
| 发车 | 至少 2 名在线（实际到场手机），所有在线选手 `prepared=true && ready=true`，房主才可发车；倒计时默认 6500ms（`ARENA_COUNTDOWN_MS` 可配）；`startAt` 为服务器 epoch ms。 |
| 位置广播 | 每名本地飞船约 20Hz 上报白名单遥测；服务端限制在赛道包围范围/合理数值内，忽略旧 `seq`，最多约 15–20Hz 及额外 15Hz 心跳快照广播；其他端插值渲染对手 Feisar、彩色光晕和名牌。 |
| 排名/结算 | 已完赛按服务器收到的官方用时（`min(客户端总用时, 服务器从 GO 起算的 elapsed)`，并校验总时长与 elapsed 差值范围）升序；未完赛/DNF 排后。全部完赛/主动退出/断线宽限 15s 超时/单局 10 分钟上限后生成最终结果。圈速与圈数规则与计分保存在结算字段中。 |
| 断线重连 | 使用同一 `player.id + token` 自动重连，浏览器显示重连遮罩；候场重连需重新预热/准备，比赛中的重连恢复原座位并继续接收快照；`disconnected` 超过宽限判 DNF。房主离开后自动迁移给下一位在线选手。 |

房间、比分与重连状态只保存在内存，**重启后清空**；不写入原有账号/排行榜。更多字段、测试夹具和限制见 [docs/v7-party-checkpoints.md](docs/v7-party-checkpoints.md)。

## 架构

| 目录 | 角色 |
|---|---|
| `client/public/arena/` | v7 **零构建、手机优先**主客户端：`index.html`、`arena.css`、`js/{app,clock,controls,map,net,engine-host}.js`、内置 MIT `qrcode-generator` 生成邀请二维码、PWA manifest/icon。由 Vite 原样复制到 `dist/arena/`。 |
| `client/public/hexgl/` | vendored HexGL r53 + HexRush 升级：`hexrush-arena.js` 演出层、`hexrush-roadworks.js` 装甲分流岛、`hexrush-sectors.js` 检查点渲染/计圈、`hexrush-rivals.js` 联机对手船、`race-bridge.js` iframe 桥、`bkcore/hexgl/Gameplay.js` 同步时钟与计圈。 |
| `client/src/` | 保留的 v6 旧 PC 登录/单人/配对客户端构建（供 `/game/index.html` 历史入口使用）；不是 v7 主界面。`client/public/arena` 会随 `vite build` 同步。 |
| `controller/` | 保留的 v6 手机陀螺仪手柄（旧单人 PC 模式的 `/controller`）；v7 房间赛由手机直接运行完整游戏，无需另开手柄页。 |
| `backend/` | 原有账号、旧排行榜、配对、Netty WSS；新增 `com.snowrush.arena`：`ArenaService` 内存房间、`ArenaController` REST。`GatewayHandler` 按 `role=arena` 路由到联机协议。静态资源同时打包新版 `game/arena/`。 |
| `client/tests/`、`backend/src/test/`、`controller/tests/` | Node / JUnit 自动测试。v7 新增客户端 6 项、后端 7 项（5 房间单测 + 2 真实 Spring REST+Netty WSS 集成）。 |
| `tools/build-v7-circuit.py` | Pillow/numpy 离线派生 v7 碰撞图、`design/exports/circuit-v7.json`、`data/aurora-v7.js`、`data/arena-track.json`（地图/对手/后端均同源）。 |
| `design/`、`docs/` | v7 调研/验收文档/截图；v3–v6 历史产物与说明继续保留。 |

### 关键设计决定

- **本地物理 + 服务端房间权威**：要在手机浏览器中维持 HexGL 旧引擎手感与低延迟操控，各端本地模拟，服务端权威管理房间阶段、GO 时钟、检查点/圈数进度、冲线排序与结算。不是反作弊级 lockstep/服务端物理；对手只是可见的实时“幽灵舰船”，不与本地飞船发生碰撞（避免不同步的推挤）。课程/局域网演示足够，公网高奖赛事应改为服务端权威物理与输入回放。
- **v7 代码沿用旧静态架构**：`arena` 页面由 Spring 静态托管，无 Node 运行时依赖；Vite 仅作现有静态复制工具。更新 `client/public/arena/` 或 `client/public/hexgl/` 后重新 `npm run build` + `node ../tools/sync-static.mjs`。本次环境 Node 不在全局 PATH，使用 `tools`/运行时中 Node 路径调用 Vite CLI 等价。
- **r53 特有坑已修**：WebGL 渲染器在主线程隐藏 iframe 中 `innerWidth=0` 会创建 0×0 画布 → 主客户端显式下发横向视口尺寸；r53 `PlaneGeometry` 是水平的 → START/CHECKPOINT/FINISH 标牌与对手名牌改用自建竖直 XY `Geometry`；`faceVertexUvs[0]` 必须按面存 UV 数组；共享 GO 的剩余时间必须 `externalGoAt - now`。这些均有回归测试/浏览器验证。

## 验证

> v7 最终自动化回归与浏览器验收完整记录见 [docs/v7-party-checkpoints.md](docs/v7-party-checkpoints.md)。以下命令在仓库根目录运行（PATH 无 Node 时使用你机器上的 Node 可执行文件）。

```powershell
cd F:\snow\SnowRush\client
node --test tests/*.test.mjs        # 28 项：原 v4/v5/v6 兼容 + v7 赛道/计圈 + arena 时钟/控制/地图
node node_modules\vite\bin\vite.js build
node ..\tools\sync-static.mjs

cd F:\snow\SnowRush\backend
mvn test                            # 37 项：含 ArenaServiceTest(5) 与 ArenaGatewayIntegrationTest(2)

cd F:\snow\SnowRush\controller
node --test tests/core.test.mjs tests/ws-client.test.mjs tests/racing-mock.test.mjs   # 旧手柄 54 项回归
```

- **客户端 28/28**、**后端 37/37**、**旧手柄 54/54** 全部通过（最终提交前执行）。
- **真实浏览器 E2E（Chrome136 headless，两独立进程/手机模拟）**：一台 1440×900 桌面房主 + 一台 844×390 触控手机加入同一真实 Spring+Netty 房间。确认房主 slot0 / 访客 slot1 分列发车；两端预热完成，准备后房主按钮解锁；服务器 `race.startAt` 前帧 `phase=countdown/time=0/speed=0`，到点同步放行；约 0.75–2 秒时两端飞船实际移动、HUD 速度/时间变化、`rivals=1`、各端 `snapshot` 同时含两人的实时坐标；地图 Canvas 有非零像素并显示 2 艘；`console.error/Runtime.exception` 均为空。键盘 `KeyA` 和真实 CDP 触控按压 `#btnLeft` 都使 `controls.isHeld('left')` 为真、按钮 `aria-pressed=true/is-held`，释放归零。竖向 390×844 扫码首页与候场页无横向溢出、名字输入与加入按钮首屏可见。
- **结算/重赛**：另一次完整浏览器流程中，通过客户端真实 `finish` 事件（在服务器 elapsed>3.6s 时注入完赛遥测）经真实 WS 上报，服务端将房主列第 1、手机列第 2，两端收到 `race_finished` 并展示结算；房主点击“再来一局”后两端回到 waiting、ready 清零并自动重新预热；房主退出后访客成为新房主。**说明**：此流程验证了 finish UI/服务端排名/重赛/迁移，不是由人工在浏览器中完整跑完一圈；完整一圈的检查点几何由 `v7-sector.test.mjs` 用真实 268 段中心线逐点仿真验证（两圈事件序列均为 CP1,CP2,CP3,LAP，遗漏/逆穿不计圈）。
- **赛道视觉验收**：Chrome136 软件 WebGL 截图逐一确认 START 标牌、集成式分流岛（两侧）、CP03 门架/光幕、FINISH 标牌/格子线实际渲染；截图在 `docs/screenshots/v7-*.jpg`。CP01/CP02 在个别近距离/上坡机位被追尾相机上缘裁切，但测试确认位置、光幕与几何穿越正常；真实驾驶时建议继续观察实体手机上的可读性。
- **未验证边界**：没有实体 Android/iPhone 设备，没有真实重力传感器/振动/真实 GPU 帧率验证；两个浏览器均为桌面 Chrome136 手机视口+触控模拟、软件 WebGL（SwiftShader），帧率低于实体机。高负载时客户端本地模拟墙钟依赖帧率；若需严格同速竞技，后续应加固定步长或服务端权威物理。HTTPS/WSS 手机证书安装未在实体手机测试；旧手柄 54 项测试与 v3–v6 原测试仍通过。

## 历史与许可

- v3–v6 的极光回旋高低差、MAGLEAP 磁跃飞坡、Feisar Aero Kit、霜锻极光 Sculta 建筑美术、旧 PC/手柄、HTTPS 证书脚本和文档继续保留；完整旧说明见 [docs/hexgl-integration.md](docs/hexgl-integration.md)、[docs/aurora-v4-sculpt.md](docs/aurora-v4-sculpt.md)、[docs/v5-wide-circuit.md](docs/v5-wide-circuit.md)、[docs/v6-weave-overboost.md](docs/v6-weave-overboost.md)。
- **v7 已退役**：`collision-apex.png`、`aurora-chicanes.js`、`hexrush-chicanes.js`、`build-apex-circuit.py` 及三个 v6 圆筒障碍；仅留在 Git 历史/旧文档中。新主碰撞图是 `collision-aurora.png`。
- 上游 HexGL 为 MIT / CC-BY-NC；`qrcode-generator 2.0.4` 为 MIT（见 [vendor NOTICE](client/public/arena/js/vendor/NOTICE.txt)）。完整来源与许可见 [docs/third-party-notices.md](docs/third-party-notices.md)。仅用于课程演示，不用于商业发布。
