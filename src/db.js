import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live',
  team1 TEXT,
  team2 TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sim_state (
  match_id TEXT PRIMARY KEY,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  striker_idx INTEGER NOT NULL,
  non_striker_idx INTEGER NOT NULL,
  bowler_idx INTEGER NOT NULL,
  wkts INTEGER NOT NULL,
  out_mask INTEGER NOT NULL,
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS balls (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES matches(id),
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  batsman TEXT NOT NULL,
  bowler TEXT NOT NULL,
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  runs INTEGER NOT NULL,
  wicket INTEGER NOT NULL DEFAULT 0,
  legal INTEGER NOT NULL DEFAULT 1,
  fours INTEGER NOT NULL DEFAULT 0,
  sixes INTEGER NOT NULL DEFAULT 0,
  wicket_kind TEXT,
  fielder TEXT,
  commentary TEXT,
  ai_commentary TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (match_id, cycle, innings, over, ball_in_over)
);
CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_over ON balls(match_id, cycle, innings, over);

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  scored INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  actual_bucket TEXT,
  UNIQUE (match_id, cycle, innings, over, user_id)
);
CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, cycle, innings, over);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, id);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  score TEXT NOT NULL,
  highlights TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (match_id, cycle, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  match_id TEXT NOT NULL DEFAULT 'demo',
  keys TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_match ON push_subscriptions(match_id);
`;

const DEFAULT_MATCHES = [
  { id: 'demo', name: 'India vs Australia (Demo)', team1: 'India', team2: 'Australia' },
  { id: 'ind-sa', name: 'India vs South Africa', team1: 'India', team2: 'South Africa' },
  { id: 'eng-aus', name: 'England vs Australia', team1: 'England', team2: 'Australia' },
  { id: 'pak-nz', name: 'Pakistan vs New Zealand', team1: 'Pakistan', team2: 'New Zealand' },
  { id: 'wi-sl', name: 'West Indies vs Sri Lanka', team1: 'West Indies', team2: 'Sri Lanka' }
];

function ensureColumn(db, table, column, definition = 'TEXT') {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDb(dbPath = './data/krikbuzz.db') {
  const abs = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const db = new DatabaseSync(abs);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  ensureColumn(db, 'matches', 'team1');
  ensureColumn(db, 'matches', 'team2');
  ensureColumn(db, 'balls', 'fours', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'balls', 'sixes', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'balls', 'wicket_kind');
  ensureColumn(db, 'balls', 'fielder');
  const insertMatch = db.prepare(
    'INSERT OR IGNORE INTO matches (id, name, status, team1, team2) VALUES (?, ?, ?, ?, ?)'
  );
  for (const match of DEFAULT_MATCHES) {
    insertMatch.run(match.id, match.name, 'live', match.team1, match.team2);
  }
  db.prepare("UPDATE matches SET team1 = 'India', team2 = 'Australia' WHERE id = 'demo' AND (team1 IS NULL OR team2 IS NULL)").run();
  return db;
}

export function getMatch(db, matchId) {
  return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) ?? null;
}

export function listMatches(db) {
  return db.prepare('SELECT * FROM matches ORDER BY created_at ASC').all();
}

export function userByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email) ?? null;
}

export function userById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
}

export function createUser(db, { id, email, passwordHash, name, role = 'fan' }) {
  db.prepare(
    'INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)'
  ).run(id, email, passwordHash, name, role);
  return userById(db, id);
}

export function upsertAdmin(db, { email, passwordHash, name = 'Admin' }) {
  const existing = userByEmail(db, email);
  if (existing) {
    db.prepare("UPDATE users SET password_hash = ?, role = 'admin', name = ? WHERE id = ?")
      .run(passwordHash, name, existing.id);
    return userById(db, existing.id);
  }
  const id = cryptoRandomId();
  return createUser(db, { id, email, passwordHash, name, role: 'admin' });
}

export function ballsSince(db, matchId, since = 0) {
  return db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
  ).all(matchId, Number(since) || 0);
}

export function tailBalls(db, matchId, limit = 80) {
  const rows = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT ?'
  ).all(matchId, Math.min(Math.max(Number(limit) || 80, 1), 200));
  return rows.reverse();
}

export function latestBallSeq(db, matchId) {
  const row = db.prepare('SELECT MAX(seq) AS seq FROM balls WHERE match_id = ?').get(matchId);
  return row?.seq ?? 0;
}

export function insertBall(db, ball) {
  const stmt = db.prepare(`
    INSERT INTO balls (
      match_id, cycle, innings, over, ball_in_over,
      batsman, bowler, batting_team, bowling_team,
      runs, wicket, legal, fours, sixes, wicket_kind, fielder,
      commentary, ai_commentary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    ball.match_id, ball.cycle, ball.innings, ball.over, ball.ball_in_over,
    ball.batsman, ball.bowler, ball.batting_team, ball.bowling_team,
    ball.runs, ball.wicket ? 1 : 0, ball.legal ? 1 : 0,
    ball.fours ?? 0, ball.sixes ?? 0,
    ball.wicket_kind ?? ball.wicketKind ?? null, ball.fielder ?? null,
    ball.commentary ?? null, ball.ai_commentary ?? null
  );
  return { ...ball, seq: Number(info.lastInsertRowid) };
}

export function updateBallAiCommentary(db, seq, aiCommentary) {
  db.prepare('UPDATE balls SET ai_commentary = ? WHERE seq = ?').run(aiCommentary, seq);
}

export function updateBallCommentary(db, seq, commentary) {
  db.prepare('UPDATE balls SET commentary = ? WHERE seq = ?').run(commentary, seq);
}

export function getBallBySeq(db, seq) {
  return db.prepare('SELECT * FROM balls WHERE seq = ?').get(seq) ?? null;
}

export function getSimState(db, matchId) {
  return db.prepare('SELECT * FROM sim_state WHERE match_id = ?').get(matchId) ?? null;
}

export function saveSimState(db, state) {
  db.prepare(`
    INSERT INTO sim_state (
      match_id, cycle, innings, over, ball_in_over,
      striker_idx, non_striker_idx, bowler_idx, wkts, out_mask,
      batting_team, bowling_team, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(match_id) DO UPDATE SET
      cycle = excluded.cycle,
      innings = excluded.innings,
      over = excluded.over,
      ball_in_over = excluded.ball_in_over,
      striker_idx = excluded.striker_idx,
      non_striker_idx = excluded.non_striker_idx,
      bowler_idx = excluded.bowler_idx,
      wkts = excluded.wkts,
      out_mask = excluded.out_mask,
      batting_team = excluded.batting_team,
      bowling_team = excluded.bowling_team,
      updated_at = datetime('now')
  `).run(
    state.match_id, state.cycle, state.innings, state.over, state.ball_in_over,
    state.striker_idx, state.non_striker_idx, state.bowler_idx, state.wkts, state.out_mask,
    state.batting_team, state.bowling_team
  );
}

export function allBallsForMatch(db, matchId) {
  return db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(matchId);
}

export function ballsForOver(db, matchId, cycle, innings, over) {
  return db.prepare(`
    SELECT * FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ?
    ORDER BY ball_in_over ASC
  `).all(matchId, cycle, innings, over);
}

export function ballsForInnings(db, matchId, cycle, innings) {
  return db.prepare(`
    SELECT * FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ?
    ORDER BY seq ASC
  `).all(matchId, cycle, innings);
}

export function sumOverRuns(db, matchId, cycle, innings, over) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(runs), 0) AS runs, COUNT(*) AS balls, COALESCE(SUM(wicket), 0) AS wkts
    FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ?
  `).get(matchId, cycle, innings, over);
  return row;
}

export function insertPrediction(db, pred) {
  const info = db.prepare(`
    INSERT INTO predictions (match_id, user_id, cycle, innings, over, bucket)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(pred.match_id, pred.user_id, pred.cycle, pred.innings, pred.over, pred.bucket);
  return db.prepare('SELECT * FROM predictions WHERE id = ?').get(info.lastInsertRowid);
}

export function predictionFor(db, matchId, userId, cycle, innings, over) {
  return db.prepare(`
    SELECT * FROM predictions
    WHERE match_id = ? AND user_id = ? AND cycle = ? AND innings = ? AND over = ?
  `).get(matchId, userId, cycle, innings, over) ?? null;
}

export function pendingPredictionsForOver(db, matchId, cycle, innings, over) {
  return db.prepare(`
    SELECT * FROM predictions
    WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? AND scored = 0
  `).all(matchId, cycle, innings, over);
}

export function markPredictionScored(db, id, points, actualBucket) {
  db.prepare('UPDATE predictions SET scored = 1, points = ?, actual_bucket = ? WHERE id = ?')
    .run(points, actualBucket, id);
}

export function leaderboardRows(db, matchId) {
  return db.prepare(`
    SELECT u.id AS user_id, u.name, u.email,
           COALESCE(SUM(p.points), 0) AS points,
           COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0) AS correct,
           COALESCE(SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END), 0) AS close
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ? AND p.scored = 1
    GROUP BY u.id, u.name, u.email
    ORDER BY points DESC, correct DESC, u.name ASC
    LIMIT 100
  `).all(matchId);
}

export function insertChatMessage(db, msg) {
  const info = db.prepare(`
    INSERT INTO chat_messages (match_id, user_id, name, text)
    VALUES (?, ?, ?, ?)
  `).run(msg.match_id, msg.user_id, msg.name, msg.text);
  return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(info.lastInsertRowid);
}

export function recentChat(db, matchId, limit = 50) {
  return db.prepare(`
    SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?
  `).all(matchId, limit).reverse();
}

export function aggregateByBatsman(db, matchId, cycle, innings) {
  return db.prepare(`
    SELECT batsman, batting_team, COUNT(*) AS balls,
           COALESCE(SUM(runs), 0) AS runs,
           COALESCE(SUM(wicket), 0) AS wickets,
           COALESCE(SUM(fours), 0) AS fours,
           COALESCE(SUM(sixes), 0) AS sixes
    FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ?
    GROUP BY batsman, batting_team
    ORDER BY runs DESC, wickets DESC, balls ASC
  `).all(matchId, cycle, innings);
}

export function aggregateByBowler(db, matchId, cycle, innings) {
  return db.prepare(`
    SELECT bowler, bowling_team, COUNT(*) AS balls,
           COALESCE(SUM(runs), 0) AS runs_conceded,
           COALESCE(SUM(wicket), 0) AS wickets,
           COALESCE(SUM(fours), 0) AS fours,
           COALESCE(SUM(sixes), 0) AS sixes,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'bowled' THEN 1 ELSE 0 END), 0) AS bowled,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'caught' THEN 1 ELSE 0 END), 0) AS caught,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'lbw' THEN 1 ELSE 0 END), 0) AS lbw,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'run_out' THEN 1 ELSE 0 END), 0) AS run_out,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'stumped' THEN 1 ELSE 0 END), 0) AS stumped,
           COALESCE(SUM(CASE WHEN wicket = 1 AND wicket_kind = 'hit_wicket' THEN 1 ELSE 0 END), 0) AS hit_wicket
    FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ?
    GROUP BY bowler, bowling_team
    ORDER BY wickets DESC, runs_conceded ASC, balls ASC
  `).all(matchId, cycle, innings);
}

export function latestInningsWithBalls(db, matchId) {
  return db.prepare(`
    SELECT cycle, innings, COUNT(*) AS balls, MAX(seq) AS last_seq
    FROM balls
    WHERE match_id = ?
    GROUP BY cycle, innings
    ORDER BY cycle DESC, innings DESC
    LIMIT 1
  `).get(matchId) ?? null;
}

export function upsertPushSubscription(db, { endpoint, matchId = 'demo', keys }) {
  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, match_id, keys)
    VALUES (?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET match_id = excluded.match_id, keys = excluded.keys
  `).run(endpoint, matchId, JSON.stringify(keys));
}

export function pushSubscriptionsForMatch(db, matchId) {
  return db.prepare('SELECT * FROM push_subscriptions WHERE match_id = ?').all(matchId);
}

export function deletePushSubscription(db, endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

export function upsertInningsSummary(db, summary) {
  db.prepare(`
    INSERT INTO innings_summaries (match_id, cycle, innings, score, highlights, summary)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
      score = excluded.score, highlights = excluded.highlights, summary = excluded.summary
  `).run(summary.match_id, summary.cycle, summary.innings, summary.score, summary.highlights, summary.summary);
}

export function getInningsSummary(db, matchId, cycle, innings) {
  return db.prepare(`
    SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? AND innings = ?
  `).get(matchId, cycle, innings) ?? null;
}

export function listUsers(db) {
  return db.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY created_at ASC').all();
}

export function adminOverview(db) {
  return db.prepare(`
    SELECT m.id, m.name, m.status, m.team1, m.team2,
      (SELECT COUNT(*) FROM balls b WHERE b.match_id = m.id) AS balls,
      (SELECT COUNT(*) FROM predictions p WHERE p.match_id = m.id) AS predictions,
      (SELECT COUNT(*) FROM chat_messages c WHERE c.match_id = m.id) AS chat_messages,
      (SELECT MAX(b.seq) FROM balls b WHERE b.match_id = m.id) AS latest_seq
    FROM matches m
    ORDER BY m.created_at ASC
  `).all();
}

export function cryptoRandomId() {
  return randomUUID();
}
