import { createServer } from 'node:http';
import { initDb, listMatches, upsertAdmin } from './db.js';
import { hashPassword } from './auth.js';
import { createApp } from './app.js';
import { attachRealtime } from './realtime.js';
import { createSimulator } from './simulator.js';
import { initPush } from './push.js';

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
  const pushConfig = initPush();
  if (adminEmail && adminPassword) {
    upsertAdmin(db, { email: adminEmail, passwordHash: hashPassword(adminPassword), name: adminName });
  }

  const app = createApp({ db });
  const server = createServer(app);
  const realtime = attachRealtime(server, db);
  const simulators = new Map();
  if (runSimulator) {
    for (const match of listMatches(db).filter((m) => m.status === 'live')) {
      simulators.set(match.id, createSimulator({ db, realtime, matchId: match.id, intervalMs: ballIntervalMs }));
    }
  }

  app.locals.realtime = realtime;
  app.locals.simulator = simulators.get('demo') || null;
  app.locals.simulators = simulators;
  app.locals.pushConfig = pushConfig;

  for (const simulator of simulators.values()) simulator.start();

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
    simulators,
    simulator: simulators.get('demo') || null,
    port: actualPort,
    close: async () => {
      for (const simulator of simulators.values()) simulator.stop();
      realtime.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}
