# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
  subgraph Client["Web Client (Vercel · React/Vite PWA)"]
    UI["Mobile-First UI\nScoreboard · Win Prob · Feed\nPredict · Chat · Ask (EN/Hinglish/HI)"]
    SW["Service Worker + localStorage\nOffline scorecard & Web Push"]
  end

  subgraph Edge["Backend API + Realtime Hub (Render · Node/Express/ws)"]
    API["REST API\n/api/auth · /api/matches\n/api/predictions · /api/chat\n/api/ask · /api/push"]
    WS["WebSocket Hub (/ws)\nPer-match rooms · replay-then-live\nSingle-serialize broadcast"]
    SIM["Ball Simulator\nAlways-live 'demo' match (≤3s)"]
    ENGINE["Pure Cricket Engine\nLegal balls · SR · RR · Win Prob"]
    AI["AI Service (FreeAI + Rules)\nCommentary · Moderation · Q&A\nverifyGrounded() gate"]
  end

  subgraph Data["Persistence & Scaling"]
    MONGO[("MongoDB\nusers · matches · balls\npredictions · chat · summaries\npushSubs · config")]
    REDIS[("Redis Pub/Sub (G1)\nkrikbuzz:events\nOptional multi-instance bus")]
    FREEAI["FreeAI API\nfreeai.com/api/v1\n(auto/chat:free)"]
  end

  UI -- "HTTPS REST (Bearer JWT)" --> API
  UI <-- "WSS /ws?matchId=demo&since=seq" --> WS
  SW -. "Offline cache / Push" .-> UI
  SIM --> ENGINE
  API --> ENGINE
  API --> MONGO
  API --> AI
  SIM --> MONGO
  SIM --> REDIS
  API --> REDIS
  REDIS --> WS
  WS -- "Replay seq > since" --> MONGO
  AI -. "Optional non-blocking" .-> FREEAI
```

## Real-Time Data & Reconnect Flow

1. Every delivery receives a monotonically increasing, match-wide `seq` (unique index on `(matchId, seq)`).
2. `matchService.recordBall()` **persists to MongoDB before broadcasting** over `bus.publish()`.
3. `hub.deliverLocal()` **serializes JSON once per room** and sends to every live socket (skipping slow consumers with `bufferedAmount > 4 MB`).
4. When a fan reconnects via `/ws?matchId=demo&since=<lastSeq>`:
   - Socket joins the match room in a **`paused`** state; live messages queue per client.
   - Server queries MongoDB `balls.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 })` and replays missed balls in order.
   - Queued live messages are flushed while skipping any `seq <= lastSent`.
   - Server emits `hello` with `lastSeq` and the current prediction window.
   - **Result**: zero gaps, zero duplicates, strict ordering.
5. Slow/optional tasks (AI commentary enhancement, innings summary LLM rewrite, Web Push notifications) run **after** the ball is broadcast, so live score updates never wait on external APIs.

## Data Model (MongoDB — database `krikbuzz`)

| Collection | Key Fields | Indexes & Invariants |
| --- | --- | --- |
| `users` | `email`, `passwordHash` (bcrypt), `name`, `role` (`fan` \| `admin`), `createdAt` | Unique `email`. Self-signup always assigns `fan`. |
| `matches` | `_id` (`"demo"`), `seq`, `round`, `status`, `state` (full live state), `teams`, `venue` | Single authoritative snapshot for fast boot & restarts. |
| `balls` | `matchId`, `seq`, `round`, `innings`, `over`, `overText`, `legal`, `runs`, `extras`, `wicket`, `score`, `commentary`, `commentaryByLang` (`en`/`hinglish`/`hi`), `winProb` | Unique `(matchId, seq)`; `(matchId, round, seq)`. Immutable history except async AI commentary patch. |
| `predictions` | `matchId`, `round`, `userId`, `innings`, `over`, `bucket` (`0-5`/`6-10`/`11+`), `status`, `points`, `actualRuns`, `actualBucket` | Unique `(matchId, round, userId, innings, over)` prevents double predictions even under race conditions; `(matchId, round, innings, over)` for fast over-end scoring. |
| `chat` | `matchId`, `userId`, `name`, `text`, `createdAt`, `moderatedBy` | `(matchId, createdAt)` for history; `(matchId, userId, createdAt)` for 5/10s rolling rate limit. Blocked messages are never stored. |
| `summaries` | `matchId`, `round`, `innings`, `title`, `summary`, `highlights[3]`, `source` | `(matchId, round, innings)`. Generated at every innings end. |
| `pushSubs` | `endpoint`, `keys` (`p256dh`, `auth`), `userId`, `matchId` | Unique `endpoint`; `matchId`. Dead endpoints (`404`/`410`) pruned automatically. |
| `config` | `_id: "vapid"`, `publicKey`, `privateKey` | Persisted VAPID keypair so push subscriptions survive restarts. |

## AI Guardrails & Grounding Architecture

- **Fact-First "Ask the Match"**:
  1. Common intents (score, top scorer, top wicket-taker, run rate, target, fall of wickets, last over, boundaries, extras, leaderboard, player stats) are answered **deterministically** from the stored state snapshot in `en`, `hinglish`, or `hi`.
  2. Open-ended questions go to **FreeAI** (`https://www.freeai.com/api/v1`, model `auto/chat:free`) with strict JSON facts and an instruction to return `NOT_IN_DATA` if unsupported.
  3. **`verifyGrounded(text, facts, question)`** parses every numeric token in the LLM output and rejects the reply if any number does not exist in the fact sheet or question.
- **Deterministic Win Probability**:
  - Computed from runs, wickets in hand, legal balls remaining, and chase target inside `engine/cricket.js`. Zero LLM involvement → impossible to hallucinate.
- **Moderation Pipeline**:
  - Fast local rules (`chatGuard.js`: slurs, threats, leetspeak, spaced letters, link spam, all-caps shouting) run before any network call.
  - Optional FreeAI context classifier runs second. Either blocking returns **HTTP 422** without writing to MongoDB.

## Key Engineering Trade-offs

| Decision | Chosen Approach | Trade-off / Why |
| --- | --- | --- |
| **Persistence vs. latency** | Persist ball to MongoDB *before* WS broadcast | Adds ~2–10 ms write latency, but guarantees a reconnecting client can always replay every ball that was broadcast. |
| **LLM reliability** | Non-blocking FreeAI enhancement + deterministic grounded fallback | Never blocks the live ball feed (< 1 s fan-out even when LLM times out or has no key). Slightly simpler phrasing when upstream is down. |
| **Prediction locking** | Lock on `overStarted` (first delivery of the over) + unique compound index | Eliminates clock-skew disputes and concurrent double-submit races; enforced entirely on the server. |
| **Single simulator** | Run `SIMULATOR_ENABLED=true` on one instance only | Avoids duplicate balls in multi-instance setups; G1 Redis pub/sub (`REDIS_URL`) fans out to all stateless WS instances. |
| **Replay source** | Query MongoDB `balls` on reconnect | Simple and durable across restarts; at 100k simultaneous reconnects, this would need a hot-tail in-memory/Redis ring buffer. |
| **Single serialization** | `hub.deliverLocal()` stringifies JSON once per room | Cuts CPU and GC pressure drastically compared to serializing per socket. |
| **Auth** | Stateless Bearer JWT + bcrypt | Works cleanly across separate Vercel + Render origins without cookie/SameSite friction. |

## What Breaks First at 100,000 Fans

1. **Single-node WebSocket memory / file descriptors**: One Node event loop cannot comfortably hold 100k TLS sockets + heartbeats. → Scale horizontally behind an L4/L7 load balancer with `REDIS_URL` pub/sub (G1).
2. **MongoDB replay storm on reconnect**: If a network blip drops 50k fans together, 50k concurrent `balls.find({ seq: { $gt: since } })` queries hit Mongo. → Add a hot-tail ring buffer in memory/Redis for recent balls + jittered client reconnect backoff.
3. **Single-channel Redis pub/sub**: One hot channel saturates when chat + balls + commentary share it. → Partition channels by `matchId` or move to Redis Streams / NATS / Kafka.
4. **Chat write amplification**: 5 msgs / 10 s × 100k active fans = high write rate and count queries for rate limiting. → Move rate limits to Redis atomic sliding-window counters and batch chat persistence.
5. **Single simulator worker**: Fine for 1 demo match; for thousands of matches, shard simulation across workers using distributed leases.
