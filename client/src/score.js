import { oversFromBalls } from './format.js';

/**
 * The live score for the scoreboard.
 * Prefers the newest ball snapshot (accurate to the ball), otherwise derives
 * the same numbers from the match state (used on first load before balls
 * arrive, or between rounds, or when offline with a cached snapshot).
 */
export function deriveScore(match, balls) {
  const state = match?.state;
  if (!state) return null;
  const latest = balls && balls.length ? balls[balls.length - 1] : null;
  const useBall =
    latest &&
    (latest.round > state.round || (latest.round === state.round && latest.seq >= (state.seq || 0)));
  if (useBall && latest.score) {
    return { ...latest.score, round: latest.round, thisOver: latest.score.thisOver || [] };
  }

  const inn = state.current;
  if (!inn) return null;
  const legalBalls = inn.legalBalls;
  const rr = legalBalls ? Math.round((inn.runs / (legalBalls / 6)) * 100) / 100 : 0;
  const ballsRemaining = Math.max(0, (state.oversPerInnings || 20) * 6 - legalBalls);
  const target = inn.number === 2 ? state.target : null;
  const runsNeeded = target != null ? Math.max(0, target - inn.runs) : null;
  const rrr =
    target != null && ballsRemaining > 0 && runsNeeded > 0
      ? Math.round((runsNeeded / ballsRemaining) * 6 * 100) / 100
      : null;
  const striker = inn.batters[inn.striker];
  const nonStriker = inn.batters[inn.nonStriker];
  const bowler = inn.bowlers[inn.currentBowler];
  const prev = state.previous;
  return {
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls,
    overs: oversFromBalls(legalBalls),
    runRate: rr,
    innings: inn.number,
    battingTeam: inn.team,
    battingTeamName: inn.teamName,
    bowlingTeam: inn.bowlingTeam,
    bowlingTeamName: inn.bowlingTeamName,
    target,
    requiredRunRate: rrr,
    runsNeeded,
    ballsRemaining,
    thisOver: inn.thisOver || [],
    striker: striker ? { name: striker.name, runs: striker.runs, balls: striker.balls } : null,
    nonStriker: nonStriker ? { name: nonStriker.name, runs: nonStriker.runs, balls: nonStriker.balls } : null,
    bowler: bowler ? { name: inn.currentBowler, balls: bowler.balls, runs: bowler.runs, wickets: bowler.wickets } : null,
    firstInnings: prev
      ? {
          team: prev.team,
          teamName: prev.teamName,
          runs: prev.runs,
          wickets: prev.wickets,
          overs: oversFromBalls(prev.legalBalls),
        }
      : null,
    result: state.result,
    matchComplete: state.status === 'completed',
    round: state.round,
  };
}
