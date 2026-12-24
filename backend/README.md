# HexRush 后端（Spring Boot + Netty）

> **v7 更新**：新增 `com.snowrush.arena` 手机同场联机（`ArenaService`、`ArenaController`、`GatewayHandler role=arena`），主入口 `/` → `/game/arena/index.html`；当前自动测试 37 项。旧 `/game/index.html`、`/controller` 与账号/排行榜接口保持兼容。v7 API、协议和验证见 [docs/v7-party-checkpoints.md](../docs/v7-party-checkpoints.md) 与根 [README](../README.md)。

竞速成绩平台：账号/JWT、竞速排行榜、车队积分、配对码、Netty WebSocket 网关、管理端，以及 PC/手机静态产物托管。原滑雪业务已替换为 HexGL 竞速遥测；Java 包名与 Maven artifact 保持 `snowrush` 以兼容原课程结构。

## 启动

```powershell
# 无 MySQL：H2 文件库 backend/data/snowrush；HTTPS https://host:8443 + WSS wss://host:9443
cd backend
mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"

# MySQL 8（先按 .env.example 配置环境变量与证书）
mvn spring-boot:run
```

Linux/macOS 等价命令：`cd backend && bash scripts/run-h2.sh`，也支持 `--dev`（详细日志，仍是 HTTPS）。

入口：

- PC 竞速页：`https://localhost:8443/`（或 `https://<host>:8443/`）
- 手机手柄：不要手动拼 `localhost`。调用 `/api/pair` 获取自动生成的 LAN URL；`StaticPageController` 重定向到 `controller/index.html` 时保留查询串，扫码不会丢码。
- 管理端：`/admin/login`，演示账号 `admin / admin123`（请在生产中改密）。

### 默认 HTTPS / WSS 与本地证书

- `h2`、`h2,dev` 与生产默认都是 Tomcat `8443 https` + Netty `9443 wss`；`snowrush.pair.lan-http-port/lan-ws-port` 默认改为 `0`，`/api/pair` 的 `controllerUrl` 直接返回 `https://<LAN-IP>:8443/controller?...&ws=wss://<LAN-IP>:9443/ws`。手机传感器要求安全上下文，所以不再自动给出 HTTP LAN 地址。
- 如需兼容不支持可信证书的旧内置浏览器，可显式设非零 `LAN_HTTP_PORT` / `LAN_WS_PORT` 开启旧的明文回退；但这类 HTTP 手柄页不能使用陀螺仪。
- 开发证书由本地 CA `backend/certs/snowrush-local-ca.crt` 签发，服务器 PKCS12 位于 `src/main/resources/keystore.p12`（开发口令 `changeit`）。`scripts/setup-https.ps1` 可按当前 LAN IP 重新签发并同步公开 CA 到 `static/snowrush-local-ca.crt`。CA 私钥 `backend/certs/local-ca.key` 已 gitignore；当前 Windows 用户根证书库已安装该 CA。
- 手机需安装并信任 `snowrush-local-ca.crt`（iOS 还需启用完全信任），然后用系统浏览器。`GATEWAY_PUBLIC_HOST` 可指定写进二维码的 IP。
- TLS 修复审查记录：`buildSslContext` 原来 `getResourceAsStream("keystore.p12")` 是包相对路径会得到 null，`KeyStore.load(null,...)` 静默变空库，导致 WSS 握手 `SSLHandshakeException: No available authentication scheme`。现统一补 `/` 读取 classpath 资源，缺失立即报错，并直接取出 RSA 私钥与证书链传给 Netty；已用 OpenSSL TLS1.3 与 Chrome `wss://127.0.0.1:9443` 实测。

## 竞速领域

- 赛制常量集中在 `com.snowrush.game.GameService.MODES`：`sprint`（1 圈新秀）、`circuit`（3 圈新秀）、`grandprix`（3 圈专业）。
- 完赛成绩字段：`mode,totalMs,bestLapMs,topSpeedKph,boostCount,collisions`；`laps` 由服务端按赛制写入，不采用客户端上报。
- 校验：赛制白名单；`totalMs` 5000..3600000；`bestLapMs` 2000..totalMs；`bestLapMs * laps <= totalMs`；`topSpeedKph` 1..2000；`boostCount` 0..10000；`collisions` 0..100000。未完赛(DNF)/旧滑雪成绩/圈速矛盾会被拒绝，不产生记录。
- 排名：`race_record` 每用户每赛制取最佳一行，`ORDER BY total_ms ASC, best_lap_ms ASC, id ASC`（MySQL 8 与 H2 均支持窗口函数）。
- 积分由服务端计算：`基础分 + 相对标准用时的每秒钟奖励（有封顶）- 碰撞扣分`，最低 0，累加到 `user.points`。新秀 sprint/circuit/grandprix 基础分为 150/350/500；具体标准时间与碰撞系数见 `GameService`。
- 新表 `race_record` 与旧 `game_record` 隔离：保留旧库文件，不删除旧数据，但旧表不再读写。

## 网关

- 玩家连接需 JWT 且配对码属于本人；手柄无需 token。双方就绪仅通知一次 `paired`。
- 手柄只能发送 `input/event/ping`；玩家只能发送 `ping/score/race_state`。手柄不能提交成绩或伪造下行遥测。
- `input` 网关白名单归一化：`steer,airbrake∈[-1,1]`、`throttle,brake,drift∈[0,1]`，四舍五入 4 位并钳制；`seq` 非负整数；不透传 `tuck/jump/pause` 等旧字段。`race_state` 仅玩家可发，网关按白名单重建 `phase/lap/maxLaps/speed/shield/driftActive/driftCharge/impact/impactId/intensity` 后转发给配对 controller；无手柄时静默丢弃。
- `event` 只转发 `toggle-pause`、`restart`（`pause` 作为旧兼容别名仍映射为暂停切换）。
- `score` 经 `GameService` 校验入库，应答 `score_ack` 含 `recordId/best/bestTotalMs/bestLapMs/rank/pointsAwarded`；错误返回 `{type:"error",message}`。

完整 REST/WS 契约见 [../docs/backend-api.md](../docs/backend-api.md)，输入格式见 [../docs/controller-protocol.md](../docs/controller-protocol.md)。

## 静态产物

后端实际托管两个目录（均由仓库跟踪，已同步为竞速版本）：

- `src/main/resources/static/game/`：`client/dist` + vendored `hexgl/`。
- `src/main/resources/static/controller/`：`controller/` 的 `index.html,config.js,manifest.webmanifest,assets,css,js`。

修改后执行 `node tools/sync-static.mjs` 同步；如后端已在运行，脚本同时更新 `target/classes/static`，刷新浏览器即可（Java 代码变更仍需重启）。

## 测试

```bash
mvn test
```

当前共 30 个 JUnit 测试：原有认证/封禁/管理端回归 + 竞速排行榜、圈数一致性、遥测越界、积分公式、网关输入钳制/事件白名单/分数应答/非法成绩拒绝、手柄/玩家断线重连重新下发 paired、二维码 LAN/ws 规则等（H2 内存库，不依赖 MySQL）。

## 目录提示

`src/main/java/com/snowrush/`：`auth` 鉴权、`game` 竞速业务、`gateway` Netty WSS、`admin` 管理端、`repository` JDBC、`domain` 实体、`web` 静态入口。`templates/admin/records.html` 与 `user-detail.html` 已显示竞速遥测列。`scripts/run-h2.sh` 用法不变。
