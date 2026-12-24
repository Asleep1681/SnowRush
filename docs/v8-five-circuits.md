# v8 FIVE FUTURE CIRCUITS · 五条 3D 未来赛道包

> 版本 `8.0`。所有赛道由 `tools/build-tracks.py` 离线生成，运行时不改物理图；游戏入口 `race.html?track=<id>` 选择赛道包。

## 1. 需求对照

| 用户要求 | v8 实现 |
|---|---|
| 生成 5 条赛道，每条路线不同 | `aurora` / `magma` / `neon` / `cryo` / `solar` 五种拓扑：蛇形折返、九刃星环、直角街区蛇形、七瓣花环、八臂齿环。两两路线 `mean nearest 206–545`，同走廊 `<23%`。 |
| 符合游戏、3D、更复杂、更长、单圈约 1 分 30 秒 | 21.1–27.2 km 闭合 3D 环道，最小曲率半径 ≥ 123、最小自间距 ≥ 176；按曲率限速 + 加减速传播估算单圈 **91.5–104.4 s**。路面、路肩、裙边、天空穹顶、地形、门架、跳台、路障全部为 3D 网格。 |
| 可飞跃障碍物 | 每条 4 座预烘焙跳台（楔形高度 + 可行驶碰撞）+ 4 道横跨路面的能量闸（碰撞 `R=160` 实体墙）；`ShipControls.jumpSystem` 读取预烘焙坡道参数：起跳速度 ≥ 5.17、飞行 108–120 帧、沿贝塞尔落点弧线落回对面路面。 |
| 方向箭头 | 每条 24–39 个贴地箭头：4 个 `JUMP` 箭头位于跳台前，左/右弯各有 ≥ 2 个弧形转向箭头，直道多 chevron 箭尖指向前进方向。2D 全局地图同步绘制箭头、飞跃点与能量闸。 |
| 未来风且每条有差别 | 五套独立 `theme`：路面纹样（hex / lava / circuit / crystal / solar）、天空背景（极光 / 熔岩地平线 / 条带落日霓虹城市 / 冰晶月夜 / 金曜恒星轨道）、配色、光效、飞船 Aero Kit 与拖尾颜色。 |

## 2. 赛道规格（`design/exports/track-*.json`）

| id | 名称 | 拓扑 | 长度 | 单圈估算 | 最小半径 | 最小间距 | 跳台/路障/箭头 |
|---|---|---|---:|---:|---:|---:|---|
| aurora | AURORA VEIL 极光回旋 | 六折蛇形 + 外返程 | 27 186 | 91.5 s | 176.3 | 340.2 | 4 / 4 / 38 |
| magma | MAGMA RIFT 熔核裂谷 | 九刃星环 | 22 073 | 99.8 s | 123.1 | 596.2 | 4 / 4 / 35 |
| neon | NEON DISTRICT 霓虹街区 | 八直道正交街区蛇形 | 26 774 | 104.4 s | 127.1 | 176.8 | 4 / 4 / 39 |
| cryo | CRYO CRESCENT 霜晶新月 | 七瓣星花 | 24 465 | 94.9 s | 124.2 | 572.6 | 4 / 4 / 34 |
| solar | SOLAR PORT 金曜星港 | 八臂齿环 + 发卡臂 | 21 142 | 100.2 s | 127.8 | 300.5 | 4 / 4 / 35 |

生成流程：参数化稠密折线 → `resample_closed(30)` → 最多 5 轮 `curvature_relief(rmin=124)` → `align_launch`（最直段切线朝 +Z）→ 自交间距校验 → 高斯地形 → `build_jumps`（曲率窗口 + 落点对齐评分，避免急弯落点）→ 箭头 → START / 3 CP / FINISH 门 → 主题与 PNG 烘焙。

## 3. 物理图约定

- 尺寸 2048×2048，世界 6000，`RATIO = 2048/6000`。
- `collision.png`：`R=255` 可行驶、`R=160` 实体路障/非致命墙、`R=0` 虚空。
- `height.png`：24-bit 小端高度 `v = r + g*255 + b*65025`；`v/10 - 1` 为甲板高度，`v >= 16777` 无效；船体物理高度 `v/10 + 4`。
- 跳台：`surface = footDeck + (lipDeck - footDeck) * u + rise * u + 0.18`；路障覆盖 `|u| <= thickness + 0.3` 且 `|v| <= halfSpan + 0.15`，两侧留绕行车道（不冲坡只能减速绕行）。
- 每条赛道输出：`client/public/hexgl/textures/tracks/<id>/{collision,height}.png`，清单记录 SHA-256 与像素统计。

## 4. 运行时接线

| 文件 | 作用 |
|---|---|
| `data/track-packs.js` | `window.HEXRUSH_TRACK_PACKS`：五条赛道完整数据（route、门、跳台、路障、箭头、主题、物理图 URL）。 |
| `hexrush-trackpack.js` | 读取 `?track=`；把 pack 映射为旧全局 `HEXRUSH_CIRCUIT` / `HEXRUSH_CIRCUIT_V7` / `HEXRUSH_JUMPS`；发布 `HEXRUSH_TRACK_ID`、`HEXRUSH_ACTIVE_TRACK`、`HEXRUSH_PHYSICS_URLS`；3D 构建天空穹顶、主题地形、路面/路肩/裙边、箭头（`rotation.y = atan2(-tx,-tz)`）、能量闸与拨动动画。 |
| `Cityscape.js` | `applyTrackPack()` 覆盖出生点/赛道名/检查点；`packPhysics()` 让碰撞/高度分析器加载 pack 的 PNG，缺省回退旧 aurora 图；隐藏旧 Cityscape 网格与装饰。 |
| `hexrush-jumps.js` | `prebaked` 分支：`preparePrebaked()` 直接把 pack 跳台适配为 `shipControls.jumpSystem`，不在运行时改图。 |
| `hexrush-arena.js` | 检测活跃 pack 后跳过旧极光幕/行星/星野/旧 Citadel 门/runway/旧地形抬升；按主题调整灯光、Aero Kit 与拖尾颜色；调用 `hexrushTrackPack.buildWorld/updateWorld`。 |
| `hexrush-sectors.js` | 门架标题使用当前赛道名。 |
| `race-bridge.js` | `ready` / `started` / `telemetry` / `snapshot` 带 `trackId` 与 `trackName`；校验 boot 的 `trackId` 与已加载包一致。 |
| `arena/js/engine-host.js` `app.js` `map.js` `net.js` | 首页五赛道卡片选择、蓝图/小地图按主题着色并绘制箭头/飞跃点/能量闸；创建房间提交 `trackId`；候场按房间 `trackId` 预热对应 iframe（`race.html?v=7&arena=1&track=<id>&q=<q>`）；加入/重赛自动跟随房间赛道。 |
| `client/src/*` | 单人端大厅五赛道选择（`localStorage.hexrush.track` 或 `?track=`），iframe 加载 `race.html?v=8&track=<id>`。 |
| `ArenaService` / `ArenaController` | 房间冻结 `trackId`（默认 `aurora`，白名单五选一，未知值 400），房间视图与 `race_started` 广播 `trackId`；旧三参 `createRoom` 委托默认值。 |

## 5. 使用

- 单人：`/game/index.html` 大厅点击赛道卡片，或直接访问 `/game/hexgl/race.html?track=magma`。
- 联机：房主在首页选择赛道后创建房间；其他电脑加入后自动加载同一赛道包。
- 重新生成全部赛道：`python tools/build-tracks.py`（需要 Python + numpy + Pillow）。

## 6. 测试

- `client/tests/track-packs.test.mjs`：五条数据完整性/圈速/箭头/主题差异；PNG 解码校验出生点、检查点、落点可行驶、路障为 `R=160`、跳台抬升、清单 SHA-256；`race.html` 脚本顺序与各端接线文本断言。
- `backend`：`ArenaServiceTest.v8TrackSelectionIsStoredAndBroadcastWithTheRoom`。
- 运行：`cd client && npm test`；`cd backend && mvn test`。
