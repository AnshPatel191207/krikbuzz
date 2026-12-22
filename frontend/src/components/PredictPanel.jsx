import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { IconLock, IconTarget } from './Icons.jsx';

const BUCKETS = [
  { id: '0-5', title: '0–5', sub: 'runs' },
  { id: '6-10', title: '6–10', sub: 'runs' },
  { id: '11+', title: '11+', sub: 'runs' },
];

function bucketText(b) {
  if (b === '0-5') return '0–5 runs';
  if (b === '6-10') return '6–10 runs';
  if (b === '11+') return '11+ runs';
  return b;
}

function ptsClass(points) {
  if (points === 10) return 'pts--gold';
  if (points === 3) return 'pts--mint';
  return 'pts--zero';
}

export function PredictPanel({ matchId, token, prediction, myPredictions, onRequireAuth, onToast, refreshMine }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [justPredicted, setJustPredicted] = useState(null);

  const win = prediction;
  const winKey = win ? `${win.round}-${win.innings}-${win.over}` : 'closed';
  useEffect(() => {
    setSelected(null);
    setError('');
  }, [winKey]);

  const list = useMemo(() => {
    const arr = [...myPredictions];
    if (justPredicted && !arr.some((p) => p.id === justPredicted.id)) arr.unshift(justPredicted);
    return arr.slice(0, 8);
  }, [myPredictions, justPredicted]);

  const mineForWindow = useMemo(
    () =>
      win?.open
        ? list.find((p) => p.round === win.round && p.innings === win.innings && p.over === win.over)
        : null,
    [list, win]
  );

  async function submit() {
    if (!selected || busy || !win?.open) return;
    setBusy(true);
    setError('');
    try {
      const res = await api(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: { innings: win.innings, over: win.over, bucket: selected },
      });
      setJustPredicted(res.prediction);
      setSelected(null);
      onToast?.(`Locked in: ${bucketText(res.prediction.bucket)} for over ${res.prediction.over}.`);
      refreshMine();
    } catch (err) {
      if (err.status === 401) {
        onRequireAuth?.();
      } else {
        setError(err.message || 'Could not save your prediction.');
        refreshMine();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subpanel" aria-labelledby="predict-title">
      <div className="panel-head">
        <h2 id="predict-title">Predict the next over</h2>
        {win?.open && (
          <span className="panel-note">
            Innings {win.innings} · Over {win.over}
          </span>
        )}
      </div>

      {!token ? (
        <div className="signin-prompt">
          <IconTarget size={28} />
          <p className="empty-title">Call the next over</p>
          <p className="empty-text">
            Predict how many runs will come in the next over. Exact bucket scores 10 points, the next
            bucket scores 3.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => onRequireAuth?.()}>
            Sign in to predict
          </button>
        </div>
      ) : !win?.open ? (
        <div className="pred-closed" role="status">
          <span className="pred-lock-icon">
            <IconLock size={18} />
          </span>
          <div>
            <p className="pred-closed-title">Predictions are locked</p>
            <p className="empty-text">
              {win && win.over == null
                ? 'The next window opens when the next innings or round begins.'
                : 'The next window opens as soon as the next over is ready.'}
            </p>
          </div>
        </div>
      ) : mineForWindow ? (
        <div className="pred-locked" role="status">
          <span className="pred-lock-icon">
            <IconLock size={18} />
          </span>
          <div>
            <p className="pred-locked-title">Your pick: {bucketText(mineForWindow.bucket)}</p>
            <p className="empty-text">
              Over {win.over} of innings {win.innings} · locked in. Your next pick opens after the
              first ball of over {win.over}.
            </p>
          </div>
        </div>
      ) : (
        <>
          <p className="pred-help">
            How many runs will be scored in over {win.over} of innings {win.innings}? Your pick locks
            when the over starts.
          </p>
          <div className="buckets" role="radiogroup" aria-label="Runs bucket for the next over">
            {BUCKETS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={selected === b.id}
                className={`bucket${selected === b.id ? ' is-selected' : ''}`}
                onClick={() => setSelected(b.id)}
                disabled={busy}
              >
                <span className="bucket-title">{b.title}</span>
                <span className="bucket-sub">{b.sub}</span>
              </button>
            ))}
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={!selected || busy}
            onClick={submit}
          >
            {busy
              ? 'Locking it in…'
              : selected
                ? `Lock in ${bucketText(selected)}`
                : 'Pick a runs bucket'}
          </button>
        </>
      )}

      {token && (
        <div className="my-predictions">
          <h3 className="mini-title">Your recent picks</h3>
          {list.length === 0 ? (
            <p className="empty-text">No picks yet. Your predictions will show here with points.</p>
          ) : (
            <ul className="pred-list">
              {list.map((p) => (
                <li key={p.id} className="pred-row">
                  <span className="pred-what">
                    <strong>{bucketText(p.bucket)}</strong>
                    <small>
                      Innings {p.innings} · Over {p.over}
                    </small>
                  </span>
                  {p.status === 'scored' ? (
                    <span className="pred-result">
                      <span className={`pts-chip ${ptsClass(p.points)}`}>+{p.points}</span>
                      <small>
                        Over went for {p.actualRuns} ({p.actualBucket})
                      </small>
                    </span>
                  ) : (
                    <span className="pred-result">
                      <span className="pts-chip pts--wait">waiting</span>
                      <small>Over has not ended yet</small>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="rules-line">
        Scoring: 10 points for the exact bucket, 3 for a neighbouring bucket, 0 otherwise. One pick per
        fan per over.
      </p>
    </section>
  );
}
