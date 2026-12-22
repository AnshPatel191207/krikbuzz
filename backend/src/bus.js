/**
 * Event bus for realtime fan-out.
 *
 * Without REDIS_URL: local mode. `publish` calls `onLocal` directly, which
 * delivers to sockets on this process.
 *
 * With REDIS_URL (G1): redis mode. `publish` sends to a Redis channel; every
 * instance (including this one) receives it and calls `onLocal`, so a ball
 * produced by the simulator instance reaches fans connected to any instance.
 * Run the simulator on one instance only (SIMULATOR_ENABLED=false elsewhere).
 */
export function createBus({ redisUrl = '' } = {}) {
  const channel = 'krikbuzz:events';
  let publisher = null;
  let subscriber = null;
  let onLocal = () => {};

  async function init(handler) {
    onLocal = handler;
    if (!redisUrl) return { mode: 'local' };
    const { default: Redis } = await import('ioredis');
    publisher = new Redis(redisUrl, { maxRetriesPerRequest: 1, retryStrategy: (t) => Math.min(t * 200, 2000) });
    subscriber = publisher.duplicate();
    publisher.on('error', (e) => console.error('[redis:pub]', e.message));
    subscriber.on('error', (e) => console.error('[redis:sub]', e.message));
    await subscriber.subscribe(channel);
    subscriber.on('message', (ch, raw) => {
      if (ch !== channel) return;
      try {
        const { matchId, message } = JSON.parse(raw);
        onLocal(matchId, message);
      } catch (err) {
        console.error('[bus] bad message', err.message);
      }
    });
    return { mode: 'redis' };
  }

  function publish(matchId, message) {
    if (publisher) {
      return publisher.publish(channel, JSON.stringify({ matchId, message })).catch((err) => {
        console.error('[bus] publish failed', err.message);
        onLocal(matchId, message);
      });
    }
    onLocal(matchId, message);
    return Promise.resolve();
  }

  async function close() {
    if (publisher) await publisher.quit().catch(() => {});
    if (subscriber) await subscriber.quit().catch(() => {});
  }

  return {
    init,
    publish,
    close,
    get mode() {
      return publisher ? 'redis' : 'local';
    },
  };
}
