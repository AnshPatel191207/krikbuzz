# Krikbuzz Live

A real-time cricket match centre with AI: live scorecard, deterministic win-probability sparkline, ball-by-ball feed with English/Hinglish/Hindi commentary, over predictions with a live leaderboard, moderated fan chat, and "Ask the match". See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram, data model, and engineering trade-offs.

The demo match (`id: demo`) loops forever and gets one ball every 2 seconds, driven by a built-in simulator.

## Project layout

Two independent folders, each deployed on its own:

- `backend/` — Node/Express API, WebSocket hub, ball simulator, MongoDB access. Deploy on **Render**.
- `frontend/` — React/Vite PWA (mobile-first UI). Deploy on **Vercel**.

## Local development

Requirements: Node.js 20+ (tested on 24), npm, and MongoDB (local or Atlas).

```bash
npm run install:all       # installs backend/ and frontend/ dependencies
```

Terminal 1 — backend on http://127.0.0.1:4000:

```bash
npm run dev:backend
```

Terminal 2 — frontend on http://127.0.0.1:5173 (Vite proxies `/api` and `/ws` to :4000):

```bash
npm run dev:frontend
```

Open http://127.0.0.1:5173. The backend seeds the admin account and the demo match on first start.

For a production-like local test, build the frontend and serve it with preview (the preview server proxies `/api` and `/ws` to :4000):

```bash
npm run build                       # builds frontend/dist
npm --prefix frontend run preview   # serves frontend on :4173
npm start                           # backend on :4000
```

In production the backend does not serve the frontend: Vercel serves `frontend/dist` and the browser calls the Render backend through `VITE_API_URL`.

If port 4000 is already in use, stop the other process or use another port (`PORT=4001 npm start`; for local dev also update the proxy target in `frontend/vite.config.js`). The backend prints a short message instead of a raw stack trace when the port is busy or MongoDB is unreachable.

### Backend environment

Copy `backend/.env.example` to `backend/.env` (or a repo-root `.env`) and edit as needed. Everything works without a `.env` file. On Render, set these in the service Environment settings.

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `4000` | API + WebSocket port (Render sets this) |
| `HOST` | `127.0.0.1` (`0.0.0.0` when `NODE_ENV=production`) | Bind address; cloud hosts need `0.0.0.0` |
| `CLIENT_ORIGIN` | `*` | Allowed browser origins for CORS, comma-separated. Set to your Vercel URL in production |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017` | For Atlas: `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority` |
| `MONGODB_DB` | `krikbuzz` | Krikbuzz uses its own database on the cluster |
| `JWT_SECRET` | dev value | Change in production |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | `admin@krikbuzz.dev` / `Admin@12345` / `Krikbuzz Admin` | Admin account seeded at startup |
| `SIMULATOR_ENABLED` | `true` | Run the ball simulator on this instance |
| `SIM_INTERVAL_MS` | `2000` | Clamped to 250–3000 ms, so a ball always arrives within 3 s |
| `FREEAI_BASE_URL` / `FREEAI_API_KEY` / `FREEAI_MODEL` | `https://www.freeai.com/api/v1` / empty / `auto/chat:free` | Optional FreeAI LLM config |
| `REDIS_URL` | empty | Optional Redis for multi-instance WebSocket fan-out (G1) |

### Frontend environment

Copy `frontend/.env.example` to `frontend/.env.local` for custom local builds. On Vercel, set the variable in Project Settings and redeploy (Vite inlines it at build time).

| Variable | Default | Notes |
| --- | --- | --- |
| `VITE_API_URL` | empty (same origin / Vite proxy) | Backend URL on Render, e.g. `https://krikbuzz-backend.onrender.com` (no trailing slash) |
| `VITE_WS_URL` | derived from `VITE_API_URL` | Optional override for the WebSocket base |

## Deploy (backend on Render, frontend on Vercel)

### 1. MongoDB Atlas

1. Create a free Cluster0. Under **Database Access** create a user; under **Network Access** allow Render (or `0.0.0.0/0` for testing).
2. Copy the connection string: `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`.
3. Set `MONGODB_URI` on Render and `MONGODB_DB=krikbuzz`. Krikbuzz creates its own database (`krikbuzz`) on the cluster, so existing databases are not touched.

### 2. Backend on Render

The repo includes `render.yaml` at the root.

- **Blueprint:** Render Dashboard → New → Blueprint → pick the GitHub repo. Render reads `render.yaml`: root dir `backend`, build `npm install`, start `npm start`, health check `/api/health`, env `HOST=0.0.0.0`, `NODE_ENV=production`. Fill in `MONGODB_URI`, `CLIENT_ORIGIN` and `ADMIN_PASSWORD` when prompted.
- **Manual Web Service:** New → Web Service → repo → Root Directory `backend`, Build Command `npm install`, Start Command `npm start`, Health Check Path `/api/health`, runtime Node 20+.

Required environment variables: `MONGODB_URI`, `JWT_SECRET`, `ADMIN_PASSWORD`, `CLIENT_ORIGIN` (your Vercel URL), `NODE_ENV=production`, `HOST=0.0.0.0`. Optional: `MONGODB_DB`, `FREEAI_API_KEY`, `FREEAI_MODEL`, `REDIS_URL`. Render sets `PORT` itself. `render.yaml` lists the optional FreeAI variables; you can leave `FREEAI_API_KEY` blank.

WebSocket works at `wss://<your-service>.onrender.com/ws?matchId=demo&since=0`. Render's free plan sleeps after inactivity: the first request wakes it (about 30–60 s) and the match resumes from its saved state.

### 3. Frontend on Vercel

1. Vercel Dashboard → Add New → Project → import the GitHub repo.
2. Root Directory: `frontend`. Framework preset: Vite. `frontend/vercel.json` sets build `npm run build`, output `dist` and no-cache headers for `sw.js` and `manifest.webmanifest`.
3. Environment variable (Production and Preview): `VITE_API_URL=https://<your-service>.onrender.com` (no trailing slash).
4. Deploy, then set `CLIENT_ORIGIN` on Render to the Vercel domain (comma-separated if you also want preview URLs, e.g. `https://krikbuzz.vercel.app`) and restart the backend.

### 4. Push to GitHub

`.env` files, `node_modules/` and build output are git-ignored. The repo has two lockfiles (`backend/package-lock.json`, `frontend/package-lock.json`) for reproducible installs on Render and Vercel.

```bash
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

### LLM setup (FreeAI)

Krikbuzz uses **[FreeAI](https://www.freeai.com)** (`https://www.freeai.com/api/v1`, OpenAI-compatible `POST /chat/completions`) for optional AI commentary, context-aware chat moderation, open-ended "Ask the match" answers, and innings summaries.

Set your token in `.env` (or Render environment variables) and restart:

```env
FREEAI_BASE_URL=https://www.freeai.com/api/v1
FREEAI_API_KEY=your_freeai_token_here
FREEAI_MODEL=auto/chat:free
```

`GET /api/health` reports the active LLM status (`freeai` or `none`).

Without a key the app stays **100% functional** with deterministic, grounded output:
- commentary comes from localized templates (**English / Hinglish / Hindi**) built only from the ball data,
- chat moderation uses the built-in abuse/spam rules (HTTP 422),
- "Ask the match" answers common questions from stored data (in EN/Hinglish/Hindi) and refuses the rest.

With a key, FreeAI adds one-line commentary per ball, context-aware chat moderation, richer answers for unusual questions, and enhanced innings summaries. Every LLM output passes `verifyGrounded()` before being shown.

## Test logins

| Role | Email | Password | Permissions |
| --- | --- | --- | --- |
| **Admin** | `admin@krikbuzz.dev` | `Admin@12345` *(or `ADMIN_PASSWORD` in `.env`)* | All fan actions + `POST /api/matches/:id/simulate` |
| **Fan** | Sign up with any email in the UI (or `POST /api/auth/signup`) | Min 6 characters | Predictions, leaderboard, chat, Ask the match, push alerts |

> Self-signup always creates role `fan` on the server — passing `"role": "admin"` in the signup request body is ignored.

## What is included

| Item | Status |
| --- | --- |
| M1 Auth and roles | Email + password signup/login, bcrypt hashes, JWT bearer tokens, `fan`/`admin` roles enforced on the server. Self-signup always creates a fan; the admin account is seeded from env. |
| M2 Live feed | Every delivery stored with a match-wide increasing `seq`. Scoreboard snapshot per ball: runs, wickets, overs from legal balls only (wides/no-balls excluded), run rate, target, required rate. |
| M3 Realtime | `ws` hub with one room per match. 50+ clients tested under 1 s. Reconnecting clients pass `since=<seq>` and get every missed ball in order before live ones, without duplicates. |
| M4 Predictions | One pick per fan per over (`innings`, `over`, `bucket`), locked on the first ball of the over, scored at the end of the over (10 exact, 3 adjacent, 0 otherwise), live leaderboard. |
| M5 Fan chat | Realtime per match, 5 messages per 10 s per fan (HTTP 429), AI moderation (HTTP 422). |
| M6 AI | (a) One line of commentary per ball, built from ball data only, generated asynchronously so it never blocks the feed. (b) "Ask the match" answers only from stored data and refuses what it cannot answer. |
| M7 Product quality | Mobile-first responsive UI, loading skeletons, empty and error states, keyboard and screen-reader basics. |
| G1 Redis pub/sub | Optional via `REDIS_URL`. See "Scaling". |
| G2 Innings summary | Generated when an innings ends: short summary + 3 highlights, broadcast over WebSocket. |
| Bonus: wicket push | Web Push (VAPID) notifications for wickets. Toggle with the bell in the top bar after signing in. |
| Bonus: PWA | Installable; app shell and last scorecard work offline. |
| Bonus: voice Ask | Microphone button in "Ask the match" uses the Web Speech API (`en-IN` / `hi-IN`). |
| Extra: EN / Hinglish / Hindi | Instant toggle for commentary & Ask the match with the same `verifyGrounded()` guardrail. |
| Extra: Win probability | Deterministic ball-by-ball win probability & momentum sparkline (wicket & six markers). |

## AI usage log

| Component | AI / Model Used | Purpose | Grounding / Safety Guardrail |
| --- | --- | --- | --- |
| Ball-by-ball commentary | FreeAI (`auto/chat:free`) + localized template fallback | One-line commentary per delivery (async, non-blocking) | Generated from ball JSON only; `verifyGrounded()` rejects unknown numbers; capped at 12 concurrent calls |
| "Ask the match" Q&A | Rule-based fact engine + FreeAI (`auto/chat:free`) | Answers match questions in EN / Hinglish / Hindi | Common questions answered directly from stored state; LLM instructed to reply `NOT_IN_DATA`; `verifyGrounded()` blocks invented numbers |
| Fan chat moderation | Local blocklist/rules + FreeAI (`auto/chat:free`) | Blocks abuse, harassment, slurs, threats, and link spam | Local rules run first (leetspeak, spaced letters, URLs); blocked messages return HTTP 422 and are never persisted |
| Innings summary (G2) | Rule-based 3 highlights + FreeAI (`auto/chat:free`) | Summary + 3 highlights when an innings ends | Facts JSON only + `verifyGrounded()` number verification |
| Win probability sparkline | **Deterministic formula (no LLM)** | Ball-by-ball momentum & win % | Pure math from runs, wickets in hand, legal balls left, and target — impossible to hallucinate |
| Development assistance | AI coding assistant | Code review, `AbortError` fix, FreeAI migration, EN/Hinglish/Hindi & sparkline implementation, docs, and test expansion | All changes verified with 34/34 automated tests and Vite production build |

## API contract

Base URL: `http://127.0.0.1:4000` locally, or your Render URL (`https://<service>.onrender.com`) in production. JSON in and out. Authenticated routes take `Authorization: Bearer <token>`.

| Method and path | Auth | Body / query | Response |
| --- | --- | --- | --- |
| `GET /api/health` | – | – | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | – | `{ email, password, name }` | `201 { token, user: { id, email, name, role } }`; `409` email taken; `400` bad input |
| `POST /api/auth/login` | – | `{ email, password }` | `200 { token, user }`; `401` bad credentials |
| `GET /api/auth/me` | Bearer | – | `{ user }` |
| `GET /api/matches` | – | – | `[ match, ... ]` (array). The demo match has `id: "demo"` and includes `prediction` (open window) and `state` |
| `GET /api/matches/:id` | – | – | `{ match }` |
| `GET /api/matches/:id/balls` | – | `?since=<seq>` | `{ balls: [...], latestSeq }` – every ball with `seq > since`, oldest first. Without `since`: latest 500 balls, oldest first |
| `WS /ws?matchId=<id>&since=<seq>` | – | – | Replays missed balls, then streams live messages. See WebSocket messages |
| `POST /api/matches/:id/simulate` | Admin | optional `{ runs, extras: { type, runs }, wicket: { type, batter, fielder } }`; empty body = random ball | `200 { ok: true, ball }`; `401` no token; `403` not admin |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }`, bucket is `"0-5"`, `"6-10"` or `"11+"` | `201 { prediction, window }`; `409` with `code` `LOCKED` / `NOT_OPEN` / `DUPLICATE`; `400` bad bucket |
| `GET /api/matches/:id/predictions/me` | Bearer | – | `{ predictions, window }` (current round, newest first) |
| `GET /api/matches/:id/leaderboard` | – | – | `{ leaderboard: [{ rank, userId, name, points, exact, near, predictions, scored, pending }], round }` |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (max 280 chars) | `201 { message }`; `422` blocked by moderation; `429` rate limited |
| `GET /api/matches/:id/chat` | – | `?limit=50` | `{ messages }` (accepted messages only, oldest first) |
| `POST /api/matches/:id/ask` | – | `{ question }` | `{ answer, source }` where source is `data`, `llm` or `refusal` |
| `GET /api/matches/:id/summaries` | – | `?round=<n>` | `{ summaries: [{ round, innings, title, summary, highlights[3], source }] }` |
| `GET /api/push/key` | – | – | `{ key, enabled }` (VAPID public key) |
| `POST /api/push/subscribe` | Bearer | `{ subscription, matchId? }` | `201 { ok: true }` |
| `POST /api/push/unsubscribe` | Bearer | `{ endpoint }` | `{ ok: true }` |

A stored ball looks like:

```json
{
  "type": "ball", "matchId": "demo", "seq": 42, "round": 1, "innings": 1,
  "over": 7, "overText": "7.2", "legal": true, "runs": 4, "batRuns": 4,
  "extras": null, "wicket": null, "label": "4",
  "batter": "Arjun Rathore", "nonStriker": "Dev Malhotra", "bowler": "Kunal Das",
  "score": {
    "runs": 78, "wickets": 2, "legalBalls": 44, "overs": "7.2", "runRate": 10.64,
    "innings": 1, "battingTeam": "MUM", "target": null,
    "striker": { "name": "Arjun Rathore", "runs": 41, "balls": 24 },
    "nonStriker": { "name": "Dev Malhotra", "runs": 30, "balls": 20 },
    "bowler": { "name": "Kunal Das", "balls": 14, "runs": 25, "wickets": 1 },
    "thisOver": ["1", "wd", "4"], "firstInnings": null, "result": null, "matchComplete": false
  },
  "commentary": "FOUR! Arjun Rathore finds the gap off Kunal Das. MUM 78/2 (7.2).",
  "commentarySource": "template",
  "prediction": { "open": true, "innings": 1, "over": 9, "round": 1, "oversPerInnings": 20 },
  "createdAt": "2026-12-22T10:20:00.000Z"
}
```

### WebSocket messages

Connect: `ws://127.0.0.1:4000/ws?matchId=demo&since=<last seq you have>` locally, or `wss://<service>.onrender.com/ws?...` in production (`ws://` and `http://` also work locally).

Every message is JSON with a `type`:

| `type` | When | Notes |
| --- | --- | --- |
| `hello` | Right after replay | `{ matchId, replayFrom, replayed, lastSeq, prediction, round }` |
| `ball` | Every delivery | All ball fields above; `seq` is an increasing integer. Sent to every fan of the match |
| `commentary` | When AI commentary for a ball is ready | `{ seq, round, innings, text, source }` – replaces the template line in place |
| `chat` | New accepted chat message | `{ message }` |
| `over_scored` | Over ended and predictions were scored | `{ round, innings, over, runs, bucket, complete, results }` |
| `leaderboard_updated` | Leaderboard changed | `{ round }` |
| `innings_summary` | Innings ended (rules summary first, AI version after) | `{ summary }` |
| `round_started` | Match looped to a new round | `{ round }` |
| `error` | Unknown match | The socket closes with code 4404 |

## How the pieces work

### Reconnecting fans get every missed ball

1. The browser stores the last `seq` it holds and opens `/ws?matchId=demo&since=<lastSeq>`.
2. On connect the socket joins the match room in a **paused** state: live broadcasts go into a per-client queue.
3. The server reads `balls.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 })` and sends each ball in order. Balls are persisted before they are broadcast, so anything already in the queue that is also in the database is skipped by `seq <= lastSent`.
4. The paused queue is flushed (any ball the replay did not cover), then the socket goes live. No gaps, no duplicates, order preserved.
5. `hello` reports `lastSeq` and the current prediction window. The client also refetches chat, leaderboard and its predictions because those events are not replayed.
6. If the socket cannot connect, the client polls `GET /balls?since=<lastSeq>` every 2.5 s and reconnects with backoff (0.4 s → 5 s cap). A reconnect always uses the highest `seq` the client actually holds.

### Predictions

- The open window is the *next over to begin*. Before the first ball of over N, over N is open. Once any delivery of over N is bowled (`overStarted`), over N is locked and over N+1 opens. After the first ball of the 20th over of an innings the window closes until the next innings begins.
- The window is returned by `GET /api/matches/demo` (`prediction`), by prediction responses, and inside every ball.
- `POST` accepts only `innings`/`over` matching the open window. Other cases return `409` with a `code` (`LOCKED`, `NOT_OPEN`, `DUPLICATE`).
- A unique index on `(matchId, round, userId, innings, over)` makes double predictions impossible even under concurrent requests.
- When an over ends (or an innings ends mid-over), pending picks for that over are scored against the total runs in the over, including extras.
- Leaderboard points are summed across rounds of the match. Predictions are per round, so the loop lets every fan play again.

### Grounding: how the AI is stopped from inventing stats

- **Ask the match** first tries a deterministic rule engine that reads the live state (built from stored balls): top scorer, top wicket-taker, score, run rate, target, who is batting/bowling, last over, boundaries, extras, leaderboard and player stats. These answers cannot contain anything that is not stored.
- If no rule matches and an LLM is configured, the LLM receives a JSON fact sheet and is told to use only those facts and to reply `NOT_IN_DATA` otherwise. The answer is discarded and replaced with a refusal if any number in it is not present in the fact sheet or the question.
- If no LLM is configured or the check fails, the server replies with a refusal that says the data does not hold the answer. It never guesses.
- **Commentary** is generated from the ball JSON only (batter, bowler, runs, extras, wicket, score after the ball). A generated line with an unknown number is rejected and the template line stays. Commentary is also capped at 12 concurrent calls: a backlog is skipped, not queued.
- Innings summaries use the same fact sheet and number check.
- Chat moderation is a local blocklist (with leetspeak, spaced letters and link/spam rules) plus an optional LLM classifier. A blocked message gets `422` and is not stored.

### Simulator

- T20, 20 overs, 10 wickets, two fictional teams (Mumbai Mariners, Kolkata Kites) with 11 players each.
- One delivery every `SIM_INTERVAL_MS` (default 2000 ms). When a match ends, the next tick starts a new round and bowls immediately, so the gap never exceeds the interval.
- `seq` is match-wide and keeps increasing across rounds; balls carry `round` and `innings`.
- State is persisted in the match document after every ball, so a restart continues the same match.
- Admin-only `POST /api/matches/:id/simulate` forces the next delivery immediately, optionally with `{ runs, extras, wicket }` for deterministic tests.

### Data model (MongoDB database `krikbuzz`)

| Collection | Key fields | Indexes |
| --- | --- | --- |
| `users` | `email`, `passwordHash`, `name`, `role` | unique `email` |
| `matches` | `_id: "demo"`, `seq`, `round`, `status`, `state` (full match state), teams | – |
| `balls` | `matchId`, `seq`, `round`, `innings`, `score`, `commentary` | unique `(matchId, seq)`; `(matchId, round, seq)` |
| `predictions` | `matchId`, `round`, `userId`, `innings`, `over`, `bucket`, `status`, `points`, `actualRuns`, `actualBucket` | unique `(matchId, round, userId, innings, over)`; `(matchId, round, innings, over)` |
| `chat` | `matchId`, `userId`, `name`, `text`, `createdAt` | `(matchId, createdAt)`; `(matchId, userId, createdAt)` |
| `summaries` | `matchId`, `round`, `innings`, `summary`, `highlights` | `(matchId, round, innings)` |
| `pushSubs` | `endpoint`, `keys`, `userId`, `matchId` | unique `endpoint`; `matchId` |
| `config` | `_id: "vapid"` (generated VAPID keys) | – |

## Scaling: what breaks first at 100,000 fans

Ordered by what fails first on a single instance:

1. **One socket for every fan on one Node process.** 100k connections on one process means 100k file descriptors, tens of megabytes of socket buffers and heartbeat work on one event loop. The fix: run many instances (each with `SIMULATOR_ENABLED=false` except one) behind a load balancer. WebSocket needs no sticky sessions here because the API is stateless and every instance can replay from Mongo.
2. **Fan-out cost on the event loop.** Sending one JSON string to 100k sockets per ball (every 2 s) is CPU work plus kernel buffer copies. The hub already serializes once per event and drops messages for sockets whose `bufferedAmount` exceeds 4 MB. Next steps: shard rooms across instances, put a Redis pub/sub (G1, already supported with `REDIS_URL`) or a message broker between the simulator and the hubs, and offload fan-out to a dedicated gateway tier.
3. **MongoDB write amplification from chat and predictions.** A busy chat (100k fans) is far more writes than balls. Fix: per-user rate limits already exist (5 per 10 s), add a chat queue, write-behind batching, or a dedicated chat store. The rate-limit check is a count query on an index and should become a counter.
4. **Writing the full match state to `matches` on every ball** is one document update every 2 s — fine, but with many concurrent simulated matches it becomes hot. Shard by match.
5. **Single simulator instance.** Only one instance runs the simulator (documented). For many matches, partition matches across simulator workers with a lease per match.
6. **HTTP API and auth.** Stateless JWT means horizontal scaling works; put a CDN in front of static assets and a rate limiter or WAF in front of auth and chat.

`REDIS_URL` turns on the G1 path: events are published to `krikbuzz:events`, every instance delivers to its local sockets, and the simulator can live on a different instance than the fans. Run the simulator on one instance only (`SIMULATOR_ENABLED=false` elsewhere). _The Redis path is implemented but was not run in the build environment (no Redis available)._

## Tests

```bash
npm test            # unit + contract tests (uses local MongoDB: krikbuzz_test, krikbuzz_test_contract)
npm run test:unit   # engine, scoring, moderation, Ask grounding only
```

Or run inside `backend/`: `npm test`, `npm run test:unit`.

- `backend/test/unit.test.js` — cricket engine (strike rotation, extras, over completion, wickets, all out, chase, result), prediction buckets and points, moderation rules, fact answers, LLM grounding rejection.
- `backend/test/contract.test.js` — starts a real server on an ephemeral port with a fresh test database and checks the contract end to end: health, signup/login/roles, admin-only simulate, balls `since`, **50 WebSocket clients receiving each ball in under 1 second**, reconnect replay in order with no duplicates, prediction locking/duplicate/scoring/leaderboard, chat broadcast + 422 moderation + 429 rate limit, Ask answers and refusal, per-ball scorecard correctness, innings summary with 3 highlights, and the round loop keeping `seq` increasing.

Tests always use `mongodb://127.0.0.1:27017` unless `TEST_MONGODB_URI` is set, so they never touch the app database.

There is no browser test runner. The UI was checked by hand in a Chromium preview (signup, prediction and live scoring, chat block, Ask answers, summary, reconnect after a restart). Offline PWA behaviour and wicket push were not verified in a browser.

## Known limits

- LLM features use deterministic fallbacks unless a provider key is set.
- The G1 Redis path and push notifications were not exercised live in this environment.
- Voice Ask relies on the browser's Web Speech API; the button is hidden when it is not available.
- Push notifications and service workers require `localhost` or HTTPS.
- The match loop keeps all balls forever (bounded reads: 500 without `since`, 5000 with `since`, 10 000 on WebSocket replay). A production deployment should archive old rounds.

## Project structure

```
krikbuzz/
  package.json              convenience scripts (install:all, dev:backend, dev:frontend, build, start, test)
  render.yaml               Render blueprint for the backend
  .gitignore
  backend/                  deploy on Render (root directory: backend)
    package.json
    .env.example
    src/
      index.js              entry point (friendly errors for busy port / unreachable DB)
      server.js             boot: DB, bus, hub, AI, simulator, HTTP
      app.js                Express routes (contract) + CORS
      auth.js               bcrypt + JWT + role middleware
      config.js             env config (PORT, HOST, CLIENT_ORIGIN, Mongo, LLM, Redis)
      db.js                 Mongo connection + indexes
      hub.js                WebSocket hub, replay-then-live, heartbeat
      bus.js                local / Redis pub-sub fan-out
      matchService.js       ball pipeline, predictions, leaderboard, summaries, Ask
      simulator.js          looping ball simulator
      engine/cricket.js     pure cricket engine (scoring, strike, over/innings logic)
      services/llm.js       Groq / Gemini / OpenRouter / OpenAI-compatible client
      services/ai.js        commentary, moderation, summary with grounding checks
      services/facts.js     fact sheet, rule-based answers, number verification
      services/chatGuard.js local abuse/spam rules
      services/push.js      Web Push (VAPID)
    test/                   unit.test.js, contract.test.js, helpers.js
  frontend/                 deploy on Vercel (root directory: frontend)
    package.json
    vercel.json             build/output settings, SPA rewrites, SW headers
    .env.example            VITE_API_URL, VITE_WS_URL
    vite.config.js          dev + preview proxy to :4000
    index.html
    public/                 manifest.webmanifest, sw.js, icons/
    scripts/gen-icons.mjs   dependency-free PNG icon generator
    src/
      main.jsx              React root + service worker registration
      App.jsx               layout, tabs, top bar, auth state
      hooks/useLiveMatch.js  snapshot + catch-up + WebSocket + cache
      components/           Scoreboard, BallFeed, PredictPanel, Leaderboard,
                            ChatPanel, AskPanel, AuthModal, SummaryCards,
                            PushToggle, Icons
      score.js, format.js, api.js (API_BASE + wsUrl), styles.css
```
