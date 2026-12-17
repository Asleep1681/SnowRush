// 音频管理：BGM、风声、滑雪摩擦、金币、碰撞、过门。
// 优先加载 assets/audio/ 下的本地文件（Kenney 等 CC0 素材）；
// 加载失败时用 Web Audio API 程序合成兜底，保证游戏一定有声音。
import { CONFIG } from '../config.js';

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.muted = false;
    this.buffers = new Map();   // 文件名 -> AudioBuffer
    this.synth = new Map();     // 合成名 -> {gain, stop}
    this.windSource = null;
    this.frictionSource = null;
    this.bgmSource = null;
    this._bgmFile = null;
  }

  // 必须在用户手势后调用（浏览器自动播放策略）
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = CONFIG.audio.masterVolume;
      this.masterGain.connect(this.ctx.destination);
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = CONFIG.audio.bgmVolume;
      this.bgmGain.connect(this.masterGain);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = CONFIG.audio.sfxVolume;
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : CONFIG.audio.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // 预加载本地音频文件；失败不抛错，由合成兜底
  async preload(list) {
    if (!this.ctx) this.unlock();
    if (!this.ctx) return;
    const jobs = list.map(async ([name, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arr = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(arr);
        this.buffers.set(name, buf);
      } catch (e) {
        console.warn(`[audio] 加载失败 ${name}，使用合成兜底:`, e.message);
      }
    });
    await Promise.all(jobs);
  }

  // 播放一次性音效（金币/碰撞/过门），文件优先，合成兜底
  playSfx(name, opts = {}) {
    if (!this.ctx || this.muted) return;
    const buf = this.buffers.get(name);
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = opts.gain ?? 1;
      src.connect(g).connect(this.sfxGain);
      src.start();
      return;
    }
    this._synthSfx(name, opts);
  }

  // 程序合成一次性音效（Web Audio API）
  _synthSfx(name, opts = {}) {
    const t = this.ctx.currentTime;
    const g = this.ctx.createGain();
    g.connect(this.sfxGain);
    switch (name) {
      case 'coin': {
        // 金币：两个上行正弦短音
        g.gain.setValueAtTime(0.9, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        [988, 1319].forEach((f, i) => {
          const o = this.ctx.createOscillator();
          o.type = 'triangle';
          o.frequency.value = f;
          o.connect(g);
          o.start(t + i * 0.07);
          o.stop(t + i * 0.07 + 0.15);
        });
        break;
      }
      case 'crash': {
        // 碰撞：低频噪声爆 + 下滑锯齿
        g.gain.setValueAtTime(1, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
        const noise = this._noiseBuffer(0.3);
        const src = this.ctx.createBufferSource();
        src.buffer = noise;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1800, t);
        lp.frequency.exponentialRampToValueAtTime(200, t + 0.3);
        src.connect(lp).connect(g);
        src.start(t);
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(220, t);
        o.frequency.exponentialRampToValueAtTime(60, t + 0.3);
        const og = this.ctx.createGain();
        og.gain.value = 0.5;
        o.connect(og).connect(g);
        o.start(t);
        o.stop(t + 0.3);
        break;
      }
      case 'gate': {
        // 过门：清脆双音上行
        g.gain.setValueAtTime(0.8, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        [784, 1047].forEach((f, i) => {
          const o = this.ctx.createOscillator();
          o.type = 'sine';
          o.frequency.value = f;
          o.connect(g);
          o.start(t + i * 0.08);
          o.stop(t + i * 0.08 + 0.2);
        });
        break;
      }
      default:
        g.gain.value = 0.5;
        break;
    }
  }

  _noiseBuffer(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  // 循环环境音（风声/摩擦声）：文件优先，否则合成噪声循环
  startAmbient(name, { gain = 0.5, filterFrom = 900, filterTo = 300 } = {}) {
    if (!this.ctx || this.muted) return;
    this.stopAmbient(name);
    const buf = this.buffers.get(name);
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = gain;
      src.connect(g).connect(this.sfxGain);
      src.start();
      this.synth.set(name, { src, g });
      return;
    }
    // 合成：带通滤波白噪声，音调随速度略变
    const noise = this._noiseBuffer(2);
    const src = this.ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = filterFrom;
    bp.Q.value = 0.8;
    const g = this.ctx.createGain();
    g.gain.value = gain * 0.6;
    src.connect(bp).connect(g).connect(this.sfxGain);
    src.start();
    this.synth.set(name, { src, g, bp });
  }

  // 环境音随速度调整音调/音量（speed 0..1）
  setAmbientIntensity(name, speedRatio) {
    const entry = this.synth.get(name);
    if (!entry || !entry.bp) return;
    const t = this.ctx.currentTime;
    entry.bp.frequency.setTargetAtTime(entry.bp.frequency.value, t, 0.1);
    entry.g.gain.setTargetAtTime(0.15 + speedRatio * 0.5, t, 0.2);
  }

  stopAmbient(name) {
    const entry = this.synth.get(name);
    if (!entry) return;
    try { entry.src.stop(); } catch (e) { /* 已停止 */ }
    this.synth.delete(name);
  }

  // BGM：优先文件，失败时合成一段轻快的循环旋律
  playBgm(name = 'bgm_main') {
    if (!this.ctx || this.muted) return;
    this.stopBgm();
    const buf = this.buffers.get(name);
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.bgmGain);
      src.start();
      this.bgmSource = { src };
      return;
    }
    this._synthBgm();
  }

  // 合成 BGM：简单的五声音阶琶音循环（氛围感）
  _synthBgm() {
    const t0 = this.ctx.currentTime;
    const notes = [523.25, 587.33, 659.25, 783.99, 880, 783.99, 659.25, 587.33];
    const noteLen = 0.42;
    const loopLen = notes.length * noteLen;
    const g = this.ctx.createGain();
    g.gain.value = 0.16;
    g.connect(this.bgmGain);
    const oscs = [];
    notes.forEach((f, i) => {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0, t0 + i * noteLen);
      og.gain.linearRampToValueAtTime(1, t0 + i * noteLen + 0.03);
      og.gain.linearRampToValueAtTime(0.7, t0 + i * noteLen + noteLen * 0.8);
      og.gain.linearRampToValueAtTime(0, t0 + i * noteLen + noteLen);
      o.connect(og).connect(g);
      o.start(t0 + i * noteLen);
      o.stop(t0 + i * noteLen + noteLen + 0.05);
      oscs.push(o);
    });
    // 低音垫
    const pad = this.ctx.createOscillator();
    pad.type = 'sine';
    pad.frequency.value = 130.81;
    const pg = this.ctx.createGain();
    pg.gain.value = 0.5;
    pad.connect(pg).connect(g);
    pad.start(t0);
    this.bgmSource = { src: pad, oscs, g, t0, loopLen };
    // 循环续播：到 loopLen 后重建（简化：只播一轮，GAME 内场景切换时再播）
  }

  stopBgm() {
    if (!this.bgmSource) return;
    try {
      if (this.bgmSource.src) this.bgmSource.src.stop();
      this.bgmSource.oscs?.forEach((o) => { try { o.stop(); } catch (e) {} });
    } catch (e) { /* 已停止 */ }
    this.bgmSource = null;
  }
}
