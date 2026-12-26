import express from 'express';
import cors from 'cors';
import { ObjectId } from './db.js';
import { adminOnly, authOptional, authRequired, hashPassword, publicUser, signToken, verifyPassword } from './auth.js';
import { DEMO_MATCH_ID } from './engine/cricket.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createApp({ config, db, matchService, hub, bus, ai, push, llm }) {
  const app = express();
  app.disable('x-powered-by');

  // The frontend runs on its own origin (Vercel, or Vite on :5173). Auth uses
  // Bearer tokens (no cookies), so CORS just needs to allow the listed origins.
  const normalizeOrigin = (s) =>
    String(s || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\/+$/, '');
  const allowedOrigins = String(config.clientOrigin || '*')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes('*')) return cb(null, true);
        if (allowedOrigins.includes(normalizeOrigin(origin))) return cb(null, true);
        return cb(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['content-type', 'authorization'],
      maxAge: 86400,
    })
  );
  app.use(express.json({ limit: '32kb' }));

  const users = db.collection('users');
  const chat = db.collection('chat');
  const balls = db.collection('balls');
  const auth = authRequired({ db, config });
  const authOpt = authOptional({ db, config });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------------- Root + Health ----------------
  app.get('/', (req, res) => {
    res.json({ name: 'Krikbuzz Live API', status: 'ok', health: '/api/health', ws: '/ws', matches: '/api/matches' });
  });

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      wsClients: hub.stats.connections,
      bus: bus.mode,
      llm: ai.provider,
      time: new Date().toISOString(),
    });
  });

  // ---------------- Auth ----------------
  app.post(
    '/api/auth/signup',
    wrap(async (req, res) => {
      const body = req.body || {};
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const name = String(body.name || '').trim();
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address', code: 'BAD_EMAIL' });
      if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters', code: 'BAD_PASSWORD' });
      if (name.length < 1 || name.length > 40) return res.status(400).json({ error: 'Enter your name (1-40 characters)', code: 'BAD_NAME' });

      const existing = await users.findOne({ email });
      if (existing) return res.status(409).json({ error: 'An account with this email already exists', code: 'EMAIL_TAKEN' });

      // Role is decided on the server only. Self-signup always creates a fan,
      // except the configured admin email which is seeded as admin.
      const role = email === config.adminEmail ? 'admin' : 'fan';
      const doc = { email, passwordHash: await hashPassword(password), name, role, createdAt: new Date() };
      try {
        const result = await users.insertOne(doc);
        doc._id = result.insertedId;
      } catch (err) {
        if (err?.code === 11000) return res.status(409).json({ error: 'An account with this email already exists', code: 'EMAIL_TAKEN' });
        throw err;
      }
      const token = signToken(doc, config);
      return res.status(201).json({ token, user: publicUser(doc) });
    })
  );

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const body = req.body || {};
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!email || !password) return res.status(400).json({ error: 'Email and password are required', code: 'BAD_REQUEST' });
      const user = await users.findOne({ email });
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        return res.status(401).json({ error: 'Invalid email or password', code: 'BAD_CREDENTIALS' });
      }
      return res.json({ token: signToken(user, config), user: publicUser(user) });
    })
  );

  app.get(
    '/api/auth/me',
    auth,
    wrap(async (req, res) => {
      res.json({ user: req.user });
    })
  );

  // ---------------- Matches ----------------
  app.get('/api/matches', (req, res) => {
    const demo = matchService.publicMatch(DEMO_MATCH_ID);
    res.json(demo ? [demo] : []);
  });

  app.get('/api/matches/:id', (req, res) => {
    const m = matchService.publicMatch(req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' });
    return res.json({ match: m });
  });

  app.get(
    '/api/matches/:id/balls',
    wrap(async (req, res) => {
      const { id } = req.params;
      if (!matchService.hasMatch(id)) return res.status(404).json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' });
      const hasSince = req.query.since !== undefined && req.query.since !== '';
      const sinceRaw = Number.parseInt(req.query.since ?? '0', 10);
      const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
      const limit = hasSince ? 5000 : 500; // no since: the latest 500 balls, oldest first
      let docs;
      if (hasSince) {
        docs = await balls.find({ matchId: id, seq: { $gt: since } }).sort({ seq: 1 }).limit(limit).toArray();
      } else {
        docs = await balls.find({ matchId: id }).sort({ seq: -1 }).limit(limit).toArray();
        docs.reverse();
      }
      const cleaned = docs.map(({ _id, ...b }) => b);
      return res.json({ balls: cleaned, latestSeq: matchService.getState(id)?.seq || 0 });
    })
  );

  app.post(
    '/api/matches/:id/simulate',
    auth,
    adminOnly,
    wrap(async (req, res) => {
      const { id } = req.params;
      if (!matchService.hasMatch(id)) return res.status(404).json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' });
      const input = matchService.buildInput(req.body || {});
      const ball = await matchService.recordBall(id, input, { random: Object.keys(input).length === 0 });
      return res.json({ ok: true, ball });
    })
  );

  // ---------------- Predictions ----------------
  app.post(
    '/api/matches/:id/predictions',
    auth,
    wrap(async (req, res) => {
      const result = await matchService.placePrediction({ matchId: req.params.id, user: req.user, body: req.body || {} });
      res.status(201).json(result);
    })
  );

  app.get(
    '/api/matches/:id/predictions/me',
    auth,
    wrap(async (req, res) => {
      const predictions = await matchService.myPredictions(req.params.id, req.user.id);
      res.json({ predictions, window: matchService.predictionWindow() });
    })
  );

  app.get(
    '/api/matches/:id/leaderboard',
    wrap(async (req, res) => {
      const data = await matchService.leaderboard(req.params.id);
      res.json(data);
    })
  );

  // ---------------- Chat ----------------
  app.get(
    '/api/matches/:id/chat',
    wrap(async (req, res) => {
      const { id } = req.params;
      if (!matchService.hasMatch(id)) return res.status(404).json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' });
      const limitRaw = Number.parseInt(req.query.limit ?? '50', 10);
      const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 50, 1), 200);
      const docs = await chat.find({ matchId: id }).sort({ createdAt: -1 }).limit(limit).toArray();
      docs.reverse();
      res.json({ messages: docs.map(serializeChat) });
    })
  );

  app.post(
    '/api/matches/:id/chat',
    auth,
    wrap(async (req, res) => {
      const { id } = req.params;
      if (!matchService.hasMatch(id)) return res.status(404).json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' });
      const raw = req.body?.text;
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (!text) return res.status(400).json({ error: 'Message text is required', code: 'BAD_REQUEST' });
      if (text.length > 280) return res.status(400).json({ error: 'Message must be 280 characters or fewer', code: 'TOO_LONG' });

      // 1. AI moderation (local blocklist + optional LLM classifier). Blocks with 422.
      const verdict = await ai.moderate(text);
      if (verdict.blocked) {
        return res.status(422).json({
          error: 'Message blocked by moderation',
          code: 'MODERATION_BLOCKED',
          reason: verdict.reason || 'Abusive or spam content',
        });
      }

      // 2. Rate limit: 5 accepted messages per 10 seconds per fan per match.
      const now = Date.now();
      const windowStart = new Date(now - config.chatRateLimit.windowMs);
      const recent = await chat
        .find({ matchId: id, userId: new ObjectId(req.user.id), createdAt: { $gt: windowStart } })
        .sort({ createdAt: -1 })
        .limit(config.chatRateLimit.max)
        .toArray();
      if (recent.length >= config.chatRateLimit.max) {
        const oldest = recent[recent.length - 1];
        const retryAfterMs = Math.max(250, config.chatRateLimit.windowMs - (now - new Date(oldest.createdAt).getTime()));
        res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
        return res.status(429).json({
          error: 'Slow down: you can send 5 messages every 10 seconds',
          code: 'RATE_LIMITED',
          retryAfterMs,
        });
      }

      const doc = {
        matchId: id,
        userId: new ObjectId(req.user.id),
        name: req.user.name,
        text,
        createdAt: new Date(now),
        moderatedBy: verdict.source,
      };
      const result = await chat.insertOne(doc);
      doc._id = result.insertedId;
      const message = serializeChat(doc);
      await bus.publish(id, { type: 'chat', matchId: id, message });
      return res.status(201).json({ message });
    })
  );

  // ---------------- Ask the match ----------------
  app.post(
    '/api/matches/:id/ask',
    authOpt,
    wrap(async (req, res) => {
      const question = String(req.body?.question ?? '').trim();
      const rawLang = String(req.body?.lang ?? 'en').toLowerCase();
      const lang = rawLang === 'hinglish' || rawLang === 'hi' ? rawLang : 'en';
      if (!question) return res.status(400).json({ error: 'question is required', code: 'BAD_REQUEST' });
      if (question.length > 400) return res.status(400).json({ error: 'Question must be 400 characters or fewer', code: 'TOO_LONG' });
      const result = await matchService.ask(req.params.id, question, llm, lang);
      res.json({ answer: result.answer, source: result.source, lang: result.lang || lang });
    })
  );

  // ---------------- Innings summaries ----------------
  app.get(
    '/api/matches/:id/summaries',
    wrap(async (req, res) => {
      const summaries = await matchService.getSummaries(req.params.id, req.query.round);
      res.json({ summaries });
    })
  );

  // ---------------- Push notifications (bonus) ----------------
  app.get('/api/push/key', (req, res) => {
    const key = push?.getKey?.() || '';
    res.json({ key, enabled: Boolean(key) });
  });

  app.post(
    '/api/push/subscribe',
    auth,
    wrap(async (req, res) => {
      const body = req.body || {};
      const subscription = body.subscription || body;
      await push.subscribe(subscription, new ObjectId(req.user.id), body.matchId || DEMO_MATCH_ID);
      res.status(201).json({ ok: true });
    })
  );

  app.post(
    '/api/push/unsubscribe',
    auth,
    wrap(async (req, res) => {
      await push.unsubscribe(req.body?.endpoint);
      res.json({ ok: true });
    })
  );

  // ---------------- API 404 ----------------
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  });

  // ---------------- Error handler ----------------
  app.use((err, req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body', code: 'BAD_JSON' });
    }
    if (err?.status) {
      return res.status(err.status).json({ error: err.message, code: err.code || 'ERROR' });
    }
    if (/MongoNetworkError|MongoServerSelectionError|MongoPoolClearedError|Topology is closed|Client must be connected|ECONNRESET|ETIMEDOUT/i.test(`${err?.name || ''} ${err?.message || ''}`)) {
      return res.status(503).json({
        error: 'Database is temporarily unavailable. Please try again in a moment.',
        code: 'DB_UNAVAILABLE',
      });
    }
    console.error('[api] unhandled error', err);
    return res.status(500).json({ error: 'Something went wrong on the server', code: 'INTERNAL' });
  });

  return app;
}

function serializeChat(m) {
  return {
    id: String(m._id),
    matchId: m.matchId,
    userId: String(m.userId),
    name: m.name,
    text: m.text,
    createdAt: m.createdAt,
  };
}
