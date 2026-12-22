import {
  ballsSince,
  getMatch,
  getSimState,
  latestInningsWithBalls,
  leaderboardRows,
  listMatches,
  pendingPredictionsForOver,
  markPredictionScored,
  sumOverRuns,
  aggregateByBatsman,
  aggregateByBowler,
  recentChat,
  allBallsForMatch,
  tailBalls
} from './db.js';
import {
  BUCKETS,
  OVERS_PER_INNINGS,
  WKTS_PER_INNINGS,
  bucketForRuns,
  nextBucket,
  nextOverPosition
} from './state.js';

export function serializeBall(row) {
  return {
    seq: row.seq,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    ball: row.ball_in_over,
    batsman: row.batsman,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: row.runs,
    wicket: Boolean(row.wicket),
    legal: Boolean(row.legal),
    fours: row.fours ?? 0,
    sixes: row.sixes ?? 0,
    wicketKind: row.wicket_kind || null,
    fielder: row.fielder || null,
    commentary: row.commentary,
    aiCommentary: row.ai_commentary,
    createdAt: row.created_at
  };
}

export function serializeBalls(rows) {
  return rows.map(serializeBall);
}

export function serializePrediction(row) {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    bucket: row.bucket,
    scored: Boolean(row.scored),
    points: row.points,
    actualBucket: row.actual_bucket,
    createdAt: row.created_at
  };
}

export function serializeLeaderboard(rows) {
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    email: r.email,
    points: r.points,
    correct: r.correct,
    close: r.close
  }));
}

export function serializeChat(row) {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    name: row.name,
    text: row.text,
    createdAt: row.created_at
  };
}

function legalBallsCount(rows) {
  return rows.filter((b) => b.legal).length;
}

export function oversText(legalBalls) {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

export function inningsScore(rows) {
  const legal = legalBallsCount(rows);
  const runs = rows.reduce((sum, b) => sum + (b.runs || 0), 0);
  const wickets = rows.reduce((sum, b) => sum + (b.wicket ? 1 : 0), 0);
  const overs = legal / 6;
  return {
    runs,
    wickets,
    balls: legal,
    overs,
    oversText: oversText(legal),
    runRate: overs > 0 ? Number((runs / overs).toFixed(2)) : 0
  };
}

function rowsForInnings(db, matchId, cycle, innings) {
  return db.prepare(`
    SELECT * FROM balls
    WHERE match_id = ? AND cycle = ? AND innings = ?
    ORDER BY seq ASC
  `).all(matchId, cycle, innings);
}

function teamsForInningsRow(match, innings) {
  const team1 = match?.team1 || 'India';
  const team2 = match?.team2 || 'Australia';
  return innings === 1
    ? { batting: team1, bowling: team2 }
    : { batting: team2, bowling: team1 };
}

export function getScoreboard(db, matchId) {
  const match = getMatch(db, matchId);
  const state = getSimState(db, matchId);
  const cycle = state?.cycle ?? 1;
  const currentInnings = state?.innings ?? 1;

  const inningsRows = db.prepare(`
    SELECT DISTINCT cycle, innings FROM balls WHERE match_id = ? ORDER BY cycle, innings
  `).all(matchId);

  const seen = new Set();
  const innings = [];
  for (const row of inningsRows) {
    if (row.cycle !== cycle) continue;
    seen.add(`${row.cycle}:${row.innings}`);
    const balls = rowsForInnings(db, matchId, row.cycle, row.innings);
    const score = inningsScore(balls);
    const teams = teamsForInningsRow(match, row.innings);
    const complete = score.balls >= OVERS_PER_INNINGS * 6 || score.wickets >= WKTS_PER_INNINGS;
    innings.push({
      cycle: row.cycle,
      innings: row.innings,
      battingTeam: teams.batting,
      bowlingTeam: teams.bowling,
      ...score,
      complete
    });
  }

  // Include the in-progress innings even if it has no balls yet.
  if (!seen.has(`${cycle}:${currentInnings}`)) {
    const teams = teamsForInningsRow(match, currentInnings);
    innings.push({
      cycle,
      innings: currentInnings,
      battingTeam: teams.batting,
      bowlingTeam: teams.bowling,
      runs: 0,
      wickets: 0,
      balls: 0,
      overs: 0,
      oversText: '0.0',
      runRate: 0,
      complete: false
    });
  }

  const currentBalls = rowsForInnings(db, matchId, cycle, currentInnings);
  const currentScore = inningsScore(currentBalls);
  const currentTeams = teamsForInningsRow(match, currentInnings);

  return {
    matchId,
    status: match?.status ?? 'live',
    cycle,
    currentInnings,
    current: {
      cycle,
      innings: currentInnings,
      battingTeam: currentTeams.batting,
      bowlingTeam: currentTeams.bowling,
      ...currentScore
    },
    innings: innings.sort((a, b) => a.innings - b.innings)
  };
}

export function getNextPredictionTarget(db, matchId) {
  const state = getSimState(db, matchId);
  if (!state) {
    return { cycle: 1, innings: 1, over: 1, started: false };
  }
  if (state.ball_in_over === 0) {
    return {
      cycle: state.cycle,
      innings: state.innings,
      over: state.over,
      started: false,
      current: {
        cycle: state.cycle,
        innings: state.innings,
        over: state.over,
        ballInOver: 0
      }
    };
  }
  const next = nextOverPosition(state.cycle, state.innings, state.over);
  return {
    cycle: next.cycle,
    innings: next.innings,
    over: next.over,
    started: false,
    current: {
      cycle: state.cycle,
      innings: state.innings,
      over: state.over,
      ballInOver: state.ball_in_over
    }
  };
}

export function scoreCompletedOver(db, matchId, cycle, innings, over) {
  const totals = sumOverRuns(db, matchId, cycle, innings, over);
  const runs = totals.runs ?? 0;
  const actualBucket = bucketForRuns(runs);
  const pending = pendingPredictionsForOver(db, matchId, cycle, innings, over);
  let scored = 0;
  let points = 0;
  for (const pred of pending) {
    let predPoints = 0;
    if (pred.bucket === actualBucket) predPoints = 10;
    else if (nextBucket(actualBucket) === pred.bucket) predPoints = 3;
    markPredictionScored(db, pred.id, predPoints, actualBucket);
    scored += 1;
    points += predPoints;
  }
  return { runs, bucket: actualBucket, scored, points };
}

export function getMatchStats(db, matchId) {
  const scoreboard = getScoreboard(db, matchId);
  const latest = latestInningsWithBalls(db, matchId);
  const allBalls = allBallsForMatch(db, matchId);
  const totals = inningsScore(allBalls);
  const nextOver = getNextPredictionTarget(db, matchId);

  let currentInningsStats = null;
  if (latest) {
    const cycle = latest.cycle;
    const innings = latest.innings;
    const rows = rowsForInnings(db, matchId, cycle, innings);
    const score = inningsScore(rows);
    const batsmen = aggregateByBatsman(db, matchId, cycle, innings);
    const bowlers = aggregateByBowler(db, matchId, cycle, innings);
    const lastBalls = rows.slice(-5).map(serializeBall);
    currentInningsStats = {
      cycle,
      innings,
      ...score,
      topScorer: batsmen[0] ?? null,
      bestBowler: bowlers[0] ?? null,
      recentBalls: lastBalls
    };
  }

  return {
    matchId,
    status: scoreboard.status,
    total: totals,
    current: scoreboard.current,
    innings: scoreboard.innings,
    currentInnings: currentInningsStats,
    nextOver,
    ballsBowled: allBalls.length
  };
}

export function getPlayerScorecard(db, matchId) {
  const match = getMatch(db, matchId);
  const latest = latestInningsWithBalls(db, matchId);
  if (!latest) {
    const teams = teamsForInningsRow(match, 1);
    return {
      matchId,
      cycle: 1,
      innings: 1,
      battingTeam: teams.batting,
      bowlingTeam: teams.bowling,
      batsmen: [],
      bowlers: []
    };
  }
  const teams = teamsForInningsRow(match, latest.innings);
  const batsmen = aggregateByBatsman(db, matchId, latest.cycle, latest.innings).map((b) => ({
    name: b.batsman,
    team: b.batting_team,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    strikeRate: b.balls ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
    notOut: b.balls > 0 && b.wickets === 0
  }));
  const bowlers = aggregateByBowler(db, matchId, latest.cycle, latest.innings).map((b) => ({
    name: b.bowler,
    team: b.bowling_team,
    wickets: b.wickets,
    runsConceded: b.runs_conceded,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    economy: b.balls ? Number(((b.runs_conceded * 6) / b.balls).toFixed(2)) : 0,
    dismissals: {
      bowled: b.bowled || 0,
      caught: b.caught || 0,
      lbw: b.lbw || 0,
      runOut: b.run_out || 0,
      stumped: b.stumped || 0,
      hitWicket: b.hit_wicket || 0
    }
  }));
  return {
    matchId,
    cycle: latest.cycle,
    innings: latest.innings,
    battingTeam: teams.batting,
    bowlingTeam: teams.bowling,
    batsmen,
    bowlers
  };
}

export function getLeaderboard(db, matchId) {
  return serializeLeaderboard(leaderboardRows(db, matchId));
}

export function getBallsSince(db, matchId, since = 0) {
  return serializeBalls(ballsSince(db, matchId, since));
}

export function getTailBalls(db, matchId, limit = 80) {
  return serializeBalls(tailBalls(db, matchId, limit));
}

export function getRecentChat(db, matchId, limit = 50) {
  return recentChat(db, matchId, limit).map(serializeChat);
}

export function listMatchPayload(db) {
  return listMatches(db).map((m) => ({
    id: m.id,
    name: m.name,
    status: m.status,
    team1: m.team1 || 'India',
    team2: m.team2 || 'Australia',
    createdAt: m.created_at
  }));
}

export { BUCKETS };
