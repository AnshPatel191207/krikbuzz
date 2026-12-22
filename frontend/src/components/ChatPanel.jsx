import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { formatTime, nameTone } from '../format.js';
import { IconChat, IconSend } from './Icons.jsx';

const MAX_LEN = 280;

export function ChatPanel({ matchId, token, user, chat, onRequireAuth, addChatMessage }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { tone: 'error' | 'warn', text }
  const listRef = useRef(null);
  const nearBottomRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  async function send(e) {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (!token) {
      onRequireAuth?.();
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await api(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token,
        body: { text: trimmed },
      });
      nearBottomRef.current = true;
      addChatMessage(res.message);
      setText('');
    } catch (err) {
      if (err.status === 401) {
        onRequireAuth?.();
      } else if (err.status === 422) {
        setNotice({
          tone: 'error',
          text: `Blocked by moderation: ${err.data?.reason || 'abusive or spam content'}. Keep it respectful.`,
        });
      } else if (err.status === 429) {
        setNotice({ tone: 'warn', text: 'Slow down — you can send 5 messages every 10 seconds. Try again in a few seconds.' });
      } else {
        setNotice({ tone: 'error', text: err.message || 'Message not sent. Try again.' });
      }
    } finally {
      setBusy(false);
    }
  }

  const remaining = MAX_LEN - text.length;

  return (
    <section className="subpanel" aria-labelledby="chat-title">
      <div className="panel-head">
        <h2 id="chat-title">Fan chat</h2>
        <span className="panel-note">5 messages / 10s · AI moderated</span>
      </div>

      <div
        className="chat-list"
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Chat messages"
        tabIndex={0}
      >
        {chat.length === 0 ? (
          <div className="empty-state">
            <IconChat size={26} />
            <p className="empty-title">No messages yet</p>
            <p className="empty-text">Start the chant. Cheer a boundary or back your team.</p>
          </div>
        ) : (
          chat.map((m) => {
            const isSelf = user && m.userId === user.id;
            return (
              <div key={m.id} className={`chat-msg${isSelf ? ' is-self' : ''}`}>
                <div className="chat-meta">
                  <span className={`chat-name ${nameTone(m.userId)}`}>
                    {m.name}
                    {isSelf ? ' (you)' : ''}
                  </span>
                  <time dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
                </div>
                <p className="chat-text">{m.text}</p>
              </div>
            );
          })
        )}
      </div>

      {notice && (
        <p className={`form-error${notice.tone === 'warn' ? ' is-warn' : ''}`} role="alert">
          {notice.text}
        </p>
      )}

      {token ? (
        <form className="composer" onSubmit={send}>
          <label className="sr-only" htmlFor="chat-input">
            Chat message
          </label>
          <input
            id="chat-input"
            className="text-input"
            type="text"
            value={text}
            maxLength={MAX_LEN}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cheer your team…"
            autoComplete="off"
            enterKeyHint="send"
          />
          <button
            type="submit"
            className="icon-btn icon-btn--send"
            disabled={!text.trim() || busy}
            aria-label="Send message"
          >
            <IconSend />
          </button>
        </form>
      ) : (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => onRequireAuth?.()}>
          Sign in to join the chat
        </button>
      )}
      {token && remaining < 40 && (
        <p className="char-count" aria-hidden="true">
          {remaining} characters left
        </p>
      )}
    </section>
  );
}
