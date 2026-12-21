import { createServer } from 'node:http';
import { initDb, upsertAdmin } from './db.js';
import { hashPassword } from './auth.js';
import { createApp } from './app.js';
import { attachRealtime } from './realtime.js';
import { createSimulator } from './simulator.js';

export async function startServer({
  port = Number(process.env.PORT || 3000),
  host = process.env.HOST || '0.0.0.0',
  dbPath = process.env.DB_PATH || './data/krikbuzz.db',
  ballIntervalMs = Number(process.env.BALL_INTERVAL_MS || 3000),
  runSimulator = process.env.RUN_SIMULATOR !== 'false',
  adminEmail = process.env.ADMIN_EMAIL || process.env.KRIKBUZZ_ADMIN_EMAIL,
  adminPassword = process.env.ADMIN_PASSWORD || process.env.KRIKBUZZ_ADMIN_PASSWORD,
  adminName = process.env.ADMIN_NAME || 'Krikbuzz Admin'
} = {}) {
  const db = initDb(dbPath);
  if (adminEmail && adminPassword) {
    upsertAdmin(db, { email: adminEmail, passwordHash: hashPassword(adminPassword), name: adminName });
  }

  const app = createApp({ db });
  const server = createServer(app);
  const realtime = attachRealtime(server, db);
  const simulator = runSimulator
    ? createSimulator({ db, realtime, matchId: 'demo', intervalMs: ballIntervalMs })
    : null;

  app.locals.realtime = realtime;
  app.locals.simulator = simulator;

  if (simulator) simulator.start();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    server,
    app,
    db,
    realtime,
    simulator,
    port: actualPort,
    close: async () => {
      if (simulator) simulator.stop();
      realtime.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}
