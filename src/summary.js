import {
  aggregateByBatsman,
  aggregateByBowler,
  ballsForInnings,
  sumOverRuns,
  upsertInningsSummary
} from './db.js';
import { inningsScore } from './match.js';
import { summarizeInnings } from './ai.js';

export async function generateInningsSummary({ db, realtime, matchId, cycle, innings }) {
  const rows = ballsForInnings(db, matchId, cycle, innings);
  if (!rows.length) return null;

  const score = inningsScore(rows);
  const battingTeam = rows[0].batting_team;
  const bowlingTeam = rows[0].bowling_team;
  const batsmen = aggregateByBatsman(db, matchId, cycle, innings);
  const bowlers = aggregateByBowler(db, matchId, cycle, innings);
  const maxOver = Math.max(...rows.map((b) => b.over));
  const lastOver = sumOverRuns(db, matchId, cycle, innings, maxOver);
  const boundaries = rows.filter((b) => b.runs === 4 || b.runs === 6).length;
  const top = batsmen[0] || null;
  const best = bowlers[0] || null;

  const fallbackHighlights = [];
  if (top) fallbackHighlights.push(`${top.batsman} top scored with ${top.runs} runs off ${top.balls} balls`);
  if (best) fallbackHighlights.push(`${best.bowler} took ${best.wickets} wicket${best.wickets === 1 ? '' : 's'} for ${best.runs_conceded} runs`);
  fallbackHighlights.push(`Last over (over ${maxOver}) went for ${lastOver.runs} run${lastOver.runs === 1 ? '' : 's'}`);

  const fallbackSummary = `${battingTeam} reached ${score.runs}/${score.wickets} in ${score.oversText} overs against ${bowlingTeam}.`;
  const { summary, highlights } = await summarizeInnings({
    matchId,
    cycle,
    innings,
    battingTeam,
    bowlingTeam,
    score,
    topScorer: top,
    bestBowler: best,
    lastOver: maxOver,
    lastOverRuns: lastOver.runs,
    boundaries,
    wickets: score.wickets,
    balls: score.balls,
    fallbackSummary,
    fallbackHighlights
  });

  const scoreText = `${score.runs}/${score.wickets} (${score.oversText})`;
  const finalHighlights = (highlights.length ? highlights : fallbackHighlights).slice(0, 3);
  upsertInningsSummary(db, {
    match_id: matchId,
    cycle,
    innings,
    score: scoreText,
    highlights: JSON.stringify(finalHighlights),
    summary
  });
  realtime.broadcastInningsSummary(matchId, {
    matchId,
    cycle,
    innings,
    score: scoreText,
    summary,
    highlights: finalHighlights
  });
  return { score: scoreText, summary, highlights: finalHighlights };
}
