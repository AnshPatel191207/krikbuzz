import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_DIR = path.resolve(__dirname, '..');
export const REPO_DIR = path.resolve(BACKEND_DIR, '..');

// Load .env from repo root, then backend/ (backend/.env wins if both exist).
dotenv.config({ path: path.join(REPO_DIR, '.env') });
dotenv.config({ path: path.join(BACKEND_DIR, '.env'), override: true });

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

export function loadConfig(env = process.env) {
  const isProd = String(env.NODE_ENV || '').toLowerCase() === 'production';
  return {
    // PORT=0 is ignored (some sandboxes export it); use an explicit positive port or 4000.
    port: num(env.PORT, 4000) > 0 ? num(env.PORT, 4000) : 4000,
    // Cloud hosts (Render, Railway, Fly) need 0.0.0.0. Locally bind loopback.
    host: env.HOST || (isProd ? '0.0.0.0' : '127.0.0.1'),
    // Comma-separated list of allowed browser origins for CORS, or "*" (default).
    clientOrigin: env.CLIENT_ORIGIN || '*',
    mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017',
    mongoDb: env.MONGODB_DB || env.MONGODB_DB_NAME || 'krikbuzz',
    jwtSecret: env.JWT_SECRET || 'krikbuzz-dev-secret-change-me',
    jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
    adminEmail: (env.ADMIN_EMAIL || 'admin@krikbuzz.dev').toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || 'Admin@12345',
    adminName: env.ADMIN_NAME || 'Krikbuzz Admin',
    simulatorEnabled: bool(env.SIMULATOR_ENABLED, true),
    simIntervalMs: Math.min(Math.max(num(env.SIM_INTERVAL_MS, 2000), 250), 3000),
    redisUrl: env.REDIS_URL || '',
    chatRateLimit: { max: 5, windowMs: 10_000 },
    llm: {
      provider: (env.LLM_PROVIDER || '').toLowerCase(),
      groq: { apiKey: env.GROQ_API_KEY || '', model: env.GROQ_MODEL || 'llama-3.1-8b-instant' },
      gemini: { apiKey: env.GEMINI_API_KEY || '', model: env.GEMINI_MODEL || 'gemini-3.8-flash' },
      openrouter: {
        apiKey: env.OPENROUTER_API_KEY || '',
        model: env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct',
      },
      generic: {
        baseUrl: env.LLM_BASE_URL || '',
        apiKey: env.LLM_API_KEY || '',
        model: env.LLM_MODEL || '',
      },
    },
  };
}
