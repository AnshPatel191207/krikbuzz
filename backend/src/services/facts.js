import { oversText, round2, runRate } from '../engine/cricket.js';

// All answers come from this fact sheet. Nothing here is guessed: every value
// is read from the stored match state (which is built from stored balls) or
// from stored predictions.

function battingRows(inn) {
  const count = Math.max(inn.nextBatter, 2);
  return inn.batters.slice(0, Math.min(count, inn.batters.length)).map((b) => ({
    name: b.name,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    out: b.out,
    dismissal: b.out ? b.dismissal : 'not out',
    strikeRate: b.balls ? round2((b.runs / b.balls) * 100) : 0,
  }));
}

function bowlingRows(inn) {
  return Object.entries(inn.bowlers)
    .filter(([, b]) => b.balls > 0 || b.runs > 0)
    .map(([name, b]) => ({
      name,
      overs: oversText(b.balls),
      balls: b.balls,
      runs: b.runs,
      wickets: b.wickets,
      economy: b.balls ? round2(b.runs / (b.balls / 6)) : 0,
    }));
}

function inningsCard(inn) {
  return {
    innings: inn.number,
    team: inn.team,
    teamName: inn.teamName,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: oversText(inn.legalBalls),
    runRate: round2(runRate(inn.runs, inn.legalBalls)),
    target: inn.number === 2 ? null : undefined,
    striker: inn.batters[inn.striker]?.name || null,
    nonStriker: inn.batters[inn.nonStriker]?.name || null,
    currentBowler: inn.currentBowler,
    currentOver: {
      over: inn.overNo,
      started: inn.overStarted,
      runsSoFar: inn.overRuns,
      balls: [...inn.thisOver],
    },
    batting: battingRows(inn),
    bowling: bowlingRows(inn),
    extras: {
      wides: inn.extras.wides,
      noballs: inn.extras.noballs,
      byes: inn.extras.byes,
      legbyes: inn.extras.legbyes,
      total: inn.extras.wides + inn.extras.noballs + inn.extras.byes + inn.extras.legbyes,
    },
    boundaries: { ...inn.boundaries },
    overHistory: inn.overs.map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets, bowler: o.bowler })),
    fallOfWickets: inn.fallOfWickets.map((f) => ({ ...f })),
  };
}

export function buildFacts({ state, leaderboard = [], recentBalls = [], prediction = null, matchName = '' }) {
  const cards = [state.previous, state.current].filter(Boolean).map(inningsCard);
  const current = cards[cards.length - 1];
  const first = cards.length > 1 ? cards[0] : null;

  // Top scorers across both innings of this round.
  const allBatting = cards.flatMap((c) => c.batting.map((b) => ({ ...b, team: c.team, teamName: c.teamName })));
  const seenBatters = new Set();
  const topScorers = allBatting
    .filter((b) => {
      // A batter can only appear once (one innings per team), keep best if duplicated.
      if (seenBatters.has(b.name)) return false;
      seenBatters.add(b.name);
      return true;
    })
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((b) => ({ name: b.name, team: b.team, teamName: b.teamName, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes }));

  // Wickets aggregated per bowler across both innings.
  const bowlerTotals = new Map();
  for (const c of cards) {
    for (const bw of c.bowling) {
      const cur = bowlerTotals.get(bw.name) || { name: bw.name, team: c.team, teamName: c.teamName, wickets: 0, runs: 0, balls: 0 };
      cur.wickets += bw.wickets;
      cur.runs += bw.runs;
      cur.balls += bw.balls;
      bowlerTotals.set(bw.name, cur);
    }
  }
  const topWicketTakers = [...bowlerTotals.values()]
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((b) => ({ ...b, overs: oversText(b.balls), economy: b.balls ? round2(b.runs / (b.balls / 6)) : 0 }));

  const totals = cards.reduce(
    (acc, c) => {
      acc.fours += c.boundaries.fours;
      acc.sixes += c.boundaries.sixes;
      acc.extras += c.extras.total;
      return acc;
    },
    { fours: 0, sixes: 0, extras: 0 }
  );

  const secondInn = state.previous ? state.current : null;
  const target = state.target;
  const ballsLeft = Math.max(0, (state.oversPerInnings || 20) * 6 - state.current.legalBalls);

  return {
    match: {
      name: matchName,
      round: state.round,
      status: state.status,
      phase: state.previous && !state.previous.completed ? 'second innings' : state.current.number === 2 || state.previous ? 'second innings' : 'first innings',
      innings: state.current.completed ? cards.length : state.innings,
      oversPerInnings: 20,
      target,
      result: state.result?.text || null,
      predictionWindow: prediction?.open ? `innings ${prediction.innings}, over ${prediction.over}` : 'closed',
    },
    currentInnings: current,
    firstInnings: first,
    topScorers,
    topWicketTakers,
    boundaries: { fours: totals.fours, sixes: totals.sixes, total: totals.fours + totals.sixes },
    extras: totals.extras,
    chase: target != null && secondInn
      ? {
          target,
          runsNeeded: Math.max(0, target - secondInn.runs),
          ballsRemaining: ballsLeft,
          requiredRunRate: ballsLeft > 0 && target - secondInn.runs > 0 ? round2(((target - secondInn.runs) / ballsLeft) * 6) : null,
        }
      : null,
    recentBalls: recentBalls.map((b) => ({
      seq: b.seq,
      over: b.overText,
      bowler: b.bowler,
      batter: b.batter,
      runs: b.runs,
      label: b.label,
      wicket: b.wicket ? `${b.wicket.batter} ${b.wicket.type}` : null,
      commentary: b.commentary,
    })),
    leaderboard: leaderboard.slice(0, 5).map((e) => ({ rank: e.rank, name: e.name, points: e.points, exact: e.exact, near: e.near })),
    predictionWindow: prediction,
  };
}

const REFUSAL =
  "I can only answer from the stored match data, and that detail is not in it. Try asking about the score, the top scorer, the top wicket-taker, the run rate, the last over, or the prediction leaderboard.";

function scoreLine(c) {
  return `${c.teamName} ${c.runs}/${c.wickets} in ${c.overs} overs`;
}

function numList(n) {
  return n === 1 ? '' : 's';
}

/** Rule-based answers for the questions fans ask most. Returns null if unknown. */
export function answerFromData(question, facts) {
  const q = String(question || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!q) return null;
  const cur = facts.currentInnings;
  const first = facts.firstInnings;
  const cards = [first, cur].filter(Boolean);

  // --- Prediction leaderboard ---
  if (/leaderboard|top predictor|leading predictor|most points|who is (leading|topping) (the )?(prediction|leaderboard)|my points|how many points/.test(q)) {
    if (!facts.leaderboard.length) return 'No one has predicted yet in this match. Open the next over and pick a runs bucket to get on the leaderboard.';
    const top = facts.leaderboard[0];
    const rest = facts.leaderboard.slice(1, 3).map((e) => `${e.name} (${e.points} points)`);
    let out = `${top.name} leads the prediction leaderboard with ${top.points} points (${top.exact} exact, ${top.near} near).`;
    if (rest.length) out += ` Next: ${rest.join(', ')}.`;
    if (facts.predictionWindow?.open) out += ` Predictions are open for innings ${facts.predictionWindow.innings}, over ${facts.predictionWindow.over}.`;
    return out;
  }

  // --- Result ---
  if (/who won|who wins|match result|final result|result of the match|who is the winner/.test(q)) {
    return facts.match.result ? facts.match.result : 'The match is still in progress, so there is no result yet.';
  }

  // --- Top scorer ---
  if (/top ?scorer|top scorer|top run|highest (run|score)|most runs|best (batter|batsman|bat)|leading run|orange cap|who.*(scored|has).*most runs|top (batter|batsman)/.test(q)) {
    const top = facts.topScorers[0];
    if (!top || top.runs === 0) return 'No runs have been scored yet in this round, so there is no top scorer yet.';
    const second = facts.topScorers[1];
    let out = `${top.name} (${top.teamName}) is the top scorer with ${top.runs} runs off ${top.balls} balls, including ${top.fours} four${numList(top.fours)} and ${top.sixes} ${top.sixes === 1 ? 'six' : 'sixes'}.`;
    if (second && second.runs > 0) out += ` Next is ${second.name} (${second.teamName}) with ${second.runs} runs.`;
    return out;
  }

  // --- Top wicket taker ---
  if (/top.*wicket|most wickets|highest wicket|best bowl|bowling figures|purple cap/.test(q)) {
    const top = facts.topWicketTakers[0];
    if (!top || top.wickets === 0) return 'No wickets have fallen yet in this round, so there is no leading wicket-taker yet.';
    return `${top.name} (${top.teamName}) leads the bowling with ${top.wickets} wicket${numList(top.wickets)} for ${top.runs} runs in ${top.overs} overs.`;
  }

  // --- Target / chase ---
  if (/target|runs needed|runs need|how many.*(to win|need to win)|to win|required run rate|asking rate/.test(q)) {
    if (!facts.chase) return `The first innings is still in progress (${scoreLine(cur)}), so the target is not set yet.`;
    const need = facts.chase.runsNeeded;
    if (need === 0) return `${cur.teamName} have chased the target of ${facts.chase.target}.`;
    const rrr = facts.chase.requiredRunRate != null ? ` Required run rate: ${facts.chase.requiredRunRate}.` : '';
    return `${cur.teamName} need ${need} run${numList(need)} from ${facts.chase.ballsRemaining} balls to reach the target of ${facts.chase.target}.${rrr}`;
  }

  // --- Run rate ---
  if (/run rate|runrate|\brr\b|scoring rate/.test(q)) {
    let out = `${cur.teamName} are scoring at ${cur.runRate} runs per over (${cur.runs} runs from ${cur.legalBalls} legal balls).`;
    if (facts.chase) {
      out += facts.chase.requiredRunRate != null
        ? ` They need ${facts.chase.runsNeeded} runs from ${facts.chase.ballsRemaining} balls, a required rate of ${facts.chase.requiredRunRate}.`
        : ` They need ${facts.chase.runsNeeded} runs from ${facts.chase.ballsRemaining} balls.`;
    }
    return out;
  }

  // --- Team totals ---
  const teamAliases = [
    { card: cards.find((c) => c.team === cards[0].team), names: teamNames(cards[0]) },
    ...(cards[1] ? [{ card: cards[1], names: teamNames(cards[1]) }] : []),
  ];
  for (const t of teamAliases) {
    if (!t.card) continue;
    if (t.names.some((n) => n && new RegExp(`\\b${escapeRe(n)}\\b`).test(q))) {
      if (/how many|score|total|runs|doing|status|batting/.test(q)) {
        return `${scoreLine(t.card)}${t.card.number === 2 && facts.chase ? `, chasing ${facts.chase.target}` : ''}.`;
      }
    }
  }

  // --- Specific over runs ---
  const overMatch = /\bover\s+(\d{1,2})\b/.exec(q);
  if (overMatch && /run|score|how many/.test(q)) {
    const n = Number(overMatch[1]);
    for (const c of [cur, first].filter(Boolean)) {
      const o = c.overHistory.find((x) => x.over === n);
      if (o) return `Over ${n} of the ${c.teamName} innings: ${o.runs} run${numList(o.runs)} and ${o.wickets} wicket${numList(o.wickets)} (bowled by ${o.bowler}).`;
    }
    if (cur.currentOver.started && cur.currentOver.over === n) {
      return `Over ${n} is in progress: ${cur.currentOver.runsSoFar} run${numList(cur.currentOver.runsSoFar)} so far.`;
    }
    return null;
  }

  // --- Current score ---
  if (/score|scorecard|how many runs|what.*(happening|going on)|match update|current status/.test(q) && !/who (is|are) (batting|bowling)/.test(q)) {
    let out = `${scoreLine(cur)} (run rate ${cur.runRate}).`;
    if (first) out += ` First innings: ${scoreLine(first)}.`;
    if (facts.chase) {
      out += facts.chase.runsNeeded === 0
        ? ` ${cur.teamName} have won.`
        : ` ${cur.teamName} need ${facts.chase.runsNeeded} run${numList(facts.chase.runsNeeded)} from ${facts.chase.ballsRemaining} balls.`;
    }
    if (cur.striker) out += ` ${cur.striker} is on strike with ${cur.currentBowler} bowling.`;
    return out;
  }

  // --- Who is batting / bowler ---
  if (/who.*(batting|on strike|striker)|who is the striker|non.?striker/.test(q)) {
    const s = cur.batting.find((b) => b.name === cur.striker);
    const ns = cur.batting.find((b) => b.name === cur.nonStriker);
    const line = (b) => (b ? `${b.name} ${b.runs} (${b.balls} balls)` : `unknown`);
    return `At the crease for ${cur.teamName}: ${line(s)} on strike and ${line(ns)} at the other end.`;
  }
  if (/who.*bowl|current bowler|who is bowling/.test(q)) {
    const bw = cur.bowling.find((b) => b.name === cur.currentBowler);
    return bw
      ? `${cur.currentBowler} is bowling for ${cards.find((c) => c.team !== cur.team)?.teamName || 'the fielding side'}: ${bw.wickets}/${bw.runs} in ${bw.overs} overs.`
      : `${cur.currentBowler} is bowling for the fielding side.`;
  }

  // --- Fall of wickets ---
  if (/fall of wicket|last wicket|who got out|which wickets|wickets fallen|how many wickets/.test(q)) {
    const fow = cur.fallOfWickets;
    if (!fow.length) return `${cur.teamName} have not lost a wicket yet (${cur.runs}/${cur.wickets} in ${cur.overs} overs).`;
    const last = fow[fow.length - 1];
    return `${cur.teamName} are ${cur.runs}/${cur.wickets}. Last wicket: ${last.batter} fell for ${last.runs} at ${last.wicket} wicket${numList(last.wicket)}, in over ${last.over}.`;
  }

  // --- Last over / last ball / recent balls ---
  if (/last over|previous over|last ball|latest ball|recent|last few|this over/.test(q)) {
    if (/last ball|latest ball/.test(q)) {
      const b = facts.recentBalls[0];
      if (!b) return 'No balls have been bowled yet in this round.';
      return `Latest ball (over ${b.over}): ${b.commentary}`;
    }
    if (/last over|previous over/.test(q)) {
      const hist = cur.overHistory;
      const prev = hist[hist.length - 1];
      if (!prev) {
        return cur.currentOver.started
          ? `No completed over yet in this innings. Current over (over ${cur.currentOver.over}): ${cur.currentOver.runsSoFar} run${numList(cur.currentOver.runsSoFar)} so far.`
          : 'No balls have been bowled yet in this round.';
      }
      return `Over ${prev.over}: ${prev.runs} run${numList(prev.runs)}, ${prev.wickets} wicket${numList(prev.wickets)} (bowled by ${prev.bowler}).`;
    }
    const labels = cur.currentOver.balls;
    if (!labels.length) {
      const prev = cur.overHistory[cur.overHistory.length - 1];
      return prev
        ? `Latest completed over for ${cur.teamName}: over ${prev.over} went for ${prev.runs} run${numList(prev.runs)} with ${prev.wickets} wicket${numList(prev.wickets)}.`
        : 'No balls have been bowled yet in this round.';
    }
    return `This over (over ${cur.currentOver.over}) so far: ${labels.join(', ')} — ${cur.currentOver.runsSoFar} run${numList(cur.currentOver.runsSoFar)}, ${cur.currentOver.balls.length} delivered ball${numList(cur.currentOver.balls.length)}.`;
  }

  // --- Boundaries ---
  if (/how many (four|six|boundar)|number of (four|six|boundar)|boundaries|fours|sixes/.test(q)) {
    const sixWord = (n) => (n === 1 ? 'six' : 'sixes');
    const fourWord = (n) => (n === 1 ? 'four' : 'fours');
    return `This round so far: ${facts.boundaries.fours} ${fourWord(facts.boundaries.fours)} and ${facts.boundaries.sixes} ${sixWord(facts.boundaries.sixes)} (${facts.boundaries.total} boundar${facts.boundaries.total === 1 ? 'y' : 'ies'}) across ${cards.length} innings. Current innings: ${cur.boundaries.fours} ${fourWord(cur.boundaries.fours)} and ${cur.boundaries.sixes} ${sixWord(cur.boundaries.sixes)}.`;
  }

  // --- Extras ---
  if (/extras?/.test(q)) {
    const e = cur.extras;
    return `Extras in the ${cur.teamName} innings: ${e.total} (${e.wides} wide${numList(e.wides)}, ${e.noballs} no-ball${numList(e.noballs)}, ${e.byes} bye${numList(e.byes)}, ${e.legbyes} leg bye${numList(e.legbyes)}).`;
  }

  // --- Balls remaining ---
  if (/balls (left|remaining)|how many balls/.test(q)) {
    const left = 120 - cur.legalBalls;
    return `${cur.teamName} have faced ${cur.legalBalls} legal balls and have ${left} ball${numList(left)} left in the innings.`;
  }

  // --- Who is winning / ahead ---
  if (/who is winning|who.*ahead|who is favou?rite|match situation/.test(q)) {
    if (facts.match.result) return facts.match.result;
    if (!facts.chase) return `${cur.teamName} are batting first and are ${cur.runs}/${cur.wickets} in ${cur.overs} overs. No one is ahead yet; the first innings is still on.`;
    const need = facts.chase.runsNeeded;
    if (need === 0) return `${cur.teamName} are winning: they have chased the target of ${facts.chase.target}.`;
    const defend = first.runs;
    const compare = cur.runs - defend;
    if (compare > 0) return `${cur.teamName} are ahead: ${cur.runs}/${cur.wickets} in ${cur.overs} overs, ${compare} run${numList(compare)} past ${first.teamName}'s ${defend}. They need ${need} more to win.`;
    if (compare === 0) return `Scores are level at ${cur.runs}. ${cur.teamName} need ${need} run${numList(need)} from ${facts.chase.ballsRemaining} balls.`;
    return `${first.teamName} are ahead by ${Math.abs(compare)} runs. ${cur.teamName} need ${need} run${numList(need)} from ${facts.chase.ballsRemaining} balls.`;
  }

  // --- Player-specific stat ---
  const player = findPlayer(q, facts);
  if (player) {
    const wantsBowl = /wicket|bowl|econom|conced|figures/.test(q);
    const wantsBat = /run|score|bat|six|four|strike rate|how many|balls|stats?/.test(q);
    const batLine = player.bat
      ? `${player.bat.name} (${player.teamName}) scored ${player.bat.runs} runs off ${player.bat.balls} balls (${player.bat.fours} fours, ${player.bat.sixes} sixes), ${player.bat.out ? player.bat.dismissal : 'not out'}.`
      : null;
    const bowlLine = player.bowl
      ? `${player.bowl.name} (${player.teamName}) has ${player.bowl.wickets} wicket${numList(player.bowl.wickets)} for ${player.bowl.runs} runs in ${player.bowl.overs} overs (economy ${player.bowl.economy}).`
      : null;
    if (wantsBowl && !/run|how many|score/.test(q)) return bowlLine || `${player.name} has not bowled yet in this round.`;
    if (wantsBat) return batLine || `${player.name} has not batted yet in this round.`;
    return [batLine, bowlLine].filter(Boolean).join(' ') || `${player.name} has not batted or bowled yet in this round.`;
  }

  return null;
}

function teamNames(card) {
  const team = card.teamName.toLowerCase();
  const words = team.split(' ');
  return [card.team.toLowerCase(), team, ...words.filter((w) => w.length > 3)];
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findPlayer(q, facts) {
  const candidates = [];
  const seen = new Set();
  const push = (name, teamName, bat, bowl) => {
    if (seen.has(name)) return;
    seen.add(name);
    candidates.push({ name, teamName, bat, bowl });
  };
  for (const c of [facts.firstInnings, facts.currentInnings].filter(Boolean)) {
    for (const b of c.batting) {
      push(b.name, c.teamName, b, facts.topWicketTakers.find((w) => w.name === b.name) || null);
    }
  }
  for (const w of facts.topWicketTakers) push(w.name, w.teamName, null, w);
  for (const cand of candidates) {
    const full = cand.name.toLowerCase();
    const last = full.split(' ').slice(-1)[0];
    if (q.includes(full) || (last.length >= 4 && new RegExp(`\\b${escapeRe(last)}\\b`).test(q))) return cand;
  }
  return null;
}

/** Every number in an LLM answer must exist in the fact sheet or the question. */
export function verifyGrounded(text, facts, question = '') {
  const allowed = new Set();
  const addNumbers = (s) => {
    const matches = String(s).match(/\d+(?:\.\d+)?/g) || [];
    for (const m of matches) {
      allowed.add(m);
      if (m.includes('.')) {
        for (const part of m.split('.')) allowed.add(part);
      }
    }
  };
  addNumbers(JSON.stringify(facts));
  addNumbers(question);
  // Small ordinals/counting words the model may use ("3 wickets", "2 teams").
  for (let i = 0; i <= 10; i += 1) allowed.add(String(i));
  const used = String(text).match(/\d+/g) || [];
  const bad = used.filter((n) => !allowed.has(n));
  return { ok: bad.length === 0, bad };
}

const REFUSALS = {
  en: REFUSAL,
  hinglish:
    'Main sirf stored match data se jawab de sakta hoon, aur yeh jaankari data mein nahi hai. Score, top scorer, wicket-taker, run rate, last over ya leaderboard ke baare mein poochhiye.',
  hi:
    'मैं केवल संग्रहीत मैच डेटा से ही उत्तर दे सकता हूँ, और यह जानकारी डेटा में उपलब्ध नहीं है। स्कोर, टॉप स्कोरर, टॉप विकेट-टेकर, रन रेट, पिछला ओवर या लीडरबोर्ड के बारे में पूछें।',
};

function localizeDataAnswer(enAnswer, question, facts, lang) {
  if (!lang || lang === 'en') return enAnswer;
  const q = String(question || '').toLowerCase();
  const cur = facts.currentInnings;
  const top = facts.topScorers[0];
  const topB = facts.topWicketTakers[0];

  if (/top ?scorer|most runs|highest run|orange cap|top batter|किसने सबसे|सबसे ज्यादा रन|top run/.test(q) && top && top.runs > 0) {
    return lang === 'hinglish'
      ? `${top.name} (${top.teamName}) abhi top scorer hain: ${top.runs} run (${top.balls} balls), ${top.fours} chauke aur ${top.sixes} chhakke.`
      : `${top.name} (${top.teamName}) अभी टॉप स्कोरर हैं: ${top.runs} रन (${top.balls} गेंदें), ${top.fours} चौके और ${top.sixes} छक्के।`;
  }
  if (/top.*wicket|most wickets|purple cap|विकेट/.test(q) && topB && topB.wickets > 0) {
    return lang === 'hinglish'
      ? `${topB.name} (${topB.teamName}) sabse aage hain bowling mein: ${topB.wickets} wicket, ${topB.runs} run (${topB.overs} overs).`
      : `${topB.name} (${topB.teamName}) गेंदबाज़ी में सबसे आगे हैं: ${topB.wickets} विकेट, ${topB.runs} रन (${topB.overs} ओवर)।`;
  }
  if (/run rate|runrate|\brr\b|रन रेट/.test(q)) {
    return lang === 'hinglish'
      ? `${cur.teamName} ka run rate abhi ${cur.runRate} runs per over hai (${cur.runs} run, ${cur.legalBalls} legal balls).`
      : `${cur.teamName} का रन रेट अभी ${cur.runRate} रन प्रति ओवर है (${cur.runs} रन, ${cur.legalBalls} वैध गेंदें)।`;
  }
  if (/score|scorecard|स्कोर/.test(q)) {
    return lang === 'hinglish'
      ? `Abhi ka score: ${cur.teamName} ${cur.runs}/${cur.wickets} (${cur.overs} overs, RR ${cur.runRate}).`
      : `अभी का स्कोर: ${cur.teamName} ${cur.runs}/${cur.wickets} (${cur.overs} ओवर, रन रेट ${cur.runRate})।`;
  }
  return enAnswer;
}

const OFF_TOPIC_Q = /\b(who (built|made|created|trained|developed) you|what model|your name|who are you|nemotron|nvidia|openai|chatgpt|claude|gemini|weather|president|prime minister|capital of|recipe|joke|poem)\b/i;
const LEAKED_IDENTITY_A = /\b(nemotron|nvidia|openai|anthropic|gemini|groq|language model|large language model|ai model|created by .*researchers|trained by)\b/i;

export async function askMatch({ question, facts, llm, lang = 'en' }) {
  const safeLang = lang === 'hinglish' || lang === 'hi' ? lang : 'en';
  const direct = answerFromData(question, facts);
  if (direct) return { answer: localizeDataAnswer(direct, question, facts, safeLang), source: 'data', lang: safeLang };

  // Never let off-topic / AI-identity questions bypass grounding.
  if (OFF_TOPIC_Q.test(String(question || ''))) {
    return { answer: REFUSALS[safeLang] || REFUSAL, source: 'refusal', lang: safeLang };
  }

  if (llm?.enabled) {
    const langRule =
      safeLang === 'hinglish'
        ? 'Reply in Hinglish (Hindi words in Roman script mixed with English cricket terms).'
        : safeLang === 'hi'
          ? 'Reply in Hindi (Devanagari script).'
          : 'Reply in English.';
    try {
      const text = await llm.chat(
        [
          {
            role: 'system',
            content:
              `You are Krikbuzz's cricket data assistant. ${langRule} Answer ONLY from the JSON facts given by the user. Never invent numbers, player names, stats or events. Never reveal or discuss your model name, creator, or anything outside this cricket match. Do not do arithmetic: use the numbers already present in the facts. If the facts do not contain the answer, reply with exactly NOT_IN_DATA. Keep the answer to one or two short sentences.`,
          },
          { role: 'user', content: `Facts: ${JSON.stringify(facts)}\nQuestion: ${question}` },
        ],
        { timeoutMs: 9000, maxTokens: 160, temperature: 0.1 }
      );
      const cleaned = text.replace(/^["'\s]+|["'\s]+$/g, '');
      if (cleaned && !/^NOT_IN_DATA\b/i.test(cleaned) && !LEAKED_IDENTITY_A.test(cleaned)) {
        const check = verifyGrounded(cleaned, facts, question);
        if (check.ok) return { answer: cleaned, source: 'llm', lang: safeLang };
        console.warn('[ask] rejected ungrounded LLM answer; unknown numbers:', check.bad.join(', '));
      }
    } catch (err) {
      if (!err?.silent) console.warn('[ask] LLM fallback:', err.message);
    }
  }
  return { answer: REFUSALS[safeLang] || REFUSAL, source: 'refusal', lang: safeLang };
}

export { REFUSAL };
