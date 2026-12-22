import { chipClass, labelAria } from '../format.js';

export function Scoreboard({ score, match }) {
  if (!score) return null;
  const chase = score.target != null;
  const chips = score.thisOver || [];
  const showBatters = score.striker && !score.result && !score.matchComplete;

  return (
    <section className="scoreboard" aria-label="Live scorecard">
      <header className="sb-head">
        <div className="sb-teams">
          <span className={`team-tag team-tag--${String(score.battingTeam).toLowerCase()} is-batting`}>
            {score.battingTeam}
          </span>
          <span className="sb-team-name">{score.battingTeamName}</span>
          <span className="sb-vs">v</span>
          <span className="sb-team-name sb-team-bowl">{score.bowlingTeamName}</span>
          <span className={`team-tag team-tag--${String(score.bowlingTeam).toLowerCase()}`}>
            {score.bowlingTeam}
          </span>
        </div>
        <p className="sb-round">
          {match?.format || 'T20'} · Round {score.round ?? match?.round} · {match?.venue || 'Krikbuzz Arena'}
        </p>
      </header>

      <div className="sb-main">
        <div
          className="sb-score"
          aria-label={`${score.battingTeamName} ${score.runs} for ${score.wickets} in ${score.overs} overs`}
        >
          <span className="sb-runs">{score.runs}</span>
          <span className="sb-wkts">/{score.wickets}</span>
        </div>
        <dl className="sb-figs">
          <div>
            <dt>Overs</dt>
            <dd>{score.overs}</dd>
          </div>
          <div>
            <dt>Run rate</dt>
            <dd>{(score.runRate ?? 0).toFixed(2)}</dd>
          </div>
        </dl>
      </div>

      {score.result?.text ? (
        <p className="sb-result">{score.result.text}</p>
      ) : chase ? (
        score.runsNeeded === 0 ? (
          <p className="sb-result">{score.battingTeamName} have won the chase.</p>
        ) : (
          <p className="sb-chase">
            <strong>{score.battingTeamName}</strong> need <strong>{score.runsNeeded}</strong> run
            {score.runsNeeded === 1 ? '' : 's'} from <strong>{score.ballsRemaining}</strong> ball
            {score.ballsRemaining === 1 ? '' : 's'}
            {score.requiredRunRate != null && (
              <>
                {' '}
                · RRR <strong>{score.requiredRunRate.toFixed(2)}</strong>
              </>
            )}
            {score.firstInnings && (
              <span className="sb-first">
                {' '}
                · {score.firstInnings.team} {score.firstInnings.runs}/{score.firstInnings.wickets} (
                {score.firstInnings.overs})
              </span>
            )}
          </p>
        )
      ) : (
        <p className="sb-chase">
          <span className="sb-phase">{score.innings === 1 ? '1st innings' : '2nd innings'}</span> ·{' '}
          {score.battingTeamName} batting
          {score.ballsRemaining != null && (
            <>
              {' '}
              · {score.ballsRemaining} ball{score.ballsRemaining === 1 ? '' : 's'} left
            </>
          )}
        </p>
      )}

      {showBatters && (
        <div className="sb-batters">
          <div className="sb-bat-row">
            <span className="sb-bat-name">
              {score.striker.name}
              <span className="sb-star" aria-label="on strike">
                *
              </span>
            </span>
            <span className="sb-bat-num">
              {score.striker.runs}
              <small>({score.striker.balls})</small>
            </span>
          </div>
          <div className="sb-bat-row">
            <span className="sb-bat-name">{score.nonStriker.name}</span>
            <span className="sb-bat-num">
              {score.nonStriker.runs}
              <small>({score.nonStriker.balls})</small>
            </span>
          </div>
          <div className="sb-bowl-row">
            <span className="sb-bowl-name">{score.bowler.name} bowling</span>
            <span className="sb-bat-num">
              {score.bowler.wickets}/{score.bowler.runs}
              <small>({(score.bowler.balls / 6).toFixed(1)} ov)</small>
            </span>
          </div>
        </div>
      )}

      <div className="sb-over">
        <span className="sb-over-label">This over</span>
        <div className="chips" aria-label="Balls in this over">
          {chips.length === 0 ? (
            <span className="chips-empty">New over</span>
          ) : (
            chips.map((c, i) => (
              <span
                key={`${i}-${c}`}
                className={`chip ${chipClass(c)}`}
                aria-label={labelAria(c, c === 'W')}
              >
                {c}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
