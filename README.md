# HexRush 极速光轨 · v8 FIVE FUTURE CIRCUITS（五条 3D 未来赛道）

基于开源 [HexGL](https://github.com/BKcore/HexGL) 的局域网多人竞技竞速游戏。v8 在 v7.1 单机竞速/排行榜与「电脑显示并驾驶、手机只做本机玩家陀螺仪手柄」联机模式之上，新增 **5 条离线烘焙的 3D 未来赛道包**：每条 20.8–27.5 km、单圈约 1 分 30 秒、4 处可飞跃能量闸、34+ 方向箭头；v8.1 为五条赛道加入双螺旋/旋涡扭转造型，并在赛道外生成主题化 3D 景观（摩天楼群、极光光带、熔岩火山、全息广告牌、冰晶簇、轨道环与卫星）；v8.2 进一步把五条赛道升级为立体盘旋高架：路面沿各自的高程剖面爬升/俯冲（90–487 世界单位，最大坡度 9.5%，高差 279–397，类似原版 Cityscape 的大落差），高架桥墩落地、地面按高程开挖峡谷，物理高度图、跳台、落点、门架与出生点全部随坡一致。v8.3 把立体起伏再放大一档（落差 309–642、最大坡度 16%、每圈 3–7 个峰顶），并将 4 处飞跃改为可选：能量闸只封跳台走廊，侧道 ≥24 宽可直接绕过；同时提高渲染超采样与船体逐像素光照，路面纹理 2× 栅格化。v8.3 把立体起伏再放大一档（落差 309–642、最大坡度 16%、每圈 3–7 个峰顶），并将 4 处飞跃改为可选：能量闸只封跳台走廊，侧道 ≥24 宽可直接绕过；同时提高渲染超采样与船体逐像素光照，路面纹理 2× 栅格化。主题（路面纹样/天空/配色）、路线与高程剖面各不相同。

- 赛道选择：单人端大厅点击赛道卡片（或 `?track=aurora|magma|neon|cryo|solar`）；联机房主在首页选赛道后创建房间，其他电脑自动跟随同一赛道。
- 赛道详情、物理图约定与接线见 [docs/v8-five-circuits.md](docs/v8-five-circuits.md)；总览预览见 `design/previews/tracks-v8-overview.png`。
- 重新生成：`python tools/build-tracks.py`（Python + numpy + Pillow）。

## 当前功能

| 需求 | v7.1 实现 |
|---|---|
| 道路与两侧边界线更紧密结合 | `hexrush-runway.js` 将外圈边界光带、深蓝合金槽直接绘制进路肩铺装，与中央路面共用冷海军蓝色阶和同一张曲面；删除悬浮在路面上方的独立灯轨/接缝网格，只保留与路面等高采样、紧贴铺装的低矮裙边。 |
| 删除起点障碍、路中检查点、标注起终点 | 发车格前方净空 300 世界单位；旧 `weave-1` 彻底移除，仅保留两座与路面一体化的后方分流岛。环道 25% / 50% / 75% 中心线是三座真实发光检查门（01 极光 / 02 日冕 / 03 暮星），HUD 显示检查点进度；发车直道有 **START / 起点 · START LINE** 门架，霜冠终点有金色 **FINISH** 标牌、光柱与黑白格子线。 |
| 静止全局地图显示飞船位置 | HUD 右上角常驻 `GLOBAL MAP`，整条闭合赛道、起终点、编号 01–03 检查点全部固定不动，只有飞船标记随位置更新。**本地玩家是带白色高亮箭头与光环的大标记；其他玩家是更小、更暗的彩色圆点**，并始终最后绘制以突出自己。3D 场景中的位置与地图使用同一份实时遥测/服务器快照。 |
| 保留单人竞速和排行榜 | 根页面保留醒目的「单人竞速 / 排行榜」入口，直达 `/game/index.html`；原账号注册/登录、三种单人赛制、个人最佳与 `/api/leaderboard` 排行榜继续使用原数据库和接口。 |
| 多人在线竞技（≥2 台电脑） | 2–8 台连接同一局域网的电脑可免注册进入同一房间。**每台电脑各自显示并驾驶自己的飞船**；其他电脑显示为彩色幽灵对手船（带名牌、光晕、插值移动）。每台电脑可为自己的座位单独绑定一部手机陀螺仪手柄，输入只转发到绑定电脑，手机页**没有任何游戏画布/iframe，也不投射比赛画面**。 |

## 启动服务

需要 Java 17 + Maven。无需 MySQL，使用 H2 文件数据库（`backend/data/`）。

```powershell
cd F:\snow\SnowRush\backend
mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"
```

看到 Tomcat `8443 (https)` 与 Netty 网关 `9443` 启动后，在房主电脑用 **Chrome / Edge** 打开：

```text
https://localhost:8443/
```

首页即电脑联机竞速入口。`/game/index.html` 仍是在线账号 + 单人竞速 + 排行榜。

## 两台电脑局域网联机步骤

1. **同一局域网**：两台（或更多）电脑、以及要使用的手机连接同一个 Wi‑Fi / 热点；Windows 防火墙允许 Java 接受 TCP `8443` 与 `9443` 入站。
2. **访客电脑信任根证书**：把 `backend/certs/snowrush-local-ca.crt` 复制到第二台电脑并安装到「受信任的根证书颁发机构」（当前用户即可），例如：
   ```powershell
   certutil -user -addstore -f Root .\snowrush-local-ca.crt
   ```
   然后重启浏览器。根证书也由 `https://<房主局域网IP>:8443/snowrush-local-ca.crt` 提供。
3. **房主建房**：房主在 `https://localhost:8443/` 输入昵称，选圈数/调校，点「创建房间」。候场区展示 6 位房间码、邀请链接和二维码，邀请地址会自动使用房主的局域网 IP。
4. **玩家用电脑加入**：玩家在自己的电脑浏览器打开 `https://<房主局域网IP>:8443/game/arena/index.html?room=CODE`（扫描房主电脑上的邀请二维码或手动输入房间码亦可），输入昵称加入。每台电脑候场时自动预热 3D 引擎。
5. **各自绑定手机手柄（可选）**：每台电脑候场区的「本机手机体感手柄」栏点击「绑定手机手柄」，出现**该电脑专属**的 4 位配对码和二维码。玩家用手机相机/系统浏览器扫码 → 打开零构建 `/controller` 体感手柄页 → 点启用体感并允许动作与方向访问。手机屏只有陀螺仪姿态、速度/护盾小读数和推进/刹车/漂移按钮，不会加载赛道或显示任何游戏画面。每台电脑的手机只操作该电脑的飞船，刷新配对码会使旧码/旧手柄失效。
6. **准备并发车**：所有在线电脑预热完成后各自点「准备」；≥2 台电脑在线且全员就绪后，房主点「开始比赛」。服务器统一下发 GO 时间戳，每台电脑以 3、2、1 同步放行；服务器还广播各电脑的发车格位姿，因此倒计时时每台电脑已经渲染 1 艘本地飞船 + N−1 艘对手飞船。
7. **比赛与结算**：每台电脑的相机、HUD、名次、右上角固定地图与 3D 场景都只在本机屏幕。完赛/护盾耗尽/断线判负后出最终排名；房主可「再来一局」，所有人回到原房间重新准备；房主离开则自动迁移给下一位在线玩家。

### 操作

- **电脑键盘（始终可用）**：`W/↑` 推进，`S/↓` 刹车，`A/D` 或 `←/→` 转向，按住 `Space` 漂移（松开释放蓄能）。HUD 顶栏显示当前是「键盘操控」还是「手机体感手柄」。
- **手机体感手柄**：横屏握持，左右倾斜控制方向；前倾推进、后仰刹车；大按钮为推进/刹车/漂移。电脑的「自动推进」默认开启，轻点 HUD 开关后可完全用手机前倾/推进按钮给油；刹车/后仰始终切断推进。松手/停止传感器帧 450ms 后模拟量自动失效，PC 键盘仍可随时接管转向。手机端只发送白名单 `input` 帧，接收的遥测仅用于速度和撞击振动显示。

### HTTPS 与证书

- 默认 `https://…:8443` 页面 + `wss://…:9443/ws` 网关。仓库内 `backend/src/main/resources/keystore.p12` 与 `backend/certs/server.crt` 已按本次环境 WLAN IP `10.13.32.176`、`localhost`、`127.0.0.1`、主机名重签（至 2029-03-28），同一份根证书签发，已信任旧根的设备无需换根。
- 若 DHCP 后来更换 IP，执行 `pwsh -File backend/scripts/setup-https.ps1 -LanIp <新房主IP>` 后重启后端；所有电脑/手机仍需信任 `snowrush-local-ca.crt`。手机必须信任根证书并使用系统浏览器，否则陀螺仪在不受信任的 HTTPS/HTTP 上可能被禁用。
- 仅想用键盘、无证书调试时可显式设 `SSL_ENABLED=false GATEWAY_SSL_ENABLED=false SERVER_PORT=8080 GATEWAY_PORT=9080` 后重启，访问 `http://localhost:8080/`；此时手机体感不可用，不推荐用于正式验收。

## 界面预览（v7.1 真实浏览器验证）

| 电脑联机首页：明确区分电脑画面与手机手柄 | 每台电脑专属的手机体感手柄绑定码 / 二维码 |
|---|---|
| ![v7.1 电脑联机首页](docs/screenshots/v71-pc-home.jpg) | ![v7.1 手柄绑定](docs/screenshots/v71-pc-pair-controller.jpg) |

| 两台电脑候场，房主已绑定手机，选手状态实时同步 | 电脑端实机比赛：本地飞船在赛道行驶（键盘操控） |
|---|---|
| ![v7.1 候场](docs/screenshots/v71-pc-lobby.jpg) | ![v7.1 电脑竞速](docs/screenshots/v71-pc-race.jpg) |

| 手机端仅陀螺仪手柄与仪表，无游戏画面 | 主机电脑视线前方渲染的对手船名牌与彩色定位 |
|---|---|
| ![v7.1 纯体感手柄](docs/screenshots/v71-phone-gyro-controller.jpg) | ![v7.1 对手船可见性](docs/screenshots/v71-host-sees-rival.jpg) |

> 截图来自 Chrome 136 headless 的真实双进程房间，非合成界面。软件 WebGL 下字体/远景清晰度低于硬件 GPU。测试夹具中的浏览器为自动化忽略证书校验；实际第二台电脑请按上文信任本地根证书。详细实现、证据数据与限制见 [v7.1 实现与验证记录](docs/v7.1-pc-arena.md)。旧 `docs/screenshots/v7-*` 与 `docs/v7-party-checkpoints.md` 是已退役的手机渲染版 v7.0 历史证据。

## 技术与协议

### 目录

| 路径 | 角色 |
|---|---|
| `client/public/arena/` | 零构建电脑竞速客户端：首页/候场/本机手柄绑定、引擎宿主、固定地图、HUD、房间网络状态机。Vite `build` 原样复制进 `dist/arena/`。 |
| `client/public/hexgl/` | vendored HexGL r53 + HexRush 场景层：`hexrush-runway.js` 路肩/内嵌边界、`hexrush-roadworks.js` 一体化分流岛、`hexrush-sectors.js` 三检查门与计圈、`hexrush-rivals.js` 3D 对手船、`race-bridge.js` iframe 桥、`Gameplay.js` 同步 GO 与检查点计圈。 |
| `client/src/` | 原账号/单人/排行榜客户端（`/game/index.html`），Vite 同时构建。 |
| `controller/` | 零构建手机陀螺仪手柄页（`/controller`），v7.1 由电脑候场绑定码接入 Arena 通道；旧单人配对码段保持兼容。 |
| `backend/…/arena/` | `ArenaService` 内存房间、计时、白名单位置广播、排位；本机手机手柄码、绑定/解绑、输入/遥测定向转发。 |
| `backend/…/gateway/` | Netty WSS。`role=arena` 电脑玩家；`role=controller` + Arena 码段 `1000–4999` 识别为某台电脑专属手柄，输入只发给绑定座位；旧单人码段 `5000–9999` 仍走原 `PairService`。 |
| `backend/…/game/PairService.java` | 旧 PC/手机单人配对；码段让位给 Arena 后不再与其冲突。 |
| `client/tests/`、`backend/src/test/`、`controller/tests/` | Node/JUnit 自动化回归。 |

### REST

- `POST /api/arena/rooms` `{name,laps,difficulty}`：建房，返回 `player{id,name,color,token,slot,isHost}`、`room`、`wsUrl`、`inviteBaseUrl`（房主用 localhost 时自动替换为局域网 IP）。
- `POST /api/arena/rooms/{code}/join` `{name}`：加入电脑座位。
- `GET /api/arena/rooms/{code}`：房间公开状态。
- **`POST /api/arena/controller-code`** `{room,player,token}`：电脑用自己座位的私有凭证申请本机专属 4 位手机手柄码；返回 `code`、`expiresAt`、`controllerUrl`。该 URL 指向 `/controller?code=…&ws=wss://…`，非电脑邀请链接。
- 原有 `/api/auth/*`、`/api/leaderboard`、`/api/best`、`/api/pair` 等单人/账号接口保留。

### WebSocket 消息

- 电脑 `role=arena`：`ping`、`prepared`、`ready`、`start`、`state`、`telemetry`、`finish`、`retire`、`rematch`、`leave`。
- 服务端→电脑：`arena_hello`、`room_state`、`race_started`、`race_live`、`snapshot`、`race_finished`、`controller_status{connected}`、`controller_input{seq,steer,throttle,brake,airbrake,drift}`、`controller_event`、`pong`、`error`。
- `room.players[]` 与快照含 `controllerConnected`，候场名单显示「手机体感手柄已连接」；HUD 顶栏同步显示当前输入来源。
- 手机→服务端（复用原 `/controller` 零改动页面）：`input`（模拟量 30Hz）、`event`、`ping`；服务端→手机：`paired`、`pong`、`race_state`（仅速度/圈/护盾/漂移/撞击小读数）。
- 发车前倒计时：电脑可以上报**仅位姿** `state{x,y,z,yaw,roll}`，服务端只保存位置朝向、强制速度 0/护盾 100/圈 1/检查点 0并在约 15Hz 快照中广播，因此各电脑在倒数时已能看到与参赛电脑数一致的飞船；GO 之前不能推进计时/计圈/检查点。

### 设计边界

- 各电脑本地运行 HexGL 物理并上传遥测，服务端权威管理房间阶段、统一 GO、检查点/圈数校验、完赛排序、断线与重赛。对手船是无碰撞的实时幽灵船，不做服务器权威推挤。
- 房间和手柄配对码在内存中，重启服务后清空；多人房间成绩不写入单人排行榜。单人模式数据和排名不变。
- 轨迹/帧率依赖 HexGL 旧引擎：软件 WebGL 帧率较低时本地模拟可能大幅跳跃；真实 GPU 电脑体验更好。未在实体手机上验证硬件传感器与振动，自动化的手机视角用移动 UA/视口 + 合成方向事件走同一真实陀螺仪映射与 30Hz WebSocket 路径。

## 验证

```powershell
cd F:\snow\SnowRush\client
node --test tests/*.test.mjs                         # v7.1: 29/29
node node_modules\vite\bin\vite.js build             # Vite 生产构建
node ..\tools\sync-static.mjs                        # 同步 client/dist → backend static

cd F:\snow\SnowRush\backend
mvn test                                             # v7.1: 39/39（含新手柄配对/路由/倒计时位姿）
cd F:\snow\SnowRush\controller
node --test tests/core.test.mjs tests/ws-client.test.mjs tests/racing-mock.test.mjs  # 54/54
```

v7.1 在 Chrome136 headless、真实 Spring Boot(H2,dev)+Netty、三独立 Chrome 进程（房主电脑/访客电脑/Android 移动模拟）中验证：

- 房主电脑用 localhost 建房，返回 LAN 邀请 `https://10.13.32.176:8443/game/arena/index.html?room=…`；访客电脑用该地址真实加入，两端各自完成引擎预热、准备、服务器同步发车。未参与输入时两台电脑无人转向都会驶离赛道并 DNF，这是正常物理结果；独立输入响应及静止地图移动在专门的受控运行中测得。
- **飞船数与画面**：`race_started` 后倒计时阶段两台电脑 `__hexRushFrame.snapshot().rivals === 1`、`livePlayers.length === 2`、地图 2 艘；实际引擎 `components.arena.rivals.holders` 各包含 1 个可见对手，顶点 832 / 面 1676，修复后使用不依赖灯光的 `MeshBasicMaterial` 并关闭错误视锥剔除。桌面截图确认主机前方出现「访客星尘」对手名牌与对应船体/定位标记。受控运行中两端同时行驶时各端本地和对手坐标均在赛道发车段。
- **固定地图**：比赛中主机本地 telemetry 从发车格行驶 >500 世界单位，而地图布局/路线点不变；同一时刻地图同时含本地高亮标记和对手暗色圆点。
- **输入归属**：主机电脑在候场绑定手机码后，手机页 `canvas/iframe` 数量为 0，仅显示控件；手机合成右倾 `steer≈0.8455`、30Hz 发送，仅主机 `controls.analog` 收到；主机推进到 361 km/h、护盾100、仍在 racing 时航向从 0 变为 -0.136、横滚 +0.030；同一时刻访客电脑手机模拟量 null。访客用电脑键盘 `A`：仅访客收到 steer=-1，在 348 km/h 时航向 0→+0.234、横滚 -0.081，主机输入未被抢占。两路输入各归本机，地图和 3D 中同步为各自飞船。
- 手机误开电脑房间邀请链接会在加载应用前跳转到 `/controller/index.html`，不创建游戏 iframe，不显示游戏 UI；必须到电脑候场区领取本机专属手柄码。
- 真实手机仪表回传：主机 `telemetry` → 绑定手机收到 `race_state`（racing、速度、护盾）；手机没有全场景画面。
- 单人入口 `/game/index.html` 在最终构建上正常加载登录界面且 `/api/leaderboard?mode=sprint` 返回 200；自动化见 [v7.1 记录](docs/v7.1-pc-arena.md)。

### 重新签发证书（IP 变化时）

```powershell
pwsh -File F:\snow\SnowRush\backend\scripts\setup-https.ps1 -LanIp 10.13.32.176
# 重启后端；根证书不变时，已信任它的电脑/手机无需重新安装
```

## 历史与许可

- v7.1 保留 v6/v7 的加宽赛道、MAGLEAP 飞坡、三检查点计圈、Sculta 场景、原始账号/排行榜/单人竞速与旧单人手机配对。旧版 v7.0 把手机当独立游戏终端的实现仅留 Git 历史与历史文档，不再是当前行为。
- 上游 HexGL 为 MIT / CC-BY-NC；内置 `qrcode-generator 2.0.4` 为 MIT（[NOTICE](client/public/arena/js/vendor/NOTICE.txt)）。完整来源见 [第三方声明](docs/third-party-notices.md)。仅用于课程/演示，不用于商业发布。
