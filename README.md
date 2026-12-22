# HexRush 极速光轨（SnowRush 仓库）

基于开源项目的 **PC × 手机双端反重力竞速游戏**（课程演示项目）。原项目中的滑雪速降玩法已整体替换为 [opensourcegames](https://github.com/Trilarion/opensourcegames) 目录收录的竞速游戏 **HexGL**：驾驶 Feisar 赛艇在 Cityscape 霓虹环道比赛，后端成绩、排行榜、网关协议与手机手柄也全部改成竞速语义。

- 仓库内部包名、目录名与数据库表沿用了课程原有的 `SnowRush / snowrush` 标识，游戏显示名为 **HexRush 极速光轨**。
- 游戏内核来源条目：[opensourcegames/entries/hexgl.md](https://github.com/Trilarion/opensourcegames/blob/master/entries/hexgl.md)，上游：[BKcore/HexGL](https://github.com/BKcore/HexGL)。
- 许可与改造范围见 [docs/third-party-notices.md](docs/third-party-notices.md) 与 [docs/hexgl-integration.md](docs/hexgl-integration.md)。

## 架构

| 目录 | 角色 | 技术栈 |
|---|---|---|
| `client/` | PC 竞速端：账号、赛制大厅、配对、HUD、结算；通过内嵌 iframe 运行 HexGL | Vite、原生 JS/CSS、vendored HexGL（Three.js r53 / WebGL） |
| `backend/` | Spring Boot REST + Netty WebSocket 网关 + H2/MySQL + 管理端；托管 `game/` 与 `controller/` 静态产物 | Java 17、Spring Boot 3.5、Netty、JdbcTemplate、Thymeleaf |
| `controller/` | 手机竞速手柄（微信/手机浏览器即用）：倾斜或虚拟摇杆转向，推进/刹车大按钮，断线重连，Wake Lock | 零依赖 HTML/CSS/JS、WebSocket |
| `tools/sync-static.mjs` | 将 PC 构建与手柄源文件同步进后端静态目录 | Node.js |

## 快速启动（无需 MySQL）

仓库已包含最新的 `backend/src/main/resources/static/game` 构建产物与 `static/controller`，克隆后可直接启动后端。

```bash
cd backend
bash scripts/run-h2.sh --dev
```

打开 `http://<PC-IP>:8080/`：注册/登录 → 选择赛制或用键盘直接比赛。大厅点「连接手机手柄」得到 4 位配对码和二维码；手机与电脑在同一局域网时扫码打开手柄页，选择「启用体感并开始」或「不用体感，用虚拟摇杆」，然后回到 PC 选择赛制。H2 数据保存在 `backend/data/`。

生产/HTTPS 演示：`bash scripts/run-h2.sh` 的 PC 端为 `https://<PC-IP>:8443/`，WSS 网关默认 `wss://<PC-IP>:9443/ws`。为了微信扫码，HTTPS 模式下后端会自动多开两个**仅面向局域网手机的明文入口**：手柄页 `http://<PC-LAN-IP>:8081/controller` 与明文 WS `ws://<PC-LAN-IP>:9444/ws`（8081 端口过滤器只允许 `/controller/**`，API/管理端/PC 页面仍只走 HTTPS）。因此自签证书不再阻挡微信打开手柄；如网络只允许 HTTPS，可设 `LAN_HTTP_PORT=0 LAN_WS_PORT=0` 关闭，再配置可信证书。

MySQL 8 配置见 [backend/README.md](backend/README.md)。

### 微信扫码 / 手机连接

1. 手机和电脑连接**同一个 Wi-Fi 或手机热点**（手机通过 USB 仅充电/文件传输不构成局域网；请开热点让电脑连接，或使用同一路由器）。
2. PC 打开游戏 →「连接手机手柄」→ 用 **微信「扫一扫」** 扫描二维码。后端会自动把二维码从 `localhost` 改写成电脑的局域网 IPv4（如 `192.168.x.x` / `10.x.x.x`），并显式携带手机要连的 WS 地址；配对码 URL 重定向会保留查询串。
3. 微信内打开后选「不用体感，用虚拟摇杆」或允许体感并开始。WeChat 内置浏览器通常没有体感授权/传感器，会自动降级为虚拟摇杆触摸操控；PC 键盘仍可用。若显示「非微信官方网页」提示，继续访问即可（纯局域网 HTTP，无公网域名）。
4. 手机打不开时：确认 Windows/macOS 防火墙允许 Java 监听 `8081`、`9444`（开发 profile 是 `8080`、`9443`），确认路由器没有开启「AP 隔离/访客网络隔离」，并核对页面下方显示的局域网 URL。多网卡/虚拟网卡误选时设置 `GATEWAY_PUBLIC_HOST=<PC的LAN IP>` 后重启后端重新申请配对码。

无需安装手机 App：竞速手柄是免安装的手机网页/PWA（可添加到主屏幕），微信扫码打开的是同一套功能。仓库环境没有 Android SDK，因此本次未产出原生 APK；如课程要求必须提交原生软件，可用 WebView 封装此手柄 URL，连接协议与页面无需改动。

管理端：`/admin/login`（演示账号 `admin / admin123`）。管理端对局列表已改为总用时、最快圈、圈数、极速、氮气带、碰撞等竞速字段。

## 修改源代码后重新构建

```bash
# PC 端（首次需在 client/ 安装依赖）
cd client
npm install
npm run build

# 回到仓库根目录：同步 PC dist 与手机手柄到后端 static/（如后端在运行也会同步 target/classes）
node ../tools/sync-static.mjs
```

开发时可三端独立调试：后端（`h2,dev`，8080/9443）、`cd client && npm run dev`（5173，代理 `/api`）、或 `cd controller && npm run serve`（仅手柄 mock 网关，端口 8080，配对码 1234；适合单独看手柄页）。

## 赛制与排名

三种赛制共用 HexGL 的 Cityscape 环道与 timeattack 完赛规则，数据由后端 `GameService.MODES` 统一定义，圈数由服务端按赛制写入：

| mode | 显示名 | 圈数 | 车辆调校 | 排名 |
|---|---|---|---|---|
| `sprint` | 单圈冲刺 | 1 | 新秀（HexGL difficulty 0） | `totalMs` 升序 |
| `circuit` | 三圈正赛 | 3 | 新秀 | `totalMs` 升序 |
| `grandprix` | 极速大奖赛 | 3 | 专业（HexGL difficulty 1：更高极速、更敏捷转向、更低护盾损伤） | `totalMs` 升序 |

每个用户在每赛制只取个人最佳一次；总用时相同按最快单圈、再按提交顺序排序。撞墙/擦碰会掉护盾和速度，护盾归零则该局 DNF，不写入排行榜；正式成绩须完成全部圈数。

## 操作

| 动作 | PC 键盘 | 手机体感 | 手机虚拟摇杆 |
|---|---|---|---|
| 转向 | `A/D` 或 `←/→` | 左右倾斜 | 左手摇杆左右 |
| 推进 | `W` 或 `↑` | 前倾 | 摇杆上推，或按住右侧「推进」大按钮 |
| 刹车 | `S` 或 `↓` | 后仰 | 摇杆下拉，或按住「刹车」大按钮 |
| 空气制动 | `Q` / `E`（左/右，急转并减速） | — | — |
| 暂停/继续 | `Esc` 或 `P` | 顶部「暂停 / 继续」 | 顶部「暂停 / 继续」 |
| 重新发车 | `R` | 顶部「重开」并确认 | 顶部「重开」并确认 |

手机当前以摇杆或体感为主，推进/刹车按钮可与转向同时多点触控；`airbrake` 字段已在前端、网关与手柄核心中预留，手机界面暂未放置空气制动按钮。手机关闭/断线后 PC 键盘仍可继续；手机处于中立输入时不会锁住键盘。HexGL 的氮气带为赛道自动触发，无独立按键。

## 通信协议速查（v2，竞速）

- 配对：`POST /api/pair`（JWT）→ `{code, controllerUrl, expiresAt}`；`controllerUrl` 自动使用 LAN IP，形如 `http://<PC-LAN-IP>:8081/controller?code=<码>&ws=ws%3A%2F%2F<PC-LAN-IP>%3A9444%2Fws`。手机打开 `/controller?code=<4位码>`，重定向保留查询串。
- WebSocket：PC 玩家用 `wss://<PC-IP>:9443/ws?role=player&token=<JWT>&code=<码>`；HTTPS 模式下手机走 `ws://<PC-LAN-IP>:9444/ws?role=controller&code=<码>`。开发 profile 两者分别为 `ws://<PC-IP>:9443/ws`，由二维码 `ws` 参数显式指定。配对重连（任一端重新绑定）会重置通知标记并再次下发 `paired`。
- 手柄输入（30Hz）：

  ```json
  {"type":"input","seq":12,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0}
  ```

  `steer`、`airbrake` 范围 `-1..1`（左负右正），`throttle`、`brake` 范围 `0..1`。Netty 网关会钳制越界值、丢弃旧滑雪字段 `tuck/jump/pause` 后再转发。
- 手柄事件：`{"type":"event","event":"toggle-pause"}` 或 `{"type":"event","event":"restart"}`；其它事件被拒绝。心跳为 `ping/pong`。
- 成绩提交（仅玩家，完成比赛后）：

  ```json
  {"type":"score","mode":"circuit","totalMs":195000,"bestLapMs":63000,"topSpeedKph":946,"boostCount":4,"collisions":2}
  ```

  后端按赛制写入圈数、校验遥测合理性、计算排名和积分，应答 `score_ack` 携带 `recordId/best/bestTotalMs/bestLapMs/rank/pointsAwarded`。

详细文档：[后端 API 与数据模型](docs/backend-api.md)、[手柄协议](docs/controller-protocol.md)。

## 验证

```bash
cd backend    && mvn test                         # 30 个 Java 测试：鉴权/管理端/竞速排行榜/遥测校验/网关/重连/二维码 URL
cd client     && npm test                         # 5 个成绩载荷纯逻辑测试
cd client     && npm run build                    # Vite 生产构建
cd controller && npm test                         # 53 个手柄核心、重连与 mock 网关测试
```

已在 Chrome 136（软件 WebGL）上实测开发链路与 HTTPS 链路：真实 Spring Boot 注册登录 → 配对二维码 → 真实 Netty 网关 → 手机触摸驱动转向/推进 → HUD 遥测 → 手机端暂停/恢复 → 玩家帧完赛回调 → 网关 `score_ack` → 后端排行榜与积分更新。HTTPS 模式还验证了二维码为 `http://<LAN-IP>:8081/...&ws=ws://<LAN-IP>:9444/ws`、手机由明文 LAN WS 接入、PC 由自签 WSS 接入、8081 的 `/api/**` 被 404 拦截。回归测试实测：结算后「再来一局」重新倒计时并加速到 113；暂停后「重新发车」恢复计时；退出大厅再进另一赛制同样正常。

自动化测试未实现整圈 AI 驾驶：在运行中的 HexGL 里设置合理的 3 圈圈速与计时后调用真实完赛 `end(FINISH)` 回调完成结算夹具；真人完整跑完三圈的难度/平衡仍需在带 GPU 的桌面浏览器与真机上人工验收。微信扫码链路的服务器行为、二维码内容、HTTP 页面与 WS 连通已在真实 HTTPS 服务 + 浏览器测试，但本项目环境无法代替用户用实际微信客户端扫屏和真实手机触摸屏验收；微信若对局域网 HTTP 弹安全提示，需要用户选择继续访问。课程演示采用「客户端上报 + 服务端合理性校验」，不等同于强反作弊。

## 目录

```
SnowRush/
├── client/                 PC 竞速应用（src、public/hexgl 上游运行库、dist 构建忽略入库）
├── controller/             手机竞速手柄（静态源码、mock 网关、Node 测试）
├── backend/                Java 后端（REST/Netty/管理端/H2 数据/静态构建拷贝）
├── docs/                   API、手柄协议、HexGL 集成与第三方许可
├── tools/sync-static.mjs   构建产物同步脚本
└── README.md
```

## 已知边界

- 这是单人对计时排行榜，不包含同场实时对手 AI/联机匹配；HexGL 原版的 survival/replay 模式未启用。
- 完赛成绩来自浏览器内 HexGL 遥测，后端校验范围、圈速与总用时一致性、积分公式，但不会重放验证每一次转向，不能替代服务端权威模拟或强反作弊。
- HexGL 为老旧 Three.js r53 引擎，必须支持 WebGL；默认 `quality=2`（全尺寸纹理、关闭高开销泛光/阴影），低配机器可用 `?quality=0/1`。仅保证现代桌面 Chromium 浏览器。
- 旧版滑雪 `game_record` 表不会删除，但已不再读取或写入；新成绩在 `race_record` 表。首次启动会创建新表。
- HexGL 部分文件/资源为非商业许可，本项目仅用于课程演示，不用于商业发布。
