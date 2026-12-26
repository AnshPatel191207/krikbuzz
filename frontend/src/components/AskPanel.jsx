import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { IconMic, IconSend, IconSpark } from './Icons.jsx';

const SUGGESTIONS_BY_LANG = {
  en: [
    'Who is the top scorer?',
    'What is the run rate?',
    'Who is winning?',
    'How many runs in the last over?',
    'Who is the top wicket-taker?',
  ],
  hinglish: [
    'Top scorer kaun hai?',
    'Run rate kya hai?',
    'Abhi ka score?',
    'Top wicket-taker kaun hai?',
  ],
  hi: [
    'टॉप स्कोरर कौन है?',
    'रन रेट क्या है?',
    'अभी का स्कोर?',
    'टॉप विकेट-टेकर कौन है?',
  ],
};

function sourceLabel(source, lang) {
  if (lang === 'hinglish') {
    if (source === 'data') return 'Stored match data se';
    if (source === 'llm') return 'AI, match data grounded';
    return 'Data mein nahi mila';
  }
  if (lang === 'hi') {
    if (source === 'data') return 'संग्रहीत मैच डेटा से';
    if (source === 'llm') return 'AI, डेटा आधारित';
    return 'डेटा में उपलब्ध नहीं';
  }
  if (source === 'data') return 'From stored match data';
  if (source === 'llm') return 'AI, grounded in match data';
  return 'Not in the stored data';
}

export function AskPanel({ matchId, onToast, lang = 'en' }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);
  const busyRef = useRef(false);
  const voiceTranscriptRef = useRef('');
  const voiceSubmittedRef = useRef(false);
  const inputRef = useRef(null);

  const voiceSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort?.();
      } catch {
        /* noop */
      }
    };
  }, []);

  async function ask(raw) {
    const q = String(raw ?? question).trim();
    if (!q || busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setError('');
    try {
      const res = await api(`/api/matches/${matchId}/ask`, { method: 'POST', body: { question: q, lang } });
      setHistory((prev) => [{ id: `${Date.now()}-${prev.length}`, q, a: res.answer, source: res.source, lang: res.lang || lang }, ...prev].slice(0, 5));
      setQuestion('');
    } catch (err) {
      setError(err.message || 'Could not get an answer. Try again.');
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }

  function startVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      onToast?.('Voice input is not supported in this browser. Type your question instead.');
      return;
    }
    if (listening) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        /* noop */
      }
      setListening(false);
      return;
    }
    try {
      const rec = new SR();
      recognitionRef.current = rec;
      voiceTranscriptRef.current = '';
      voiceSubmittedRef.current = false;
      rec.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        // Build the full utterance across results without submitting per word.
        let finalText = '';
        let interimText = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const chunk = res?.[0]?.transcript || '';
          if (res?.isFinal) finalText += chunk;
          else interimText += chunk;
        }
        const combined = (finalText || interimText).replace(/\s+/g, ' ').trim();
        if (combined) {
          voiceTranscriptRef.current = combined;
          setQuestion(combined);
        }
      };
      rec.onerror = (event) => {
        voiceSubmittedRef.current = true;
        setListening(false);
        const map = {
          'not-allowed': 'Microphone access is blocked. Allow it in your browser settings.',
          'no-speech': 'I did not hear anything. Tap the mic and try again.',
          network: 'Voice input needs a network connection.',
        };
        onToast?.(map[event.error] || 'Voice input failed. Type your question instead.');
      };
      rec.onend = () => {
        setListening(false);
        const full = voiceTranscriptRef.current.trim();
        if (full && !voiceSubmittedRef.current) {
          voiceSubmittedRef.current = true;
          voiceTranscriptRef.current = '';
          ask(full);
        }
      };
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      onToast?.('Voice input is not available right now.');
    }
  }

  return (
    <section className="subpanel" aria-labelledby="ask-title">
      <div className="panel-head">
        <h2 id="ask-title">Ask the match</h2>
        <span className="panel-note">Answers only from stored data</span>
      </div>

      <div className="ask-chips" aria-label="Suggested questions">
        {(SUGGESTIONS_BY_LANG[lang] || SUGGESTIONS_BY_LANG.en).map((s) => (
          <button key={s} type="button" className="chip-btn" onClick={() => ask(s)} disabled={loading}>
            {s}
          </button>
        ))}
      </div>

      <form
        className="composer ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <label className="sr-only" htmlFor="ask-input">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          ref={inputRef}
          className="text-input"
          type="text"
          value={question}
          maxLength={400}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. who is the top scorer?"
          autoComplete="off"
          enterKeyHint="send"
        />
        {voiceSupported && (
          <button
            type="button"
            className={`icon-btn${listening ? ' is-listening' : ''}`}
            onClick={startVoice}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            aria-pressed={listening}
            title={listening ? 'Listening…' : 'Ask by voice'}
          >
            <IconMic />
          </button>
        )}
        <button
          type="submit"
          className="icon-btn icon-btn--send"
          disabled={!question.trim() || loading}
          aria-label="Ask the match"
        >
          <IconSend />
        </button>
      </form>

      {loading && (
        <div className="answer-card answer-card--loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Reading the scorebook…
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="answers" aria-live="polite">
        {history.map((item) => (
          <article key={item.id} className={`answer-card answer-card--${item.source}`}>
            <p className="answer-q">{item.q}</p>
            <p className="answer-a">{item.a}</p>
            <p className="answer-source">
              <IconSpark size={14} /> {sourceLabel(item.source, item.lang || lang)}
            </p>
          </article>
        ))}
      </div>

      {history.length === 0 && !loading && (
        <div className="empty-state empty-state--tight">
          <p className="empty-title">Ask anything about this match</p>
          <p className="empty-text">
            Score, top scorer, run rate, last over, target, leaderboard. If the data does not hold the
            answer, it will say so instead of guessing.
          </p>
        </div>
      )}
    </section>
  );
}
