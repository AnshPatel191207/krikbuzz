export function SummaryCards({ summaries }) {
  if (!summaries || summaries.length === 0) return null;
  const ordered = [...summaries].sort((a, b) => b.innings - a.innings);
  return (
    <section className="summaries" aria-label="Innings summaries">
      {ordered.map((s) => (
        <article className="summary-card" key={`${s.round}-${s.innings}`}>
          <p className="summary-eyebrow">
            Innings {s.innings} summary{s.source === 'ai' ? ' · AI written' : ''}
          </p>
          <h3 className="summary-title">{s.title}</h3>
          <p className="summary-text">{s.summary}</p>
          <ol className="summary-list">
            {(s.highlights || []).map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ol>
        </article>
      ))}
    </section>
  );
}
