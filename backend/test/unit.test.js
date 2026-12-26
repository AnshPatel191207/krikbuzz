import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OVERS_PER_INNINGS,
  applyBall,
  bucketForRuns,
  computeWinProbability,
  createMatchState,
  oversText,
  pointsForPrediction,
  randomOutcome,
  runRate,
  templateCommentary,
  templateCommentaryLocalized,
} from '../src/engine/cricket.js';
import { moderateLocal, normalize } from '../src/services/chatGuard.js';
import { answerFromData, askMatch, buildFacts, verifyGrounded, REFUSAL } from '../src/services/facts.js';
import { createBus } from '../src/bus.js';
import { createHub } from '../src/hub.js';
import { createLLM } from '../src/services/llm.js';

function play(state, input, seq) {
  return applyBall(state, input, { seq, matchId: 'demo' });
}

test('new match starts at 0/0 with open prediction over 1', () => {
  const s = createMatchState(1);
  assert.equal(s.innings, 1);
  assert.equal(s.current.runs, 0);
  assert.equal(s.current.wickets, 0);
  assert.equal(s.current.legalBalls, 0);
  assert.equal(oversText(s.current.legalBalls), '0.0');
  assert.equal(s.current.overNo, 1);
  assert.equal(s.current.overStarted, false);
});

test('a six adds runs to batter, bowler and team and keeps strike', () => {
  const s = createMatchState(1);
  const bowlerName = s.current.currentBowler;
  const { ball, events } = play(s, { batRuns: 6 }, 1);
  assert.equal(ball.seq, 1);
  assert.equal(ball.runs, 6);
  assert.equal(ball.legal, true);
  assert.equal(ball.overText, '0.1');
  assert.equal(ball.label, '6');
  assert.equal(ball.score.runs, 6);
  assert.equal(ball.score.wickets, 0);
  assert.equal(ball.score.overs, '0.1');
  assert.equal(ball.score.runRate, 36);
  assert.equal(ball.wicket, null);
  assert.equal(ball.batter, 'Arjun Rathore');
  assert.equal(s.current.batters[0].runs, 6);
  assert.equal(s.current.batters[0].sixes, 1);
  assert.equal(s.current.batters[0].balls, 1);
  assert.equal(s.current.bowlers[bowlerName].runs, 6);
  assert.equal(s.current.striker, 0, 'strike unchanged after a six');
  assert.equal(events.length, 0);
  assert.match(ball.commentary, /SIX! Arjun Rathore/);
});

test('a single swaps strike; a wide is not a legal ball', () => {
  const s = createMatchState(1);
  const bowlerName = s.current.currentBowler;
  play(s, { batRuns: 1 }, 1);
  assert.equal(s.current.striker, 1);
  assert.equal(s.current.legalBalls, 1);
  const { ball, events } = play(s, { extras: { type: 'wide', runs: 1 } }, 2);
  assert.equal(ball.legal, false);
  assert.equal(ball.runs, 1);
  assert.equal(ball.label, 'wd');
  assert.equal(ball.score.runs, 2);
  assert.equal(ball.score.overs, '0.1', 'wides do not count in overs');
  assert.equal(ball.score.legalBalls, 1);
  assert.equal(s.current.extras.wides, 1);
  assert.equal(s.current.batters[1].balls, 0, 'wide is not a ball faced');
  assert.equal(s.current.bowlers[bowlerName].runs, 2);
  assert.equal(s.current.striker, 1, 'strike unchanged on a wide');
  assert.equal(events.length, 0);
  assert.equal(s.current.overStarted, true);
});

test('bye and leg bye are legal balls and do not go to the batter', () => {
  const s = createMatchState(1);
  const bowlerName = s.current.currentBowler;
  const { ball } = play(s, { extras: { type: 'bye', runs: 2 } }, 1);
  assert.equal(ball.legal, true);
  assert.equal(ball.runs, 2);
  assert.equal(ball.batRuns, 0);
  assert.equal(ball.score.overs, '0.1');
  assert.equal(s.current.batters[0].runs, 0);
  assert.equal(s.current.batters[0].balls, 1);
  assert.equal(s.current.batters[0].fours, 0);
  assert.equal(s.current.bowlers[bowlerName].runs, 0);
  assert.equal(s.current.extras.byes, 2);
  assert.equal(s.current.striker, 0, 'two byes keep strike');
});

test('over completes after six legal balls, swaps strike, picks a new bowler and emits overEnded', () => {
  const s = createMatchState(1);
  const bowler1 = s.current.currentBowler;
  let events = [];
  let last;
  for (let i = 0; i < 6; i += 1) {
    const out = play(s, { batRuns: 1 }, i + 1);
    last = out.ball;
    events = out.events;
    if (i === 0) assert.equal(events.length, 0, 'over does not end early');
    if (i === 5) assert.ok(events.some((e) => e.type === 'overEnded'));
  }
  const ended = events.find((e) => e.type === 'overEnded');
  assert.deepEqual({ over: ended.over, runs: ended.runs, complete: ended.complete }, { over: 1, runs: 6, complete: true });
  assert.equal(s.current.overNo, 2);
  assert.equal(s.current.legalBalls, 6);
  assert.equal(s.current.overStarted, false);
  assert.equal(s.current.thisOver.length, 0);
  assert.equal(s.current.striker, 1, 'strike swapped at end of over (6 singles)');
  assert.equal(last.score.overs, '1.0');
  assert.notEqual(s.current.currentBowler, bowler1, 'new bowler for the next over');
  assert.equal(s.current.overs.length, 1);
  assert.equal(s.current.overs[0].runs, 6);
});

test('wicket is credited, next batter comes in, and fall of wicket is recorded', () => {
  const s = createMatchState(1);
  const bowlerName = s.current.currentBowler;
  play(s, { batRuns: 4 }, 1);
  const { ball } = play(s, { wicket: { type: 'caught', fielder: 'cover' } }, 2);
  assert.ok(ball.wicket);
  assert.equal(ball.wicket.batter, 'Arjun Rathore');
  assert.equal(ball.wicket.type, 'caught');
  assert.equal(ball.wicket.bowler, bowlerName);
  assert.equal(ball.label, 'W');
  assert.equal(ball.score.wickets, 1);
  assert.equal(s.current.wickets, 1);
  assert.equal(s.current.batters[0].out, true);
  assert.equal(s.current.batters[0].dismissal, `c cover b ${bowlerName}`);
  assert.equal(s.current.bowlers[bowlerName].wickets, 1);
  assert.equal(s.current.striker, 2, 'new batter Kabir Nair takes strike');
  assert.equal(s.current.fallOfWickets[0].runs, 4);
  assert.match(ball.commentary, /WICKET!/);
});

test('all out ends the innings mid-over and the partial over is still scored', () => {
  const s = createMatchState(1);
  let events = [];
  for (let i = 0; i < 10; i += 1) {
    const out = play(s, { wicket: { type: 'bowled' }, batRuns: i === 0 ? 4 : 0 }, i + 1);
    events = out.events;
  }
  assert.ok(events.some((e) => e.type === 'inningsEnded'));
  const over = events.find((e) => e.type === 'overEnded');
  assert.equal(over.complete, false, 'innings ended after 4 balls of the second over...');
  assert.equal(s.innings, 2);
  assert.equal(s.previous.wickets, 10);
  assert.equal(s.previous.completed, true);
  assert.equal(s.target, s.previous.runs + 1);
  assert.equal(s.current.team, 'KOL');
  assert.equal(s.current.overNo, 1);
  assert.equal(s.current.overStarted, false);
});

test('a full chase completes the match and produces a result', () => {
  const s = createMatchState(1);
  // Innings 1: 20 overs of 0s = 0 runs, no wickets. Target becomes 1.
  let events = [];
  for (let i = 0; i < OVERS_PER_INNINGS * 6; i += 1) {
    events = play(s, { batRuns: 0 }, i + 1).events;
  }
  assert.ok(events.some((e) => e.type === 'inningsEnded' && e.innings === 1));
  assert.equal(s.innings, 2);
  assert.equal(s.target, 1);
  // Innings 2: first ball one run wins.
  const out = play(s, { batRuns: 1 }, 121);
  assert.ok(out.events.some((e) => e.type === 'matchEnded'));
  assert.equal(s.status, 'completed');
  assert.equal(s.result.winner, 'KOL');
  assert.match(s.result.text, /Kolkata Kites won by 10 wickets/);
  assert.equal(out.ball.score.matchComplete, true);
  assert.equal(out.ball.score.result.winner, 'KOL');
});

test('predictions bucket and points: 10 exact, 3 adjacent, 0 otherwise', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(25), '11+');
  assert.equal(pointsForPrediction('6-10', '6-10'), 10);
  assert.equal(pointsForPrediction('6-10', '0-5'), 3);
  assert.equal(pointsForPrediction('6-10', '11+'), 3);
  assert.equal(pointsForPrediction('0-5', '11+'), 0);
  assert.equal(pointsForPrediction('11+', '0-5'), 0);
});

test('run rate is computed from legal balls only', () => {
  assert.equal(runRate(0, 0), 0);
  assert.equal(runRate(12, 6), 12);
  assert.equal(runRate(12, 12), 6);
  assert.equal(Math.round(runRate(100, 73) * 100) / 100, 8.22);
});

test('randomOutcome always returns a valid delivery across many samples', () => {
  const s = createMatchState(1);
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 500; i += 1) {
    const o = randomOutcome(s, rng);
    if (o.wicket) assert.ok(o.wicket.type);
    else if (o.extras) assert.ok(['wide', 'noball', 'bye', 'legbye'].includes(o.extras.type));
    else assert.ok(o.batRuns >= 0 && o.batRuns <= 6);
  }
});

test('template commentary is grounded in the ball data', () => {
  const ball = {
    batter: 'Dev Malhotra',
    bowler: 'Kunal Das',
    runs: 4,
    batRuns: 4,
    extras: null,
    wicket: null,
    score: { battingTeam: 'MUM', runs: 44, wickets: 2, overs: '5.4' },
  };
  const line = templateCommentary(ball);
  assert.match(line, /FOUR! Dev Malhotra/);
  assert.match(line, /MUM 44\/2 \(5\.4\)/);
});

test('local moderation blocks abuse and spam but allows cricket banter', () => {
  const blocked = [
    'you are an idiot',
    'Fuck off umpire',
    'STUPID team',
    'you are a chutiya',
    'madarchod umpire',
    'kill yourself',
    'free followers click here',
    'http://spam.example.com',
    'f.u.c.k this',
    'IDIOT IDIOT IDIOT',
  ];
  for (const text of blocked) {
    assert.equal(moderateLocal(text).blocked, true, `should block: ${text}`);
  }
  const allowed = [
    'What a six by Rathore!',
    'We are going to smash them tonight',
    'Class batting from the Mariners',
    'This is the best match of the season',
    'Kohli would have chased this easily',
    'Need 18 off the last over, come on!',
    'The umpire needs glasses, that was not out',
    'Rain rain go away',
  ];
  for (const text of allowed) {
    assert.equal(moderateLocal(text).blocked, false, `should allow: ${text}`);
  }
  assert.equal(normalize('Y0u @re IDIOT!!'), 'you are idiot');
});

function sampleFacts() {
  const s = createMatchState(1);
  play(s, { batRuns: 6 }, 1); // Arjun Rathore 6, strike stays
  play(s, { batRuns: 1 }, 2); // Arjun +1 = 7, strike swaps to Dev Malhotra
  play(s, { batRuns: 4 }, 3); // Dev Malhotra 4 (5 total), strike stays
  play(s, { wicket: { type: 'bowled' } }, 4); // Dev out, Kabir Nair comes in on strike
  return buildFacts({
    state: s,
    leaderboard: [{ rank: 1, name: 'Asha', points: 13, exact: 1, near: 1 }],
    recentBalls: [],
    prediction: { open: true, innings: 1, over: 2 },
    matchName: 'Mumbai Mariners vs Kolkata Kites',
  });
}

test('rule-based Ask answers come from stored state only', () => {
  const facts = sampleFacts();
  const top = answerFromData('Who is the top scorer?', facts);
  assert.ok(top.includes('Arjun Rathore'));
  assert.ok(top.includes('7 runs off 2 balls'));

  const score = answerFromData('What is the score?', facts);
  assert.ok(score.includes('Mumbai Mariners 11/1 in 0.4 overs'));
  assert.ok(score.includes('Kabir Nair is on strike'));

  const rate = answerFromData('What is the run rate?', facts);
  assert.ok(rate.includes('16.5'));

  const fow = answerFromData('Who got out last?', facts);
  assert.ok(fow.includes('Dev Malhotra'));
  assert.ok(fow.includes('11/1'));

  const boundaries = answerFromData('How many fours and sixes?', facts);
  assert.ok(boundaries.includes('1 four'));
  assert.ok(boundaries.includes('1 six'));

  const lb = answerFromData('Who is leading the leaderboard?', facts);
  assert.ok(lb.includes('Asha'));
  assert.ok(lb.includes('13 points'));

  const target = answerFromData('What is the target?', facts);
  assert.ok(/first innings is still in progress/i.test(target));

  assert.equal(answerFromData('What is the weather on Mars?', facts), null);
});

test('askMatch refuses when the data cannot answer and never invents numbers', async () => {
  const facts = sampleFacts();

  // No LLM: unanswerable question is refused.
  const noLlm = await askMatch({ question: 'What is the weather on Mars?', facts, llm: { enabled: false } });
  assert.equal(noLlm.source, 'refusal');
  assert.equal(noLlm.answer, REFUSAL);

  // LLM invents a number -> rejected -> refusal, not the invented answer.
  const liar = {
    enabled: true,
    async chat() {
      return 'The top scorer has 87 runs and a strike rate of 145.';
    },
  };
  const bad = await askMatch({ question: 'Tell me something about the pitch', facts, llm: liar });
  assert.equal(bad.source, 'refusal');
  assert.equal(bad.answer, REFUSAL);

  // LLM that says NOT_IN_DATA -> refusal.
  const honest = { enabled: true, async chat() { return 'NOT_IN_DATA'; } };
  const refused = await askMatch({ question: 'Who will win the toss?', facts, llm: honest });
  assert.equal(refused.source, 'refusal');

  // LLM answer using only numbers from the facts is accepted.
  const grounded = { enabled: true, async chat() { return 'Arjun Rathore is batting on 7 runs off 2 balls.'; } };
  const ok = await askMatch({ question: 'Describe the batting so far in one line', facts, llm: grounded });
  assert.equal(ok.source, 'llm');
  assert.ok(ok.answer.includes('7 runs'));
});

test('verifyGrounded allows fact numbers and flags unknown ones', () => {
  const facts = sampleFacts();
  assert.equal(verifyGrounded('Mumbai Mariners are 11/1 in 0.4 overs.', facts).ok, true);
  assert.equal(verifyGrounded('They will score 220 runs.', facts).ok, false);
  const check = verifyGrounded('He has 99 runs.', facts);
  assert.equal(check.ok, false);
  assert.deepEqual(check.bad, ['99']);
});

test('createBus local mode delivers published events to local handler', async () => {
  const bus = createBus({ redisUrl: '' });
  const received = [];
  const info = await bus.init((matchId, msg) => received.push({ matchId, msg }));
  assert.equal(info.mode, 'local');
  assert.equal(bus.mode, 'local');
  await bus.publish('demo', { type: 'ball', seq: 42 });
  assert.deepEqual(received, [{ matchId: 'demo', msg: { type: 'ball', seq: 42 } }]);
  await bus.close();
});

test('createHub queues messages for paused clients and broadcasts once to live ones', () => {
  const hub = createHub();
  const sent = [];
  const liveClient = {
    matchId: 'demo',
    paused: false,
    queue: [],
    ws: { readyState: 1, bufferedAmount: 0, send: (data) => sent.push(data) },
  };
  const pausedClient = {
    matchId: 'demo',
    paused: true,
    queue: [],
    ws: { readyState: 1, bufferedAmount: 0, send: () => {} },
  };
  hub.add(liveClient);
  hub.add(pausedClient);
  const count = hub.deliverLocal('demo', { type: 'ball', seq: 7 });
  assert.equal(count, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0]), { type: 'ball', seq: 7 });
  assert.equal(pausedClient.queue.length, 1);
  assert.equal(pausedClient.queue[0].seq, 7);
});

test('createLLM uses FreeAI OpenAI-compatible endpoint and handles AbortError safely', async () => {
  const originalFetch = globalThis.fetch;
  let seenUrl = '';
  let seenAuth = '';
  let seenModel = '';
  let attempt = 0;
  globalThis.fetch = async (url, init) => {
    attempt += 1;
    seenUrl = String(url);
    seenAuth = init?.headers?.authorization || '';
    const parsed = JSON.parse(init?.body || '{}');
    seenModel = parsed.model;
    if (attempt === 1) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'FreeAI OK' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  try {
    const llm = createLLM({
      freeai: { baseUrl: 'https://www.freeai.com/api/v1', apiKey: 'fai_test_key', model: 'auto/chat:free' },
    });
    assert.equal(llm.enabled, true);
    assert.equal(llm.provider, 'freeai');
    assert.equal(llm.model, 'auto/chat:free');

    // First call aborts -> wrapped Error (no read-only DOMException message TypeError)
    await assert.rejects(
      () => llm.chat([{ role: 'user', content: 'hi' }], { timeoutMs: 250 }),
      /freeai timed out after 250 ms/
    );
    assert.equal(seenUrl, 'https://www.freeai.com/api/v1/chat/completions');
    assert.equal(seenAuth, 'Bearer fai_test_key');
    assert.equal(seenModel, 'auto/chat:free');

    // Fresh client succeeds cleanly and sends reasoning: { enabled: false }
    let seenReasoning = null;
    globalThis.fetch = async (_url, init) => {
      const parsed = JSON.parse(init?.body || '{}');
      seenReasoning = parsed.reasoning;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'FreeAI OK' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };
    const llm2 = createLLM({
      freeai: { baseUrl: 'https://www.freeai.com/api/v1', apiKey: 'fai_test_key', model: 'auto/chat:free' },
    });
    const out = await llm2.chat([{ role: 'user', content: 'hi' }], { timeoutMs: 500 });
    assert.equal(out, 'FreeAI OK');
    assert.deepEqual(seenReasoning, { enabled: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('localized commentary (EN / Hinglish / Hindi) and win probability stay grounded', () => {
  const s = createMatchState(1);
  const { ball } = play(s, { batRuns: 6 }, 1);
  assert.ok(ball.commentaryByLang?.en);
  assert.match(ball.commentaryByLang.hinglish, /CHHAKKA!/);
  assert.match(ball.commentaryByLang.hi, /छक्का!/);
  assert.match(templateCommentaryLocalized(ball, 'hinglish'), /Arjun Rathore/);

  const wp = computeWinProbability(s);
  assert.equal(wp.battingPct + wp.bowlingPct, 100);
  assert.ok(wp.battingPct >= 2 && wp.battingPct <= 98);
  assert.equal(ball.winProb.battingPct, wp.battingPct);
});

test('askMatch supports Hinglish and Hindi with same refusal and grounding guardrail', async () => {
  const facts = sampleFacts();
  const hiScore = await askMatch({ question: 'What is the score?', facts, llm: { enabled: false }, lang: 'hi' });
  assert.equal(hiScore.source, 'data');
  assert.equal(hiScore.lang, 'hi');
  assert.ok(hiScore.answer.includes('11/1'));

  const hglTop = await askMatch({ question: 'Who is the top scorer?', facts, llm: { enabled: false }, lang: 'hinglish' });
  assert.equal(hglTop.source, 'data');
  assert.equal(hglTop.lang, 'hinglish');
  assert.ok(hglTop.answer.includes('Arjun Rathore'));

  const hglRefusal = await askMatch({ question: 'Weather on Mars?', facts, llm: { enabled: false }, lang: 'hinglish' });
  assert.equal(hglRefusal.source, 'refusal');
  assert.match(hglRefusal.answer, /stored match data/i);

  // Off-topic / AI-identity leak must be refused even if LLM tries to answer.
  const identityLeak = { enabled: true, async chat() { return 'My name is Nemotron. I am created by NVIDIA researchers.'; } };
  const blockedId = await askMatch({ question: 'Who built you', facts, llm: identityLeak, lang: 'en' });
  assert.equal(blockedId.source, 'refusal');
  const blockedOutput = await askMatch({ question: 'Tell me about the venue vibe', facts, llm: identityLeak, lang: 'en' });
  assert.equal(blockedOutput.source, 'refusal');
});
