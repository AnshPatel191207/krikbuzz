import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startTestServer, makeApi, signup, login, uniqueEmail } from './helpers.js';

let srv;
let api;
let adminToken;

function openWs(url, { since = 0, matchId = 'demo' } = {}) {
  const ws = new WebSocket(`${url}/ws?matchId=${matchId}&since=${since}`);
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    messages.push(m);
    for (const w of [...waiters]) {
      if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(m);
      }
    }
  });
  const waitFor = (pred, timeoutMs = 4000) => {
    const found = messages.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve: null };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);
      w.resolve = (m) => {
        clearTimeout(timer);
        resolve(m);
      };
      waiters.push(w);
    });
  };
  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return { ws, messages, waitFor, opened, close: () => ws.close() };
}

before(async () => {
  srv = await startTestServer({ mongoDb: 'krikbuzz_test_contract' });
  api = makeApi(srv.url);
  const admin = await login(api, srv.config.adminEmail, srv.config.adminPassword);
  adminToken = admin.token;
});

after(async () => {
  await srv.close();
});

test('GET /api/health returns ok', async () => {
  const res = await api.get('/api/health', { token: null });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('auth: signup, login, duplicate email, bad credentials, bearer /me', async () => {
  const email = uniqueEmail('auth');
  const s1 = await api.post('/api/auth/signup', { email, password: 'secret123', name: 'Asha Fan', role: 'admin' }, { token: null });
  assert.equal(s1.status, 201);
  assert.ok(s1.body.token);
  assert.equal(s1.body.user.email, email);
  assert.equal(s1.body.user.name, 'Asha Fan');
  assert.equal(s1.body.user.role, 'fan', 'role in the request body must be ignored');

  const dup = await api.post('/api/auth/signup', { email, password: 'secret123', name: 'Copy Cat' }, { token: null });
  assert.equal(dup.status, 409);

  const bad = await api.post('/api/auth/login', { email, password: 'wrong-password' }, { token: null });
  assert.equal(bad.status, 401);

  const ok = await api.post('/api/auth/login', { email, password: 'secret123' }, { token: null });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.role, 'fan');

  const me = await api.get('/api/auth/me', { token: ok.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);

  const noToken = await api.get('/api/auth/me', { token: null });
  assert.equal(noToken.status, 401);
  const junkToken = await api.get('/api/auth/me', { token: 'not-a-real-token' });
  assert.equal(junkToken.status, 401);

  const admin = await api.post('/api/auth/login', { email: srv.config.adminEmail, password: srv.config.adminPassword }, { token: null });
  assert.equal(admin.status, 200);
  assert.equal(admin.body.user.role, 'admin');

  const shortPw = await api.post('/api/auth/signup', { email: uniqueEmail('weak'), password: '123', name: 'Weak' }, { token: null });
  assert.equal(shortPw.status, 400);
});

test('roles: /simulate is admin only, enforced on the server', async () => {
  const fan = await signup(api, 'Fan One', uniqueEmail('roles'));
  void fan;
  const anon = await api.post('/api/matches/demo/simulate', {}, { token: null });
  assert.equal(anon.status, 401);

  const fanRes = await api.post('/api/matches/demo/simulate', {}, { token: fan.token });
  assert.equal(fanRes.status, 403);

  const adminRes = await api.post('/api/matches/demo/simulate', {}, { token: adminToken });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.body.ok, true);
  assert.equal(adminRes.body.ball.type, 'ball');
  assert.ok(Number.isInteger(adminRes.body.ball.seq));

  const missing = await api.post('/api/matches/nope/simulate', {}, { token: adminToken });
  assert.equal(missing.status, 404);
});

test('matches list and sequenced balls feed', async () => {
  const list = await api.get('/api/matches', { token: null });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body));
  const demo = list.body.find((m) => m.id === 'demo');
  assert.ok(demo, 'demo match exists');
  assert.equal(demo.status, 'live');
  assert.ok(demo.prediction, 'prediction window is exposed');
  assert.ok(Array.isArray(list.body[0].teams));

  const first = await api.get('/api/matches/demo/balls?since=0', { token: null });
  assert.equal(first.status, 200);
  assert.ok(Array.isArray(first.body.balls));
  assert.ok(first.body.balls.length >= 1);
  const prevSeq = first.body.balls[first.body.balls.length - 1].seq;

  const sim = await api.post('/api/matches/demo/simulate', { runs: 4 }, { token: adminToken });
  assert.equal(sim.status, 200);
  assert.equal(sim.body.ball.seq, prevSeq + 1);
  assert.equal(sim.body.ball.runs, 4);

  const after = await api.get(`/api/matches/demo/balls?since=${prevSeq}`, { token: null });
  assert.equal(after.body.balls.length, 1);
  assert.equal(after.body.balls[0].seq, prevSeq + 1);

  const none = await api.get('/api/matches/demo/balls?since=999999', { token: null });
  assert.deepEqual(none.body.balls, []);

  const notFound = await api.get('/api/matches/nope/balls?since=0', { token: null });
  assert.equal(notFound.status, 404);
});

test('WebSocket: 50 clients receive every ball within 1 second', async () => {
  const snapshot = await api.get('/api/matches/demo/balls?since=0', { token: null });
  const lastSeq = snapshot.body.balls[snapshot.body.balls.length - 1].seq;

  const clients = [];
  for (let i = 0; i < 50; i += 1) clients.push(openWs(srv.url, { since: lastSeq }));
  await Promise.all(clients.map((c) => c.opened));
  await Promise.all(clients.map((c) => c.waitFor((m) => m.type === 'hello')));

  const t0 = Date.now();
  const sim = await api.post('/api/matches/demo/simulate', { runs: 1 }, { token: adminToken });
  const expectedSeq = sim.body.ball.seq;
  assert.equal(expectedSeq, lastSeq + 1);

  const arrivals = await Promise.all(clients.map((c) => c.waitFor((m) => m.type === 'ball' && m.seq === expectedSeq)));
  const elapsed = Date.now() - t0;
  assert.equal(arrivals.length, 50);
  for (const m of arrivals) {
    assert.equal(m.type, 'ball');
    assert.equal(m.seq, expectedSeq);
    assert.equal(m.runs, 1);
    assert.ok(m.score && typeof m.score.runs === 'number');
  }
  assert.ok(elapsed < 1000, `fan-out took ${elapsed} ms (must be under 1000 ms)`);

  // A second ball reaches the same 50 sockets too.
  await api.post('/api/matches/demo/simulate', { runs: 2 }, { token: adminToken });
  const second = await Promise.all(clients.map((c) => c.waitFor((m) => m.type === 'ball' && m.seq === expectedSeq + 1)));
  assert.equal(second.length, 50);
  for (const c of clients) c.close();
});

test('WebSocket: reconnect with last seq replays missed balls in order, then live', async () => {
  const all = await api.get('/api/matches/demo/balls?since=0', { token: null });
  const storedSeqs = all.body.balls.map((b) => b.seq);
  const latest = storedSeqs[storedSeqs.length - 1];

  // Fresh client from 0 gets every stored ball in order before hello.
  const c1 = openWs(srv.url, { since: 0 });
  await c1.opened;
  const hello = await c1.waitFor((m) => m.type === 'hello');
  const replayed = c1.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
  assert.deepEqual(replayed, storedSeqs, 'replay is complete and in order');
  assert.equal(hello.lastSeq, latest);
  assert.equal(hello.replayed, storedSeqs.length);

  // Receive live balls, then drop the connection.
  await api.post('/api/matches/demo/simulate', { runs: 0 }, { token: adminToken });
  const live1 = await c1.waitFor((m) => m.type === 'ball' && m.seq === latest + 1);
  const lastSeen = live1.seq;
  c1.close();
  await new Promise((r) => setTimeout(r, 100));

  // Two balls happen while the fan is offline.
  const m1 = await api.post('/api/matches/demo/simulate', { runs: 1 }, { token: adminToken });
  const m2 = await api.post('/api/matches/demo/simulate', { runs: 2 }, { token: adminToken });
  assert.equal(m1.body.ball.seq, lastSeen + 1);
  assert.equal(m2.body.ball.seq, lastSeen + 2);

  // Reconnect with the last seq the fan saw.
  const c2 = openWs(srv.url, { since: lastSeen });
  await c2.opened;
  const hello2 = await c2.waitFor((m) => m.type === 'hello');
  const missed = c2.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
  assert.deepEqual(missed, [lastSeen + 1, lastSeen + 2], 'missed balls replayed in order before live');
  assert.equal(hello2.replayed, 2);

  // A new live ball arrives after the replay, with no duplicates.
  await api.post('/api/matches/demo/simulate', { runs: 3 }, { token: adminToken });
  await c2.waitFor((m) => m.type === 'ball' && m.seq === lastSeen + 3);
  const seqs = c2.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
  assert.deepEqual(seqs, [lastSeen + 1, lastSeen + 2, lastSeen + 3]);
  c2.close();
});

test('predictions: lock at over start, one per fan per over, scored after the over, live leaderboard', async () => {
  // Move to a clean over boundary: finish the current over if it has started.
  let snap = await api.get('/api/matches/demo', { token: null });
  let state = snap.body.match.state;
  let guard = 0;
  while (state.current.overStarted && guard < 8) {
    await api.post('/api/matches/demo/simulate', { runs: 0 }, { token: adminToken });
    snap = await api.get('/api/matches/demo', { token: null });
    state = snap.body.match.state;
    guard += 1;
  }
  assert.equal(snap.body.match.prediction.open, true);
  const win = snap.body.match.prediction;
  const innings = win.innings;
  const over = win.over;

  const p1 = await signup(api, 'Predictor One', uniqueEmail('p1'));
  const p2 = await signup(api, 'Predictor Two', uniqueEmail('p2'));
  const p3 = await signup(api, 'Predictor Three', uniqueEmail('p3'));

  // Unauthenticated is rejected.
  const anon = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, { token: null });
  assert.equal(anon.status, 401);

  // Invalid bucket is rejected.
  const badBucket = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '20+' }, { token: p1.token });
  assert.equal(badBucket.status, 400);

  const a1 = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, { token: p1.token });
  assert.equal(a1.status, 201);
  assert.equal(a1.body.prediction.bucket, '6-10');
  assert.equal(a1.body.prediction.status, 'pending');

  // One prediction per fan per over.
  const dup = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '0-5' }, { token: p1.token });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'DUPLICATE');

  const b1 = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, { token: p2.token });
  assert.equal(b1.status, 201);
  const c1 = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '0-5' }, { token: p3.token });
  assert.equal(c1.status, 201);

  // Not open yet for a later over.
  const later = await api.post('/api/matches/demo/predictions', { innings, over: over + 1, bucket: '6-10' }, { token: p1.token });
  assert.equal(later.status, 409);
  assert.equal(later.body.code, 'NOT_OPEN');

  // First ball of the over locks it.
  const firstBall = await api.post('/api/matches/demo/simulate', { runs: 0 }, { token: adminToken });
  assert.equal(firstBall.body.ball.over, over);
  const locked = await api.post('/api/matches/demo/predictions', { innings, over, bucket: '6-10' }, { token: p3.token });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.code, 'LOCKED');

  // Now the next over is open; p1 can predict it.
  const nextOpen = await api.post('/api/matches/demo/predictions', { innings, over: over + 1, bucket: '11+' }, { token: p1.token });
  assert.equal(nextOpen.status, 201);

  // Five more balls: 5 x 2 = 10 runs in the over (0 + 2 + 2 + 2 + 2 + 2) -> bucket 6-10.
  for (let i = 0; i < 5; i += 1) {
    const r = await api.post('/api/matches/demo/simulate', { runs: 2 }, { token: adminToken });
    assert.equal(r.status, 200);
  }

  const mine1 = await api.get('/api/matches/demo/predictions/me', { token: p1.token });
  assert.equal(mine1.status, 200);
  const scored1 = mine1.body.predictions.find((p) => p.innings === innings && p.over === over);
  assert.equal(scored1.status, 'scored');
  assert.equal(scored1.actualRuns, 10);
  assert.equal(scored1.actualBucket, '6-10');
  assert.equal(scored1.points, 10, 'exact bucket = 10 points');
  const pending1 = mine1.body.predictions.find((p) => p.over === over + 1);
  assert.equal(pending1.status, 'pending');

  const mine3 = await api.get('/api/matches/demo/predictions/me', { token: p3.token });
  const scored3 = mine3.body.predictions.find((p) => p.innings === innings && p.over === over);
  assert.equal(scored3.points, 3, 'adjacent bucket = 3 points');
  assert.equal(scored3.actualBucket, '6-10');

  const lb = await api.get('/api/matches/demo/leaderboard', { token: null });
  assert.equal(lb.status, 200);
  const board = lb.body.leaderboard;
  const row1 = board.find((r) => r.name === 'Predictor One');
  const row2 = board.find((r) => r.name === 'Predictor Two');
  const row3 = board.find((r) => r.name === 'Predictor Three');
  assert.equal(row1.points, 10);
  assert.equal(row2.points, 10);
  assert.equal(row3.points, 3);
  assert.ok(row1.rank < row3.rank);
  assert.equal(row1.exact, 1);

  // Scorecard state stays correct after the over.
  snap = await api.get('/api/matches/demo', { token: null });
  const inn = snap.body.match.state.current;
  assert.equal(inn.legalBalls % 6, 0, 'over finished cleanly');
  assert.equal(snap.body.match.prediction.open, true);
  assert.equal(snap.body.match.prediction.over, inn.overNo);
});

test('chat: realtime broadcast, moderation (422), rate limit (429)', async () => {
  const fanA = await signup(api, 'Chat Fan A', uniqueEmail('ca'));
  const fanB = await signup(api, 'Chat Fan B', uniqueEmail('cb'));

  const ws = openWs(srv.url, { since: 999999 });
  await ws.opened;
  await ws.waitFor((m) => m.type === 'hello');

  const ok = await api.post('/api/matches/demo/chat', { text: 'What a shot by Rathore!' }, { token: fanA.token });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.message.text, 'What a shot by Rathore!');
  const live = await ws.waitFor((m) => m.type === 'chat' && m.message.text === 'What a shot by Rathore!');
  assert.equal(live.message.name, 'Chat Fan A');

  // AI moderation blocks abuse.
  const abuse = await api.post('/api/matches/demo/chat', { text: 'You are an idiot and a stupid loser' }, { token: fanB.token });
  assert.equal(abuse.status, 422);
  assert.equal(abuse.body.code, 'MODERATION_BLOCKED');
  const abuse2 = await api.post('/api/matches/demo/chat', { text: 'madarchod umpire' }, { token: fanB.token });
  assert.equal(abuse2.status, 422);

  // Empty message.
  const empty = await api.post('/api/matches/demo/chat', { text: '   ' }, { token: fanA.token });
  assert.equal(empty.status, 400);

  // Unauthenticated chat is rejected.
  const anon = await api.post('/api/matches/demo/chat', { text: 'hello' }, { token: null });
  assert.equal(anon.status, 401);

  // Rate limit: 5 messages per 10 seconds. Blocked messages do not count.
  for (let i = 1; i <= 5; i += 1) {
    const r = await api.post('/api/matches/demo/chat', { text: `Go Mariners ${i}` }, { token: fanB.token });
    assert.equal(r.status, 201, `message ${i} should pass`);
  }
  const limited = await api.post('/api/matches/demo/chat', { text: 'Go Mariners 6' }, { token: fanB.token });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'RATE_LIMITED');
  assert.ok(limited.body.retryAfterMs > 0);

  // History contains only accepted messages.
  const hist = await api.get('/api/matches/demo/chat?limit=50', { token: null });
  assert.equal(hist.status, 200);
  const texts = hist.body.messages.map((m) => m.text);
  assert.ok(texts.includes('What a shot by Rathore!'));
  assert.ok(texts.includes('Go Mariners 5'));
  assert.ok(!texts.some((t) => /idiot|madarchod/i.test(t)), 'blocked messages are not stored');
  assert.ok(!texts.includes('Go Mariners 6'));
  ws.close();
});

test('Ask the match: grounded answers from stored data, refuses the rest', async () => {
  const snap = await api.get('/api/matches/demo', { token: null });
  const state = snap.body.match.state;
  const inn = state.current;
  const inns = [state.previous, state.current].filter(Boolean);
  // Expected top scorer computed independently from the state.
  let top = null;
  for (const i of inns) {
    for (let idx = 0; idx < i.nextBatter; idx += 1) {
      const b = i.batters[idx];
      if (!top || b.runs > top.runs) top = { name: b.name, runs: b.runs, balls: b.balls };
    }
  }

  const score = await api.post('/api/matches/demo/ask', { question: 'What is the score?' }, { token: null });
  assert.equal(score.status, 200);
  assert.match(score.body.answer, /Mumbai Mariners|Kolkata Kites/);
  assert.ok(score.body.answer.includes(`${inn.runs}/${inn.wickets}`), 'score answer matches stored state');
  assert.ok(score.body.answer.includes(`${inn.legalBalls}`) || score.body.answer.includes('/'), 'mentions balls or overs');
  assert.equal(score.body.source, 'data');

  const topAns = await api.post('/api/matches/demo/ask', { question: 'Who is the top scorer?' }, { token: null });
  assert.equal(topAns.status, 200);
  assert.ok(topAns.body.answer.includes(top.name), `answer names the top scorer (${top.name})`);
  assert.ok(topAns.body.answer.includes(`${top.runs} runs`), 'answer states the exact stored runs');

  const rr = await api.post('/api/matches/demo/ask', { question: 'What is the run rate?' }, { token: null });
  assert.equal(rr.status, 200);
  assert.match(rr.body.answer, /runs per over/i);

  const target = await api.post('/api/matches/demo/ask', { question: 'What is the target?' }, { token: null });
  assert.equal(target.status, 200);
  assert.match(target.body.answer, /first innings is still in progress|need \d+ runs/);

  const nonsense = await api.post('/api/matches/demo/ask', { question: 'What is the weather on Mars?' }, { token: null });
  assert.equal(nonsense.status, 200);
  assert.match(nonsense.body.answer, /stored match data/i, 'refuses questions the data cannot answer');
  assert.equal(nonsense.body.source, 'refusal');

  const missingQuestion = await api.post('/api/matches/demo/ask', {}, { token: null });
  assert.equal(missingQuestion.status, 400);

  const badMatch = await api.post('/api/matches/nope/ask', { question: 'What is the score?' }, { token: null });
  assert.equal(badMatch.status, 404);
});

test('ball feed is correct to the ball: score snapshots, overs (legal balls only) and run rate', async () => {
  const res = await api.get('/api/matches/demo/balls?since=0', { token: null });
  const all = res.body.balls;
  assert.ok(all.length > 10);
  const perInnings = new Map();
  let prevSeq = 0;
  for (const b of all) {
    assert.ok(b.seq > prevSeq, 'seq increases');
    prevSeq = b.seq;
    const key = `${b.round}-${b.innings}`;
    const acc = perInnings.get(key) || { runs: 0, wickets: 0, legal: 0 };
    acc.runs += b.runs;
    acc.wickets += b.wicket ? 1 : 0;
    acc.legal += b.legal ? 1 : 0;
    perInnings.set(key, acc);
    assert.equal(b.score.runs, acc.runs, `runs after seq ${b.seq}`);
    assert.equal(b.score.wickets, acc.wickets, `wickets after seq ${b.seq}`);
    assert.equal(b.score.legalBalls, acc.legal, `legal balls after seq ${b.seq}`);
    assert.equal(b.score.overs, `${Math.floor(acc.legal / 6)}.${acc.legal % 6}`, `overs text after seq ${b.seq}`);
    const expectedRR = acc.legal ? Math.round((acc.runs / (acc.legal / 6)) * 100) / 100 : 0;
    assert.equal(b.score.runRate, expectedRR, `run rate after seq ${b.seq}`);
    assert.ok(typeof b.commentary === 'string' && b.commentary.length > 0, 'every ball has commentary');
  }
});

test('G2: innings summary with 3 highlights when an innings ends', async () => {
  // Bowl out the rest of innings 1 with 1 run per ball until it ends.
  let snap = await api.get('/api/matches/demo', { token: null });
  let guard = 0;
  while (!snap.body.match.state.previous && guard < 130) {
    await srv.matchService.recordBall('demo', { batRuns: 1 });
    snap = await api.get('/api/matches/demo', { token: null });
    guard += 1;
  }
  const state = snap.body.match.state;
  assert.ok(state.previous, 'first innings ended');
  assert.equal(state.innings, 2);
  assert.equal(state.target, state.previous.runs + 1);
  assert.equal(snap.body.match.prediction.innings, 2);
  assert.equal(snap.body.match.prediction.over, 1);
  assert.equal(snap.body.match.prediction.open, true);

  let summaries = [];
  for (let i = 0; i < 20; i += 1) {
    const res = await api.get('/api/matches/demo/summaries', { token: null });
    summaries = res.body.summaries;
    if (summaries.length) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(summaries.length, 1);
  const s = summaries[0];
  assert.equal(s.innings, 1);
  assert.equal(s.highlights.length, 3);
  assert.equal(s.round, 1);
  assert.ok(s.summary.includes('Mumbai Mariners'));
  assert.ok(s.summary.includes(`${state.previous.runs}/${state.previous.wickets}`));
  assert.ok(['rules', 'ai'].includes(s.source));
});

test('predictions open again for the second innings and a new round keeps seq increasing', async () => {
  const fan = await signup(api, 'Second Innings Fan', uniqueEmail('inn2'));
  const snap = await api.get('/api/matches/demo', { token: null });
  const win = snap.body.match.prediction;
  assert.equal(win.innings, 2);
  assert.equal(win.over, 1);
  const res = await api.post('/api/matches/demo/predictions', { innings: 2, over: 1, bucket: '0-5' }, { token: fan.token });
  assert.equal(res.status, 201);

  // Old innings prediction is locked.
  const oldInn = await api.post('/api/matches/demo/predictions', { innings: 1, over: 19, bucket: '0-5' }, { token: fan.token });
  assert.equal(oldInn.status, 409);

  // Finish the match quickly: simulate until the state completes, then trigger one more ball
  // which must start round 2 with a higher seq.
  const before = (await api.get('/api/matches/demo/balls?since=0', { token: null })).body.balls;
  const lastSeq = before[before.length - 1].seq;
  let guard = 0;
  while (srv.matchService.getState('demo').status !== 'completed' && guard < 200) {
    await srv.matchService.recordBall('demo', { batRuns: 1 });
    guard += 1;
  }
  assert.equal(srv.matchService.getState('demo').status, 'completed');
  const round1 = srv.matchService.getState('demo').round;

  const next = await api.post('/api/matches/demo/simulate', {}, { token: adminToken });
  assert.equal(next.status, 200);
  assert.equal(next.body.ball.round, round1 + 1);
  assert.equal(next.body.ball.innings, 1);
  assert.ok(next.body.ball.seq > lastSeq, 'seq keeps increasing across rounds');

  const after = await api.get(`/api/matches/demo/balls?since=${lastSeq}`, { token: null });
  assert.ok(after.body.balls.length >= 1);
  const seqs = after.body.balls.map((b) => b.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'balls after since are ordered');

  const snap2 = await api.get('/api/matches/demo', { token: null });
  assert.equal(snap2.body.match.round, round1 + 1);
  assert.equal(snap2.body.match.state.innings, 1);
  assert.equal(snap2.body.match.prediction.open, true);
});

test('push notification endpoints enforce auth and expose key status', async () => {
  const keyRes = await api.get('/api/push/key', { token: null });
  assert.equal(keyRes.status, 200);
  assert.equal(typeof keyRes.body.enabled, 'boolean');
  assert.equal(typeof keyRes.body.key, 'string');

  const unauthSub = await api.post('/api/push/subscribe', {}, { token: null });
  assert.equal(unauthSub.status, 401);

  const unauthUnsub = await api.post('/api/push/unsubscribe', { endpoint: 'https://example.com' }, { token: null });
  assert.equal(unauthUnsub.status, 401);

  const fan = await signup(api, 'Push Fan', uniqueEmail('push'));
  const unsub = await api.post('/api/push/unsubscribe', { endpoint: 'https://example.com/none' }, { token: fan.token });
  assert.equal(unsub.status, 200);
  assert.equal(unsub.body.ok, true);
});
