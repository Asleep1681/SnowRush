/*
 * HexRush host bridge for the vendored HexGL runtime.
 * This file is original glue code: load the engine, accept PC/phone input through postMessage,
 * expose telemetry to the host HUD and emit a finish payload for the backend leaderboard.
 */
(function () {
  'use strict';

  var SOURCE = 'hexgl-frame';
  var parentWindow = window.parent;
  var engine = null;
  var ready = false;
  var booting = false;
  var ended = false;
  var telemetryTimer = null;
  var starting = false;
  var zeroInput = { steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 };
  // v8: the iframe URL (?track=aurora|magma|neon|cryo|solar) picks the pack at
  // script-load time; the bridge reports the active id back to the host.
  var activeTrack = (typeof HEXRUSH_ACTIVE_TRACK !== 'undefined' && HEXRUSH_ACTIVE_TRACK) ? HEXRUSH_ACTIVE_TRACK : null;
  var trackId = (typeof HEXRUSH_TRACK_ID !== 'undefined' && HEXRUSH_TRACK_ID) ? String(HEXRUSH_TRACK_ID) : 'aurora';
  var trackName = activeTrack && activeTrack.name ? String(activeTrack.name) : 'Cityscape';

  function post(type, data) {
    parentWindow.postMessage({ source: SOURCE, type: type, data: data || {} }, '*');
  }

  function num(v, fallback) {
    var n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function audioPause(paused) {
    try {
      var ctx = bkcore.Audio && bkcore.Audio._ctx;
      if (!ctx) return;
      if (paused && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        var p = ctx.suspend();
        if (p && p.catch) p.catch(function () {});
      } else if (!paused && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        var r = ctx.resume();
        if (r && r.catch) r.catch(function () {});
      }
    } catch (e) { /* audio is optional; gameplay never depends on it */ }
  }

  function sendTelemetry() {
    if (!ready || !engine) return;
    var g = engine.gameplay;
    var ship = engine.components.shipControls;
    var payload = { phase: 'idle' };
    if (g && ship) {
      var phase = 'countdown';
      if (!engine.active) phase = g.step === 100 ? 'finishing' : 'ready';
      else if (engine.paused) phase = 'paused';
      else if (g.step >= 100) phase = 'finishing';
      else if (g.step >= 4) phase = 'racing';
      var lapTimes = (g.lapTimes || []).map(function (v) { return Math.round(v); });
      var sectorTracker = g._hrSectors || null;
      var sectorState = sectorTracker ? sectorTracker.current() : { nextCheckpoint: 0, lapsCompleted: 0 };
      payload = {
        phase: phase,
        trackId: trackId,
        step: g.step,
        lap: g.lap,
        maxLaps: g.maxLaps,
        checkpoint: sectorState.nextCheckpoint,
        checkpointsTotal: (typeof HEXRUSH_CIRCUIT_V7 !== 'undefined' && HEXRUSH_CIRCUIT_V7) ? HEXRUSH_CIRCUIT_V7.checkpoints.length : 0,
        // Hide the countdown portion: race timing starts at GO.
        timeMs: g.step >= 4 ? Math.max(0, Math.round(g.timer.time.elapsed)) : 0,
        lapTimesMs: lapTimes,
        bestLapMs: lapTimes.length ? Math.min.apply(null, lapTimes) : 0,
        speed: ship.getRealSpeed(100),
        speedRatio: ship.getRealSpeedRatio(),
        shield: ship.getShield(100),
        shieldRatio: ship.getShieldRatio(),
        boostRatio: ship.getBoostRatio(),
        topSpeedKph: Math.round((ship.stats ? ship.stats.topSpeed : 0) * 100),
        boostCount: ship.stats ? ship.stats.boostCount : 0,
        collisions: ship.stats ? ship.stats.collisions : 0,
        drifting: typeof ship.isDrifting === 'function' ? ship.isDrifting() : false,
        driftCharge: typeof ship.getDriftChargeRatio === 'function' ? ship.getDriftChargeRatio() : 0,
        driftBoosts: ship.stats && ship.stats.driftBoosts ? ship.stats.driftBoosts : 0,
        x: ship.dummy.position.x,
        y: ship.dummy.position.y,
        z: ship.dummy.position.z,
        yaw: ship.rotation.y || 0,
        roll: ship.roll || 0,
        jumping: !!(ship.jumpSystem && ship.jumpSystem.active)
      };
    }
    post('telemetry', payload);
  }

  function onFinish(gameplay) {
    ended = true;
    var ship = engine.components.shipControls;
    var laps = (gameplay.lapTimes || []).slice().map(function (v) { return Math.max(0, Math.round(v)); });
    var stats = ship.stats || { topSpeed: 0, boostCount: 0, collisions: 0, driftBoosts: 0 };
    var finished = gameplay.result === gameplay.results.FINISH;
    post('finish', {
      finished: finished,
      result: finished ? 'FINISH' : 'DESTROYED',
      totalMs: finished ? Math.max(0, Math.round(gameplay.finishTime || 0)) : 0,
      lapTimesMs: laps,
      bestLapMs: laps.length ? Math.min.apply(null, laps) : 0,
      topSpeedKph: Math.max(0, Math.round(stats.topSpeed * 100)),
      boostCount: Math.max(0, Math.round(stats.boostCount || 0)),
      collisions: Math.max(0, Math.round(stats.collisions || 0)),
      driftBoosts: Math.max(0, Math.round(stats.driftBoosts || 0)),
      shield: Math.round(ship.getShield(100))
    });
    sendTelemetry();
  }

  function boot(message) {
    if (engine || booting) return;
    booting = true;
    if (message && message.trackId && String(message.trackId) !== trackId) {
      booting = false;
      post('error', { message: '赛道与已加载的赛道包不一致：' + message.trackId + ' != ' + trackId });
      return;
    }
    if (typeof THREE === 'undefined' || typeof bkcore === 'undefined' || !bkcore.hexgl) {
      post('error', { message: 'HexGL 运行库没有加载完整' });
      return;
    }
      var quality = [0, 1, 2, 3].indexOf(Number(message.quality)) >= 0 ? Number(message.quality) : 2;
      // The party client preloads this iframe while the lobby is visible. A
      // display:none iframe reports innerWidth/innerHeight as 0, which would
      // create a 0×0 WebGL drawing buffer; the host therefore supplies a
      // guaranteed-landscape viewport size for the preload.
      var hostWidth = Math.max(1, Math.round(num(message.width, window.innerWidth || 1280)));
      var hostHeight = Math.max(1, Math.round(num(message.height, window.innerHeight || 720)));
      try {
        engine = new bkcore.hexgl.HexGL({
          document: document,
          width: hostWidth,
          height: hostHeight,
        container: document.getElementById('hex-main'),
        overlay: document.getElementById('hex-overlay'),
        quality: quality,
        difficulty: 0,
        hud: message.hud !== false,
        controlType: 99, // host supplies all controls; original HexGL key/touch paths stay available upstream
        godmode: false,
        track: 'Cityscape',
        mode: 'timeattack'
      });
      engine.onRaceFinish = onFinish;
      window.hexGL = engine;
      engine.load({
        onProgress: function (progress) {
          var percent = progress.total > 0 ? Math.min(100, Math.round(progress.loaded / progress.total * 100)) : 0;
          post('loading', { percent: percent, loaded: progress.loaded, total: progress.total });
        },
        onError: function (name) {
          booting = false;
          post('error', { message: 'HexGL 资源加载失败：' + name });
        },
        onLoad: function () {
          try {
            engine.init();
            if (engine.hud) engine.hud.disableTelemetryText = true;
            engine.components.shipControls.externalInput = zeroInput;
            if (engine.gameplay) {
              engine.gameplay.onHexRushSector = function (evt) {
                post('sector', evt);
              };
            }
            ready = true;
            booting = false;
            post('ready', { quality: quality, track: 'Cityscape', trackId: trackId, name: trackName });
            telemetryTimer = setInterval(sendTelemetry, 50);
          } catch (e) {
            post('error', { message: 'HexGL 初始化失败：' + (e && e.message ? e.message : e) });
          }
        }
      });
    } catch (e) {
      booting = false;
      engine = null;
      post('error', { message: 'WebGL 初始化失败：' + (e && e.message ? e.message : e) });
    }
  }

  function startRace(cfg) {
    if (!ready || starting) return;
    starting = true;
    try {
      cfg = cfg || {};
      var laps = Math.max(1, Math.min(20, Math.round(num(cfg.laps, 3))));
      var difficulty = num(cfg.difficulty, 0) === 1 ? 1 : 0;
      var ship = engine.components.shipControls;
      ship.externalInput = zeroInput;
      engine.difficulty = difficulty;
      engine.raceConfig = { maxLaps: laps };
      engine.paused = false;
      engine._pausedAt = 0;
      engine.tweakShipControls();
      audioPause(false);
      ended = false;
      // v7 online starting grid: two columns, staggered rows. Each phone uses
      // its server-assigned slot so rivals line up beside/behind one another
      // instead of rendering all ships on exactly the same point.
      var originalSpawn = engine.track.spawn;
      var v7 = (typeof HEXRUSH_CIRCUIT_V7 !== 'undefined') ? HEXRUSH_CIRCUIT_V7 : null;
      var gridSlot = Number(cfg.gridSlot);
      if (Number.isInteger(gridSlot) && gridSlot >= 0 && gridSlot < 8 && v7 && v7.start) {
        var row = Math.floor(gridSlot / 2), col = gridSlot % 2;
        var lateral = col === 0 ? -18 : 18;
        var back = row * 23;
        engine.track.spawn = {
          x: originalSpawn.x - v7.start.tx * back + v7.start.rx * lateral,
          y: originalSpawn.y,
          z: originalSpawn.z - v7.start.tz * back + v7.start.rz * lateral
        };
      }
      try {
        if (!engine.gameplay) {
          engine.active = true;
          engine.start();
        } else {
          engine.gameplay.maxLaps = laps;
          engine.reset();
        }
        // Online party races use a shared server GO timestamp rather than the
        // engine's local 7-second countdown. Legacy single-player omits sync.
        if (cfg.sync && Number.isFinite(Number(cfg.goAt))) {
          var clockOffset = num(cfg.clockOffsetMs, 0);
          engine.gameplay.startSynced(Number(cfg.goAt), function () {
            return Date.now() + clockOffset;
          });
        }
      } finally {
        engine.track.spawn = originalSpawn;
      }
      engine.gameplay.onHexRushSector = function (evt) { post('sector', evt); };
      post('started', { laps: laps, difficulty: difficulty, sync: !!cfg.sync, goAt: cfg.goAt || null, trackId: trackId });
    } catch (e) {
      post('error', { message: '无法开始比赛：' + (e && e.message ? e.message : e) });
    } finally {
      starting = false;
      sendTelemetry();
    }
  }

  function abortRace() {
    if (!engine) return;
    if (engine.components && engine.components.shipControls) {
      engine.components.shipControls.externalInput = zeroInput;
    }
    if (typeof engine.stopRenderLoop === 'function') {
      engine.stopRenderLoop();
    } else {
      engine.active = false;
      engine.paused = true;
      engine._pausedAt = 0;
    }
    audioPause(true);
    ended = true;
    if (engine.components && engine.components.arena && bkcore.hexgl.hexrushRivals) {
      bkcore.hexgl.hexrushRivals.sync(engine.components.arena.rivals, []);
    }
    sendTelemetry();
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow) return;
    var msg = event.data;
    if (!msg || msg.source !== 'hexrush-host' || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'boot':
        boot(msg);
        break;
      case 'input': {
        if (!engine || !engine.components || !engine.components.shipControls) break;
        var steer = clamp(num(msg.steer, 0), -1, 1);
        var throttle = clamp(num(msg.throttle, 0), 0, 1);
        var brake = clamp(num(msg.brake, 0), 0, 1);
        var airbrake = clamp(num(msg.airbrake, 0), -1, 1);
        var drift = clamp(num(msg.drift, 0), 0, 1);
        // Only the values are copied, never an object supplied by the host.
        engine.components.shipControls.externalInput = {
          steer: steer, throttle: throttle, brake: brake, airbrake: airbrake, drift: drift
        };
        break;
      }
      case 'start':
        startRace(msg.config);
        break;
      case 'pause':
        if (engine && engine.gameplay && engine.active) {
          engine.paused = !!msg.paused;
          if (!engine.paused && engine.components.shipControls) {
            engine.components.shipControls.externalInput = zeroInput;
          }
          audioPause(engine.paused);
        }
        break;
      case 'abort':
        abortRace();
        break;
      case 'rivals': {
        if (engine && engine.components && engine.components.arena &&
            bkcore.hexgl.hexrushRivals) {
          bkcore.hexgl.hexrushRivals.sync(engine.components.arena.rivals,
            Array.isArray(msg.rivals) ? msg.rivals : []);
        }
        break;
      }
      default:
        break;
    }
  });

  // Read-only-ish debug handle for browser automation; all commands above still run through postMessage.
  window.__hexRushFrame = {
    snapshot: function () {
      var g = engine && engine.gameplay;
      var ship = engine && engine.components && engine.components.shipControls;
      return {
        ready: ready,
        ended: ended,
        trackId: trackId,
        trackName: trackName,
        phase: !engine ? 'booting' : (!g ? 'ready' : (engine.paused ? 'paused' : (g.step < 4 ? 'countdown' : (g.step >= 100 ? 'finishing' : 'racing')))),
        lap: g ? g.lap : 0,
        maxLaps: g ? g.maxLaps : 0,
        timeMs: g && g.step >= 4 ? g.timer.time.elapsed : 0,
        lapTimesMs: g ? g.lapTimes.slice() : [],
        speed: ship ? ship.getRealSpeed(100) : 0,
        shield: ship ? ship.getShield(100) : 100,
        checkpoint: g && g._hrSectors ? g._hrSectors.current().nextCheckpoint : 0,
        checkpointsTotal: (typeof HEXRUSH_CIRCUIT_V7 !== 'undefined' && HEXRUSH_CIRCUIT_V7) ? HEXRUSH_CIRCUIT_V7.checkpoints.length : 0,
        lapsCompleted: g && g._hrSectors ? g._hrSectors.current().lapsCompleted : 0,
        stats: ship && ship.stats ? { topSpeed: ship.stats.topSpeed, boostCount: ship.stats.boostCount, collisions: ship.stats.collisions, driftBoosts: ship.stats.driftBoosts || 0, jumps: ship.stats.jumps || 0 } : null,
        drifting: ship && typeof ship.isDrifting === 'function' ? ship.isDrifting() : false,
        driftCharge: ship && typeof ship.getDriftChargeRatio === 'function' ? ship.getDriftChargeRatio() : 0,
        jumping: !!(ship && ship.jumpSystem && ship.jumpSystem.active),
        ship: ship ? { x: ship.dummy.position.x, y: ship.dummy.position.y, z: ship.dummy.position.z, speed: ship.speed, boost: ship.boost, angular: ship.angular, roll: ship.roll, drift: ship.drift, driftCharge: ship.driftCharge, yaw: ship.rotation.y || 0 } : null,
        rivals: engine && engine.components && engine.components.arena && engine.components.arena.rivals && bkcore.hexgl.hexrushRivals ? bkcore.hexgl.hexrushRivals.count(engine.components.arena.rivals) : 0,
        arena: engine && engine.components && engine.components.arena ? {
          dividers: engine.components.arena.roadworks ? engine.components.arena.roadworks.dividers.length : 0,
          checkpoints: engine.components.arena.sectors ? engine.components.arena.sectors.sectors.length : 0,
          finishSign: !!(engine.components.arena.sectors && engine.components.arena.sectors.finish),
          crown: !!(engine.components.arena.arch && engine.components.arena.arch.crown)
        } : null
      };
    }
  };

  window.addEventListener('error', function (event) {
    if (!ready) post('error', { message: 'HexGL 脚本错误：' + (event.message || 'unknown') });
  });
})();
