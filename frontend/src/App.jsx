import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readAuth, saveAuth } from './api.js';
import { useLiveMatch } from './hooks/useLiveMatch.js';
import { deriveScore } from './score.js';
import { Scoreboard } from './components/Scoreboard.jsx';
import { WinProbSparkline } from './components/WinProbSparkline.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { SummaryCards } from './components/SummaryCards.jsx';
import { PredictPanel } from './components/PredictPanel.jsx';
import { Leaderboard } from './components/Leaderboard.jsx';
import { ChatPanel } from './components/ChatPanel.jsx';
import { AskPanel } from './components/AskPanel.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { PushToggle } from './components/PushToggle.jsx';
import {
  BallMark,
  IconChat,
  IconMatch,
  IconRefresh,
  IconSpark,
  IconTarget,
  IconTrophy,
} from './components/Icons.jsx';

const MATCH_ID = 'demo';
const LANG_KEY = 'krikbuzz.lang.v1';
const THEME_KEY = 'krikbuzz.theme.v1';
const LANGS = [
  { id: 'en', label: 'EN', title: 'English' },
  { id: 'hinglish', label: 'Hinglish', title: 'Hinglish commentary & Ask' },
  { id: 'hi', label: 'हिं', title: 'Hindi (हिंदी)' },
];

function IconSun() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function IconMoon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function IconSystem() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

const MOBILE_TABS = [
  { id: 'match', label: 'Match', Icon: IconMatch },
  { id: 'predict', label: 'Predict', Icon: IconTarget },
  { id: 'chat', label: 'Chat', Icon: IconChat },
  { id: 'ask', label: 'Ask', Icon: IconSpark },
  { id: 'leaders', label: 'Leaders', Icon: IconTrophy },
];
const DESKTOP_TABS = MOBILE_TABS.filter((t) => t.id !== 'match');

function ConnBadge({ conn, online }) {
  const state = !online || conn === 'offline' ? 'offline' : conn;
  const text =
    state === 'live'
      ? 'Live'
      : state === 'offline'
        ? 'Offline'
        : state === 'connecting'
          ? 'Connecting'
          : 'Reconnecting';
  return (
    <span className={`conn conn--${state}`} role="status" aria-live="polite">
      <span className="conn-dot" aria-hidden="true" />
      {text}
    </span>
  );
}

function ScoreSkeleton() {
  return (
    <div className="scoreboard scoreboard--skeleton" role="status" aria-label="Loading live score">
      <div className="skeleton sk-line sk-line--sm" />
      <div className="skeleton sk-line sk-line--xl" />
      <div className="skeleton sk-line sk-line--md" />
    </div>
  );
}

function ErrorState({ message, onRetry }) {
  return (
    <div className="error-state" role="alert">
      <h2>Could not load the match centre</h2>
      <p>{message || 'The server did not answer. Check your connection and try again.'}</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        <IconRefresh /> Try again
      </button>
    </div>
  );
}

function useTabsKeyboard() {
  return (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...e.currentTarget.parentElement.querySelectorAll('[role="tab"]')];
    const idx = tabs.indexOf(e.currentTarget);
    if (idx === -1) return;
    e.preventDefault();
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    tabs[next].focus();
    tabs[next].click();
  };
}

export default function App() {
  const [auth, setAuth] = useState(() => readAuth());
  const [lang, setLang] = useState(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      return saved === 'hinglish' || saved === 'hi' ? saved : 'en';
    } catch {
      return 'en';
    }
  });
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
    } catch {
      return 'system';
    }
  });
  const [tab, setTab] = useState('match');
  const [authModal, setAuthModal] = useState(null); // 'login' | 'signup' | null
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const toastTimer = useRef(null);
  const menuRef = useRef(null);
  const onTabKeyDown = useTabsKeyboard();

  const token = auth?.token || null;
  const user = auth?.user || null;
  const live = useLiveMatch(MATCH_ID, token);

  const showToast = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3400);
  }, []);

  const changeLang = useCallback((nextLang) => {
    setLang(nextLang);
    try {
      localStorage.setItem(LANG_KEY, nextLang);
    } catch {
      /* ignore */
    }
    const label = nextLang === 'hinglish' ? 'Hinglish' : nextLang === 'hi' ? 'Hindi (हिंदी)' : 'English';
    showToast(`Commentary & Ask switched to ${label}`);
  }, [showToast]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system';
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* ignore */
      }
      const label = next === 'system' ? 'System default' : next === 'light' ? 'Light mode' : 'Dark mode';
      showToast(`Theme: ${label}`);
      return next;
    });
  }, [showToast]);

  useEffect(() => {
    const mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : null;
    const apply = () => {
      const resolved = theme === 'system' ? (mq?.matches ? 'light' : 'dark') : theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    if (theme === 'system' && mq?.addEventListener) {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    return undefined;
  }, [theme]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuRef.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const score = useMemo(() => deriveScore(live.match, live.balls), [live.match, live.balls]);
  const latest = live.balls.length ? live.balls[live.balls.length - 1] : null;
  const announcer = latest
    ? `Over ${latest.overText}: ${latest.commentary}`
    : score
      ? `${score.battingTeamName} ${score.runs} for ${score.wickets} in ${score.overs} overs.`
      : '';

  const rightTab = tab === 'match' ? 'predict' : tab;
  const showOffline = !online || live.conn === 'offline';
  const requireAuth = useCallback(() => setAuthModal('login'), []);

  function handleAuthed(nextAuth) {
    saveAuth(nextAuth);
    setAuth(nextAuth);
    setAuthModal(null);
    showToast(`Welcome, ${nextAuth.user.name.split(' ')[0]}!`);
  }

  function signOut() {
    saveAuth(null);
    setAuth(null);
    setMenuOpen(false);
    setTab('match');
    showToast('Signed out.');
  }

  const tabButton = (t, kind) => {
    const active = kind === 'mobile' ? tab === t.id : rightTab === t.id;
    return (
      <button
        key={`${kind}-${t.id}`}
        type="button"
        role="tab"
        id={`${kind}-tab-${t.id}`}
        aria-selected={active}
        aria-controls="match-panel"
        tabIndex={active ? 0 : -1}
        className={`${kind === 'mobile' ? 'mtab' : 'dtab'}${active ? ' is-active' : ''}`}
        onClick={() => {
          setTab(t.id);
          setMenuOpen(false);
        }}
        onKeyDown={onTabKeyDown}
      >
        <t.Icon size={kind === 'mobile' ? 21 : 17} />
        <span>{t.label}</span>
      </button>
    );
  };

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to match centre
      </a>

      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="/" aria-label="Krikbuzz Live home">
            <BallMark size={26} />
            <span>Krikbuzz</span>
            <span className="brand-live">LIVE</span>
          </a>
          <div className="topbar-right">
            <div className="lang-switch" role="group" aria-label="Commentary and Ask language">
              {LANGS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`lang-btn${lang === item.id ? ' is-active' : ''}`}
                  onClick={() => changeLang(item.id)}
                  aria-pressed={lang === item.id}
                  title={item.title}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <ConnBadge conn={live.conn} online={online} />
            <button
              type="button"
              className="icon-btn theme-btn"
              onClick={toggleTheme}
              aria-label={`Theme: ${theme}. Click to cycle System, Light, Dark.`}
              title={theme === 'system' ? 'Theme: System (click for Light)' : theme === 'light' ? 'Theme: Light (click for Dark)' : 'Theme: Dark (click for System)'}
            >
              {theme === 'system' ? <IconSystem /> : theme === 'light' ? <IconSun /> : <IconMoon />}
            </button>
            {token && <PushToggle token={token} onToast={showToast} />}
            {user ? (
              <div className="account" ref={menuRef}>
                <button
                  type="button"
                  className="account-btn"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((o) => !o)}
                >
                  <span className="avatar" aria-hidden="true">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="account-name">{user.name.split(' ')[0]}</span>
                </button>
                {menuOpen && (
                  <>
                    <div className="menu-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />
                    <div className="menu" role="menu" aria-label="Account">
                      <div className="menu-head">
                        <strong>{user.name}</strong>
                        <span>{user.email}</span>
                        <span className="role-badge">{user.role}</span>
                      </div>
                      <button type="button" role="menuitem" className="menu-item" onClick={signOut}>
                        Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setAuthModal('login')}>
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {showOffline && (
        <div className="offline-banner" role="status">
          <span>You are offline. Showing the last saved scorecard, live updates resume when you reconnect.</span>
          <button type="button" onClick={live.retry}>
            Try again
          </button>
        </div>
      )}

      <main id="main" className="shell">
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcer}
        </div>

        {live.bootError && !live.match ? (
          <ErrorState message={live.bootError} onRetry={live.retry} />
        ) : (
          <div className="layout">
            <section
              className={`col-left${tab === 'match' ? ' is-active' : ''}`}
              aria-label="Match centre"
            >
              {live.loading && !score ? (
                <ScoreSkeleton />
              ) : score ? (
                <>
                  <Scoreboard score={score} match={live.match} />
                  <WinProbSparkline balls={live.balls} score={score} />
                </>
              ) : null}

              <SummaryCards summaries={live.summaries} />

              <section className="panel feed-panel" aria-labelledby="feed-title">
                <div className="panel-head">
                  <h2 id="feed-title">Ball by ball</h2>
                  <span className="panel-note">
                    {latest ? `Latest: over ${latest.overText}` : 'Live commentary'}
                  </span>
                </div>
                <BallFeed balls={live.balls} loading={live.loading && live.balls.length === 0} lang={lang} />
              </section>
            </section>

            <section
              className={`col-right${tab !== 'match' ? ' is-active' : ''}`}
              aria-label="Fan tools"
            >
              <div className="panel main-panel">
                <div className="tabbar desktop-tabs" role="tablist" aria-label="Fan tools">
                  {DESKTOP_TABS.map((t) => tabButton(t, 'desktop'))}
                </div>
                <div
                  id="match-panel"
                  role="tabpanel"
                  aria-labelledby={`desktop-tab-${rightTab}`}
                >
                  {rightTab === 'predict' && (
                    <PredictPanel
                      matchId={MATCH_ID}
                      token={token}
                      prediction={live.prediction}
                      myPredictions={live.myPredictions}
                      onRequireAuth={requireAuth}
                      onToast={showToast}
                      refreshMine={live.refreshMine}
                    />
                  )}
                  {rightTab === 'chat' && (
                    <ChatPanel
                      matchId={MATCH_ID}
                      token={token}
                      user={user}
                      chat={live.chat}
                      onRequireAuth={requireAuth}
                      addChatMessage={live.addChatMessage}
                    />
                  )}
                  {rightTab === 'ask' && <AskPanel matchId={MATCH_ID} onToast={showToast} lang={lang} />}
                  {rightTab === 'leaders' && (
                    <Leaderboard
                      leaderboard={live.leaderboard}
                      user={user}
                      loading={live.loading}
                    />
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      <div className="mobile-tabs" role="tablist" aria-label="Match sections">
        {MOBILE_TABS.map((t) => tabButton(t, 'mobile'))}
      </div>

      {authModal && (
        <AuthModal
          open
          initialMode={authModal}
          onClose={() => setAuthModal(null)}
          onAuthed={handleAuthed}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
