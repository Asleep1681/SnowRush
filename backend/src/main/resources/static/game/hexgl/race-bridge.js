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
      payload = {
        phase: phase,
        step: g.step,
        lap: g.lap,
        maxLaps: g.maxLaps,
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
        driftBoosts: ship.stats && ship.stats.driftBoosts ? ship.stats.driftBoosts : 0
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
    if (typeof THREE === 'undefined' || typeof bkcore === 'undefined' || !bkcore.hexgl) {
      post('error', { message: 'HexGL 运行库没有加载完整' });
      return;
    }
    var quality = [0, 1, 2, 3].indexOf(Number(message.quality)) >= 0 ? Number(message.quality) : 2;
    try {
      engine = new bkcore.hexgl.HexGL({
        document: document,
        width: window.innerWidth,
        height: window.innerHeight,
        container: document.getElementById('hex-main'),
        overlay: document.getElementById('hex-overlay'),
        quality: quality,
        difficulty: 0,
        hud: true,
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
            ready = true;
            booting = false;
            post('ready', { quality: quality, track: 'Cityscape' });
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
      if (!engine.gameplay) {
        engine.active = true;
        engine.start();
      } else {
        engine.gameplay.maxLaps = laps;
        engine.reset();
      }
      post('started', { laps: laps, difficulty: difficulty });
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
        phase: !engine ? 'booting' : (!g ? 'ready' : (engine.paused ? 'paused' : (g.step < 4 ? 'countdown' : (g.step >= 100 ? 'finishing' : 'racing')))),
        lap: g ? g.lap : 0,
        maxLaps: g ? g.maxLaps : 0,
        timeMs: g && g.step >= 4 ? g.timer.time.elapsed : 0,
        lapTimesMs: g ? g.lapTimes.slice() : [],
        speed: ship ? ship.getRealSpeed(100) : 0,
        shield: ship ? ship.getShield(100) : 100,
        stats: ship && ship.stats ? { topSpeed: ship.stats.topSpeed, boostCount: ship.stats.boostCount, collisions: ship.stats.collisions, driftBoosts: ship.stats.driftBoosts || 0, jumps: ship.stats.jumps || 0 } : null,
        drifting: ship && typeof ship.isDrifting === 'function' ? ship.isDrifting() : false,
        driftCharge: ship && typeof ship.getDriftChargeRatio === 'function' ? ship.getDriftChargeRatio() : 0,
        jumping: !!(ship && ship.jumpSystem && ship.jumpSystem.active),
        ship: ship ? { x: ship.dummy.position.x, y: ship.dummy.position.y, z: ship.dummy.position.z, speed: ship.speed, boost: ship.boost, angular: ship.angular, roll: ship.roll, drift: ship.drift, driftCharge: ship.driftCharge } : null
      };
    }
  };

  window.addEventListener('error', function (event) {
    if (!ready) post('error', { message: 'HexGL 脚本错误：' + (event.message || 'unknown') });
  });
})();
