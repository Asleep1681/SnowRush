# Changelog

All notable changes to HexRush are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/) and the project uses Conventional Commits.

## [8.4.0] - 2026-12-24

### Added
- Standalone desktop `HexRush.exe` can now pair a phone as a real-time gyroscope controller with no Java backend, MySQL or internet connection. Click **连接手机手柄** in the single-player lobby, scan the QR with the phone's system browser on the same Wi‑Fi/hotspot, install the generated HexRush local root CA once, then open the HTTPS controller page.
- New `desktop/pair-hub.cjs` (4-digit codes 5000–9999, 10-minute sliding TTL, token/user checks, paired notification, input/event/race_state whitelist clamp forwarding, reconnect), `desktop/pair-certs.cjs` (pure-JS node-forge CA + IP-SAN server certificate in `userData/pairing/certs`, reuse and CA-preserving re-sign on IP change), and `desktop/pairing.cjs` (LAN HTTPS+WSS on 17862, HTTP certificate bootstrap on 17863, only `/controller*` and `/ws?role=controller` exposed; private Wi‑Fi/Ethernet IPv4 selection that skips proxy/VPN adapters).
- Desktop `POST /api/pair` now returns a real pairing code and bootstrap URL; the PC player WebSocket is served on the existing loopback game server (`/ws?role=player`) and the standalone client derives its `wsBase` from the same origin. Offline APIs and the game page remain loopback-only.

### Changed
- `desktop/scripts/sync-game.mjs` copies the zero-build `controller/` runtime pages into the packaged app; `desktop/main.cjs` starts the pairing service independently of the game so a LAN/port/certificate failure never blocks single-player, and reports the reason via `/api/pair`.
- Standalone pairing UI explains the one-time root-certificate install; `controller/setup.html` wording now covers both desktop single-player and backend arena flows.
- Tests: desktop suite grows to 21 tests (pair hub protocol/clamping/reconnect/expiry, real TLS + WSS end-to-end using the downloaded CA without skipping verification, interface scoring, CA/certificate rotation); client adds v8.4 endpoint/UI regression tests.

## [8.3.0] - 2026-12-24

### Changed
- Steeper, multi-crest elevation for all five circuits: `GRADE_MAX` 0.095 → 0.16, `ELEV_SPAN_MAX` 920, `ELEV_MIN_RANGE` 280; new per-track `elevation.terms` give `aurora` 90–732 (642 range, 3 crests), `magma` 90–610 (520, 4), `neon` 90–401 (311, 6), `cryo` 90–544 (454, 5), `solar` 90–399 (309, 7).
- Optional jumps: bulwark now spans only the kicker corridor (`BULWARK_HALF = 19.6`) instead of nearly the whole road; both side lanes keep `bypass = halfWidth - halfSpan` (24.3–27.3) fully drivable (`BYPASS_MIN = 24`, `barriers[].optional = true`). Jumping clears the gate; driving around is equally valid.
- Clarity: engine renders at `renderPixelRatio = max(2.0, min(2.5, dpr))` when quality >= 2; ship material now uses per-pixel lighting (`perPixel: true`, `normalScale 1.25`, `shininess 58`, `ambient 0x5a5a5a`) in `Cityscape.js`.
- Regenerated all height/collision maps, `track-packs.js`, manifests, `tracks-index.json`, `arena-tracks.json`, overview preview; updated `TRACKS` copy, docs (v8.3 section) and README.
- Tests updated: barrier `optional/halfSpan/bypass` geometry + both side lanes open at the bulwark and beside the ramp; elevation range/grade/crest-count assertions per new profiles; clarity test checks new supersampling formula and per-pixel ship material.

## [8.3.0] - 2026-12-24

### Changed
- Steeper, multi-crest elevation for all five circuits: `GRADE_MAX` 0.095 → 0.16, `ELEV_SPAN_MAX` 920, `ELEV_MIN_RANGE` 280; new per-track `elevation.terms` give `aurora` 90–732 (642 range, 3 crests), `magma` 90–610 (520, 4), `neon` 90–401 (311, 6), `cryo` 90–544 (454, 5), `solar` 90–399 (309, 7).
- Optional jumps: bulwark now spans only the kicker corridor (`BULWARK_HALF = 19.6`) instead of nearly the whole road; both side lanes keep `bypass = halfWidth - halfSpan` (24.3–27.3) fully drivable (`BYPASS_MIN = 24`, `barriers[].optional = true`). Jumping clears the gate; driving around is equally valid.
- Clarity: engine renders at `renderPixelRatio = max(2.0, min(2.5, dpr))` when quality >= 2; ship material now uses per-pixel lighting (`perPixel: true`, `normalScale 1.25`, `shininess 58`, `ambient 0x5a5a5a`) in `Cityscape.js`.
- Regenerated all height/collision maps, `track-packs.js`, manifests, `tracks-index.json`, `arena-tracks.json`, overview preview; updated `TRACKS` copy, docs (v8.3 section) and README.
- Tests updated: barrier `optional/halfSpan/bypass` geometry + both side lanes open at the bulwark and beside the ramp; elevation range/grade/crest-count assertions per new profiles; clarity test checks new supersampling formula and per-pixel ship material.

## [8.2.1] - 2026-12-24

### Changed
- Road and shoulder procedural textures rasterised at 2x resolution (`roadTexture` 1024x2048, `shoulderTexture` 256x1024) in `hexrush-trackpack.js`; texture anisotropy raised to 16 (and engine cap to 16 at quality >= 2) so the deck stays crisp in large/hi-dpi windows where the road fills the view.
- Rebuilt client bundle and resynced static assets under `backend/src/main/resources/static/game`.

## [8.2.0] - 2026-12-24

### Added
- 3D elevated viaduct elevation for all five circuits (`tools/build-tracks.py` `make_elevation`, `road_elevation_field`, `scipy.spatial.cKDTree`):
  - Each circuit carries its own periodic elevation profile (`elevation.terms`: tanh-shaped sine harmonics; terraced plateaus + ramps), auto-scaled so the steepest ramp is `GRADE_MAX = 0.095` (9.5%) and lifted to `ELEV_FLOOR = 90`.
  - Achieved deck heights: `aurora` 90–487 (397 range), `magma` 90–369 (279), `neon` 90–397 (307), `cryo` 90–415 (325), `solar` 90–378 (288); station-grade ≤ 0.097.
  - `height.png` now stores the absolute elevated deck height on every road/shoulder pixel (ramp wedges add `rise` on top of `footDeck/lipDeck`); jump descriptors (`footDeck`, `lipDeck`, `targetDeck`, `launchDeckY`), gates, spawn (`deck + 5`) and arrows follow the same profile.
  - Pack/manifest outputs: `routeY` (N+1 deck heights), `elevation {min,max,range,maxGrade,terms}`, `tracks-index.json` / `arena-tracks.json` elevation summary; preview PNG draws a per-track elevation sparkline.
- Runtime assembly in `hexrush-trackpack.js`: `DATA.route[i][2]` carries `routeY`; road/shoulder/skirt/edge-rail meshes follow deck height; `buildPiers()` adds concrete-style bents (cap beam + two legs + tall-pier glow collars) every 8 stations; `terrainHeight()` carves a canyon/embankment (`deck - 22 - 0.85·d`, floor 5) inside `halfWidth + 205`; denser ground mesh (`160×160`).
- Higher themed terrain ridges (amounts 150–210) and taller skyline towers (170–730) so the viaducts read against the landscape.
- Tests: `v8.2 立体盘旋高架…` verifies `routeY`/manifest consistency, per-station grade, distinct ranges/crest counts, baked height map vs profile, spawn and ramp heights; runtime/generator marker assertions extended.

### Changed
- Regenerated all five `height.png` maps, `data/track-packs.js`, `tracks-index.json`, `arena-tracks.json`, manifests, `tracks-v8-overview.png`.
- Updated single-player `TRACKS` subtitles/taglines, `docs/v8-five-circuits.md` (v8.2 section, elevation columns) and README v8 summary.

## [8.1.0] - 2026-12-24

### Added
- Spiral route upgrade for all five circuits:
  - `aurora` becomes a true double spiral vortex (`spiral_double_dense`: outward arm, outer hairpin, half-pitch interleaved inward arm, inner hairpin).
  - `magma`, `neon`, `cryo`, `solar` receive a vortex shear (`swirl_dense`, `phi += k * r / 1000`) on 7-blade star, city grid, 5-petal rose and 8-arm cog layouts; pairwise route `mean nearest` stays 210–587 with same-corridor ≤ 26.1%.
- Themed off-circuit 3D scenery in `hexrush-trackpack.js`: ~58 facade-textured skyline towers with roof beacons, 32 floating glow orbs, and per-theme landmarks — aurora ice spires + high aurora ribbons, magma volcano cones with crater rings/plumes + basalt pillars + embers, neon holo billboards + floating neon rings, cryo crystal clusters + translucent monoliths + floating gems, solar giant orbital rings + tracking solar collector towers + satellites. All placed clear of the driving corridor and animated in `updateWorld`.
- Tests cover scenery builders, swirl generators and straight-arrow top-up.

### Fixed
- Ramp height-map raster now pads one map pixel (2.5 world units) past lip/foot so rounded sample pixels are always inside the raised wedge.
- Circuits with only a few straight stretches top up straight direction arrows from their calmest stations to guarantee ≥ 8.

### Changed
- Regenerated `data/track-packs.js`, `tracks-index.json`, `arena-tracks.json`, `design/exports/*`, `tracks-v8-overview.png`, texture maps and single-player `TRACKS` metadata (lap lengths 20.8–27.5 km, estimates 80.9–99.5 s).
- Updated `docs/v8-five-circuits.md` with spiral specs and scenery inventory.

## [8.0.0] - 2026-12-24

### Added
- Five offline-baked 3D future circuits (`aurora`, `magma`, `neon`, `cryo`, `solar`) generated by `tools/build-tracks.py`:
  - 21–27 km closed layouts, estimated lap 91.5–104.4 s, minimum radius ≥ 123, minimum self-clearance ≥ 176.
  - Four pre-baked flyable kicker ramps + four energy bulwarks per circuit (collision `R=160`, bypass lanes beside them).
  - 24–39 ground direction arrows per circuit (4 `JUMP`, ≥ 2 left + ≥ 2 right turn arrows, straight chevrons).
  - Per-circuit theme: surface pattern, sky backdrop, palette, lights, ship Aero Kit and trail colours.
- `client/public/hexgl/hexrush-trackpack.js` runtime adapter (`?track=<id>`): maps pack data to legacy globals, publishes `HEXRUSH_PHYSICS_URLS`, builds 3D sky dome, themed terrain, road/shoulders/skirts, arrows, barriers and animations.
- Pre-baked jump path in `hexrush-jumps.js` (`preparePrebaked`) so ramp physics comes straight from the baked height/collision PNGs.
- Five-circuit picker in the arena home page (`arena-tracks.json` metadata, themed minimap with arrows/jumps/barriers) and in the single-player lobby; `trackId` carried through REST create-room, room view, `race_started`, engine iframe URL and bridge telemetry.
- Backend room `trackId` (default `aurora`, whitelist validation, legacy 3-arg `createRoom` kept).
- Tests: `client/tests/track-packs.test.mjs` (pack data, PNG physics decode + SHA-256, runtime wiring) and `ArenaServiceTest.v8TrackSelectionIsStoredAndBroadcastWithTheRoom`.
- Docs: `docs/v8-five-circuits.md`, README v8 summary, `design/previews/tracks-v8-overview.png`.

### Changed
- `Cityscape.js` loads pack physics maps via `packPhysics()` and hides legacy Cityscape meshes when a pack is active.
- `hexrush-arena.js` skips legacy Aurora curtains/planet/stars/arch/runway and terrain elevation edit when a pack is active; theme-driven lighting and ship colours.
- `hexrush-sectors.js` gantry titles follow the active circuit name.
- `race-bridge.js` reports `trackId` / `trackName` in `ready`, `started`, telemetry and debug snapshot; validates boot `trackId`.
- Single-player client loads `race.html?v=8&track=<id>` and exposes track selection in the lobby.

### Removed
- Temporary route-tuning scripts and prototype preview artefacts.
