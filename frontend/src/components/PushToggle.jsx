import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { IconBell } from './Icons.jsx';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

/** Wicket push alerts (bonus). Hidden when the browser or server cannot do push. */
export function PushToggle({ token, onToast }) {
  const [state, setState] = useState('checking'); // checking | idle | subscribed | working | unsupported

  useEffect(() => {
    let alive = true;
    if (!token) {
      setState('unsupported');
      return () => {
        alive = false;
      };
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setState('unsupported');
      return () => {
        alive = false;
      };
    }
    (async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (alive) setState(sub ? 'subscribed' : 'idle');
      } catch {
        if (alive) setState('unsupported');
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  if (state === 'unsupported' || state === 'checking') return null;

  async function toggle() {
    if (state === 'working') return;
    setState('working');
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api('/api/push/unsubscribe', {
          method: 'POST',
          token,
          body: { endpoint: existing.endpoint },
        }).catch(() => {});
        await existing.unsubscribe();
        setState('idle');
        onToast?.('Wicket alerts turned off.');
        return;
      }
      const keyRes = await api('/api/push/key');
      if (!keyRes?.key) {
        setState('unsupported');
        onToast?.('Wicket alerts are not available on this server.');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState('idle');
        onToast?.('Notifications are blocked. Allow them in your browser settings to get alerts.');
        return;
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.key),
      });
      await api('/api/push/subscribe', { method: 'POST', token, body: { subscription: sub.toJSON() } });
      setState('subscribed');
      onToast?.('Wicket alerts are on. We will ping you when a wicket falls.');
    } catch {
      setState('idle');
      onToast?.('Could not turn on wicket alerts. Try again.');
    }
  }

  const on = state === 'subscribed';
  return (
    <button
      type="button"
      className={`icon-btn topbar-bell${on ? ' is-on' : ''}`}
      onClick={toggle}
      aria-pressed={on}
      aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
      title={on ? 'Wicket alerts on' : 'Wicket alerts off'}
    >
      <IconBell />
    </button>
  );
}
