// Pure cricket engine. No I/O here, so it is easy to unit test.
// A match loops forever: when innings 2 ends, the match service resets it to a
// new round with the sequence number and leaderboard carrying on.

export const DEMO_MATCH_ID = 'demo';
export const OVERS_PER_INNINGS = 20;
export const MAX_WICKETS = 10;

export const TEAMS = {
  MUM: {
    code: 'MUM',
    name: 'Mumbai Mariners',
    short: 'Mariners',
    players: [
      'Arjun Rathore',
      'Dev Malhotra',
      'Kabir Nair',
      'Rohan Iyer',
      'Vikram Sethi',
      'Aditya Kulkarni',
      'Sameer Khan',
      'Nikhil Verma',
      'Rahul Deshmukh',
      'Imran Shaikh',
      'Tejas Patil',
    ],
    bowlers: ['Nikhil Verma', 'Rahul Deshmukh', 'Imran Shaikh', 'Tejas Patil', 'Sameer Khan'],
  },
  KOL: {
    code: 'KOL',
    name: 'Kolkata Kites',
    short: 'Kites',
    players: [
      'Siddharth Rao',
      'Aniket Bose',
      'Prithvi Sen',
      'Manav Dutta',
      'Yash Thakur',
      'Rishabh Ghosh',
      'Aryan Chatterjee',
      'Kunal Das',
      'Souvik Mondal',
      'Deepak Yadav',
      'Farhan Ali',
    ],
    bowlers: ['Kunal Das', 'Souvik Mondal', 'Deepak Yadav', 'Farhan Ali', 'Aryan Chatterjee'],
  },
};

export const DEMO_TEAMS = ['MUM', 'KOL'];

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsForPrediction(predicted, actual) {
  if (predicted === actual) return 10;
  const i = BUCKETS.indexOf(predicted);
  const j = BUCKETS.indexOf(actual);
  if (i === -1 || j === -1) return 0;
  return Math.abs(i - j) === 1 ? 3 : 0;
}

export function oversText(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}

export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return runs / (legalBalls / 6);
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

function makeInnings(number, battingTeam) {
  const team = TEAMS[battingTeam];
  const bowlingTeam = DEMO_TEAMS.find((t) => t !== battingTeam);
  const bowlers = TEAMS[bowlingTeam].bowlers;
  return {
    number,
    team: battingTeam,
    teamName: team.name,
    bowlingTeam,
    bowlingTeamName: TEAMS[bowlingTeam].name,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overNo: 1,
    overStarted: false,
    overBallsInOver: 0, // legal balls in the current over
    overRuns: 0,
    overWickets: 0,
    completed: false,
    batters: team.players.map((name, i) => ({
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: '',
      batted: i < 2,
    })),
    striker: 0,
    nonStriker: 1,
    nextBatter: 2,
    bowlers: Object.fromEntries(bowlers.map((name) => [name, { balls: 0, runs: 0, wickets: 0, maidens: 0 }])),
    bowlerOrder: bowlers,
    bowlerIdx: 0,
    currentBowler: null,
    extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 },
    thisOver: [],
    overs: [],
    fallOfWickets: [],
    boundaries: { fours: 0, sixes: 0 },
  };
}

export function createMatchState(round = 1, firstBattingTeam = DEMO_TEAMS[0]) {
  const current = makeInnings(1, firstBattingTeam);
  current.currentBowler = pickBowler(current);
  return {
    round,
    status: 'live', // live | completed (completed only between the last ball and the next tick)
    innings: 1,
    current,
    previous: null,
    target: null,
    result: null,
    firstBattingTeam,
    seq: 0,
  };
}

function pickBowler(inn) {
  const order = inn.bowlerOrder;
  // Rotate through 5 bowlers; never bowl two overs in a row.
  let idx = inn.bowlerIdx % order.length;
  if (inn.currentBowler && order[idx] === inn.currentBowler) idx = (idx + 1) % order.length;
  inn.bowlerIdx = idx + 1;
  inn.currentBowler = order[idx];
  return inn.currentBowler;
}

export function cloneState(state) {
  return structuredClone(state);
}

/**
 * Apply one delivery to the state (mutates state) and return the ball record
 * plus a list of events (overEnded, inningsEnded, matchEnded).
 *
 * input = {
 *   batRuns?: number (runs off the bat, 0..6),
 *   extras?: { type: 'wide'|'noball'|'bye'|'legbye', runs: number },
 *   wicket?: { type: 'bowled'|'caught'|'lbw'|'stumped'|'run out', batter?: 'striker'|'nonStriker', fielder?: string } | null,
 *   runs?: number (shorthand when there are no extras, maps to batRuns)
 * }
 */
export function applyBall(state, input = {}, meta = {}) {
  if (state.status !== 'live') throw new Error('Match is not live');
  const inn = state.current;
  const batting = TEAMS[inn.team];
  const extras = input.extras ? { ...input.extras } : null;
  const extraType = extras?.type || null;
  const legal = extraType !== 'wide' && extraType !== 'noball';
  let batRuns = Number.isFinite(input.batRuns) ? input.batRuns : Number.isFinite(input.runs) ? input.runs : 0;
  batRuns = Math.max(0, Math.min(6, Math.trunc(batRuns)));
  if (extraType === 'bye' || extraType === 'legbye') batRuns = 0;
  if (extraType === 'wide') {
    batRuns = 0;
    extras.runs = Math.max(1, Math.trunc(extras.runs || 1));
  } else if (extraType === 'noball') {
    extras.runs = 1; // one-run penalty; batRuns may be added on top
  } else if (extraType === 'bye' || extraType === 'legbye') {
    extras.runs = Math.max(1, Math.min(4, Math.trunc(extras.runs || 1)));
  } else if (extras) {
    extras.runs = 0;
  }
  const extraRuns = extras ? extras.runs : 0;
  const totalRuns = batRuns + extraRuns;

  const striker = inn.batters[inn.striker];
  const nonStriker = inn.batters[inn.nonStriker];
  const bowlerName = inn.currentBowler;
  const bowler = inn.bowlers[bowlerName];
  const overNumber = inn.overNo;

  // --- Batter / bowler / extras bookkeeping ---
  if (extraType !== 'bye' && extraType !== 'legbye') {
    striker.runs += batRuns;
    if (batRuns === 4) {
      striker.fours += 1;
      inn.boundaries.fours += 1;
    }
    if (batRuns === 6) {
      striker.sixes += 1;
      inn.boundaries.sixes += 1;
    }
  }
  if (legal || extraType === 'noball') striker.balls += 1;
  if (legal) {
    bowler.balls += 1;
    inn.legalBalls += 1;
    inn.overBallsInOver += 1;
  }
  bowler.runs += batRuns + (extraType === 'wide' ? extraRuns : 0) + (extraType === 'noball' ? 1 : 0);
  if (extraType === 'wide') inn.extras.wides += extraRuns;
  if (extraType === 'noball') inn.extras.noballs += 1;
  if (extraType === 'bye') inn.extras.byes += extraRuns;
  if (extraType === 'legbye') inn.extras.legbyes += extraRuns;

  inn.runs += totalRuns;
  inn.overRuns += totalRuns;
  inn.overStarted = true;

  // --- Labels ---
  let label;
  if (extraType === 'wide') label = extraRuns > 1 ? `${extraRuns}wd` : 'wd';
  else if (extraType === 'noball') label = batRuns ? `${batRuns}nb` : 'nb';
  else if (extraType === 'bye') label = `${extraRuns}b`;
  else if (extraType === 'legbye') label = `${extraRuns}lb`;
  else label = String(batRuns);

  // --- Running between the wickets (odd runs swap strike) ---
  const runningRuns = extraType === 'bye' || extraType === 'legbye' ? extraRuns : batRuns;
  if (runningRuns % 2 === 1) swapStrike(inn);

  // --- Wicket ---
  let wicket = null;
  if (input.wicket) {
    const w = input.wicket;
    const type = w.type || 'bowled';
    const who = w.batter === 'nonStriker' ? 'nonStriker' : 'striker';
    const outIdx = who === 'striker' ? inn.striker : inn.nonStriker;
    const outBatter = inn.batters[outIdx];
    if (!outBatter.out && inn.wickets < MAX_WICKETS) {
      outBatter.out = true;
      outBatter.dismissal =
        type === 'run out'
          ? `run out (${w.fielder || 'fielder'})`
          : type === 'caught'
            ? `c ${w.fielder || 'fielder'} b ${bowlerName}`
            : type === 'stumped'
              ? `st ${w.fielder || 'keeper'} b ${bowlerName}`
              : type === 'lbw'
                ? `lbw b ${bowlerName}`
                : `b ${bowlerName}`;
      wicket = { type, batter: outBatter.name, bowler: bowlerName, fielder: w.fielder || null };
      inn.wickets += 1;
      inn.overWickets += 1;
      if (type !== 'run out') bowler.wickets += 1;
      inn.fallOfWickets.push({
        wicket: inn.wickets,
        runs: inn.runs,
        over: oversText(inn.legalBalls),
        batter: outBatter.name,
      });
      // Next batter in.
      if (inn.nextBatter < inn.batters.length) {
        const nextIdx = inn.nextBatter;
        inn.nextBatter += 1;
        inn.batters[nextIdx].batted = true;
        if (who === 'striker') inn.striker = nextIdx;
        else inn.nonStriker = nextIdx;
      }
    }
  }

  inn.thisOver.push(label);

  // --- Over / innings / match completion ---
  const events = [];
  const overComplete = legal && inn.overBallsInOver === 6;
  const allOut = inn.wickets >= MAX_WICKETS;
  const oversDone = inn.legalBalls >= OVERS_PER_INNINGS * 6;
  const chased = state.innings === 2 && state.target != null && inn.runs >= state.target;
  const inningsOver = allOut || oversDone || chased;

  if (overComplete || inningsOver) {
    // Close the over (a partial over counts if the innings ended mid-over).
    const overRecord = {
      over: overNumber,
      runs: inn.overRuns,
      wickets: inn.overWickets,
      bowler: bowlerName,
      complete: overComplete,
    };
    inn.overs.push(overRecord);
    events.push({
      type: 'overEnded',
      round: state.round,
      innings: state.innings,
      over: overNumber,
      runs: inn.overRuns,
      complete: overComplete,
    });
    if (overComplete && !inningsOver) {
      // End of over: new bowler, swap strike, reset over counters.
      swapStrike(inn);
      inn.overNo += 1;
      inn.overBallsInOver = 0;
      inn.overRuns = 0;
      inn.overWickets = 0;
      inn.thisOver = [];
      inn.overStarted = false;
      pickBowler(inn);
    } else {
      // Keep the closed over visible on the scorecard until reset.
      inn.overBallsInOver = 0;
      inn.overRuns = 0;
      inn.overWickets = 0;
    }
  }

  if (inningsOver) {
    inn.completed = true;
    // Give any batter who did not bat a card entry.
    for (const b of inn.batters) if (b.batted === undefined) b.batted = false;
    events.push({
      type: 'inningsEnded',
      round: state.round,
      innings: state.innings,
      team: inn.team,
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
    });
    if (state.innings === 1) {
      state.previous = inn;
      state.target = inn.runs + 1;
      state.innings = 2;
      const nextTeam = inn.bowlingTeam;
      state.current = makeInnings(2, nextTeam);
      state.current.currentBowler = pickBowler(state.current);
    } else {
      state.status = 'completed';
      const first = state.previous;
      const second = inn;
      let result;
      if (second.runs >= state.target) {
        const ballsLeft = OVERS_PER_INNINGS * 6 - second.legalBalls;
        result = {
          winner: second.team,
          winnerName: second.teamName,
          text: `${second.teamName} won by ${MAX_WICKETS - second.wickets} wicket${MAX_WICKETS - second.wickets === 1 ? '' : 's'}${ballsLeft ? ` (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left)` : ''}`,
        };
      } else if (second.runs === state.target - 1) {
        result = { winner: null, winnerName: null, text: 'Match tied' };
      } else {
        const margin = state.target - 1 - second.runs;
        result = {
          winner: first.team,
          winnerName: first.teamName,
          text: `${first.teamName} won by ${margin} run${margin === 1 ? '' : 's'}`,
        };
      }
      state.result = result;
      events.push({ type: 'matchEnded', round: state.round, result });
    }
  }

  // --- Snapshot for this ball ---
  // After an innings ended on this ball, state.current is already the new innings;
  // the snapshot must describe the innings the ball belonged to.
  const snapInn = inn;
  // Target only applies to the chase (innings 2).
  const snapTarget = snapInn.number === 2 ? state.target : null;
  const rr = round2(runRate(snapInn.runs, snapInn.legalBalls));
  const ballsLeft = Math.max(0, OVERS_PER_INNINGS * 6 - snapInn.legalBalls);
  const need = snapTarget != null ? Math.max(0, snapTarget - snapInn.runs) : null;
  const rrr = snapTarget != null && ballsLeft > 0 && need > 0 ? round2((need / ballsLeft) * 6) : null;
  const activeStriker = inn.completed ? inn.batters[inn.striker] : state.current.batters[state.current.striker];
  const activeNonStriker = inn.completed ? inn.batters[inn.nonStriker] : state.current.batters[state.current.nonStriker];
  const liveBowlerName = inn.completed ? inn.currentBowler : state.current.currentBowler;

  const seq = meta.seq ?? (state.seq || 0) + 1;
  state.seq = seq;

  const ball = {
    type: 'ball',
    matchId: meta.matchId || DEMO_MATCH_ID,
    seq,
    round: state.round,
    innings: snapInn.number,
    over: overNumber,
    overText: oversText(snapInn.legalBalls),
    legal,
    runs: totalRuns,
    batRuns,
    extras: extras && extraRuns ? { type: extraType, runs: extraRuns } : null,
    wicket,
    label: wicket && !extras ? 'W' : wicket ? `${label}+W` : label,
    legalDelivery: legal,
    batter: striker.name,
    nonStriker: nonStriker.name,
    bowler: bowlerName,
    score: {
      runs: snapInn.runs,
      wickets: snapInn.wickets,
      legalBalls: snapInn.legalBalls,
      overs: oversText(snapInn.legalBalls),
      runRate: rr,
      innings: snapInn.number,
      battingTeam: snapInn.team,
      battingTeamName: snapInn.teamName,
      bowlingTeam: snapInn.bowlingTeam,
      bowlingTeamName: snapInn.bowlingTeamName,
      target: snapTarget,
      requiredRunRate: rrr,
      runsNeeded: need,
      ballsRemaining: ballsLeft,
      thisOver: [...snapInn.thisOver],
      striker: { name: activeStriker.name, runs: activeStriker.runs, balls: activeStriker.balls },
      nonStriker: { name: activeNonStriker.name, runs: activeNonStriker.runs, balls: activeNonStriker.balls },
      bowler: {
        name: liveBowlerName,
        balls: inn.completed ? inn.bowlers[bowlerName].balls : state.current.bowlers[liveBowlerName].balls,
        runs: inn.completed ? inn.bowlers[bowlerName].runs : state.current.bowlers[liveBowlerName].runs,
        wickets: inn.completed ? inn.bowlers[bowlerName].wickets : state.current.bowlers[liveBowlerName].wickets,
      },
      firstInnings: state.previous
        ? {
            team: state.previous.team,
            teamName: state.previous.teamName,
            runs: state.previous.runs,
            wickets: state.previous.wickets,
            overs: oversText(state.previous.legalBalls),
          }
        : null,
      result: state.result,
      matchComplete: state.status === 'completed',
    },
    commentary: meta.commentary || templateCommentary({
      batter: striker.name,
      bowler: bowlerName,
      runs: totalRuns,
      batRuns,
      wicket,
      extras: extras && extraRuns ? { type: extraType, runs: extraRuns } : null,
      score: null,
    }),
    commentarySource: 'template',
    createdAt: new Date(),
  };
  // Fill score into commentary template if meta didn't provide one.
  if (!meta.commentary) {
    ball.commentary = templateCommentary({ ...ball, score: ball.score });
  }
  ball.commentaryByLang = {
    en: ball.commentary,
    hinglish: templateCommentaryLocalized({ ...ball, score: ball.score }, 'hinglish'),
    hi: templateCommentaryLocalized({ ...ball, score: ball.score }, 'hi'),
  };
  ball.winProb = computeWinProbability(state);
  return { ball, events };
}

/**
 * Deterministic win-probability estimate for the batting team (0–100%).
 * Based ONLY on runs, wickets in hand, legal balls left, and (in chase) target.
 * Zero LLM involvement — impossible to hallucinate.
 */
export function computeWinProbability(state) {
  if (!state?.current) return { battingPct: 50, bowlingPct: 50, battingTeam: 'MUM', bowlingTeam: 'KOL' };
  const inn = state.current;
  if (state.status === 'completed' && state.result) {
    const winTeam = state.result.winner;
    if (!winTeam) {
      return { battingPct: 50, bowlingPct: 50, battingTeam: inn.team, bowlingTeam: inn.bowlingTeam };
    }
    const battingWon = winTeam === inn.team;
    return {
      battingPct: battingWon ? 100 : 0,
      bowlingPct: battingWon ? 0 : 100,
      battingTeam: inn.team,
      bowlingTeam: inn.bowlingTeam,
    };
  }

  const totalBalls = OVERS_PER_INNINGS * 6;
  const ballsLeft = Math.max(0, totalBalls - inn.legalBalls);
  const wicketsLeft = Math.max(0, MAX_WICKETS - inn.wickets);
  const clamp = (v) => Math.max(2, Math.min(98, Math.round(v)));

  if (state.innings === 2 && state.target != null) {
    const needed = Math.max(0, state.target - inn.runs);
    if (needed === 0) {
      return { battingPct: 100, bowlingPct: 0, battingTeam: inn.team, bowlingTeam: inn.bowlingTeam };
    }
    if (ballsLeft === 0 || wicketsLeft === 0) {
      return { battingPct: 0, bowlingPct: 100, battingTeam: inn.team, bowlingTeam: inn.bowlingTeam };
    }
    const rrr = (needed / ballsLeft) * 6;
    const wicketFactor = (wicketsLeft - 5) * 0.28;
    const rateFactor = (8.5 - rrr) * 0.42;
    const progressFactor = needed <= 12 && wicketsLeft >= 3 ? 0.65 : 0;
    const z = rateFactor + wicketFactor + progressFactor;
    const prob = (1 / (1 + Math.exp(-z))) * 100;
    const battingPct = clamp(prob);
    return { battingPct, bowlingPct: 100 - battingPct, battingTeam: inn.team, bowlingTeam: inn.bowlingTeam };
  }

  // First innings: compare projected par score (~160) against current pace + wickets in hand.
  const parRate = 8.0;
  const currentRate = inn.legalBalls >= 6 ? inn.runs / (inn.legalBalls / 6) : parRate;
  const projected = inn.runs + (ballsLeft / 6) * (0.55 * currentRate + 0.45 * parRate) * (0.65 + 0.035 * wicketsLeft);
  const z = (projected - 160) / 28 + (wicketsLeft - 7) * 0.12;
  const battingPct = clamp((1 / (1 + Math.exp(-z))) * 100);
  return { battingPct, bowlingPct: 100 - battingPct, battingTeam: inn.team, bowlingTeam: inn.bowlingTeam };
}

function swapStrike(inn) {
  const t = inn.striker;
  inn.striker = inn.nonStriker;
  inn.nonStriker = t;
}

/** Localized deterministic one-line commentary grounded strictly in ball data. */
export function templateCommentaryLocalized(b, lang = 'en') {
  if (lang === 'en') return templateCommentary(b);
  const s = b.score || {};
  const scoreBit =
    s.battingTeam && s.runs != null
      ? ` ${s.battingTeam} ${s.runs}/${s.wickets}${s.overs ? ` (${s.overs})` : ''}.`
      : '';
  const runs = b.batRuns ?? b.runs ?? 0;
  const ex = b.extras;

  if (lang === 'hinglish') {
    if (b.wicket) {
      const how = b.wicket.type === 'run out' ? 'run out' : b.wicket.type;
      return `WICKET! ${b.bowler} ne ${b.wicket.batter} ko out kiya (${how})!${scoreBit}`;
    }
    if (ex) {
      if (ex.type === 'wide') return `Wide ball ${b.bowler} se, ${ex.runs} extra run.${scoreBit}`;
      if (ex.type === 'noball') {
        return b.batRuns
          ? `No-ball! ${b.bowler} ne line cross ki, ${b.batter} ne ${b.batRuns} run liye.${scoreBit}`
          : `No-ball! ${b.bowler} ka overstep, free hit ki tension.${scoreBit}`;
      }
      return `${ex.runs} ${ex.type === 'bye' ? 'bye' : 'leg bye'} ${b.bowler} ke over mein.${scoreBit}`;
    }
    if (runs === 0) return `Dot ball! ${b.bowler} ne ${b.batter} ko baandh kar rakha hai.${scoreBit}`;
    if (runs === 4) return `CHAUKA! ${b.batter} ne ${b.bowler} par zabardast gap dhoondha!${scoreBit}`;
    if (runs === 6) return `CHHAKKA! ${b.batter} ne ${b.bowler} ko seedha stands mein bheja!${scoreBit}`;
    if (runs === 1) return `${b.batter} ne aaraam se single liya ${b.bowler} par.${scoreBit}`;
    if (runs === 2) return `${b.batter} aur saathi ne tez 2 run bhaage ${b.bowler} par.${scoreBit}`;
    return `${b.batter} ne ${runs} run jode ${b.bowler} ke against.${scoreBit}`;
  }

  // Hindi (Devanagari)
  if (b.wicket) {
    const how = b.wicket.type === 'run out' ? 'रन आउट' : b.wicket.type;
    return `विकेट! ${b.bowler} ने ${b.wicket.batter} को आउट किया (${how})।${scoreBit}`;
  }
  if (ex) {
    if (ex.type === 'wide') return `${b.bowler} की वाइड गेंद, ${ex.runs} अतिरिक्त रन।${scoreBit}`;
    if (ex.type === 'noball') {
      return b.batRuns
        ? `नो-बॉल! ${b.bowler} ने लाइन पार की, ${b.batter} ने ${b.batRuns} रन लिए।${scoreBit}`
        : `नो-बॉल! ${b.bowler} ने ओवरस्टेप किया।${scoreBit}`;
    }
    return `${b.bowler} के ओवर में ${ex.runs} ${ex.type === 'bye' ? 'बाई' : 'लेग बाई'} रन।${scoreBit}`;
  }
  if (runs === 0) return `डॉट बॉल। ${b.bowler} ने ${b.batter} को शांत रखा।${scoreBit}`;
  if (runs === 4) return `चौका! ${b.batter} ने ${b.bowler} पर शानदार शॉट लगाया।${scoreBit}`;
  if (runs === 6) return `छक्का! ${b.batter} ने ${b.bowler} की गेंद को सीधे स्टैंड में भेजा।${scoreBit}`;
  if (runs === 1) return `${b.batter} ने ${b.bowler} पर एक रन लिया।${scoreBit}`;
  if (runs === 2) return `${b.batter} ने ${b.bowler} पर दो रन पूरे किए।${scoreBit}`;
  return `${b.batter} ने ${b.bowler} से ${runs} रन बटोरे।${scoreBit}`;
}

/** Deterministic, grounded one-line commentary built only from the ball data. */
export function templateCommentary(b) {
  const s = b.score || {};
  const scoreBit =
    s.battingTeam && s.runs != null
      ? ` ${s.battingTeam} ${s.runs}/${s.wickets}${s.overs ? ` (${s.overs})` : ''}.`
      : '';
  if (b.wicket) {
    const how = b.wicket.type === 'run out' ? 'run out' : `${b.wicket.type}`;
    return `WICKET! ${b.bowler} gets ${b.wicket.batter} (${how}).${scoreBit}`;
  }
  const ex = b.extras;
  if (ex) {
    if (ex.type === 'wide') return `Wide from ${b.bowler}, ${ex.runs} run${ex.runs === 1 ? '' : 's'} to ${s.battingTeam || 'the total'}.${scoreBit}`;
    if (ex.type === 'noball') {
      return b.batRuns
        ? `No-ball! ${b.bowler} oversteps and ${b.batter} takes ${b.batRuns}.${scoreBit}`
        : `No-ball! ${b.bowler} oversteps.${scoreBit}`;
    }
    return `${ex.runs} ${ex.type === 'bye' ? 'bye' : 'leg bye'}${ex.runs === 1 ? '' : 's'} off ${b.bowler}.${scoreBit}`;
  }
  const runs = b.batRuns ?? b.runs ?? 0;
  if (runs === 0) return `Dot ball. ${b.bowler} keeps ${b.batter} quiet.${scoreBit}`;
  if (runs === 4) return `FOUR! ${b.batter} finds the gap off ${b.bowler}.${scoreBit}`;
  if (runs === 6) return `SIX! ${b.batter} launches ${b.bowler} into the stands.${scoreBit}`;
  if (runs === 1) return `${b.batter} nudges a single off ${b.bowler}.${scoreBit}`;
  if (runs === 2) return `${b.batter} comes back for two off ${b.bowler}.${scoreBit}`;
  return `${b.batter} picks up ${runs} off ${b.bowler}.${scoreBit}`;
}

// --- Simulator outcome generator ---
// Weighted outcomes that produce a T20-like game (roughly 150-180 in 20 overs).
const OUTCOME_TABLE = [
  // [weight, outcome]
  [27, { batRuns: 0 }],
  [33, { batRuns: 1 }],
  [7, { batRuns: 2 }],
  [1, { batRuns: 3 }],
  [12, { batRuns: 4 }],
  [5, { batRuns: 6 }],
  [2, { extras: { type: 'wide', runs: 1 } }],
  [1, { extras: { type: 'noball', runs: 1 }, batRuns: 1 }],
  [1, { extras: { type: 'bye', runs: 1 } }],
  [1, { extras: { type: 'legbye', runs: 1 } }],
];
const TOTAL_WEIGHT = OUTCOME_TABLE.reduce((a, o) => a + o[0], 0);

const DISMISSALS = ['bowled', 'caught', 'lbw', 'stumped', 'run out'];
const FIELDERS = ['the keeper', 'mid-off', 'cover', 'deep midwicket', 'long-on', 'point'];

export function randomOutcome(state, rng = Math.random) {
  const inn = state.current;
  // Wicket probability rises a little as the innings goes deep or when chasing hard.
  let wicketProb = 0.055;
  if (inn.legalBalls > 90) wicketProb = 0.075;
  if (state.innings === 2 && state.target && inn.runs < state.target - 30 && inn.legalBalls > 60) wicketProb = 0.09;
  if (rng() < wicketProb) {
    const type = DISMISSALS[Math.floor(rng() * DISMISSALS.length)];
    const wicket = { type };
    if (wicket.type !== 'bowled' && wicket.type !== 'lbw') {
      wicket.fielder = FIELDERS[Math.floor(rng() * FIELDERS.length)];
    }
    return { batRuns: 0, wicket };
  }
  let r = rng() * TOTAL_WEIGHT;
  for (const [w, outcome] of OUTCOME_TABLE) {
    r -= w;
    if (r <= 0) return structuredClone(outcome);
  }
  return { batRuns: 0 };
}
