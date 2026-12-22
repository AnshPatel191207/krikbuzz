import { startServer } from './server.js';

let inst;
try {
  inst = await startServer();
} catch (err) {
  if (err?.code === 'EADDRINUSE') {
    const port = process.env.PORT && Number(process.env.PORT) > 0 ? process.env.PORT : 4000;
    console.error(`Port ${port} is already in use. Stop the other server on that port, or start with a free port:`);
    console.error(`  PORT=4001 npm start        (Git Bash / macOS / Linux)`);
    console.error(`  $env:PORT=4001; npm start  (PowerShell)`);
  } else {
    console.error(`Could not start the Krikbuzz server: ${err?.message || err}`);
    if (/ECONNREFUSED|querySrv|Server selection|ENOTFOUND/i.test(String(err?.message))) {
      console.error('MongoDB is not reachable. Check MONGODB_URI: start local MongoDB or use your MongoDB Atlas connection string.');
    }
  }
  process.exit(1);
}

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
