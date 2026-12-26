import {
  DEMO_MATCH_ID,
  DEMO_TEAMS,
  OVERS_PER_INNINGS,
  TEAMS,
  applyBall,
  bucketForRuns,
  createMatchState,
  oversText,
  pointsForPrediction,
  randomOutcome,
  round2,
  runRate,
} from './engine/cricket.js';
import { ObjectId } from './db.js';
import { buildFacts } from './services/facts.js';

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function createMatchService({ db, config, bus, ai, push }) {
  const matches = db.collection('matches');
  const balls = db.collection('balls');
  const predictions = db.collection('predictions');
  const summaries = db.collection('summaries');
  let match = null;
  let chain = Promise.resolve();

  function withLock(fn) {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  }

  async function init() {
    // Seed the admin account (role is enforced on the server).
    const users = db.collection('users');
    const admin = await users.findOne({ email: config.adminEmail });
    if (!admin) {
      const { hashPassword } = await import('./auth.js');
      await users.insertOne({
        email: config.adminEmail,
        passwordHash: await hashPassword(config.adminPassword),
        name: config.adminName,
        role: 'admin',
        createdAt: new Date(),
      });
    } else if (admin.role !== 'admin') {
      await users.updateOne({ _id: admin._id }, { $set: { role: 'admin' } });
    }

    // Demo match, always live.
    let doc = await matches.findOne({ _id: DEMO_MATCH_ID });
    if (!doc) {
      const state = createMatchState(1, DEMO_TEAMS[0]);
      doc = {
        _id: DEMO_MATCH_ID,
        name: `${TEAMS[DEMO_TEAMS[0]].name} vs ${TEAMS[DEMO_TEAMS[1]].name}`,
        teams: DEMO_TEAMS.map((code) => ({ code, name: TEAMS[code].name, short: TEAMS[code].short })),
        venue: 'Krikbuzz Arena, Mumbai',
        format: 'T20',
        oversPerInnings: OVERS_PER_INNINGS,
        status: 'live',
        round: 1,
        seq: 0,
        state,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await matches.insertOne(doc).catch(async () => {
        doc = await matches.findOne({ _id: DEMO_MATCH_ID });
      });
    }
    if (!doc.state) {
      doc.state = createMatchState(doc.round || 1, DEMO_TEAMS[0]);
      doc.state.seq = doc.seq || 0;
      await matches.updateOne({ _id: DEMO_MATCH_ID }, { $set: { state: doc.state } });
    }
    if (doc.state.status === 'completed') {
      // Server stopped right after the final ball: start the next round now.
      doc.state = createMatchState((doc.round || 1) + 1, doc.state.firstBattingTeam || DEMO_TEAMS[0]);
      doc.state.seq = doc.seq || 0;
      doc.round = doc.state.round;
      doc.status = 'live';
      await matches.updateOne(
        { _id: DEMO_MATCH_ID },
        { $set: { state: doc.state, round: doc.round, status: 'live', updatedAt: new Date() } }
      );
    }
    // Keep seq consistent with the highest stored ball (repairs a crash mid-write).
    const lastBall = await balls.find({ matchId: DEMO_MATCH_ID }).sort({ seq: -1 }).limit(1).toArray();
    if (lastBall[0] && lastBall[0].seq > (doc.seq || 0)) doc.seq = lastBall[0].seq;
    match = doc;
    return match;
  }

  function hasMatch(id) {
    return Boolean(match) && id === match._id;
  }

  function requireMatch(id) {
    if (!hasMatch(id)) throw httpError(404, 'Match not found', 'MATCH_NOT_FOUND');
    return match;
  }

  function getState(id = DEMO_MATCH_ID) {
    if (!hasMatch(id)) return null;
    return match.state;
  }

  /**
   * The over fans may predict right now.
   * - Before the first ball of an over: that over is open.
   * - After the first ball of an over: that over is locked, the next over is open.
   * - After the first ball of the last over of an innings: closed until the next
   *   innings (or round) begins.
   */
  function predictionWindow(state = match?.state) {
    if (!state) return { open: false, innings: null, over: null, round: null };
    if (state.status !== 'live') return { open: false, innings: state.innings, over: null, round: state.round };
    const inn = state.current;
    if (!inn) return { open: false, innings: null, over: null, round: state.round };
    let over = null;
    if (!inn.overStarted) over = inn.overNo;
    else if (inn.overNo < OVERS_PER_INNINGS) over = inn.overNo + 1;
    return {
      open: over != null && !inn.completed,
      innings: inn.number,
      over,
      round: state.round,
      oversPerInnings: OVERS_PER_INNINGS,
    };
  }

  function publicMatch(id) {
    if (!hasMatch(id)) return null;
    const state = match.state;
    return {
      id: match._id,
      name: match.name,
      teams: match.teams,
      venue: match.venue,
      format: match.format,
      oversPerInnings: match.oversPerInnings,
      status: state.status === 'completed' ? 'completed' : 'live',
      round: state.round,
      seq: match.seq || 0,
      prediction: predictionWindow(state),
      state,
    };
  }

  async function startNewRound() {
    const nextRound = (match.round || 1) + 1;
    const state = createMatchState(nextRound, match.state?.firstBattingTeam || DEMO_TEAMS[0]);
    state.seq = match.seq || 0;
    match.state = state;
    match.round = state.round;
    match.status = 'live';
    match.updatedAt = new Date();
    await matches.updateOne(
      { _id: match._id },
      { $set: { state, round: match.round, status: 'live', updatedAt: match.updatedAt } }
    );
    await bus.publish(match._id, { type: 'round_started', matchId: match._id, round: match.round });
  }

  function buildInput(body = {}) {
    const allowedWickets = ['bowled', 'caught', 'lbw', 'stumped', 'run out'];
    const allowedExtras = ['wide', 'noball', 'bye', 'legbye'];
    const input = {};
    if (body.runs != null || body.batRuns != null) {
      input.batRuns = clampInt(body.batRuns ?? body.runs, 0, 6, 0);
    }
    if (body.extras && allowedExtras.includes(body.extras.type)) {
      input.extras = {
        type: body.extras.type,
        runs: clampInt(body.extras.runs, 1, 6, body.extras.type === 'noball' ? 1 : 1),
      };
    }
    if (body.wicket === true) input.wicket = { type: 'bowled' };
    else if (body.wicket && typeof body.wicket === 'object' && allowedWickets.includes(body.wicket.type)) {
      input.wicket = { type: body.wicket.type };
      if (body.wicket.batter === 'nonStriker') input.wicket.batter = 'nonStriker';
      if (typeof body.wicket.fielder === 'string') input.wicket.fielder = body.wicket.fielder.slice(0, 40);
    }
    return input;
  }

  async function resyncMatch(m) {
    const [latestMatch, lastBalls] = await Promise.all([
      matches.findOne({ _id: m._id }),
      balls.find({ matchId: m._id }).sort({ seq: -1 }).limit(1).toArray(),
    ]);
    if (latestMatch?.state) {
      m.state = latestMatch.state;
      m.round = latestMatch.round ?? latestMatch.state.round;
      m.status = latestMatch.status ?? latestMatch.state.status;
    }
    const maxSeq = Math.max(latestMatch?.seq || 0, lastBalls[0]?.seq || 0, m.seq || 0);
    m.seq = maxSeq;
    m.state.seq = maxSeq;
  }

  /** Apply and persist one delivery, then fan it out. Returns the ball. */
  function recordBall(id, input = {}, { random = false } = {}) {
    return withLock(async () => {
      const m = requireMatch(id);
      let ball;
      let events;
      let state;
      let seq;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (m.state.status === 'completed') await startNewRound();
        state = structuredClone(m.state);
        let outcome = input;
        if (random || !input || Object.keys(input).length === 0) {
          outcome = randomOutcome(state);
        }
        seq = (m.seq || 0) + 1;
        const applied = applyBall(state, outcome, { seq, matchId: m._id });
        ball = applied.ball;
        events = applied.events;
        // Include the current prediction window so clients stay in sync without extra calls.
        ball.prediction = predictionWindow(state);

        // Persist first, then broadcast immediately. Nothing slow runs before the fan-out.
        try {
          await balls.insertOne({ ...ball });
          break;
        } catch (err) {
          if (err?.code === 11000 && attempt < 2) {
            await resyncMatch(m);
            continue;
          }
          throw err;
        }
      }

      m.state = state;
      m.seq = seq;
      m.round = state.round;
      m.status = state.status;
      m.updatedAt = new Date();

      await matches.updateOne(
        { _id: m._id },
        { $set: { state, seq, round: state.round, status: state.status, updatedAt: m.updatedAt } }
      );
      await bus.publish(m._id, ball);

      // Prediction scoring must finish before the request returns (it is fast and local).
      for (const ev of events) {
        if (ev.type === 'overEnded') {
          await scoreOver(m._id, ev);
        }
      }

      // Slow / optional work never blocks the ball.
      for (const ev of events) {
        if (ev.type === 'inningsEnded') {
          const innData = ev.innings === 1 ? state.previous : state.current;
          createInningsSummary(m, ev, innData).catch((err) => {
            if (/Client must be connected|closed/i.test(err?.message || '')) return;
            console.error('[summary]', err.message);
          });
        }
      }
      if (ball.wicket && push) {
        push.notifyWicket(ball).catch((err) => console.warn('[push]', err.message));
      }
      if (ai?.enabled) {
        ai.commentaryFor(ball, 'en')
          .then(async (result) => {
            if (!result?.text) return;
            await balls.updateOne(
              { matchId: m._id, seq: ball.seq },
              { $set: { commentary: result.text, 'commentaryByLang.en': result.text, commentarySource: 'ai' } }
            );
            await bus.publish(m._id, {
              type: 'commentary',
              matchId: m._id,
              seq: ball.seq,
              round: ball.round,
              innings: ball.innings,
              lang: 'en',
              text: result.text,
              source: 'ai',
            });
          })
          .catch((err) => {
            if (/Client must be connected|closed/i.test(err?.message || '')) return;
            console.warn('[ai] commentary update:', err.message);
          });
      }

      return ball;
    });
  }

  async function scoreOver(matchId, ev) {
    const pending = await predictions
      .find({ matchId, round: ev.round, innings: ev.innings, over: ev.over, status: 'pending' })
      .toArray();
    if (!pending.length) return;
    const actualBucket = bucketForRuns(ev.runs);
    const now = new Date();
    const ops = pending.map((p) => ({
      updateOne: {
        filter: { _id: p._id, status: 'pending' },
        update: {
          $set: {
            status: 'scored',
            points: pointsForPrediction(p.bucket, actualBucket),
            actualRuns: ev.runs,
            actualBucket,
            scoredAt: now,
          },
        },
      },
    }));
    await predictions.bulkWrite(ops, { ordered: false });
    await bus.publish(matchId, {
      type: 'over_scored',
      matchId,
      round: ev.round,
      innings: ev.innings,
      over: ev.over,
      runs: ev.runs,
      bucket: actualBucket,
      complete: ev.complete,
      results: pending.length,
    });
    await bus.publish(matchId, { type: 'leaderboard_updated', matchId, round: ev.round });
  }

  // ---------- Predictions ----------

  function parseBucket(bucket) {
    if (typeof bucket === 'string') {
      const b = bucket.trim();
      if (/^(0\s*-\s*5|0to5)$/i.test(b)) return '0-5';
      if (/^(6\s*-\s*10|6to10)$/i.test(b)) return '6-10';
      if (/^(11\s*\+|11plus|11\+)$/i.test(b)) return '11+';
      return null;
    }
    if (typeof bucket === 'number') {
      if (bucket === 0) return '0-5';
      if (bucket === 1) return '6-10';
      if (bucket === 2) return '11+';
    }
    return null;
  }

  function serializePrediction(p) {
    return {
      id: String(p._id),
      matchId: p.matchId,
      round: p.round,
      userId: String(p.userId),
      innings: p.innings,
      over: p.over,
      bucket: p.bucket,
      status: p.status,
      points: p.points,
      actualRuns: p.actualRuns,
      actualBucket: p.actualBucket,
      createdAt: p.createdAt,
      scoredAt: p.scoredAt,
    };
  }

  async function placePrediction({ matchId, user, body = {} }) {
    const m = requireMatch(matchId);
    const state = m.state;
    const bucket = parseBucket(body.bucket);
    if (!bucket) throw httpError(400, 'bucket must be one of "0-5", "6-10" or "11+"', 'BAD_BUCKET');

    const win = predictionWindow(state);
    if (state.status !== 'live' || !win.open) {
      throw httpError(409, 'Predictions are closed right now. Wait for the next over to open.', 'LOCKED');
    }
    const innings = body.innings == null ? win.innings : Number(body.innings);
    const over = body.over == null ? win.over : Number(body.over);
    if (!Number.isInteger(innings) || !Number.isInteger(over) || over < 1) {
      throw httpError(400, 'innings and over must be whole numbers', 'BAD_REQUEST');
    }
    if (innings !== win.innings) {
      throw httpError(
        409,
        innings < win.innings ? 'This innings has ended. Predictions are locked.' : 'That innings has not started yet.',
        'LOCKED'
      );
    }
    if (over !== win.over) {
      throw httpError(
        409,
        over < win.over
          ? `Over ${over} has already started. Predictions are locked.`
          : `Predictions for over ${over} are not open yet. The open over is ${win.over}.`,
        over < win.over ? 'LOCKED' : 'NOT_OPEN'
      );
    }

    const doc = {
      matchId,
      round: state.round,
      userId: new ObjectId(user.id),
      innings,
      over,
      bucket,
      status: 'pending',
      points: 0,
      actualRuns: null,
      actualBucket: null,
      createdAt: new Date(),
      scoredAt: null,
    };
    try {
      const res = await predictions.insertOne(doc);
      doc._id = res.insertedId;
    } catch (err) {
      if (err?.code === 11000) {
        throw httpError(409, `You already predicted over ${over} of innings ${innings}.`, 'DUPLICATE');
      }
      throw err;
    }
    return { prediction: serializePrediction(doc), window: win };
  }

  async function myPredictions(matchId, userId) {
    requireMatch(matchId);
    const round = match.state.round;
    const docs = await predictions
      .find({ matchId, round, userId: new ObjectId(userId) })
      .sort({ createdAt: -1 })
      .limit(40)
      .toArray();
    return docs.map(serializePrediction);
  }

  async function leaderboard(matchId) {
    const m = requireMatch(matchId);
    const rows = await predictions
      .aggregate([
        { $match: { matchId } },
        {
          $group: {
            _id: '$userId',
            points: { $sum: '$points' },
            exact: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
            near: { $sum: { $cond: [{ $eq: ['$points', 3] }, 1, 0] } },
            predictions: { $sum: 1 },
            scored: { $sum: { $cond: [{ $eq: ['$status', 'scored'] }, 1, 0] } },
            pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          },
        },
        { $sort: { points: -1, exact: -1, scored: -1, _id: 1 } },
        { $limit: 100 },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
        {
          $project: {
            _id: 0,
            userId: { $toString: '$_id' },
            name: { $ifNull: [{ $arrayElemAt: ['$user.name', 0] }, 'Fan'] },
            points: 1,
            exact: 1,
            near: 1,
            predictions: 1,
            scored: 1,
            pending: 1,
          },
        },
      ])
      .toArray();
    return { leaderboard: rows.map((r, i) => ({ rank: i + 1, ...r })), round: m.state.round };
  }

  // ---------- Innings summary (G2) ----------

  function makeSummary(m, ev, inn) {
    const teamName = inn.teamName;
    const scoreOvers = oversText(inn.legalBalls);
    const batters = inn.batters
      .slice(0, Math.min(Math.max(inn.nextBatter, 2), inn.batters.length))
      .map((b) => ({ ...b }))
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const bowlers = Object.entries(inn.bowlers)
      .filter(([, b]) => b.balls > 0)
      .map(([name, b]) => ({ name, ...b, overs: oversText(b.balls) }))
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const extrasTotal = inn.extras.wides + inn.extras.noballs + inn.extras.byes + inn.extras.legbyes;
    const biggestOver = [...inn.overs].sort((a, b) => b.runs - a.runs)[0] || null;
    const top = batters[0];
    const topBowler = bowlers[0];

    const highlights = [];
    highlights.push(
      top && top.runs > 0
        ? `${top.name} top-scored with ${top.runs} runs off ${top.balls} balls, with ${top.fours} four${top.fours === 1 ? '' : 's'} and ${top.sixes} six${top.sixes === 1 ? '' : 'es'}.`
        : `${teamName} did not lose an early wicket; no batter passed 0 runs in a short innings.`
    );
    if (topBowler) {
      highlights.push(
        topBowler.wickets > 0
          ? `${topBowler.name} led the bowling with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
          : `${topBowler.name} was the most economical bowler with ${topBowler.runs} runs in ${topBowler.overs} overs.`
      );
    } else {
      highlights.push(`${teamName} faced no legal deliveries from a single bowler long enough to record figures.`);
    }
    highlights.push(
      biggestOver
        ? `${teamName} finished on ${inn.runs}/${inn.wickets} in ${scoreOvers} overs with ${inn.boundaries.fours} fours and ${inn.boundaries.sixes} sixes. The biggest over was over ${biggestOver.over} with ${biggestOver.runs} runs.`
        : `${teamName} finished on ${inn.runs}/${inn.wickets} in ${scoreOvers} overs.`
    );

    const deterministic = `${teamName} ${ev.innings === 1 ? 'posted' : 'finished on'} ${inn.runs}/${inn.wickets} in ${scoreOvers} overs. ${highlights[0]} ${highlights[1]}`;
    const facts = {
      team: inn.team,
      teamName,
      innings: ev.innings,
      score: { runs: inn.runs, wickets: inn.wickets, overs: scoreOvers, runRate: round2(runRate(inn.runs, inn.legalBalls)) },
      extras: extrasTotal,
      boundaries: { fours: inn.boundaries.fours, sixes: inn.boundaries.sixes },
      topScorers: batters.slice(0, 3).map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes })),
      topBowlers: bowlers.slice(0, 3).map((b) => ({ name: b.name, wickets: b.wickets, runs: b.runs, overs: b.overs })),
      biggestOver: biggestOver ? { over: biggestOver.over, runs: biggestOver.runs } : null,
      result: m.state.result?.text || null,
    };
    return {
      summary: {
        matchId: m._id,
        round: ev.round,
        innings: ev.innings,
        team: inn.team,
        teamName,
        title: `${teamName} innings`,
        summary: deterministic,
        highlights,
        source: 'rules',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      facts,
    };
  }

  function serializeSummary(s) {
    return {
      id: s._id ? String(s._id) : undefined,
      matchId: s.matchId,
      round: s.round,
      innings: s.innings,
      team: s.team,
      teamName: s.teamName,
      title: s.title,
      summary: s.summary,
      highlights: s.highlights,
      source: s.source,
      createdAt: s.createdAt,
    };
  }

  async function createInningsSummary(m, ev, inn) {
    if (!inn) return;
    const { summary, facts } = makeSummary(m, ev, inn);
    const res = await summaries.findOneAndUpdate(
      { matchId: m._id, round: ev.round, innings: ev.innings },
      { $set: summary },
      { upsert: true, returnDocument: 'after' }
    );
    const doc = res?.value ?? res;
    await bus.publish(m._id, { type: 'innings_summary', matchId: m._id, summary: serializeSummary(doc || summary) });

    // Optional: upgrade the summary text with the LLM (non-blocking, grounded).
    if (ai?.enabled) {
      const text = await ai.enhanceSummary({ summary: summary.summary, facts });
      if (!text) return;
      const updated = await summaries.findOneAndUpdate(
        { matchId: m._id, round: ev.round, innings: ev.innings },
        { $set: { summary: text, source: 'ai', updatedAt: new Date() } },
        { returnDocument: 'after' }
      );
      const doc2 = updated?.value ?? updated;
      await bus.publish(m._id, { type: 'innings_summary', matchId: m._id, summary: serializeSummary(doc2 || { ...summary, summary: text, source: 'ai' }) });
    }
  }

  async function getSummaries(matchId, round) {
    requireMatch(matchId);
    const r = round != null && Number.isFinite(Number(round)) ? Number(round) : match.state.round;
    const docs = await summaries.find({ matchId, round: r }).sort({ innings: 1 }).toArray();
    return docs.map(serializeSummary);
  }

  // ---------- Ask the match ----------

  async function ask(matchId, question, llm, lang = 'en') {
    const m = requireMatch(matchId);
    const state = m.state;
    const recent = await balls.find({ matchId, round: state.round }).sort({ seq: -1 }).limit(10).toArray();
    const lb = await leaderboard(matchId);
    const facts = buildFacts({
      state,
      leaderboard: lb.leaderboard,
      recentBalls: recent,
      prediction: predictionWindow(state),
      matchName: m.name,
    });
    const { askMatch } = await import('./services/facts.js');
    return askMatch({ question, facts, llm, lang });
  }

  function getMatchDoc() {
    return match;
  }

  return {
    init,
    hasMatch,
    requireMatch,
    getState,
    getMatchDoc,
    predictionWindow,
    publicMatch,
    recordBall,
    buildInput,
    placePrediction,
    parseBucket,
    myPredictions,
    leaderboard,
    createInningsSummary,
    getSummaries,
    ask,
    serializeSummary,
    scoreOver,
  };
}
