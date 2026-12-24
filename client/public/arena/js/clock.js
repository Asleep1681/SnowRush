/**
 * Estimate the offset between this phone's clock and the game server.
 * Samples are taken from REST responses and WebSocket ping/pong. Low-RTT
 * samples win; no external time service or NTP permission is required.
 */
export class ServerClock {
  constructor(nowFn = () => Date.now()) {
    this._now = nowFn;
    this.offsetMs = 0;
    this.bestRttMs = Infinity;
    this.synced = false;
    this.samples = 0;
  }

  reset() {
    this.offsetMs = 0;
    this.bestRttMs = Infinity;
    this.synced = false;
    this.samples = 0;
  }

  /**
   * @param {number} serverNow server epoch milliseconds at (approximately) the midpoint
   * @param {number} sentAt local epoch ms when the request/ping was sent
   * @param {number} [receivedAt] local epoch ms when reply arrived
   */
  sample(serverNow, sentAt, receivedAt = this._now()) {
    serverNow = Number(serverNow);
    sentAt = Number(sentAt);
    receivedAt = Number(receivedAt);
    if (![serverNow, sentAt, receivedAt].every(Number.isFinite)) return false;
    const rtt = Math.max(0, receivedAt - sentAt);
    if (rtt > 8000) return false;
    const candidate = serverNow + rtt / 2 - receivedAt;
    if (!this.synced) {
      this.offsetMs = candidate;
      this.synced = true;
    } else if (rtt <= this.bestRttMs + 12) {
      // Fresh low-latency sample: trust it strongly.
      const alpha = rtt <= this.bestRttMs ? 0.65 : 0.25;
      this.offsetMs += (candidate - this.offsetMs) * alpha;
    } else {
      // Jittery mobile network: keep the estimate steady.
      this.offsetMs += (candidate - this.offsetMs) * 0.02;
    }
    this.bestRttMs = Math.min(this.bestRttMs * 0.995, rtt);
    this.samples++;
    return true;
  }

  /** Estimated server epoch milliseconds right now. */
  now() {
    return this._now() + this.offsetMs;
  }

  /** Milliseconds until a server timestamp (negative once it has passed). */
  remaining(serverAt) {
    return Number(serverAt) - this.now();
  }
}

/** Compact mm:ss.mmm race timer for HUDs. */
export function formatRaceTime(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0));
  const minutes = Math.floor(value / 60000);
  const seconds = Math.floor((value % 60000) / 1000);
  const millis = value % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/** Human-friendly ordinal suffix for results. */
export function rankLabel(rank) {
  const n = Number(rank) || 0;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}
