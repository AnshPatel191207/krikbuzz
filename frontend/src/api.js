const AUTH_KEY = 'krikbuzz.auth.v1';
const CACHE_PREFIX = 'krikbuzz.cache.v1.';

// Backend base URL. On Vercel set VITE_API_URL to the Render URL,
// e.g. https://krikbuzz-backend.onrender.com. Empty = same origin (local dev proxy).
export const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}

/** WebSocket URL for a match. Set VITE_WS_URL or derive it from VITE_API_URL. */
export function wsUrl(matchId, since = 0) {
  const query = `matchId=${encodeURIComponent(matchId)}&since=${since}`;
  const customWs = (import.meta.env.VITE_WS_URL || '').trim().replace(/\/+$/, '');
  if (customWs) {
    return customWs.endsWith('/ws') ? `${customWs}?${query}` : `${customWs}/ws?${query}`;
  }
  if (API_BASE) {
    try {
      const u = new URL(API_BASE);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${u.origin}/ws?${query}`;
    } catch {
      /* fall through to same origin */
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}/ws?${query}`;
}

export class ApiError extends Error {
  constructor(message, status, code, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.data = data || null;
  }
}

export function readAuth() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.token && parsed?.user ? parsed : null;
  } catch {
    return null;
  }
}

export function saveAuth(auth) {
  try {
    if (auth?.token) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    // storage may be unavailable in private mode; auth still works in memory
  }
}

export async function api(path, { method = 'GET', body, token, signal } = {}) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method,
      signal,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Network error. Check your connection and try again.', 0, 'NETWORK');
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code, data);
  }
  return data;
}

export function readCache(matchId) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + matchId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.match) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCache(matchId, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + matchId, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

/** Merge ball arrays by seq, keep order, and update an existing ball (e.g. AI commentary). */
export function mergeBalls(existing, incoming, max = 220) {
  const map = new Map();
  for (const b of existing || []) if (b && typeof b.seq === 'number') map.set(b.seq, b);
  for (const b of incoming || []) {
    if (!b || typeof b.seq !== 'number') continue;
    const prev = map.get(b.seq);
    map.set(b.seq, prev ? { ...prev, ...b } : b);
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq).slice(-max);
}
