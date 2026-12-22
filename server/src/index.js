import { startServer } from './server.js';

const inst = await startServer();

console.log(`Krikbuzz Live server running at ${inst.url}`);
console.log(
  `  simulator: ${inst.config.simulatorEnabled ? `on, one ball every ${inst.config.simIntervalMs} ms` : 'off'} | llm: ${inst.ai.provider}${inst.ai.model ? ` (${inst.ai.model})` : ''} | bus: ${inst.bus.mode}`
);
console.log(`  admin account: ${inst.config.adminEmail}`);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n[${signal}] shutting down...`);
  try {
    await inst.close();
  } catch (err) {
    console.error('shutdown error', err.message);
  }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
