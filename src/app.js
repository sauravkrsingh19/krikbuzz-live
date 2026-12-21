import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authMiddleware,
  hashPassword,
  issueToken,
  publicUser,
  requireRole,
  verifyPassword
} from './auth.js';
import {
  adminOverview,
  createUser,
  cryptoRandomId,
  deletePushSubscription,
  getMatch,
  insertChatMessage,
  insertPrediction,
  latestBallSeq,
  listUsers,
  upsertPushSubscription,
  userByEmail
} from './db.js';
import {
  BUCKETS,
  getBallsSince,
  getLeaderboard,
  getMatchStats,
  getNextPredictionTarget,
  getRecentChat,
  getScoreboard,
  getTailBalls,
  listMatchPayload,
  serializeChat,
  serializePrediction
} from './match.js';
import { answerQuestion, moderateChat } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const chatHits = new Map();

function ah(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function badRequest(res, error, extra = {}) {
  return res.status(422).json({ error, ...extra });
}

function isUniqueError(err) {
  return String(err?.message || err).includes('UNIQUE');
}

export function createApp({ db }) {
  const app = express();
  app.locals.db = db;
  app.locals.realtime = null;
  app.locals.simulator = null;

  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(PUBLIC_DIR));

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  app.post('/api/auth/signup', ah(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim() || email.split('@')[0];
    if (!EMAIL_RE.test(email)) return badRequest(res, 'valid email is required');
    if (password.length < 6) return badRequest(res, 'password must be at least 6 characters');
    if (userByEmail(db, email)) return res.status(409).json({ error: 'email already registered' });
    const user = createUser(db, {
      id: cryptoRandomId(),
      email,
      passwordHash: hashPassword(password),
      name,
      role: 'fan'
    });
    return res.status(201).json({ token: issueToken(user), user: publicUser(user) });
  }));

  app.post('/api/auth/login', ah(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = userByEmail(db, email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'invalid email or password' });
    }
    return res.json({ token: issueToken(user), user: publicUser(user) });
  }));

  app.get('/api/matches', (req, res) => res.json({ matches: listMatchPayload(db) }));

  app.get('/api/matches/:id', (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    return res.json({
      match: {
        id: match.id,
        name: match.name,
        status: match.status,
        team1: match.team1 || 'India',
        team2: match.team2 || 'Australia',
        createdAt: match.created_at
      },
      scoreboard: getScoreboard(db, match.id),
      nextOver: getNextPredictionTarget(db, match.id)
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    const since = Number.parseInt(req.query.since || '0', 10) || 0;
    if (req.query.tail) {
      return res.json({
        balls: getTailBalls(db, match.id, req.query.tail),
        since,
        latestSeq: latestBallSeq(db, match.id),
        tail: true
      });
    }
    return res.json({
      balls: getBallsSince(db, match.id, since),
      since,
      latestSeq: latestBallSeq(db, match.id)
    });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    return res.json({ leaderboard: getLeaderboard(db, match.id) });
  });

  app.get('/api/matches/:id/chat', (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    return res.json({ messages: getRecentChat(db, match.id) });
  });

  app.post('/api/matches/:id/predictions', authMiddleware(db), ah(async (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = String(req.body?.bucket || '');
    if (!Number.isInteger(innings) || !Number.isInteger(over) || over < 1) {
      return badRequest(res, 'innings and over are required');
    }
    if (!BUCKETS.includes(bucket)) return badRequest(res, 'bucket must be one of 0-5, 6-10, 11+');

    const target = getNextPredictionTarget(db, match.id);
    if (innings !== target.innings || over !== target.over) {
      return res.status(409).json({
        error: 'that over is locked or not open yet',
        nextOver: { innings: target.innings, over: target.over, cycle: target.cycle }
      });
    }

    try {
      const prediction = insertPrediction(db, {
        match_id: match.id,
        user_id: req.user.id,
        cycle: target.cycle,
        innings: target.innings,
        over: target.over,
        bucket
      });
      return res.status(201).json({
        prediction: serializePrediction(prediction),
        nextOver: { innings: target.innings, over: target.over, cycle: target.cycle }
      });
    } catch (err) {
      if (isUniqueError(err)) return res.status(409).json({ error: 'prediction already submitted for this over' });
      throw err;
    }
  }));

  app.post('/api/matches/:id/chat', authMiddleware(db), ah(async (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    const text = String(req.body?.text || '').trim();
    const key = `${match.id}:${req.user.id}`;
    const now = Date.now();
    const hits = (chatHits.get(key) || []).filter((t) => now - t < 10000);
    if (hits.length >= 5) {
      chatHits.set(key, hits);
      return res.status(429).json({ error: 'rate limit: max 5 messages per 10 seconds' });
    }
    hits.push(now);
    chatHits.set(key, hits);

    const moderation = await moderateChat(text);
    if (!moderation.ok) return badRequest(res, moderation.reason || 'message blocked');

    const row = insertChatMessage(db, {
      match_id: match.id,
      user_id: req.user.id,
      name: req.user.name,
      text
    });
    const message = serializeChat(row);
    req.app.locals.realtime?.broadcastChat?.(match.id, message);
    return res.status(201).json({ message });
  }));

  app.post('/api/matches/:id/ask', ah(async (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    const question = String(req.body?.question || '');
    if (!question.trim()) return badRequest(res, 'question is required');
    const stats = getMatchStats(db, match.id);
    const answer = await answerQuestion(question, stats);
    return res.json({ answer });
  }));

  app.get('/admin', (req, res) => res.redirect('/admin.html'));

  app.get('/api/admin/users', authMiddleware(db), requireRole('admin'), (req, res) => {
    res.json({ users: listUsers(db) });
  });

  app.get('/api/admin/overview', authMiddleware(db), requireRole('admin'), (req, res) => {
    res.json({ matches: adminOverview(db) });
  });

  app.get('/api/push/config', (req, res) => {
    res.json(req.app.locals.pushConfig || { enabled: false, publicKey: null });
  });

  app.post('/api/push/subscribe', ah(async (req, res) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys) return badRequest(res, 'subscription is required');
    upsertPushSubscription(db, {
      endpoint: sub.endpoint,
      matchId: String(req.body?.matchId || 'demo'),
      keys: sub.keys
    });
    return res.json({ ok: true });
  }));

  app.delete('/api/push/subscribe', ah(async (req, res) => {
    const endpoint = req.body?.endpoint || req.query.endpoint;
    if (endpoint) deletePushSubscription(db, endpoint);
    return res.json({ ok: true });
  }));

  app.post('/api/matches/:id/simulate', authMiddleware(db), requireRole('admin'), ah(async (req, res) => {
    const match = getMatch(db, req.params.id);
    if (!match) return res.status(404).json({ error: 'match not found' });
    const simulators = req.app.locals.simulators;
    const simulator = simulators?.get(match.id) || (match.id === 'demo' ? req.app.locals.simulator : null);
    if (!simulator) return res.status(404).json({ error: 'no simulator for this match' });
    const ball = simulator.produceBall();
    return res.status(201).json({ ball });
  }));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'internal server error' });
  });

  return app;
}
