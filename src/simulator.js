import {
  allBallsForMatch,
  getBallBySeq,
  getMatch,
  getSimState,
  insertBall,
  saveSimState,
  updateBallAiCommentary,
  updateBallCommentary
} from './db.js';
import {
  advanceState,
  currentBatsman,
  currentBowler,
  initialState,
  WKTS_PER_INNINGS
} from './state.js';
import {
  getLeaderboard,
  getScoreboard,
  scoreCompletedOver,
  serializeBall
} from './match.js';
import { fallbackBallCommentary, generateBallCommentary } from './ai.js';
import { sendWicketAlert } from './push.js';
import { generateInningsSummary } from './summary.js';

const OUTCOMES = [
  { runs: 0, wicket: false, weight: 34 },
  { runs: 1, wicket: false, weight: 26 },
  { runs: 2, wicket: false, weight: 12 },
  { runs: 3, wicket: false, weight: 3 },
  { runs: 4, wicket: false, weight: 12 },
  { runs: 6, wicket: false, weight: 8 },
  { runs: 0, wicket: true, weight: 5 }
];
const WICKET_RUNS = [0, 0, 0, 0, 1, 1, 1, 2, 2, 4, 6];

function pickWeighted() {
  const total = OUTCOMES.reduce((sum, o) => sum + o.weight, 0);
  let r = Math.random() * total;
  for (const outcome of OUTCOMES) {
    r -= outcome.weight;
    if (r <= 0) {
      if (outcome.wicket) {
        return { runs: WICKET_RUNS[Math.floor(Math.random() * WICKET_RUNS.length)], wicket: true };
      }
      return { runs: outcome.runs, wicket: false };
    }
  }
  return { runs: 0, wicket: false };
}

export function ensureSimState(db, matchId = 'demo') {
  const match = getMatch(db, matchId);
  const team1 = match?.team1 || 'India';
  const team2 = match?.team2 || 'Australia';
  const existing = getSimState(db, matchId);
  if (existing) {
    return { ...existing, team1, team2 };
  }
  const state = initialState(matchId, team1, team2);
  const balls = allBallsForMatch(db, matchId);
  for (const ball of balls) {
    advanceState(state, { runs: ball.runs, wicket: ball.wicket ? 1 : 0 });
  }
  saveSimState(db, state);
  return state;
}

export function createSimulator({ db, realtime, matchId = 'demo', intervalMs = Number(process.env.BALL_INTERVAL_MS || 3000) }) {
  let timer = null;
  let first = null;
  let started = false;

  function produceBall() {
    const state = ensureSimState(db, matchId);
    const outcome = pickWeighted();
    const delivery = state.ball_in_over + 1;
    const batsman = currentBatsman(state);
    const bowler = currentBowler(state);

    const compCycle = state.cycle;
    const compInnings = state.innings;
    const compOver = state.over;

    const inserted = insertBall(db, {
      match_id: matchId,
      cycle: state.cycle,
      innings: state.innings,
      over: state.over,
      ball_in_over: delivery,
      batsman,
      bowler,
      batting_team: state.batting_team,
      bowling_team: state.bowling_team,
      runs: outcome.runs,
      wicket: outcome.wicket ? 1 : 0,
      legal: 1,
      commentary: null,
      ai_commentary: null
    });

    let row = getBallBySeq(db, inserted.seq);
    let ball = serializeBall(row);
    const postScore = getScoreboard(db, matchId);
    const commentary = fallbackBallCommentary(ball, postScore.current);
    updateBallCommentary(db, ball.seq, commentary);
    row = getBallBySeq(db, ball.seq);
    ball = serializeBall(row);

    let scored = null;
    const wktsAfter = state.wkts + (outcome.wicket ? 1 : 0);
    if (delivery === 6 || wktsAfter >= WKTS_PER_INNINGS) {
      scored = scoreCompletedOver(db, matchId, compCycle, compInnings, compOver);
    }

    advanceState(state, { runs: outcome.runs, wicket: outcome.wicket ? 1 : 0 });
    saveSimState(db, state);

    if (state.cycle !== compCycle || state.innings !== compInnings) {
      generateInningsSummary({ db, realtime, matchId, cycle: compCycle, innings: compInnings }).catch(() => {});
    }

    realtime.broadcastBall(matchId, row);
    if (ball.wicket) sendWicketAlert(db, matchId, ball).catch(() => {});

    generateBallCommentary(ball, postScore.current)
      .then((text) => {
        if (!text) return;
        updateBallAiCommentary(db, ball.seq, text);
        realtime.broadcastAiCommentary(matchId, ball.seq, text);
      })
      .catch(() => {});

    if (scored) {
      const leaderboard = getLeaderboard(db, matchId);
      realtime.broadcastLeaderboard(matchId, leaderboard);
      realtime.broadcast(matchId, {
        type: 'over_scored',
        matchId,
        cycle: compCycle,
        innings: compInnings,
        over: compOver,
        runs: scored.runs,
        bucket: scored.bucket,
        predictionsScored: scored.scored,
        pointsAwarded: scored.points
      });
    }

    return ball;
  }

  function tick() {
    try {
      produceBall();
    } catch (err) {
      console.error('krikbuzz simulator tick failed', err);
    }
  }

  return {
    produceBall,
    start() {
      if (started) return;
      started = true;
      first = setTimeout(tick, Math.min(800, intervalMs));
      timer = setInterval(tick, intervalMs);
    },
    stop() {
      started = false;
      if (first) clearTimeout(first);
      if (timer) clearInterval(timer);
      first = null;
      timer = null;
    },
    get started() {
      return started;
    }
  };
}
