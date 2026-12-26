import { WebSocketServer, WebSocket } from 'ws';

/**
 * WebSocket hub.
 *
 * One room per match. `deliverLocal` fans a message out to every socket in the
 * room. A client that is still replaying missed balls is "paused": live
 * messages go into its per-client queue until the replay finishes, then the
 * queue is flushed so the client sees missed balls in order, then live ones,
 * with no duplicates and no gaps.
 */
export function createHub() {
  const rooms = new Map(); // matchId -> Set<client>
  const stats = { connections: 0, sent: 0 };

  function add(client) {
    let room = rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      rooms.set(client.matchId, room);
    }
    room.add(client);
    stats.connections += 1;
  }

  function remove(client) {
    const room = rooms.get(client.matchId);
    if (!room) return;
    if (room.delete(client)) stats.connections = Math.max(0, stats.connections - 1);
    if (room.size === 0) rooms.delete(client.matchId);
  }

  function sendTo(client, message) {
    const ws = client.ws;
    if (ws.readyState !== WebSocket.OPEN) return false;
    // Slow consumer guard: drop messages instead of buffering without limit.
    if (ws.bufferedAmount > 4 * 1024 * 1024) return false;
    const data = typeof message === 'string' ? message : JSON.stringify(message);
    try {
      ws.send(data, () => {});
      stats.sent += 1;
    } catch {
      return false;
    }
    return true;
  }

  /** Sync fan-out to all local sockets of a match. */
  function deliverLocal(matchId, message) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return 0;
    const serialized = typeof message === 'string' ? message : JSON.stringify(message);
    let count = 0;
    for (const client of room) {
      if (client.paused) {
        client.queue.push(message);
        if (client.queue.length > 5000) client.queue.shift();
        continue;
      }
      if (sendTo(client, serialized)) count += 1;
    }
    return count;
  }

  function roomSize(matchId) {
    return rooms.get(matchId)?.size || 0;
  }

  return { rooms, add, remove, sendTo, deliverLocal, roomSize, stats };
}

/**
 * Attach the /ws endpoint to an HTTP server.
 * URL: /ws?matchId=<id>&since=<seq>
 */
export function attachWebSocket(server, { hub, db, matchService }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4096 });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, url));
  });

  wss.on('connection', (ws, _req, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceRaw = Number.parseInt(url.searchParams.get('since') ?? '0', 10);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;

    if (!matchService.hasMatch(matchId)) {
      hub.sendTo({ ws }, { type: 'error', error: 'Match not found', code: 'MATCH_NOT_FOUND' });
      ws.close(4404, 'Match not found');
      return;
    }

    const client = { ws, matchId, paused: true, queue: [], lastSeq: since, connectedAt: Date.now(), isAlive: true };
    hub.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('message', (raw) => {
      // Clients do not need to send anything, but answer simple pings.
      if (raw.length > 512) return;
      const text = raw.toString();
      if (text === 'ping' || text === '{"type":"ping"}') {
        hub.sendTo(client, { type: 'pong', t: Date.now() });
      }
    });
    ws.on('close', () => hub.remove(client));
    ws.on('error', () => hub.remove(client));

    replayThenLive(client, since).catch(() => {
      client.paused = false;
      client.queue = [];
    });
  });

  async function replayThenLive(client, since) {
    let last = since;
    let replayed = 0;
    try {
      // 1. Read every stored ball after the client's last seq, in order.
      const missed = await db
        .collection('balls')
        .find({ matchId: client.matchId, seq: { $gt: since } })
        .sort({ seq: 1 })
        .limit(10000)
        .toArray();
      for (const ball of missed) {
        delete ball._id;
        hub.sendTo(client, ball);
        if (ball.seq > last) last = ball.seq;
        replayed += 1;
      }
    } catch (err) {
      console.error('[ws] replay failed', err?.message || err);
    }

    // 2. Flush everything that arrived live while we were replaying.
    //    Skip any ball (or commentary tied to a ball) that the replay already covered.
    const queued = client.queue;
    client.queue = [];
    for (const msg of queued) {
      if (msg && typeof msg.seq === 'number' && msg.seq <= last) continue;
      hub.sendTo(client, msg);
      if (msg && typeof msg.seq === 'number' && msg.seq > last) last = msg.seq;
    }
    client.lastSeq = last;
    client.paused = false;

    const snapshot = matchService.publicMatch(client.matchId);
    hub.sendTo(client, {
      type: 'hello',
      matchId: client.matchId,
      replayFrom: since,
      replayed,
      lastSeq: last,
      prediction: snapshot?.prediction || null,
      round: snapshot?.round ?? null,
    });
  }

  // Heartbeat: drop dead connections so rooms do not leak memory.
  const heartbeat = setInterval(() => {
    for (const room of hub.rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          hub.remove(client);
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          hub.remove(client);
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));

  return { wss, close: () => new Promise((resolve) => wss.close(() => resolve())) };
}
