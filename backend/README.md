# HexRush 后端（Spring Boot + Netty）

竞速成绩平台：账号/JWT、竞速排行榜、车队积分、配对码、Netty WebSocket 网关、管理端，以及 PC/手机静态产物托管。原滑雪业务已替换为 HexGL 竞速遥测；Java 包名与 Maven artifact 保持 `snowrush` 以兼容原课程结构。

## 启动

```bash
# 无 MySQL：H2 文件库 backend/data/snowrush，HTTP 8080 + 明文 ws://host:9443
bash scripts/run-h2.sh --dev

# 无 MySQL + HTTPS：https://host:8443 + wss://host:9443
bash scripts/run-h2.sh

# MySQL 8（先按 .env.example 配置环境变量与证书）
mvn spring-boot:run
```

Windows PowerShell 等价命令：`mvn spring-boot:run "-Dspring-boot.run.profiles=h2,dev"`。

入口：

- PC 竞速页：`http://<host>:8080/`（HTTPS 模式为 `https://<host>:8443/`）
- 手机手柄：不要手动拼 `localhost`。调用 `/api/pair` 获取自动生成的 LAN URL；`StaticPageController` 重定向到 `controller/index.html` 时保留查询串，扫码不会丢码。
- 管理端：`/admin/login`，演示账号 `admin / admin123`（请在生产中改密）。

### HTTPS 与微信 LAN 入口

- 默认 HTTPS profile（`h2` 或生产 MySQL）监听 `8443 (https)` 与 `8081 (http)`；Netty 同时监听 `9443 (wss)` 与 `9444 (ws)`。`8081` 由 `LanControllerIngressConfig` 的过滤器限制只能访问 `/controller/**`，其它 API/管理端返回 404；`9444` 仅提供普通 WS 给手机页面，和 WSS 共用同一配对/鉴权网关。
- 可用环境变量 `LAN_HTTP_PORT`、`LAN_WS_PORT` 改端口或设 0 关闭，用 `GATEWAY_PUBLIC_HOST` 指定多网卡下要写进二维码的 PC LAN IPv4。关闭后手机需信任自签证书。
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
- 手柄只能发送 `input/event/ping`；玩家只能发送 `ping/score`。手柄不能提交成绩。
- `input` 网关白名单归一化：`steer,airbrake∈[-1,1]`、`throttle,brake∈[0,1]`，四舍五入 4 位并钳制；`seq` 非负整数；不透传 `tuck/jump/pause` 等旧字段。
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
