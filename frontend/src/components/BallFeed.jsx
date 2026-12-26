import { chipClass, labelAria } from '../format.js';

export function BallFeed({ balls, loading, lang = 'en' }) {
  if (loading) {
    return (
      <div className="skeleton-list" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div className="skeleton skeleton-row" key={i} />
        ))}
      </div>
    );
  }
  const visible = balls.slice(-60).reverse();
  if (visible.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-title">Waiting for the first ball</p>
        <p className="empty-text">The ball-by-ball feed starts as soon as the next delivery is bowled.</p>
      </div>
    );
  }
  return (
    <ol className="feed" aria-label="Ball by ball feed">
      {visible.map((b) => {
        const line = b.commentaryByLang?.[lang] || b.commentary;
        return (
          <li
            key={b.seq}
            className={`ball-row${b.wicket ? ' is-wicket' : ''}${b.batRuns === 4 || b.batRuns === 6 ? ' is-boundary' : ''}`}
          >
            <span className="ball-over" title={`Ball ${b.seq}`}>
              {b.overText}
            </span>
            <span className={`chip ${chipClass(b.label)}`} aria-label={labelAria(b.label, Boolean(b.wicket))}>
              {b.label}
            </span>
            <div className="ball-body">
              <p className="ball-text">{line}</p>
              <p className="ball-meta">
                {b.bowler} to {b.batter}
                {b.wicket ? ` · ${b.wicket.batter} out (${b.wicket.type})` : ''}
                {b.commentarySource === 'ai' && lang === 'en' ? ' · AI commentary' : ''}
                {lang === 'hinglish' ? ' · Hinglish' : lang === 'hi' ? ' · हिंदी' : ''}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
