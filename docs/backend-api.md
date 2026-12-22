# HexRush 后端 API 与竞速数据契约

所有 `/api/**` JSON 接口由 Spring Boot 提供；默认生产 8443 HTTPS，`h2,dev` 开发 8080 HTTP。除注册/登录/排行榜外需 `Authorization: Bearer <JWT>`。错误响应由 `GlobalExceptionHandler` 返回非 2xx 与可读 `message`。

## 鉴权（原有接口保持不变）

| 方法 | 路径 | 请求 | 响应要点 |
|---|---|---|---|
| POST | `/api/auth/register` | `{username,password,nickname?}` | `{token,user:{id,username,nickname,points}}` |
| POST | `/api/auth/login` | `{username,password}` | 同上 |
| GET | `/api/me` | Bearer | 当前用户资料与车队积分 |

## 配对

`POST /api/pair`（Bearer）→ `{code:"1234", controllerUrl:"http://<PC-LAN-IP>:8081/controller?code=1234&ws=ws%3A%2F%2F<PC-LAN-IP>%3A9444%2Fws", expiresAt:<epochMs>}`。码 4 位数字、10 分钟有效；`controllerUrl` 重定向保留 `code/ws` 查询串。

URL 生成规则（`PairService.controllerUrl`）：

- 主机优先 `snowrush.gateway.public-host` / `GATEWAY_PUBLIC_HOST`；否则如果 PC 请求 Host 本身就是私网 IPv4 则沿用；否则自动枚举局域网 IPv4（排除 loopback/link-local/点对点 VPN，优先 Wi-Fi、以太网及 192.168/10/172.16 私网，虚拟网卡降权）。**绝不把 localhost/127.0.0.1 写进给手机的 URL**（除非实在没有其他地址，此时前端显示警告）。
- 开发 HTTP 主站：页面 `http://<LAN>:<请求端口，默认8080>`，`ws=ws://<LAN>:<gateway.port，默认9443>/ws`。
- HTTPS 主站：当 `snowrush.pair.lan-http-port>0` 且 `lan-ws-port>0`（默认 8081/9444）时使用两个 LAN 明文入口，避免微信内置浏览器拦截自签证书。`LanControllerIngressConfig` 给 Tomcat 增加 HTTP connector，并用 filter 限定该端口只能访问 `/controller`、`/controller/**`；`GatewayServer` 额外绑定共享 PairService 的明文 Netty WS，PC 仍用 HTTPS/WSS 主入口。
- 关闭 LAN 入口（两端口=0）后 HTTPS 主站退回 `https://<host>:8443/...&ws=wss://<host>:9443/ws`，手机必须信任证书。
- 环境变量：`LAN_HTTP_PORT`、`LAN_WS_PORT`、`GATEWAY_PUBLIC_HOST`。

## 竞速成绩

只存已完赛记录。`race_record` 表：

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | BIGINT PK auto | 记录 ID |
| `user_id` | BIGINT FK user | 车手 |
| `mode` | VARCHAR(16) | `sprint` / `circuit` / `grandprix` |
| `total_ms` | BIGINT | 完赛总用时（毫秒，GO 起至冲线） |
| `best_lap_ms` | BIGINT | 最快单圈（毫秒） |
| `laps` | INT | 服务端按赛制写入：1/3/3 |
| `top_speed_kph` | INT | HexGL HUD 极速（游戏内速度单位，100 = HUD 1） |
| `boost_count` | INT | 进入氮气带/加速触发次数 |
| `collisions` | INT | 碰撞事件计数（从非碰撞到碰撞的上升沿） |
| `created_at` | DATETIME | 入库时间 |

旧 `game_record`（score/time_ms/distance_m/coins）不再读写。H2 文件库首次运行会 `CREATE TABLE IF NOT EXISTS race_record`，不会修改或删除旧表。

### 校验与积分（`GameService`）

`submitScore(user, mode, totalMs, bestLapMs, topSpeedKph, boostCount, collisions)`：

- `mode` 必须属于 `MODES`；否则 400「非法竞速赛制」。
- `totalMs ∈ [5000, 3600000]`，仅完赛；`bestLapMs ∈ [2000, totalMs]`；`bestLapMs * laps <= totalMs`；`topSpeedKph ∈ [1,2000]`；`boostCount ∈ [0,10000]`；`collisions ∈ [0,100000]`。
- `score` 字段不再接受；旧 `time/endless/slalom` 模式与缺字段请求被拒绝，不写记录不扣/加分。
- `pointsAwarded = clamp(basePoints + floor((parMs-totalMs)/1000)*pointsPerSecond, basePoints/2, basePoints+500) - min(200,collisions*collisionPenalty)`，最低 0。

| mode | laps | parMs | basePoints | pointsPerSecond | collisionPenalty |
|---|---:|---:|---:|---:|---:|
| sprint | 1 | 80000 | 150 | 2 | 5 |
| circuit | 3 | 240000 | 350 | 1 | 5 |
| grandprix | 3 | 240000 | 500 | 1 | 8 |

积分经 `UserRepository.addPoints` 累加到 `user.points`，同一局重传可能重复计分（演示限制）。

### REST 查询

**`GET /api/leaderboard?mode=circuit&limit=20`**（公开）：每个用户只返回个人最佳一行，总用时升序、同成绩最快圈优先、再按 id；`mode` 缺省 `circuit`，`limit` 夹在 1..100。示例行：

```json
{
  "id": 12, "userId": 7, "username": "racer_01", "nickname": "车手一号",
  "mode": "circuit", "totalMs": 195000, "bestLapMs": 63000, "laps": 3,
  "topSpeedKph": 946, "boostCount": 4, "collisions": 2, "createdAt": "2026-12-22T09:03:16"
}
```

**`GET /api/best?mode=circuit`**（Bearer）：有记录返回 `{mode,best:<个人最佳 totalMs>,bestLapMs,laps}`；没有记录返回 `{mode,best:null,bestLapMs:null,laps:<赛制圈数>}`。

**`GET /api/me/records?mode=&limit=20`**（Bearer）：当前用户最近提交的 `RaceRecord` 数组（不分页；按 id 倒序，`limit` 夹 1..100）。

## WebSocket 竞速成绩

玩家连接 `ws(s)://host:9443/ws?role=player&token=<JWT>&code=<码>`。仅玩家可发 `score`：

```json
{
  "type": "score", "mode": "circuit", "laps": 3,
  "totalMs": 195000, "bestLapMs": 63000, "topSpeedKph": 946,
  "boostCount": 4, "collisions": 2
}
```

`laps` 即使客户端提供也不采用；Gateway 解析为 `mode,totalMs,bestLapMs,topSpeedKph,boostCount,collisions` 调 `GameService`。成功 ack：

```json
{
  "type": "score_ack", "recordId": 12, "best": 195000, "bestTotalMs": 195000,
  "bestLapMs": 63000, "rank": 1, "pointsAwarded": 365
}
```

`best` 保留为总用时别名，`bestTotalMs` 为显式字段；`rank` 为该赛制当前个人最佳榜名次（1 起）。任何 ApiException/解析错误返回 `{type:"error",message:"..."}`，客户端可在结算页重传。

## 管理端

`/admin/records` 支持 `mode` 与 `userId` 筛选，模板展示 new fields。`/admin/users/{id}` 最近对局显示赛制、总用时、最快圈、圈数、极速、氮气带、碰撞、时间。管理端登录/积分调整/封禁/公告逻辑保留不变。
