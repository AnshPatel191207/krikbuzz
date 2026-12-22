import { startServer } from '../src/server.js';

export const TEST_DB = process.env.TEST_DB || 'krikbuzz_test';

export async function startTestServer(overrides = {}) {
  return startServer({
    port: 0,
    host: '127.0.0.1',
    // Tests always use a local MongoDB (and drop only their own *_test database),
    // even when .env points the app at Atlas.
    mongoUri: process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017',
    mongoDb: overrides.mongoDb || TEST_DB,
    freshDb: true,
    simulatorEnabled: false,
    pushEnabled: false,
    redisUrl: '',
    ...overrides,
  });
}

export function makeApi(baseUrl, getToken) {
  async function call(method, path, { body, token, headers = {} } = {}) {
    const authToken = token === undefined ? (getToken ? getToken() : null) : token;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, body: json, text, headers: res.headers };
  }
  return {
    call,
    get: (path, opts) => call('GET', path, opts),
    post: (path, body, opts = {}) => call('POST', path, { ...opts, body }),
  };
}

export async function signup(api, name, email, password = 'secret123') {
  const res = await api.post('/api/auth/signup', { email, password, name }, { token: null });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${res.text}`);
  return res.body;
}

export async function login(api, email, password) {
  const res = await api.post('/api/auth/login', { email, password }, { token: null });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  return res.body;
}

export function uniqueEmail(prefix = 'fan') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.krikbuzz.dev`;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
