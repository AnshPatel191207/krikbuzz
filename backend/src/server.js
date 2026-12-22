import http from 'node:http';
import { loadConfig } from './config.js';
import { closeDb, connectDb, ensureIndexes } from './db.js';
import { createLLM } from './services/llm.js';
import { createAI } from './services/ai.js';
import { createPushService } from './services/push.js';
import { createBus } from './bus.js';
import { attachWebSocket, createHub } from './hub.js';
import { createMatchService } from './matchService.js';
import { createSimulator } from './simulator.js';
import { createApp } from './app.js';

/**
 * Boot the complete Krikbuzz server. Returns handles so tests can start an
 * isolated instance on port 0 with its own database and no simulator.
 */
export async function startServer(overrides = {}) {
  const base = loadConfig();
  const config = {
    ...base,
    ...overrides,
    llm: overrides.llm ? { ...base.llm, ...overrides.llm } : base.llm,
  };
  const pushEnabled = overrides.pushEnabled !== undefined ? overrides.pushEnabled : true;
  const db = await connectDb({ mongoUri: config.mongoUri, mongoDb: config.mongoDb });
  if (overrides.freshDb) {
    await db.dropDatabase();
    await ensureIndexes(db);
  }

  const hub = createHub();
  const bus = createBus({ redisUrl: config.redisUrl });
  await bus.init((matchId, message) => hub.deliverLocal(matchId, message));

  const llm = overrides.llmInstance || createLLM(config.llm);
  const ai = createAI({ llm });
  const push = createPushService({ db, enabled: pushEnabled });
  if (pushEnabled) await push.init();

  const matchService = createMatchService({ db, config, bus, ai, push });
  await matchService.init();

  const app = createApp({ config, db, matchService, hub, bus, ai, push, llm });
  const server = http.createServer(app);
  const ws = attachWebSocket(server, { hub, db, matchService });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  const port = server.address().port;
  const url = `http://${config.host}:${port}`;

  let simulator = null;
  if (config.simulatorEnabled) {
    simulator = createSimulator({ matchService, intervalMs: config.simIntervalMs });
    simulator.start();
  }

  const close = async () => {
    simulator?.stop();
    await ws.close();
    await new Promise((resolve) => server.close(resolve));
    await bus.close();
    await closeDb();
  };

  return { app, server, config, url, port, hub, bus, ai, llm, push, matchService, simulator, ws, db, close };
}
