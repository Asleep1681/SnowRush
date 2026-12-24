/** REST helpers and the tiny resilient client for the v7 arena WebSocket. */

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest(path, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new ApiError('无法连接游戏服务器，请确认所有电脑仍连接同一个 Wi-Fi / 热点并重试', 0);
  }
  let data = null;
  try { data = await response.json(); } catch (error) { /* non-JSON error page */ }
  if (!response.ok) {
    throw new ApiError((data && data.message) || `服务器返回 ${response.status}`, response.status, data);
  }
  return data;
}

export const arenaApi = {
  createRoom({ name, laps = 1, difficulty = 0, trackId = 'aurora', shipId = 'feisar' }) {
    return apiRequest('/api/arena/rooms', { method: 'POST', body: { name, laps, difficulty, trackId, shipId } });
  },
  joinRoom(code, name, shipId = 'feisar') {
    return apiRequest(`/api/arena/rooms/${encodeURIComponent(code)}/join`, { method: 'POST', body: { name, shipId } });
  },
  /** This computer asks the server for a 4-digit code its own phone gyro controller can pair with. */
  pairController({ room, player, token }) {
    return apiRequest('/api/arena/controller-code', { method: 'POST', body: { room, player, token } });
  },
};

export class ArenaSocket {
  constructor({ onMessage, onOpen, onClose, onError } = {}) {
    this.onMessage = onMessage || (() => {});
    this.onOpen = onOpen || (() => {});
    this.onClose = onClose || (() => {});
    this.onError = onError || (() => {});
    this.ws = null;
    this.endpoint = '';
    this.manual = false;
  }

  get isOpen() {
    return !!this.ws && this.ws.readyState === 1;
  }

  connect({ wsUrl, room, player, token }) {
    this.disconnect();
    this.manual = false;
    let url;
    try { url = new URL(wsUrl); } catch (e) { throw new Error('实时网关地址无效'); }
    url.searchParams.set('role', 'arena');
    url.searchParams.set('room', room);
    url.searchParams.set('player', player);
    url.searchParams.set('token', token);
    this.endpoint = url.toString();
    let ws;
    try { ws = new WebSocket(this.endpoint); } catch (e) {
      this.onError(e);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.onOpen();
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let data;
      try { data = JSON.parse(event.data); } catch (e) { return; }
      if (data && typeof data.type === 'string') this.onMessage(data);
    };
    ws.onerror = () => {
      if (this.ws === ws) this.onError(new Error('实时竞速连接异常'));
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.manual) this.onClose({ code: event.code, reason: event.reason || '' });
    };
  }

  send(payload) {
    if (!this.isOpen) return false;
    try { this.ws.send(JSON.stringify(payload)); return true; } catch (e) { return false; }
  }

  disconnect(code = 1000, reason = 'leave') {
    this.manual = true;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { ws.close(code, reason); } catch (e) { /* already closed */ }
    }
  }
}
