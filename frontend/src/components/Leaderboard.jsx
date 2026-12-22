export function Leaderboard({ leaderboard, user, loading }) {
  return (
    <section className="subpanel" aria-labelledby="leaders-title">
      <div className="panel-head">
        <h2 id="leaders-title">Leaderboard</h2>
        <span className="panel-note">10 exact · 3 close</span>
      </div>
      {loading && leaderboard.length === 0 ? (
        <div className="skeleton-list" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div className="skeleton skeleton-row" key={i} />
          ))}
        </div>
      ) : leaderboard.length === 0 ? (
        <div className="empty-state">
          <p className="empty-title">No predictions yet</p>
          <p className="empty-text">Pick a runs bucket for the next over and you will be first on the board.</p>
        </div>
      ) : (
        <ol className="lb-list">
          {leaderboard.map((row) => {
            const isMe = user && row.userId === user.id;
            return (
              <li
                key={row.userId}
                className={`lb-row${row.rank <= 3 ? ` lb-row--top${row.rank}` : ''}${isMe ? ' is-me' : ''}`}
                aria-current={isMe ? 'true' : undefined}
              >
                <span className="lb-rank" aria-label={`Rank ${row.rank}`}>
                  {row.rank}
                </span>
                <span className="lb-name">
                  {row.name}
                  {isMe && <span className="you-tag">you</span>}
                </span>
                <span className="lb-points">
                  <strong>{row.points}</strong>
                  <small>
                    {row.exact} exact · {row.near} close
                  </small>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
