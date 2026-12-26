import { useMemo } from 'react';

/**
 * Deterministic fallback for cached/older balls that don't carry `ball.winProb`.
 * Mirrors backend/src/engine/cricket.js computeWinProbability().
 */
function fallbackProb(ball) {
  if (ball?.winProb && typeof ball.winProb.battingPct === 'number') {
    return ball.winProb;
  }
  const s = ball?.score;
  if (!s) return { battingPct: 50, bowlingPct: 50, battingTeam: 'MUM', bowlingTeam: 'KOL' };
  const clamp = (v) => Math.max(2, Math.min(98, Math.round(v)));
  const ballsLeft = Math.max(0, 120 - (s.legalBalls || 0));
  const wktsLeft = Math.max(0, 10 - (s.wickets || 0));
  if (s.target != null) {
    const needed = Math.max(0, s.target - (s.runs || 0));
    if (needed === 0) return { battingPct: 100, bowlingPct: 0, battingTeam: s.battingTeam, bowlingTeam: s.bowlingTeam };
    if (ballsLeft === 0 || wktsLeft === 0) return { battingPct: 0, bowlingPct: 100, battingTeam: s.battingTeam, bowlingTeam: s.bowlingTeam };
    const rrr = (needed / ballsLeft) * 6;
    const z = (8.5 - rrr) * 0.42 + (wktsLeft - 5) * 0.28 + (needed <= 12 && wktsLeft >= 3 ? 0.65 : 0);
    const bat = clamp((1 / (1 + Math.exp(-z))) * 100);
    return { battingPct: bat, bowlingPct: 100 - bat, battingTeam: s.battingTeam, bowlingTeam: s.bowlingTeam };
  }
  const currentRate = (s.legalBalls || 0) >= 6 ? s.runs / (s.legalBalls / 6) : 8;
  const projected = (s.runs || 0) + (ballsLeft / 6) * (0.55 * currentRate + 0.45 * 8) * (0.65 + 0.035 * wktsLeft);
  const bat = clamp((1 / (1 + Math.exp(-((projected - 160) / 28 + (wktsLeft - 7) * 0.12)))) * 100);
  return { battingPct: bat, bowlingPct: 100 - bat, battingTeam: s.battingTeam, bowlingTeam: s.bowlingTeam };
}

export function WinProbSparkline({ balls, score }) {
  const series = useMemo(() => {
    if (!score) return [];
    const currentTeam = score.battingTeam;
    const round = score.round;
    const scoped = (balls || []).filter((b) => (round == null ? true : b.round === round)).slice(-48);
    return scoped.map((b) => {
      const wp = fallbackProb(b);
      const pctForCurrent = wp.battingTeam === currentTeam ? wp.battingPct : wp.bowlingPct;
      return {
        seq: b.seq,
        pct: Math.max(0, Math.min(100, pctForCurrent)),
        wicket: Boolean(b.wicket),
        six: b.batRuns === 6,
        four: b.batRuns === 4,
        over: b.overText,
      };
    });
  }, [balls, score]);

  if (!score) return null;
  const currentPct = series.length ? series[series.length - 1].pct : 50;
  const otherPct = 100 - currentPct;

  const prevPct = series.length >= 2 ? series[series.length - 2].pct : currentPct;
  const delta = currentPct - prevPct;

  // Build SVG path
  const W = 320;
  const H = 68;
  const padX = 6;
  const padY = 8;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;
  const stepX = series.length > 1 ? plotW / (series.length - 1) : plotW;
  const toY = (pct) => padY + plotH - (pct / 100) * plotH;

  const points = series.map((p, i) => ({
    ...p,
    x: series.length === 1 ? W / 2 : padX + i * stepX,
    y: toY(p.pct),
  }));

  const linePath =
    points.length > 1
      ? points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : `M ${padX} ${toY(currentPct).toFixed(1)} L ${W - padX} ${toY(currentPct).toFixed(1)}`;

  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`
      : '';

  const head = points[points.length - 1];

  return (
    <section className="wp-card" aria-label="Win probability and momentum">
      <div className="wp-head">
        <span className="wp-title">Win probability</span>
        <span className="wp-badge">
          {delta > 0 ? `+${delta}%` : delta < 0 ? `${delta}%` : 'Even'}
        </span>
      </div>

      <div className="wp-teams">
        <div className="wp-team wp-team--bat">
          <span className="wp-code">{score.battingTeam}</span>
          <strong className="wp-pct">{currentPct}%</strong>
        </div>
        <div className="wp-bar" role="img" aria-label={`${score.battingTeam} ${currentPct} percent, ${score.bowlingTeam} ${otherPct} percent`}>
          <div className="wp-bar-fill" style={{ width: `${currentPct}%` }} />
          <span className="wp-bar-mid" aria-hidden="true" />
        </div>
        <div className="wp-team wp-team--bowl">
          <strong className="wp-pct">{otherPct}%</strong>
          <span className="wp-code">{score.bowlingTeam}</span>
        </div>
      </div>

      <div className="wp-chart-wrap">
        <svg className="wp-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="wpAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#52d6a0" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#52d6a0" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <line x1={padX} y1={toY(50)} x2={W - padX} y2={toY(50)} className="wp-midline" />
          {areaPath && <path d={areaPath} fill="url(#wpAreaGrad)" />}
          <path d={linePath} className="wp-line" />
          {points.map((p) =>
            p.wicket ? (
              <circle key={`w-${p.seq}`} cx={p.x} cy={p.y} r="3.4" className="wp-dot wp-dot--w" />
            ) : p.six ? (
              <circle key={`s-${p.seq}`} cx={p.x} cy={p.y} r="2.8" className="wp-dot wp-dot--six" />
            ) : null
          )}
          {head && (
            <>
              <circle cx={head.x} cy={head.y} r="6.5" className="wp-dot-halo" />
              <circle cx={head.x} cy={head.y} r="3.4" className="wp-dot-head" />
            </>
          )}
        </svg>
      </div>

      <div className="wp-foot">
        <span className="wp-legend">
          <i className="wp-key wp-key--w" aria-hidden="true" /> Wicket
          <i className="wp-key wp-key--six" aria-hidden="true" /> Six
        </span>
        <span className="wp-model">Deterministic · runs, wickets &amp; balls left</span>
      </div>
    </section>
  );
}
