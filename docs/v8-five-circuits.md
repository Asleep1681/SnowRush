# v8 FIVE FUTURE CIRCUITS · 五条 3D 未来赛道包

> 版本 `8.3`（赛道数据 schema 仍为 `version: 8`）。所有赛道由 `tools/build-tracks.py` 离线生成，运行时不改物理图；游戏入口 `race.html?track=<id>` 选择赛道包。v8.1 为五条赛道加入螺旋/旋涡造型与主题化场外 3D 景观；v8.2 把五条赛道升级为**真正立体盘旋的高架赛道**；v8.3 进一步加深立体感（落差 309–642 世界单位、最大坡度 16%、每圈 3–7 个峰顶），并把 4 处飞跃改为**可选**：能量闸只封住跳台走廊，两侧各留 ≥24 宽车道，不飞跃也能直接绕过。

## 1. 需求对照

| 用户要求 | v8 实现 |
|---|---|
| 生成 5 条赛道，每条路线不同 | `aurora` 双螺旋涡旋 / `magma` 七刃旋涡星环 / `neon` 旋涡扭转街区 / `cryo` 五瓣旋涡晶花 / `solar` 旋涡扭转八臂齿环。两两路线 `mean nearest 210–587`，同走廊 `≤26.1%`。 |
| 符合游戏、3D、更复杂、更长、单圈约 1 分 30 秒 | 20.8–27.5 km 闭合 3D 环道，最小曲率半径 ≥ 121.8、最小自间距 ≥ 153.6；按曲率限速 + 加减速传播估算单圈 **80.9–99.5 s**。v8.2 起每条赛道有独立高程剖面：路面爬升到 370–487 高空再俯冲回 90 谷底（类似原版 Cityscape 的大落差），高架桥墩、裙边、地形峡谷、门架、跳台、路障与场外景观全部随高程落位。 |
| 可飞跃障碍物 | 每条 4 座预烘焙跳台（楔形高度 + 可行驶碰撞）+ 4 道横跨路面的能量闸（碰撞 `R=160` 实体墙）；`ShipControls.jumpSystem` 读取预烘焙坡道参数：起跳速度 ≥ 5.17、飞行 108–120 帧、沿贝塞尔落点弧线落回对面路面。 |
| 方向箭头 | 每条 34–39 个贴地箭头：4 个 `JUMP` 箭头位于跳台前，左/右弯各有 ≥ 2 个弧形转向箭头，直道至少 8 个 chevron 箭尖指向前进方向。2D 全局地图同步绘制箭头、飞跃点与能量闸。 |
| 未来风且每条有差别 | 五套独立 `theme`：路面纹样（hex / lava / circuit / crystal / solar）、天空背景（极光 / 熔岩地平线 / 条带落日霓虹城市 / 冰晶月夜 / 金曜恒星轨道）、配色、光效、飞船 Aero Kit 与拖尾颜色；场外景观按主题分别生成极光冰晶/熔岩火山/霓虹全息/霜晶冰晶/金曜星港。 |

## 2. 赛道规格（`design/exports/track-*.json`）

| id | 名称 | 拓扑 | 长度 | 单圈估算 | 最小半径 | 最小间距 | 跳台/路障/箭头 | 高程范围（落差） |
|---|---|---|---:|---:|---:|---:|---|---|
| aurora | AURORA VEIL 极光回旋 | 双螺旋涡旋（外旋 + 反向内旋） | 27 461 | 81.9 s | 152.0 | 318.3 | 4 / 4 / 34 | 90–732（642，3 峰） |
| magma | MAGMA RIFT 熔核裂谷 | 七刃旋涡星环（swirl +0.38） | 21 022 | 88.5 s | 123.6 | 612.6 | 4 / 4 / 36 | 90–610（520，4 峰） |
| neon | NEON DISTRICT 霓虹街区 | 旋涡扭转八直道街区（swirl -0.30） | 22 730 | 92.9 s | 121.8 | 153.6 | 4 / 4 / 39 | 90–401（311，6 峰） |
| cryo | CRYO CRESCENT 霜晶新月 | 五瓣旋涡晶花（swirl -0.30） | 22 546 | 80.9 s | 124.5 | 724.2 | 4 / 4 / 35 | 90–544（454，5 峰） |
| solar | SOLAR PORT 金曜星港 | 旋涡扭转八臂齿环（swirl -0.28） | 20 837 | 99.5 s | 123.5 | 272.4 | 4 / 4 / 38 | 90–399（309，7 峰） |

生成流程：参数化稠密折线（`spiral_double_dense` 双螺旋 / 既有星环·街区·花环·齿环）→ 可选 `swirl_dense` 旋涡剪切（`phi += k * r / 1000`）→ `resample_closed(30)` → 最多 5 轮 `curvature_relief(rmin=124)` → `align_launch`（最直段切线朝 +Z）→ 自交间距校验 → `make_elevation` 周期高程剖面（缩放至最大坡度 16%）→ `make_height`（高密度中心线 KD-Tree 高程场写入 `height.png`）→ 高斯丘陵地形 → `build_jumps`（曲率窗口 + 落点对齐评分，避免急弯落点）→ 箭头（不足 8 个直行箭头自动补足）→ START / 3 CP / FINISH 门 → 主题与 PNG 烘焙。

## 3. 物理图约定

- 尺寸 2048×2048，世界 6000，`RATIO = 2048/6000`。
- `collision.png`：`R=255` 可行驶、`R=160` 实体路障/非致命墙、`R=0` 虚空。
- `height.png`：24-bit 小端高度 `v = r + g*255 + b*65025`；`v/10 - 1` 为甲板高度，`v >= 16777` 无效；船体物理高度 `v/10 + 4`。v8.2 起路面与路肩像素写入高程剖面的绝对甲板高度（90–732），跳台在剖面之上叠加 `rise=12`；虚空像素仍为无效值。
- 跳台：`surface = footDeck + (lipDeck - footDeck) * u + rise * u + 0.18`；路障覆盖 `|u| <= thickness + 0.3` 且 `|v| <= halfSpan + 0.15`，两侧留绕行车道（不冲坡只能减速绕行）。
- 每条赛道输出：`client/public/hexgl/textures/tracks/<id>/{collision,height}.png`，清单记录 SHA-256 与像素统计。

## 4. 运行时接线

| 文件 | 作用 |
|---|---|
| `data/track-packs.js` | `window.HEXRUSH_TRACK_PACKS`：五条赛道完整数据（route、门、跳台、路障、箭头、主题、物理图 URL）。 |
| `hexrush-trackpack.js` | 读取 `?track=`；把 pack 映射为旧全局 `HEXRUSH_CIRCUIT` / `HEXRUSH_CIRCUIT_V7` / `HEXRUSH_JUMPS`；发布 `HEXRUSH_TRACK_ID`、`HEXRUSH_ACTIVE_TRACK`、`HEXRUSH_PHYSICS_URLS`；3D 构建天空穹顶、主题地形（`terrainHeight` 按高架高程开挖峡谷/路堤）、**随 `routeY` 起伏的路面/路肩/裙边与高架桥墩（`buildPiers`，含盖梁/双柱/高墩光环）**、箭头（`rotation.y = atan2(-tx,-tz)`，高度读 `height.png`）、能量闸、**场外景观（摩天楼群/主题地标/浮空环/光球，均避让赛道走廊 ≥ halfWidth+140）**与拨动动画。 |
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

- `client/tests/track-packs.test.mjs`：五条数据完整性/圈速/箭头/主题差异；PNG 解码校验出生点、检查点、落点可行驶、路障为 `R=160`、跳台抬升、清单 SHA-256；v8.2 高程剖面（`routeY` 与 `height.png`/跳台 `footDeck·lipDeck·targetDeck`/`spawn.y` 一致、逐站坡度 ≤ 12%、五条剖面落差与峰数不同）；`race.html` 脚本顺序与各端接线文本断言。
- `backend`：`ArenaServiceTest.v8TrackSelectionIsStoredAndBroadcastWithTheRoom`。
- 运行：`cd client && npm test`；`cd backend && mvn test`。


## 7. 螺旋升级与场外景观（v8.1）

### 赛道螺旋化
- `aurora` 改为真正的双螺旋涡旋：`spiral_double_dense(r0=1080, p=640, turns=1)` 外旋臂自中心盘旋而出，外圈发卡折返后沿半螺距交错反向内旋，内圈发卡回到起点。
- `magma/neon/cryo/solar` 在既有拓扑上施加 `swirl_dense(k)` 旋涡角剪切（`phi += k * r / 1000`）：星环拧成逆时针旋臂、正交街区弯成旋涡街巷、五瓣晶花旋卷、八臂齿环缓缓扭转；同时调整瓣数/参数保持两两 `mean nearest > 200` 与同走廊 `< 30%`。
- 跳台楔形烘焙增加 2.5 世界单位（≈1 像素）边缘余量，确保高度图圆整后的唇缘像素仍在抬升面内；箭头生成在旋涡赛道直道不足时从最平缓站点补足 8 个直行箭头。

### 场外 3D 景观（`hexrush-trackpack.js`）
- 通用：约 58 座带发光窗格立面（`facadeTexture` 两套变体）与屋顶信标的摩天楼，按 `scatterSpots` 在环道外随机落位并避让行车走廊；32 个浮空光球。
- `aurora`：22 组冰晶尖塔（六棱锥簇）+ 6 道高空极光光带（`ribbonTexture` 加色飘动）。
- `magma`：11 座熔岩火山锥 + 发光火山口环 + 熔岩烟柱、26 根玄武岩柱、34 枚漂浮余烬。
- `neon`：16 块全息广告牌（`holoTexture` 三套屏面）、多组悬浮霓虹环。
- `cryo`：24 组霜晶水晶簇、半透明冰碑、28 枚漂浮冰晶。
- `solar`：3 圈巨型倾斜轨道环、15 座太阳翼采集塔（`solarPanelTexture`）、16 颗带双翼的轨道卫星。
- 所有旋转、浮动、脉冲与闪烁在 `hexrushTrackPack.updateWorld` 中按帧推进。

## 8. 立体高架与高程剖面（v8.2）

### 高程生成（`tools/build-tracks.py`）
- 每条赛道新增 `elevation.terms`：若干 `amp * tanh(sharp * sin(2πk·s + phase)) / tanh(sharp)` 周期项之和（`sharp > 1` 产生平台 + 坡道，`sharp ≈ 1` 为平缓波浪），因此闭合圈首尾高度自动相等。
- `make_elevation()` 采样 8192 点求最大坡度，整体缩放使最高坡度恰为 `GRADE_MAX = 0.095`（12.5% 封顶于 `ELEV_SPAN_MAX = 760`），整体抬升到 `ELEV_FLOOR = 90`；逐赛道校验 `ELEV_MIN_RANGE >= 220`、实际站点间距（30 世界单位）坡度 ≤ 0.097。
- 五条剖面形态互不相同：`aurora` 单峰三层高架（90→487→90，2 个极值）；`magma` 主峰 + 4 重熔岩阶地（6 极值）；`neon` 强平台双层街区（4 极值）；`cryo` 五瓣晶脉起伏（6 极值）；`solar` 12 极值轨道层叠。
- `road_elevation_field()` 以 2 世界单位步长加密中心线并建 `cKDTree`；`height.png` 中所有 `collision > 0` 像素写入最近中心线的高程（`v/10 - 1`），跳台楔形在 `footDeck/lipDeck` 之上叠加 `rise`；虚空保持 `v = 20000`。
- 跳台、出生点、门架、路障与箭头高度全部读同一高程：`build_jumps` 用 `terrain["deck"]`（与地图同量化）填充 `footDeck/lipDeck/targetDeck/launchDeckY`；`spawn.y = deck + 5`。
- `pack.routeY`（N+1 个甲板高度）与 `pack.elevation`（min/max/range/maxGrade/terms）随 `track-packs.js` 输出；`tracks-index.json`/`arena-tracks.json` 带 `elevation {min,max,range}`；清单 `track-*.json` 记录 `elevation` 与 `terms`。

### 运行时立体化（`hexrush-trackpack.js`）
- `buildCircuitData()` 把 `routeY` 写入 `DATA.route[i][2]`；`buildDeck`/`buildSkirts`/`ribbonGeometry` 的顶点 y 取 `route[i][2] + lift`（路面、路肩、边灯、护栏随坡起伏）。
- `buildPiers()` 每 8 个站点（约 240 世界单位）建一座桥墩：盖梁贴甲板底，两条桥腿落到 `terrainHeight()` 地面；墩高 > 120 时隔墩加发光箍带。
- `ns.terrainHeight()` 保留解析丘陵并叠加高架开挖：距中心线 `halfWidth + 205` 内取 `min(丘陵, 甲板 - 22 - 0.85·d)`（下限 5），使低段路面下方形成峡谷、高段高架悬在丘陵之上；地面网格加密到 `PlaneGeometry(9800, 9800, 160, 160)`。
- 桥梁、箭头、能量闸、门架、跳台视觉与落点靶高度均来自 `height.png` 或 `routeY`，因此物理与画面完全一致（`ShipControls.heightCheck` 依据高度图自动给出爬坡/俯冲姿态）。
- 预览图 `design/previews/tracks-v8-overview.png` 每格底部新增高程剖面 sparkline 与 `elev min-max / range / grade max` 标注。

## 9. 更深立体起伏与可选飞跃（v8.3）

### 高程升级（`tools/build-tracks.py`）
- `GRADE_MAX` 9.5% → **16%**，`ELEV_SPAN_MAX` 760 → **920**，`ELEV_MIN_RANGE` 220 → **280**；仍是 `amp * tanh(sharp * sin(2πk·s + phase)) / tanh(sharp)` 周期项，尖峰平台更陡、更像过山车。
- 五条赛道高程剖面（互不相同，峰数也各不相同）：

| 赛道 | 甲板高度 | 落差 | 峰顶数 | 最大坡度 | 备注 |
|---|---|---:|---:|---:|---|
| aurora | 90–732 | 642 | 3 | 16% | 双层极光高架，单峰最高 |
| magma | 90–610 | 520 | 4 | 16% | 四起四落熔岩阶地 |
| neon | 90–401 | 311 | 6 | 16% | 高架街区逐层起伏 |
| cryo | 90–544 | 454 | 5 | 16% | 五瓣晶脉峰谷 |
| solar | 90–399 | 309 | 7 | 16% | 七层轨道层叠 |

- `height.png`、出生点、门架、路障、箭头与跳台 `footDeck/lipDeck/targetDeck` 全部读取同一剖面；高度探测容差按坡度放宽到 1.0 世界单位（≈grade×5）。

### 可选飞跃（`BULWARK_HALF = 19.6`）
- 能量闸（bulwark）只覆盖跳台走廊：`halfSpan = 19.6`（跳台半宽 17 + 2.6），两侧各留 `bypass = halfWidth - halfSpan`（24.3–27.3）的完整车道。
- 玩家可冲上跳台起飞越过闸门，也可从任一侧宽车道直接通过，不强制飞跃；`barriers[].optional = true`。
- 运行时 `buildBarriers` 按 `halfSpan` 生成墙体、端柱与两侧车道指示条，墙体变窄后侧道提示自动居中。

### 清晰度与船体（v8.3）
- 渲染：`quality >= 2` 时 `renderPixelRatio = max(2.0, min(2.5, dpr))`（PC 端 2× 超采样），船体轮廓与路面线条更锐利。
- 船体：`Cityscape.js` 中 `materials.ship` 改为逐像素光照（`perPixel: true`，`normalScale: 1.25`，`shininess: 58`，常亮 `0x5a5a5a`），法线高光更平滑。
- 路面/路肩纹理 2× 栅格化、各向异性 16（沿用 v8.2.1）。

## 9. 更深立体起伏与可选飞跃（v8.3）

### 高程升级（`tools/build-tracks.py`）
- `GRADE_MAX` 9.5% → **16%**，`ELEV_SPAN_MAX` 760 → **920**，`ELEV_MIN_RANGE` 220 → **280**；仍是 `amp * tanh(sharp * sin(2πk·s + phase)) / tanh(sharp)` 周期项，尖峰平台更陡、更像过山车。
- 五条赛道高程剖面（互不相同，峰数也各不相同）：

| 赛道 | 甲板高度 | 落差 | 峰顶数 | 最大坡度 | 备注 |
|---|---|---:|---:|---:|---|
| aurora | 90–732 | 642 | 3 | 16% | 双层极光高架，单峰最高 |
| magma | 90–610 | 520 | 4 | 16% | 四起四落熔岩阶地 |
| neon | 90–401 | 311 | 6 | 16% | 高架街区逐层起伏 |
| cryo | 90–544 | 454 | 5 | 16% | 五瓣晶脉峰谷 |
| solar | 90–399 | 309 | 7 | 16% | 七层轨道层叠 |

- `height.png`、出生点、门架、路障、箭头与跳台 `footDeck/lipDeck/targetDeck` 全部读取同一剖面；高度探测容差按坡度放宽到 1.0 世界单位（≈grade×5）。

### 可选飞跃（`BULWARK_HALF = 19.6`）
- 能量闸（bulwark）只覆盖跳台走廊：`halfSpan = 19.6`（跳台半宽 17 + 2.6），两侧各留 `bypass = halfWidth - halfSpan`（24.3–27.3）的完整车道。
- 玩家可冲上跳台起飞越过闸门，也可从任一侧宽车道直接通过，不强制飞跃；`barriers[].optional = true`。
- 运行时 `buildBarriers` 按 `halfSpan` 生成墙体、端柱与两侧车道指示条，墙体变窄后侧道提示自动居中。

### 清晰度与船体（v8.3）
- 渲染：`quality >= 2` 时 `renderPixelRatio = max(2.0, min(2.5, dpr))`（PC 端 2× 超采样），船体轮廓与路面线条更锐利。
- 船体：`Cityscape.js` 中 `materials.ship` 改为逐像素光照（`perPixel: true`，`normalScale: 1.25`，`shininess: 58`，常亮 `0x5a5a5a`），法线高光更平滑。
- 路面/路肩纹理 2× 栅格化、各向异性 16（沿用 v8.2.1）。
