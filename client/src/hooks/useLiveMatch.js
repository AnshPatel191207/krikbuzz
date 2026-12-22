import { useCallback, useEffect, useRef, useState } from 'react';
import { api, mergeBalls, readCache, writeCache } from '../api.js';

/**
 * Live match data:
 * 1. Renders the cached scorecard immediately (works offline).
 * 2. Catches up from REST: snapshot + every ball after the cached seq.
 * 3. Opens /ws?matchId&since=<lastSeq>. The server replays missed balls in
 *    order, then streams live ones. On disconnect we reconnect with the last
 *    seq we actually hold, so nothing is missed or duplicated.
 * 4. While the socket is down, a light poll keeps catching up as a fallback.
 */
export function useLiveMatch(matchId, token) {
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [chat, setChat] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [prediction, setPrediction] = useState(null);
  const [conn, setConn] = useState('connecting');
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState(null);
  const [lastOver, setLastOver] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const tokenRef = useRef(token);
  tokenRef.current = token;

  const lastSeqRef = useRef(0);
  const ballsRef = useRef([]);
  const summariesRef = useRef([]);
  const matchRef = useRef(null);
  const wsRef = useRef(null);
  const connRef = useRef(conn);
  connRef.current = conn;
  const stateRef = useRef({ attempt: 0, reconnectTimer: null, closed: false, cleanup: [] });

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await api(`/api/matches/${matchId}/leaderboard`);
      setLeaderboard(Array.isArray(data?.leaderboard) ? data.leaderboard : []);
    } catch {
      /* keep the previous board */
    }
  }, [matchId]);

  const refreshMine = useCallback(async () => {
    if (!tokenRef.current) {
      setMyPredictions([]);
      return;
    }
    try {
      const data = await api(`/api/matches/${matchId}/predictions/me`, { token: tokenRef.current });
      setMyPredictions(data?.predictions || []);
      if (data?.window) setPrediction(data.window);
    } catch {
      /* keep previous */
    }
  }, [matchId]);

  const refreshChat = useCallback(async () => {
    try {
      const data = await api(`/api/matches/${matchId}/chat?limit=60`);
      setChat(Array.isArray(data?.messages) ? data.messages : []);
    } catch {
      /* keep previous */
    }
  }, [matchId]);

  const refreshSummaries = useCallback(
    async (round) => {
      try {
        const q = round != null ? `?round=${round}` : '';
        const data = await api(`/api/matches/${matchId}/summaries${q}`);
        const list = Array.isArray(data?.summaries) ? data.summaries : [];
        summariesRef.current = list;
        setSummaries(list);
      } catch {
        /* keep previous */
      }
    },
    [matchId]
  );

  const addChatMessage = useCallback((message) => {
    if (!message?.id) return;
    setChat((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message].slice(-120)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const st = stateRef.current;
    st.attempt = 0;
    st.closed = false;

    lastSeqRef.current = 0;
    ballsRef.current = [];
    summariesRef.current = [];
    matchRef.current = null;
    setMatch(null);
    setBalls([]);
    setSummaries([]);
    setChat([]);
    setLeaderboard([]);
    setMyPredictions([]);
    setPrediction(null);
    setLastOver(null);
    setLoading(true);
    setBootError(null);
    setConn('connecting');

    const cache = readCache(matchId);
    if (cache?.match) {
      matchRef.current = cache.match;
      setMatch(cache.match);
      ballsRef.current = cache.balls || [];
      setBalls(cache.balls || []);
      summariesRef.current = cache.summaries || [];
      setSummaries(cache.summaries || []);
      lastSeqRef.current = cache.lastSeq || 0;
      setPrediction(cache.match.prediction || null);
      setLoading(false);
    }

    const persist = () => {
      if (!matchRef.current) return;
      const payload = {
        match: matchRef.current,
        balls: ballsRef.current.slice(-60),
        summaries: summariesRef.current,
        lastSeq: lastSeqRef.current,
        savedAt: Date.now(),
      };
      try {
        writeCache(matchId, payload);
      } catch {
        /* ignore */
      }
    };

    const applySnapshot = (snap) => {
      if (!snap) return;
      matchRef.current = snap;
      setMatch(snap);
      if (snap.prediction) setPrediction(snap.prediction);
      persist();
    };

    const refreshSnapshot = async () => {
      try {
        const data = await api(`/api/matches/${matchId}`);
        if (!cancelled && data?.match) applySnapshot(data.match);
        return data?.match || null;
      } catch {
        return null;
      }
    };

    const refreshAll = () => {
      refreshSnapshot().then((snap) => {
        if (cancelled) return;
        const round = snap?.round ?? matchRef.current?.round;
        refreshSummaries(round);
        refreshLeaderboard();
        refreshMine();
      });
    };

    const handleBall = (b) => {
      if (!b || typeof b.seq !== 'number') return false;
      const prevLatest = ballsRef.current[ballsRef.current.length - 1];
      const existing = ballsRef.current.find((x) => x.seq === b.seq);
      if (existing) {
        // Replay overlap: merge quietly (keeps any AI commentary already shown).
        const merged = mergeBalls(ballsRef.current, [b]);
        ballsRef.current = merged;
        setBalls(merged);
        return false;
      }
      const newRound = prevLatest && b.round > prevLatest.round;
      const newInnings =
        prevLatest &&
        b.round === prevLatest.round &&
        b.score &&
        prevLatest.score &&
        b.score.innings !== prevLatest.score.innings;
      const merged = mergeBalls(ballsRef.current, [b]);
      ballsRef.current = merged;
      setBalls(merged);
      if (b.seq > lastSeqRef.current) lastSeqRef.current = b.seq;
      if (b.prediction) setPrediction(b.prediction);
      if (matchRef.current) {
        matchRef.current = {
          ...matchRef.current,
          seq: Math.max(matchRef.current.seq || 0, b.seq),
          prediction: b.prediction || matchRef.current.prediction,
        };
        setMatch(matchRef.current);
      }
      if (newRound) {
        summariesRef.current = [];
        setSummaries([]);
        refreshAll();
      } else if (newInnings || b.score?.matchComplete) {
        refreshAll();
      }
      persist();
      return true;
    };

    const handleMessage = (m) => {
      if (!m || typeof m.type !== 'string') return;
      switch (m.type) {
        case 'ball':
          handleBall(m);
          break;
        case 'commentary': {
          if (typeof m.seq !== 'number') break;
          const merged = mergeBalls(ballsRef.current, [
            { seq: m.seq, commentary: m.text, commentarySource: m.source || 'ai' },
          ]);
          ballsRef.current = merged;
          setBalls(merged);
          persist();
          break;
        }
        case 'chat':
          addChatMessage(m.message);
          break;
        case 'over_scored':
          setLastOver({ ...m, at: Date.now() });
          refreshLeaderboard();
          refreshMine();
          break;
        case 'leaderboard_updated':
          refreshLeaderboard();
          break;
        case 'round_started':
          summariesRef.current = [];
          setSummaries([]);
          refreshAll();
          break;
        case 'innings_summary':
          if (m.summary) {
            const others = summariesRef.current.filter(
              (s) => !(s.round === m.summary.round && s.innings === m.summary.innings)
            );
            const next = [...others, m.summary].sort((a, b) => a.innings - b.innings);
            summariesRef.current = next;
            setSummaries(next);
            persist();
          }
          break;
        case 'hello':
          if (m.prediction) setPrediction(m.prediction);
          // Events that are not replayed (chat, over results) may have been missed.
          refreshLeaderboard();
          refreshMine();
          refreshChat();
          break;
        default:
          break;
      }
    };

    const poll = async () => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const since = lastSeqRef.current;
        const data = await api(`/api/matches/${matchId}/balls?since=${since}`);
        if (cancelled) return;
        for (const b of data?.balls || []) handleBall(b);
        if (connRef.current !== 'live' && connRef.current !== 'offline') setConn('reconnecting');
      } catch {
        /* keep trying */
      }
    };
    const connect = () => {
      if (cancelled) return;
      const existing = wsRef.current;
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      let ws;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        if (cancelled) return;
        st.attempt = 0;
        setConn('live');
      };
      ws.onmessage = (ev) => {
        if (cancelled) return;
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        handleMessage(msg);
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (cancelled || st.closed) return;
        setConn(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting');
        scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* noop */
        }
      };
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      clearTimeout(st.reconnectTimer);
      const delay = Math.min(400 * 2 ** st.attempt, 5000);
      st.attempt += 1;
      st.reconnectTimer = setTimeout(() => connect(), delay);
    };

    const onOffline = () => setConn('offline');
    const onOnline = () => {
      if (cancelled) return;
      setConn('reconnecting');
      st.attempt = 0;
      connect();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    st.cleanup = () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };

    const boot = async () => {
      try {
        const snapRes = await api(`/api/matches/${matchId}`);
        if (cancelled) return;
        const snap = snapRes.match;
        if (snap.seq < lastSeqRef.current) {
          // Cache is ahead of the server (database was reset): start clean.
          lastSeqRef.current = 0;
          ballsRef.current = [];
          setBalls([]);
        }
        applySnapshot(snap);
        const ballsRes = await api(`/api/matches/${matchId}/balls?since=${lastSeqRef.current}`);
        if (cancelled) return;
        for (const b of ballsRes?.balls || []) handleBall(b);
        setLoading(false);
        setConn('connecting');
        connect();
        refreshSummaries(snap.round);
        refreshChat();
        refreshLeaderboard();
        refreshMine();
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        if (matchRef.current) {
          // We have a cached scorecard: show it, and keep trying the socket.
          connect();
        } else {
          setBootError(err?.message || 'Could not load the match.');
          scheduleReconnect();
        }
      }
    };
    boot();

    const pollTimer = setInterval(poll, 2500);

    return () => {
      cancelled = true;
      st.closed = true;
      clearTimeout(st.reconnectTimer);
      clearInterval(pollTimer);
      st.cleanup.forEach((fn) => fn());
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          /* noop */
        }
        wsRef.current = null;
      }
    };
  }, [matchId, retryNonce, addChatMessage, refreshChat, refreshLeaderboard, refreshMine, refreshSummaries]);

  // Token changes (sign in / sign out): reload this fan's predictions.
  useEffect(() => {
    if (!token) {
      setMyPredictions([]);
      return;
    }
    refreshMine();
  }, [token, refreshMine]);

  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);

  return {
    match,
    balls,
    summaries,
    chat,
    leaderboard,
    myPredictions,
    prediction,
    conn,
    loading,
    bootError,
    lastOver,
    retry,
    addChatMessage,
    refreshLeaderboard,
    refreshMine,
    refreshChat,
  };
}
