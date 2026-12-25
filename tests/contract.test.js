import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startServer } from '../src/bootstrap.js';

const BUCKETS = ['0-5', '6-10', '11+'];
function nextBucket(bucket) {
  const i = BUCKETS.indexOf(bucket);
  return i >= 0 && i < BUCKETS.length - 1 ? BUCKETS[i + 1] : null;
}
function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

async function waitFor(fn, timeout = 6000, interval = 80) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('waitFor timed out');
}

function api(port, path, { method = 'GET', token, body } = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).then(async (res) => ({ status: res.status, headers: res.headers, body: await res.json().catch(() => ({})) }));
}

function collectBalls(port, since, ms) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`);
    const balls = [];
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      resolve(balls);
    }, ms);
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.type === 'ball') balls.push(msg);
    });
    ws.on('error', reject);
    ws.on('open', () => {});
  });
}

test('krikbuzz live contract', async (t) => {
  const ctx = await startServer({
    port: 0,
    dbPath: `./data/test-contract-${Date.now()}.db`,
    ballIntervalMs: 60,
    adminEmail: 'admin@test.local',
    adminPassword: 'adminpass123'
  });
  const port = ctx.port;
  t.after(() => ctx.close());

  // Health + matches
  let res = await api(port, '/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);

  res = await api(port, '/api/ready');
  assert.equal(res.status, 200);
  assert.equal(res.body.ready, true);

  res = await api(port, '/api/realtime');
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'local');

  res = await api(port, '/api/matches');
  assert.equal(res.status, 200);
  assert.ok(res.body.matches.some((m) => m.id === 'demo'));

  // Auth
  res = await api(port, '/api/auth/signup', { method: 'POST', body: { email: 'fan@test.local', password: 'password123', name: 'Fan Test' } });
  assert.equal(res.status, 201);
  const fanToken = res.body.token;
  assert.equal(res.body.user.role, 'fan');

  res = await api(port, '/api/auth/login', { method: 'POST', body: { email: 'fan@test.local', password: 'password123' } });
  assert.equal(res.status, 200);
  assert.ok(res.body.token);

  res = await api(port, '/api/auth/login', { method: 'POST', body: { email: 'fan@test.local', password: 'wrong' } });
  assert.equal(res.status, 401);

  res = await api(port, '/api/auth/signup', { method: 'POST', body: { email: `${'a'.repeat(250)}@test.local`, password: 'password123', name: 'Fan' } });
  assert.equal(res.status, 422);
  res = await api(port, '/api/auth/signup', { method: 'POST', body: { email: 'longname@test.local', password: 'password123', name: 'n'.repeat(100) } });
  assert.equal(res.status, 422);
  res = await api(port, '/api/auth/login', { method: 'POST', body: { email: 'fan@test.local', password: 'p'.repeat(200) } });
  assert.equal(res.status, 422);

  res = await api(port, '/api/auth/login', { method: 'POST', body: { adminEmail: 'x', email: 'admin@test.local', password: 'adminpass123' } });
  assert.equal(res.status, 200);
  const adminToken = res.body.token;
  assert.equal(res.body.user.role, 'admin');

  res = await api(port, '/api/admin/overview');
  assert.equal(res.status, 401);
  res = await api(port, '/api/admin/overview', { token: fanToken });
  assert.equal(res.status, 403);
  res = await api(port, '/api/admin/overview', { token: adminToken });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.matches));
  res = await api(port, '/api/admin/users', { token: adminToken });
  assert.equal(res.status, 200);
  assert.ok(res.body.users.some((u) => u.email === 'admin@test.local' && u.role === 'admin'));

  // Live balls endpoint + websocket replay
  await waitFor(async () => {
    const r = await api(port, '/api/matches/demo/balls?since=0');
    return r.body.balls.length >= 2 ? r.body : null;
  });

  const first = await collectBalls(port, 0, 500);
  assert.ok(first.length >= 1, 'expected live ball messages');
  assert.ok(first.every((b) => typeof b.seq === 'number'));
  const lastSeq = Math.max(...first.map((b) => b.seq));

  await new Promise((r) => setTimeout(r, 250)); // let more balls land while disconnected
  const replay = await collectBalls(port, lastSeq, 700);
  assert.ok(replay.length >= 1, 'expected missed balls on reconnect');
  const seqs = replay.map((b) => b.seq);
  assert.ok(seqs.every((s) => s > lastSeq), 'replay should only contain balls after since');
  assert.deepEqual([...seqs].sort((a, b) => a - b), seqs, 'replayed balls must be in order');

  // REST replay agrees
  const rest = await api(port, `/api/matches/demo/balls?since=${lastSeq}`);
  assert.ok(rest.body.balls.length >= replay.length);
  assert.ok(rest.body.balls.every((b) => b.seq > lastSeq));

  // Freeze simulators so prediction locking is deterministic.
  for (const simulator of ctx.simulators.values()) simulator.stop();

  res = await api(port, '/api/matches/demo/predictions', { method: 'POST', token: fanToken, body: { innings: 0, over: 1, bucket: '0-5' } });
  assert.equal(res.status, 422);
  res = await api(port, '/api/matches/demo/predictions', { method: 'POST', token: fanToken, body: { innings: 1, over: 0, bucket: '0-5' } });
  assert.equal(res.status, 422);

  // Bowl to the start of a fresh over so the prediction target is stable.
  for (let i = 0; i < 12; i += 1) {
    const match = await api(port, '/api/matches/demo');
    if (match.body.nextOver?.current?.ballInOver === 0) break;
    ctx.simulator.produceBall();
  }

  // Predictions (retry because the simulator may start the target over mid-request)
  let target;
  for (let i = 0; i < 40; i += 1) {
    const match = await api(port, '/api/matches/demo');
    target = match.body.nextOver;
    assert.ok(target?.innings && target?.over);
    res = await api(port, '/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: target.innings, over: target.over, bucket: '6-10' }
    });
    if (res.status === 201) break;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.equal(res.status, 201, JSON.stringify(res.body));

  res = await api(port, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: target.innings, over: target.over, bucket: '0-5' }
  });
  assert.equal(res.status, 409);

  res = await api(port, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: target.innings, over: target.over + 1, bucket: '0-5' }
  });
  assert.equal(res.status, 409);

  // Bowl the predicted over manually (simulators are stopped) until it is scored.
  let scored = false;
  for (let i = 0; i < 10 && !scored; i += 1) {
    ctx.simulator.produceBall();
    const lbCheck = await api(port, '/api/matches/demo/leaderboard');
    scored = lbCheck.body.leaderboard.some((r) => r.name === 'Fan Test');
  }
  assert.ok(scored, 'prediction should be scored after the over completes');

  const after = await api(port, `/api/matches/demo/balls?since=0`);
  const overBalls = after.body.balls.filter((b) => b.cycle === target.cycle && b.innings === target.innings && b.over === target.over);
  const runs = overBalls.reduce((s, b) => s + b.runs, 0);
  const actual = bucketForRuns(runs);
  const expected = actual === '6-10' ? 10 : nextBucket(actual) === '6-10' ? 3 : 0;

  const lb = await api(port, '/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  const row = lb.body.leaderboard.find((r) => r.name === 'Fan Test');
  assert.ok(row, 'fan should appear on leaderboard after scoring');
  assert.equal(row.points, expected);

  const sc = await api(port, '/api/matches/demo/scorecard');
  assert.equal(sc.status, 200);
  assert.ok(Array.isArray(sc.body.scorecard.batsmen));
  assert.ok(Array.isArray(sc.body.scorecard.bowlers));
  assert.ok(sc.body.scorecard.batsmen.length >= 1);

  // Chat: rate limit, moderation, realtime message shape
  res = await api(port, '/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text: 'first!' } });
  assert.equal(res.status, 201);
  assert.ok(res.body.message.id);

  res = await api(port, '/api/auth/signup', { method: 'POST', body: { email: 'fan2@test.local', password: 'password123', name: 'Fan Two' } });
  const fan2Token = res.body.token;

  // Fill fan rate limit bucket.
  for (let i = 0; i < 4; i += 1) {
    res = await api(port, '/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text: `msg ${i}` } });
    assert.equal(res.status, 201);
  }
  res = await api(port, '/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text: 'one too many' } });
  assert.equal(res.status, 429);

  res = await api(port, '/api/matches/demo/chat', { method: 'POST', token: fan2Token, body: { text: 'this is fucking terrible' } });
  assert.equal(res.status, 422);

  // Ask the match
  res = await api(port, '/api/matches/demo/ask', { method: 'POST', body: { question: 'who is the top scorer?' } });
  assert.equal(res.status, 200);
  assert.ok(typeof res.body.answer === 'string' && res.body.answer.length > 0);

  res = await api(port, '/api/matches/demo/ask', { method: 'POST', body: { question: 'what is the airspeed velocity of an unladen swallow?' } });
  assert.equal(res.status, 200);
  assert.match(res.body.answer.toLowerCase(), /only answer|do not have|stored match data/);

  res = await api(port, '/api/matches/demo/ask', { method: 'POST', body: { question: 'x'.repeat(600) } });
  assert.equal(res.status, 422);

  let askLimited = false;
  for (let i = 0; i < 12; i += 1) {
    res = await api(port, '/api/matches/demo/ask', { method: 'POST', body: { question: `rate check ${i}` } });
    if (res.status === 429) {
      askLimited = true;
      break;
    }
    assert.equal(res.status, 200);
  }
  assert.ok(askLimited, 'ask endpoint should rate limit');

  res = await api(port, '/api/push/subscribe', { method: 'POST', body: {} });
  assert.equal(res.status, 422);
  res = await api(port, '/api/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'http://insecure.example.com/x', keys: { p256dh: 'p', auth: 'a' } } } });
  assert.equal(res.status, 422);

  let pushLimited = false;
  for (let i = 0; i < 12; i += 1) {
    res = await api(port, '/api/push/subscribe', {
      method: 'POST',
      body: {
        matchId: 'demo',
        subscription: {
          endpoint: `https://push.example.com/${Date.now()}-${i}`,
          keys: { p256dh: 'p256dh-key', auth: 'auth-key' }
        }
      }
    });
    if (res.status === 429) {
      pushLimited = true;
      break;
    }
    assert.equal(res.status, 200);
  }
  assert.ok(pushLimited, 'push subscribe should rate limit');

  // Admin-only simulate
  res = await api(port, '/api/matches/demo/simulate', { method: 'POST', token: fanToken });
  assert.equal(res.status, 403);

  const beforeSim = await api(port, '/api/matches/demo/balls?since=0');
  const simBefore = Math.max(...beforeSim.body.balls.map((b) => b.seq));
  res = await api(port, '/api/matches/demo/simulate', { method: 'POST', token: adminToken });
  assert.equal(res.status, 201);
  assert.ok(res.body.ball.seq > simBefore);
});
