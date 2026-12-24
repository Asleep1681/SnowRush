# HexRush 极速光轨（SnowRush 仓库）

基于开源项目的 **PC × 手机双端反重力竞速游戏**（课程演示项目）。原项目中的滑雪速降玩法已整体替换为 [opensourcegames](https://github.com/Trilarion/opensourcegames) 目录收录的竞速游戏 **HexGL**；v3 在 Cityscape 上叠加原创 **Aurora Vertigo 极光回旋** 升级层：更高的山脊与更深低槽、四条窄到 13→24 世界单位的高难近道、可充能 mini-boost 的漂移物理、Feisar Aero Kit、极光/行星/能量门场景，以及手机陀螺仪专属方向操控 + 漂移按钮 + 撞击振动反馈。

v4 **霜锻极光 · 原创建筑场景** 在不动玩法/物理/协议的前提下完成美术重构：用开源建模软件 [Sculta](https://github.com/wrong-nebula/sculta) v0.4.7 从零建模 **Aurora Crown 极光之冠主门、Aegis Halo 神盾检查点、Frost Sentinel 霜卫悬浮航标、Aurora Citadel 莲冠反应堆圣所**四套原创硬表面模型，共 25,852 个三角面；替换旧方盒天际线与低清 START 牌，重绘冷青钛/香槟金霜锻导轨，升级极光丝幕并修复近道全息牌朝向。全部离线产出、运行时零外链。详见 [v4 场景美术说明](docs/aurora-v4-sculpt.md)。

**v5 宽体赛道 · MAGLEAP 磁跃飞坡 · 600 限速 · 清晰度升级**：删除四条窄桥近道及入口针冠；用离线派生宽地图把可行驶路面从约80扩到约128世界单位（+58.5%面积）并渲染双侧霜蓝肩道/护栏。四条近道改为可选**磁跃飞坡**：驶上30宽导向踢台后自动沿弧线凌空跨越天空，从另一段宽路面上的全息落点靶着陆，省路程但不铺任何桥。新秀/专业巡航限为530/540 km/h，漂移/氮气奖励只能填满到绝对上限**600**。默认高质量模式在 HexGL 内启用超采样+MSAA+各向异性，HUD与后处理同步高清，其他页面/场景不受影响。详见 [v5 宽体赛道与操控说明](docs/v5-wide-circuit.md)。

**v6 极光错位弯 · 飞坡防坠 · 分段增压**：飞坡改为按对岸主路切向滚转的三次 Bézier 进近，落地朝向对齐车流并附2秒磁力着陆引导；四座落点满油门/松油门120帧实测均零碰撞不坠落。宽直道新增三枚左右交替的实体胶囊障碍（`collision-apex.png`，R160只撞不毁），把起步线变成更复杂的大幅 S 弯。正常行驶两档统一封顶**600**；驶过加速带额外+100→**700**持续约3秒，随后80帧渐降回600；漂移中速度持续下降并蓄能，达阈值清洁松开立即恢复基础上限并+100→**700**保持2秒，随后80帧渐降回600。详见 [v6 说明](docs/v6-weave-overboost.md)。

- 仓库内部包名、目录名与数据库表沿用了课程原有的 `SnowRush / snowrush` 标识，游戏显示名为 **HexRush 极速光轨**。
- 游戏内核来源条目：[opensourcegames/entries/hexgl.md](https://github.com/Trilarion/opensourcegames/blob/master/entries/hexgl.md)，上游：[BKcore/HexGL](https://github.com/BKcore/HexGL)。
- 许可与改造范围见 [docs/third-party-notices.md](docs/third-party-notices.md) 与 [docs/hexgl-integration.md](docs/hexgl-integration.md)。

## 架构

| 目录 | 角色 | 技术栈 |
|---|---|---|
| `client/` | PC 竞速端：账号、赛制大厅、配对、HUD、结算；通过内嵌 iframe 运行 HexGL；v4 加载自包含 Sculta 场景套件 | Vite、原生 JS/CSS、vendored HexGL（Three.js r53 / WebGL） |
| `backend/` | Spring Boot REST + Netty WebSocket 网关 + H2/MySQL + 管理端；托管 `game/` 与 `controller/` 静态产物 | Java 17、Spring Boot 3.5、Netty、JdbcTemplate、Thymeleaf |
| `controller/` | 手机竞速手柄（手机浏览器即用）：**只有陀螺仪体感转向，无虚拟摇杆**；推进/刹车/漂移大按钮、实时遥测、撞击振动，断线重连，Wake Lock | 零依赖 HTML/CSS/JS、WebSocket，协议 v3 |
| `design/sculta/`、`design/exports/` | v4 原创参数化建模源、GLB、Sculta 原生预览、SHA-256 清单 | Sculta-Pipe 0.4.7（离线工具，不随项目分发） |
| `tools/` | 构建产物同步、GLB→r53 模型套件编译、霜锻导轨 diffuse/宽赛道地图派生 | Node.js / Python + Pillow、numpy、scipy（构建期） |

### 界面预览（v6 无头 Chrome 实测截图）

| 起步直道 AURORA WEAVE · 三枚交替装甲障碍与 HUD | 切向滚转 MAGLEAP · POLAR LEAP 实机空中画面 |
|---|---|
| ![v6 极光错位弯](docs/screenshots/v6-weave-start-hud.jpg) | ![v6 曲线飞坡](docs/screenshots/v6-curved-flight-polar.jpg) |

| 加宽环道与 Aurora Crown（v5基础，仍生效） | TITAN ASCENT 切向爬升 |
|---|---|
| ![v5 宽体环道](docs/screenshots/v5-wide-circuit-crown.jpg) | ![v6 TITAN 爬升](docs/screenshots/v6-curved-flight-titan.jpg) |

更多 v5 截图（中央圣所宽环道、其余飞坡/落点/飞行 HUD）与参数/验证见 [docs/v5-wide-circuit.md](docs/v5-wide-circuit.md)；v4 Sculta 建筑和 v3/v4 历史截图仍保留在 `docs/`。

完整说明：手机端只使用陀螺仪/方向传感器控制方向，不提供虚拟摇杆；推进、刹车、漂移为屏幕大按钮，撞击反馈由真实 PC 碰撞遥测驱动。

## 快速启动（无需 MySQL）

仓库已包含最新的 `backend/src/main/resources/static/game` 构建产物与 `static/controller`，克隆后可直接启动后端。

```powershell
cd F:\snow\SnowRush\backend
mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"
```

打开 **https://localhost:8443/**（局域网其他设备用 `https://<PC-LAN-IP>:8443/`）：注册/登录 → 选择赛制或用键盘直接比赛。大厅点「连接手机手柄」得到 4 位配对码和二维码；现在的配对地址直接是 `https://<PC-LAN-IP>:8443/controller?...&ws=wss://<PC-LAN-IP>:9443/ws`，不再返回 `http://...:8081`。H2 数据保存在 `backend/data/`。

### HTTPS 证书与手机安装（陀螺仪必需）

- 仓库已包含 2026-12-22 为当前环境生成的开发服务器证书：SAN 为 `localhost`、`LAPTOP-5GU4AV6V`、`127.0.0.1`、`10.43.226.174`，有效期至 2029-03-26；签发它的本地根证书是 `backend/certs/snowrush-local-ca.crt`（也随静态资源提供：`https://<PC-IP>:8443/snowrush-local-ca.crt`）。本次已在当前 Windows 用户的“受信任的根证书颁发机构”中安装该 CA，所以这台电脑的 Chrome/Edge 可直接打开 `https://localhost:8443`。
- **手机也必须信任该根证书**，否则 HTTPS 页面仍可能被浏览器拦截或拒绝开放陀螺仪。把 `snowrush-local-ca.crt` 发到手机（同一 HTTPS 地址下载、数据线或聊天工具传文件均可）：Android 在“设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书”安装；iPhone 安装描述文件后到“设置 → 通用 → 关于本机 → 证书信任设置”为该根证书打开完全信任。然后用系统 **Chrome / Edge / Safari** 打开配对二维码链接，不要用微信内置浏览器。
- 若电脑局域网 IP 变了，或证书过期，执行 `pwsh -File backend/scripts/setup-https.ps1` 自动按当前 IP 重新签发服务器证书（沿用本地 CA；CA 私钥不入库）；脚本会再次提示如何在 PC/手机信任。新证书需要重启后端并重新签发/扫描配对码。
- 如没有安装/信任证书，只想使用 PC 键盘，可临时以旧 HTTP 方式调试：设 `SSL_ENABLED=false GATEWAY_SSL_ENABLED=false SERVER_PORT=8080`，但手机体感在该 HTTP 页面会被浏览器禁用。

> 证书和 `keystore.p12` 仅用于本地课程演示；`GATEWAY_PUBLIC_HOST` 可指定多网卡时写进二维码的 IP。生产环境请换公网可信证书并把私钥放在密钥管理系统。

![HTTPS 手机手柄已启用陀螺仪](docs/screenshots/https-phone-gyro-secure.jpg)

MySQL 8 配置见 [backend/README.md](backend/README.md)。

### 手机扫码 / 连接

1. 手机和电脑连接**同一个 Wi-Fi 或手机热点**（手机通过 USB 仅充电/文件传输不构成局域网；请开热点让电脑连接，或使用同一路由器）。
2. PC 打开游戏 →「连接手机手柄」→ 扫描二维码。后端会把 `localhost` 改写成电脑的局域网 IPv4，并显式携带 `wss://` 地址；配对码重定向保留查询串。
3. 用系统浏览器打开后点「启用体感并开始」，允许动作与方向访问，顶部应显示“陀螺仪已启用”。微信/QQ 内置浏览器常常不提供体感，本版本不会降级为摇杆，会明确提示改用系统浏览器。
4. 手机打不开时：确认 Windows 防火墙允许 Java 监听 `8443`、`9443`，确认路由器未开启 AP/访客网络隔离，核对手机是否已信任根证书。多网卡选错 IP 时设置 `GATEWAY_PUBLIC_HOST=<PC的LAN IP>` 后重启并重新申请配对码。

### 手机显示“浏览器不能使用陀螺仪传感器”

本项目现已默认使用**纯 HTTPS + WSS**，不再开放明文手柄入口。仍提示不可用时按下面顺序处理：

1. **看地址栏**：必须是 `https://<PC-LAN-IP>:8443/...`。旧标签页可能还停在 `http://...:8080` 或 `http://...:8081`，关闭并扫描新二维码；旧书签改成 HTTPS 地址。
2. **系统浏览器**：用 Android Chrome / Edge 或 iOS Safari，不要用微信/QQ 内置浏览器、无痕模式、Brave 严格保护等。
3. **手机信任证书**：按上一节安装并完全信任 `snowrush-local-ca.crt`。仅点证书警告“继续访问”在部分浏览器仍不会开放传感器。
4. **系统权限**：iOS 在点击“启用体感并开始”的弹窗中选择允许；误拒绝后到 设置→Safari→动作与方向访问 打开，再点顶部“启用体感”重试。Android Chrome 点地址栏锁形图标允许动作和传感器。
5. **仍无数据**：用手机指南针/水平仪或其它 HTTPS 传感器页确认硬件正常；禁止使用的浏览器会显示“无 DeviceOrientationEvent”或等待超时。此时可暂时用 PC 键盘（W/A/S/D + Space）；微信内长期稳定使用仍需 Capacitor/原生 WebView 桥接原生传感器。

手柄页现在会在开始卡片和顶部横幅明确区分 `HTTP 非安全上下文`、`权限被拒绝`、`无 DeviceOrientationEvent`、`超时无传感器数据`；更详细步骤见 [controller/README.md](controller/README.md#手机提示浏览器不能使用陀螺仪传感器怎么办)。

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

开发时可三端独立调试：后端（`h2,dev`，HTTPS 8443 / WSS 9443）、`cd client && npm run dev`（5173，代理 `/api`）、或 `cd controller && npm run serve`（仅手柄 mock 网关，端口 8080，配对码 1234；localhost 可测体感映射，真机体感请走 HTTPS）。

## 赛制与排名

三种赛制共用 Aurora Vertigo（Cityscape 升级版）环道与 timeattack 完赛规则，数据由后端 `GameService.MODES` 统一定义，圈数由服务端按赛制写入：

| mode | 显示名 | 圈数 | 车辆调校 | 排名 |
|---|---|---|---|---|
| `sprint` | 单圈冲刺 | 1 | 新秀（HexGL difficulty 0） | `totalMs` 升序 |
| `circuit` | 三圈正赛 | 3 | 新秀 | `totalMs` 升序 |
| `grandprix` | 极速大奖赛 | 3 | 专业（HexGL difficulty 1：加速更猛、转向更敏捷、更低护盾损伤；巡航540，仍封顶600） | `totalMs` 升序 |

每个用户在每赛制只取个人最佳一次；总用时相同按最快单圈、再按提交顺序排序。撞墙/擦碰会掉护盾和速度，护盾归零则该局 DNF，不写入排行榜；正式成绩须完成全部圈数。三种赛制共用 v5 宽体环道与可选 MAGLEAP 飞跃，不强制跳台；圈速/积分规则不变。

## 操作

| 动作 | PC 键盘 | 手机（陀螺仪 + 大按钮，无摇杆） |
|---|---|---|
| 转向 | `A/D` 或 `←/→` | 左右倾斜；顶部「校准」可重设中立位 |
| 推进 | `W` 或 `↑` | 前倾，或按住右下蓝色「推进」按钮 |
| 刹车 | `S` 或 `↓` | 后仰，或按住左下橙色「刹车」按钮 |
| 漂移 | 按住 `Space` 并配合 `A/D` 转向；松开 `Space` 释放 mini-boost | 按住中间紫色「漂移」按钮并保持倾斜转向；松开按钮释放 mini-boost |
| 空气制动 | `Q` / `E`（左/右，急转并减速） | —（字段兼容保留，UI 不暴露） |
| 暂停/继续 | `Esc` 或 `P` | 顶部「暂停 / 继续」 |
| 重新发车 | `R` | 顶部「重开」并确认 |
| 磁跃飞坡 | 对准任意发光导向斜坡驶上去，速度 ≥115 km/h 自动起飞；不需要额外按键 | 同上；漂移按钮不用于飞行 |

漂移只有在按住且正在转向、速度 > 0.8 时生效：转向角速度显著增大，尾部向外侧滑，少量掉速并积累充能；满充能或有效充能后松开/打直方向可释放短促加速（与氮气带奖励一起受600硬顶约束）。直线按住 Space 或漂移按钮不会蓄力也不会加速。撞墙立即取消充能且不给奖励。手机关闭/断线后 PC 键盘仍可继续；手机为全中立输入时不会锁住键盘。HexGL 的氮气带为赛道自动触发，无独立按键。

## v5 宽体赛道 · MAGLEAP 磁跃飞坡 · 清晰度（v6已更新限速/进近）

> v6 现状：正常行驶上限统一600；加速带额外+100到700约3秒、漂移掉速蓄能释放+100到700保持2秒后渐降；飞坡改曲线进近+落地引导防坠；v5的530/540、直线进近等描述为历史记录。

![v5 宽体环道与中央圣所](docs/screenshots/v5-wide-circuit-nexus.jpg)

- **删除旧近道**：窄桥不再写入碰撞/高度图，不再生成桥面/边轨/针冠；`arena.shortcuts=[]`、主线门位恢复为8（1 Crown + 7 Aegis）。旧近道曲线数据只作为新飞跃的起落锚点。
- **真正加宽**：`tools/build-wide-circuit.py` 对原 R=255 可行驶区域向外欧氏扩张24世界单位（301,205→477,526可行驶像素，+58.5%面积），新像素高度取最近原道路有效高度；高/低画质均加载新宽图。原 map 文件未覆盖。`hexrush-runway.js` 以1,072个细分中心线采样渲染双侧霜蓝拉丝肩道、导光虚线、外护栏与裙甲，物理宽约128、视觉宽约125；霜卫航标同步外移24。
- **四座可选飞跃斜坡**：`data/aurora-jumps.js` + `hexrush-jumps.js`。每座长64/宽30/唇口抬高12，以旧近道色相显示导向箭头与全息牌 `AURORA LEAP / TITAN ASCENT / POLAR LEAP / ZENITH SOAR`。位于唇口12.5单位捕获窗内且 ≥115 km/h 自动起飞，沿直线弦水平飞行并叠加 `arc` 高度抛物线；落点是旧 merge 内28单位的真实宽路面全息靶。空中约158/176/205/205帧@60fps，飞行HUD 541/539/543/540；落地精确回到地面物理，不铺空中碰撞桥、不增加检查点、不强迫选择。
- **600 硬上限**：`ShipControls.hardSpeedCap=6.0`，新秀巡航530（thrust0.023）/专业540（thrust0.033），漂移/氮气 `boosterSpeed` 奖励经 `boostHeadroom` 截断，`(speed+boost)*100` 永不超600；实测注入满增益两档都到600且 `stats.topSpeed=6.0`。`reset()` 同步清除撞墙后的旧排斥力，重开不漂移。
- **漂移可玩性实测**：宽路+低巡航后，414/483/529 km/h三种速度采用匹配弯道的转向连续漂移90帧均零碰撞，充能0.922/1.000/1.000，松开 mini-boost 后HUD到583/597/597；反向或过量转向仍会撞墙，保留技巧性但不再“漂不起来”。
- **清晰度（只影响HexGL游戏画面）**：默认`quality=2`时r53绘制缓冲由1440×900提升到2160×1350（1.5×；高DPI设备自动到2×），开启`antialias:true` MSAA；后处理RenderTarget与2D HUD画布同为2160×1350，Hex着色器uniform同比放大，游戏纹理anisotropy=8。其他UI/DOM/手柄/后端与其他场景纹丝不动；`quality=1`保留1×旧低清以兼容低配，`quality=3`为2×+原有泛光/阴影。
- **验证**：四飞坡真实ShipControls确定性逐帧测试全部第11帧触发、落地误差≤0.001世界单位、全程碰撞0、落地后可继续普通行驶；浏览器高质量实测 `arch.stats={gates:8,sentinels:40,citadels:5,models:4}`。细节、表、截图和命令见 [v5完整说明](docs/v5-wide-circuit.md)。

## v4 场景美术升级：霜锻极光 · Sculta 原创建筑（v5仍保留）

- **风格**：从「暗色工业 Cityscape + 后期霓虹」转为统一的冰晶钛合金赛道圣殿——蓝黑曜石承力件、冷蓝拉丝钛甲、冰瓷高光刃、香槟金遥测饰线、琥珀/冰白点光；暖色雪晨天空与冷色建筑形成对照。
- **Aurora Crown 极光之冠**：1 座 340×238 世界单位的悬浮起点/终点主门（第 0 门位）。双后掠悬浮塔柱、涡轮线圈、陶瓷前缘、青色能量流线、矢量 `AURORA VERTIGO / HEXRUSH GRAND PRIX` 立体字、琥珀日核光环。隐藏旧低清 START 牌。
- **Aegis Halo 神盾光环**：同一原创模型参数化复用 7 个检查点（按半径 92–104 缩放、取门色作主发光）；12 瓣几何环、四尖冠、四对角晶片、琥珀状态灯，随悬浮轻微呼吸。v4曾把同模型缩为4个近道针冠；**v5已随旧窄桥一并删除**。
- **Frost Sentinel 霜卫航标**：20 对 / 40 座三叉冰晶悬浮灯柱沿环道外侧分布（避开检查点门和近道口），约 117 高，翼展约 54；三种强调色成对悬浮，冷暖光点像机场跑道灯引导赛车线。
- **Aurora Citadel 极光圣所**：5 座不同尺度/强调色的莲冠反应堆悬浮地标（中央 Nexus 2.05 倍、Vesper 紫晶 1.42 倍、Helion 天青 1.54 倍、Solaris 琥珀 1.78 倍、Borealis 薄荷 1.34 倍）；晶瓣、金叶根、反应堆光柱、轨道环和碎片构成远景轮廓。位置按道路净空与行驶方向可见性选定，不参与碰撞。
- **霜锻导轨**：新 `aurora-diffuse.png` 由原 Cityscape diffuse 确定性派生（保留所有机械蚀刻纹理，冷钢蓝渐变 + 原暖金镶边转香槟金），高/低画质路径共用；原贴图保留不覆盖。
- **天空与导视**：四条极光帷幕改为程序 alpha 丝幕 + Additive，下亮上淡且两端羽化；v4修复旧版水平近道牌倒读，v5进一步用显式四元数基向量把新 MAGLEAP 全息牌竖立在起跳台前，单面正向可读。
- **工程**：Sculta `.sculta` 源 → 严格流形检查 GLB → Node 工具提取 Y-up 顶点/法线/索引并按材质合并 → r53 网格/Phong 与自发光材质。无 glTF loader 依赖、无运行时网络请求；kit 不存在时自动回退 v3。**不修改** `elevationDelta`、近道碰撞图、ShipControls、成绩网关。完整参数、复现命令、测试记录见 [v4 场景美术说明](docs/aurora-v4-sculpt.md)。

## 赛道与车辆升级（v3 历史基线 · 山脊/漂移/Aero Kit仍生效）

> v5 变更：下列四条窄桥近道、入口针环和偏离坠落已退役，由“MAGLEAP磁跃飞坡”替代；其余高低差、漂移、Aero Kit、检查点逻辑保留。

- **Aurora Vertigo 极光回旋**：运行时升级层 `client/public/hexgl/hexrush-arena.js` + 数据 `.../data/aurora-vertigo.js`；原 Cityscape 几何与 PNG 保留，应用启动时同步重塑渲染网格与 24-bit 高度图。
- **高低差与坡度**：新增 `FROST CROWN 霜冠天脊`（顶部直线 +230）、`AURORA RIDGE 极光山脊`（中部高地 +220，把原峰推到约 1040）、`NEON TROUGH 霓虹低槽`（东北 -65）、`TITAN CREST 泰坦高台`（西南 +55）。沿路物理高度范围约由 40–868 扩展到 4–1065，相对落差提升约 28%；高台上桥面变窄、坡度明显。
- **四条近道**（入口喉管仅 13 世界单位，之后 24；主线宽约 80–105，入口切角约 80°–115°，建议刹车或漂移切入）：
  - `极光针道 AURORA NEEDLE`（青色）：切掉中央东侧大回环，约 863→610，中段 +85 拱桥。
  - `泰坦深谷 TITAN TRENCH`（橙色）：跨越西南灯泡区，约 382→823，中段先下潜 -110 再陡升。
  - `极地裂隙 POLAR RIFT`（紫色）：穿西北内场，约 585→220，中段 +110 鞍桥。
  - `天顶近道 ZENITH CUT`（绿色）：越过东北低槽上空的回钩，约 43→362，中段 +180 陡坡。
  每条近道有独立贴图合金桥面、双霓虹边轨、入口针环与全息标牌，中间碰撞/高度图与渲染严格对齐；偏离窄桥会掉下重新发车。它们不改变检查点/完赛计圈规则，因此失误或成功都不会绕过圈数要求。
- **场景**：4 条柔色极光帷幕、带云带纹理的环状行星、150 颗合并网格星点、8 座旋转能量门（双环 + 4 卫星）随赛道高度起伏；保留原 Cityscape 天际线与起始门。
- **Feisar Aero Kit**：在保留原机体和法线贴图的前提下，加装后掠刀锋翼及发光嵌条、下稳定翼、散热槽、双引擎橙青环、宽后扰流翼/端板/支柱、背脊能量条与座舱光环条；漂移充能时彩条呼吸，漂移时双引擎拖尾光粒，松开 mini-boost 有环形脉冲。完整技术细节与测试夹具见 [docs/hexgl-integration.md](docs/hexgl-integration.md)。

## 通信协议速查（v3，竞速）

- 配对：`POST /api/pair`（JWT）→ `{code, controllerUrl, expiresAt}`；`controllerUrl` 自动使用 LAN IP 的安全地址，形如 `https://<PC-LAN-IP>:8443/controller?code=<码>&ws=wss%3A%2F%2F<PC-LAN-IP>%3A9443%2Fws`。手机打开 `/controller?code=<4位码>`，重定向保留查询串。
- WebSocket：PC 玩家与手机手柄均走 `wss://<PC-IP>:9443/ws`（手机 `role=controller&code=<码>`，玩家 `role=player&token=<JWT>&code=<码>`）。`h2`、`h2,dev` 与生产 profile 默认都是 HTTPS/WSS；配对重连（任一端重新绑定）会重置通知标记并再次下发 `paired`。
- 手柄输入（30Hz）：

  ```json
  {"type":"input","seq":12,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0,"drift":1}
  ```

  `steer`、`airbrake` 范围 `-1..1`（左负右正），`throttle`、`brake`、`drift` 范围 `0..1`。Netty 网关会钳制越界值、以白名单重建七字段并丢弃旧滑雪字段 `tuck/jump/pause` 后再转发。
- 遥测/触觉下行（仅玩家可发→配对手机）：PC 约 10Hz 发 `{"type":"race_state","phase":"racing","lap":2,"maxLaps":3,"speed":941,"shield":72,"driftActive":true,"driftCharge":0.84,"impact":false,"impactId":0,"intensity":0}`；真实碰撞计数上升沿立即发 `impact:true, impactId:<碰撞序号>, intensity:<速度比>`。真实网关钳制/白名单 10 字段后只发给配对 controller；手机去重后按强度调用 `navigator.vibrate(pattern)` 并闪红、更新速度/圈数/护盾/漂移条。旧手柄缺省 `drift` 仍兼容按 0 处理。
- 手柄事件：`{"type":"event","event":"toggle-pause"}` 或 `{"type":"event","event":"restart"}`；其它事件被拒绝。心跳为 `ping/pong`。
- 成绩提交（仅玩家，完成比赛后）：

  ```json
  {"type":"score","mode":"circuit","totalMs":195000,"bestLapMs":63000,"topSpeedKph":946,"boostCount":4,"collisions":2}
  ```

  后端按赛制写入圈数、校验遥测合理性、计算排名和积分，应答 `score_ack` 携带 `recordId/best/bestTotalMs/bestLapMs/rank/pointsAwarded`。

详细文档：[后端 API 与数据模型](docs/backend-api.md)、[手柄协议](docs/controller-protocol.md)。

## 验证

```bash
cd backend    && mvn test                         # 30 个 Java 测试：鉴权/管理端/竞速排行榜/遥测校验/网关（含 drift 转发、race_state 白名单/伪造拒绝）/重连/二维码 URL
cd client     && npm test                         # 22 个测试：成绩/输入 8 + v4 Sculta 5 + v5 静态回归 5 + v6 错位弯/防坠/增压 4
cd client     && npm run build                    # Vite 生产构建
cd controller && npm test                         # 54 个手柄核心、协议 v3、触觉波形/去重、重连与 mock 网关测试
```

已在 Chrome 136（软件 WebGL）上实测：真实 Spring Boot（隔离测试端口 18080/19443、内存 H2）注册 → 配对二维码 → 真实 Netty 网关 → PC 冲刺赛加载升级后的 iframe（`components.arena`、4 条近道就绪）→ PC 按 Space+D 漂移 HUD 显示充能 → 手机 WS 经真实网关发 `steer/throttle/drift`，PC 帧内 `drifting=true`、HUD 显示 32%，松开后 `stats.driftBoosts=1` → 撞墙计数上升沿由主机转成 `race_state.impact=true` 下发到手机连接。独立手机页在模拟 844×390 横屏和方向传感器事件下：无 joystick DOM、陀螺仪映射 steer≈0.87、按漂移大按钮输入变 `drift:1`、松开归0、撞击帧调用振动模式 `[81,36,117]`、HUD 撞击计数与遥测更新。无头截图核对四条近道、山脊坡度、极光/行星/能量门与 Aero Kit。既有后端 30 / 手柄 54 个自动测试通过。

**v4 历史验证**：v4 阶段客户端自动测试 13/13；4 个 GLB 均 Sculta `WT=ok NM=0 B=0`，共 25,852 三角面，SHA-256 与运行库清单由自动测试核对。v4 记录保留在 [v4 场景美术说明](docs/aurora-v4-sculpt.md)，其中旧窄桥/针冠数量已被 v5 取代。

**v6 最终验证**：

- 客户端自动测试 **22/22**（新增 v6 4项）；手柄 **54/54**、后端 **30/30** 保持全过。
- 飞坡防坠：四座改为切向三次Bézier后落点对齐主路；落地后连续120帧满油门实测四座均碰撞0、护盾100%、未坠落、active、速度600；松油门120帧同样全部零碰撞。空中183/204/226/220帧，落点误差≤0.0005。
- 新弯道：三枚胶囊障碍实际刻入碰撞图，548个路面像素改R160，低/高画质同一哈希；S弯左右交替强制变线。视觉模块`hexrush-chicanes.js`已渲染在起步直道。
- 正常车速：两档全油门均HUD600/live6.000/top6.000。真实红色加速带触发boostCount1：HUD700/live7.000，保持平台约180帧后80帧线性衰减回600（实测683→658→633→608→600）。漂移油门598→417(100帧)持续掉速、charge.856；60帧charge.514松开时HUD瞬时700、保持120帧后80帧回落600。`overSpeedCap=7.0`。
- Chrome headless quality2 v6实机截图正常，无JS异常；生产构建同步并回归见提交说明。速度/操控细节见 [v6说明](docs/v6-weave-overboost.md)。

**v5 阶段验证（历史，部分数值已被v6取代）**：

- 自动测试：客户端 **18/18**、手柄 **54/54**、后端 Maven **30/30**（0 failures / 0 errors / 0 skipped）。Sculta 4 模型 25,852三角面仍完整。
- 宽路：派生地图新增176,321可行驶像素（301,205→477,526，+58.5%面积）；浏览器读回起点横截面 R255 左61+右64.75≈125.75世界单位；两档画质加载同一宽图。
- MAGLEAP：用真实 `ShipControls.update(1)`、真实宽碰撞/高度图、从各台脚对正5.05速度出发：四座均第11帧起飞，空中158/176/205/205帧（与设计T一致），落点误差0.0002–0.0005，起飞前/空中/落地后首帧碰撞0、护盾100%，落点像素255/255/255，落地后可继续行驶；峰值高度/落点/飞行HUD见 [v5文档表](docs/v5-wide-circuit.md#3-magleap-磁跃飞坡可选的凌空近道)。
- 限速：新秀油门600帧收敛HUD530/live5.300；专业540/live5.400。注入最大增益后两档均HUD600/live6.000/`stats.topSpeed=6.000`，记录/上报不可超过600。
- 漂移：414/483/529 km/h三组零碰撞90帧漂移，充能0.922/1.000/1.000，松开HUD瞬时583/597/597并`driftBoosts=1`；reset清理旧排斥后可重复。
- 画质：Chrome136 headless/SwiftShader 1440×900实测 quality2：canvas/RT/HUD均2160×1350、ratio1.5、MSAA=true、aniso8；quality3=2880×1800/2×；quality1保持1440×900/1×/aniso2且加载512²旧低清路径；三档boot/start无JS异常。截图证据见 [v5文档](docs/v5-wide-circuit.md)。真实GPU帧率仍待实体设备复核。
- 生产构建：Vite build成功，同步至 `backend/src/main/resources/static/game`；对4174生产preview重跑同一套确定性物理回归，得到完全一致的530/540→600限速结果、四飞坡158/176/205/205帧与零碰撞数据。

自动化测试未实现整圈 AI 驾驶：v5四座飞坡通过真实物理逐帧夹具验证，高速漂移通过确定性输入序列验证，但未让机器人自主识别路线并跑完三圈；真实玩家对不同弯道的入弯速度/转向窗口、真实 GPU 上的超采样帧率与真机手柄手感仍需实体设备人工验收。手机端使用模拟传感器事件与页面内指针事件验证，不是实际陀螺仪硬件/真实振动马达测试；微信/系统浏览器若对局域网 HTTP 或体感 API 有限制，需真机确认。iOS Safari 不支持 Web Vibration API，只会有视觉/遥测反馈。课程演示采用「客户端上报 + 服务端合理性校验」，不等同于强反作弊。

## 目录

```
SnowRush/
├── client/                 PC 竞速应用（src、public/hexgl 上游运行库、dist 构建忽略入库）
├── controller/             手机竞速手柄（静态源码、mock 网关、Node 测试）
├── backend/                Java 后端（REST/Netty/管理端/H2 数据/静态构建拷贝）
├── docs/                   API、手柄协议、HexGL 集成、v4/v5 美术与操控说明、截图
├── design/                 v4 Sculta 建模源/GLB/预览 + v5 宽地图派生清单
├── tools/                  sync-static、build-sculpt-kit、build-aurora-texture、build-wide-circuit
└── README.md
```

## 已知边界

- 这是单人对计时排行榜，不包含同场实时对手 AI/联机匹配；HexGL 原版的 survival/replay 模式未启用。
- 完赛成绩来自浏览器内 HexGL 遥测，后端校验范围、圈速与总用时一致性、积分公式，但不会重放验证每一次转向，不能替代服务端权威模拟或强反作弊。
- HexGL 为老旧 Three.js r53 引擎，必须支持 WebGL；默认 `quality=2`（全尺寸纹理、1.5–2×超采样+MSAA+aniso8，关闭高开销泛光/阴影），低配机器可用 `?quality=0/1` 回到半分辨率/1×低清路径；`quality=3` 为2×超采样+原泛光/阴影，画面更亮且更重。仅保证现代桌面 Chromium 浏览器。
- 旧版滑雪 `game_record` 表不会删除，但已不再读取或写入；新成绩在 `race_record` 表。首次启动会创建新表。
- HexGL 部分文件/资源为非商业许可，本项目仅用于课程演示，不用于商业发布。
- v4 Sculta 建筑、航标与圣所为原创装饰模型；v5 MAGLEAP 只改四个台面局部与空中状态机，不铺窄桥。纯软件 WebGL 截图不等于真实 GPU 帧率，默认超采样+宽肩道在低端集显/高 DPI 屏上的持续帧率、以及真机手机手柄配合飞坡的体验仍建议实体设备复核。
