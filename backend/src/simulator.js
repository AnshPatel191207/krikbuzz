import { DEMO_MATCH_ID, randomOutcome } from './engine/cricket.js';

/**
 * Ball simulator: drives the demo match forever. One delivery every
 * `intervalMs` (<= 3000 ms). When a match ends, the next tick starts a new
 * round and bowls immediately, so the gap never exceeds the interval.
 */
export function createSimulator({ matchService, intervalMs = 2000, logger = console }) {
  let timer = null;
  let busy = false;
  let ticks = 0;
  let failures = 0;
  let lastBallAt = null;

  async function tick() {
    if (busy) return null;
    busy = true;
    try {
      const state = matchService.getState(DEMO_MATCH_ID);
      if (!state) return null;
      // If the last state is completed, recordBall() starts a new round itself.
      const outcome = state.status === 'completed' ? randomOutcome(state) : randomOutcome(state);
      const ball = await matchService.recordBall(DEMO_MATCH_ID, outcome);
      ticks += 1;
      failures = 0;
      lastBallAt = Date.now();
      return ball;
    } catch (err) {
      failures += 1;
      if (failures <= 3 || failures % 25 === 0) logger.error('[simulator] tick failed:', err.message);
      return null;
    } finally {
      busy = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      tick();
    }, intervalMs);
    // First ball quickly so a fresh server is live at once.
    setTimeout(() => {
      tick();
    }, 300).unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    start,
    stop,
    tick,
    get stats() {
      return { ticks, failures, intervalMs, lastBallAt, running: Boolean(timer) };
    },
  };
}
