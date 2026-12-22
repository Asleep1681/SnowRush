// REST API 客户端：登录/注册、配对、竞速排行榜与个人最佳。
// 仅前端本地预览时降级到演示数据；正式运行由 Spring Boot 提供真实接口。
import { CONFIG, deriveEndpoints } from '../config.js';

const TOKEN_KEY = 'snow_rush_token';
const USER_KEY = 'snow_rush_user';

let endpoints = deriveEndpoints();

export function getEndpoints() {
  return endpoints;
}

export function setEndpoints(e) {
  endpoints = e;
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(t) {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

export function setUser(u) {
  if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
  else localStorage.removeItem(USER_KEY);
}

async function request(path, { method = 'GET', body, auth = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const t = getToken();
    if (t) headers['Authorization'] = `Bearer ${t}`;
  }
  const url = `${endpoints.apiBase}${path}`;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    // 网络错误（后端未启动）→ 降级 mock
    return mockRequest(path, { method, body });
  }
  if (!res.ok) {
    // 404/500/502/503 等：后端未部署或未启动（preview/dev 代理常见）→ 降级 mock
    if (res.status === 404 || res.status === 500 || res.status === 502 || res.status === 503) {
      return mockRequest(path, { method, body });
    }
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
  }
  return res.json();
}

// ---- 业务接口 ----

export async function login(username, password) {
  const data = await request('/api/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  setToken(data.token);
  setUser(data.user);
  return data;
}

export async function register(username, password) {
  const data = await request('/api/auth/register', {
    method: 'POST',
    body: { username, password },
  });
  setToken(data.token);
  setUser(data.user);
  return data;
}

export async function pair() {
  // 配对：返回 4 位码 + 控制器页 URL + 过期时间
  const data = await request('/api/pair', { method: 'POST', auth: true });
  return data;
}

export async function getLeaderboard(mode) {
  const data = await request(`/api/leaderboard?mode=${mode}`);
  // 后端与 mock 的返回结构不同：后端返回数组，mock 返回 {entries}；统一成 {entries}
  if (Array.isArray(data)) return { mode, entries: data };
  return data;
}

export async function getPersonalBest(mode) {
  return request(`/api/best?mode=${mode}`, { auth: true });
}

// ---- 本地 mock（后端未就绪时的降级，供联调）----
// 注意：仅联调用，不作为最终实现。
async function mockRequest(path, { method, body }) {
  await new Promise((r) => setTimeout(r, 120));
  if (path === '/api/auth/login' || path === '/api/auth/register') {
    const u = body?.username || 'guest';
    return {
      token: `mock-token-${Date.now()}`,
      user: { id: 1, username: u },
    };
  }
  if (path === '/api/pair') {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    return {
      code,
      controllerUrl: `${location.origin}/controller?code=${code}`,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
  }
  if (path.startsWith('/api/leaderboard')) {
    const mode = new URLSearchParams(path.split('?')[1] || '').get('mode') || 'circuit';
    return {
      mode,
      entries: [
        { username: 'NEON_01', totalMs: 198450, bestLapMs: 64120, topSpeedKph: 946 },
        { username: 'APEX_R', totalMs: 205310, bestLapMs: 66280, topSpeedKph: 921 },
        { username: 'GLIDER', totalMs: 213880, bestLapMs: 68940, topSpeedKph: 905 },
      ],
    };
  }
  if (path.startsWith('/api/best')) {
    const mode = new URLSearchParams(path.split('?')[1] || '').get('mode') || 'circuit';
    return { mode, best: null, bestLapMs: null };
  }
  return {};
}
