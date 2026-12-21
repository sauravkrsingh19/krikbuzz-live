const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 4000);

function provider() {
  const explicit = (process.env.AI_PROVIDER || '').toLowerCase();
  if (explicit === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  if (explicit === 'groq' && process.env.GROQ_API_KEY) return 'groq';
  if (explicit === 'openrouter' && process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (explicit === 'bedrock' || process.env.BEDROCK_MODEL) return 'bedrock';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  return null;
}

async function callLLM({ system, user, maxTokens = 120, temperature = 0.7 }) {
  const p = provider();
  if (!p) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    if (p === 'gemini') {
      const model = process.env.GEMINI_MODEL || 'gemini-1.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ parts: [{ text: user }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens }
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.map((x) => x.text).join('')?.trim() || null;
    }

    if (p === 'bedrock') {
      const { BedrockRuntimeClient, InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');
      const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION || 'us-east-1' });
      const modelId = process.env.BEDROCK_MODEL || 'anthropic.claude-3-haiku-20240307-v1:0';
      const body = JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: maxTokens,
        temperature,
        system,
        messages: [{ role: 'user', content: user }]
      });
      const out = await client.send(new InvokeModelCommand({
        modelId,
        contentType: 'application/json',
        accept: 'application/json',
        body
      }));
      const data = JSON.parse(new TextDecoder().decode(out.body));
      const content = data?.content?.[0]?.text || data?.completion || '';
      return String(content).trim() || null;
    }

    const base = p === 'groq'
      ? 'https://api.groq.com/openai/v1'
      : 'https://openrouter.ai/api/v1';
    const key = p === 'groq' ? process.env.GROQ_API_KEY : process.env.OPENROUTER_API_KEY;
    const model = process.env.AI_MODEL || (p === 'groq' ? 'llama-3.1-8b-instant' : 'openai/gpt-4o-mini');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        ...(p === 'openrouter' ? { 'http-referer': 'https://krikbuzz.live', 'x-title': 'Krikbuzz Live' } : {})
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const BLOCK_PATTERNS = [
  /\b(fuck|fucking|shit|bitch|bastard|asshole|dick|pussy|cunt|whore|slut)\b/i,
  /\b(kill yourself|kys|go die|rape|molest|terrorist|bomb|nazi|hitler)\b/i,
  /(https?:\/\/|www\.)\S+/i,
  /(.)\1{7,}/
];

export function moderateLocal(text) {
  const value = String(text || '').trim();
  if (!value) return 'empty message';
  if (value.length > 280) return 'message too long';
  for (const pattern of BLOCK_PATTERNS) {
    if (pattern.test(value)) return 'message blocked by moderation';
  }
  return null;
}

export async function moderateChat(text) {
  const local = moderateLocal(text);
  if (local) return { ok: false, reason: local };
  if (!provider()) return { ok: true };
  const verdict = await callLLM({
    system: 'You are a strict chat moderator for a cricket fan app. Reply with exactly BLOCK or OK.',
    user: `Message: ${String(text).slice(0, 280)}\nReply BLOCK only for abuse, hate, threats, sexual content, spam, scams or cheating. Otherwise OK.`,
    maxTokens: 4,
    temperature: 0
  });
  if (verdict && /^block/i.test(verdict.trim())) {
    return { ok: false, reason: 'message blocked by AI moderation' };
  }
  return { ok: true };
}

function scoreLabel(score) {
  if (!score) return '';
  return `${score.battingTeam} ${score.runs}/${score.wickets} (${score.oversText} ov)`;
}

export function fallbackBallCommentary(ball, score) {
  const overBall = `${ball.over}.${ball.ball}`;
  const label = scoreLabel(score);
  const parts = [`${overBall} ${ball.battingTeam}: ${ball.batsman}`];
  if (ball.wicket) {
    parts.push(`is dismissed${ball.runs ? `, ${ball.runs} run(s) scored` : ''}!`);
    if (ball.bowler) parts.push(`off the bowling of ${ball.bowler}.`);
  } else if (ball.runs === 6) {
    parts.push('launches a SIX over long-on!');
  } else if (ball.runs === 4) {
    parts.push('crunches it through the covers for FOUR!');
  } else if (ball.runs === 3) {
    parts.push('runs hard and gets THREE.');
  } else if (ball.runs === 2) {
    parts.push('works it into the gap for TWO.');
  } else if (ball.runs === 1) {
    parts.push('nudges it away for a single.');
  } else {
    parts.push('is beaten and no run is added.');
  }
  if (label) parts.push(label);
  return parts.join(' ');
}

export async function generateBallCommentary(ball, score) {
  const fallback = fallbackBallCommentary(ball, score);
  const text = await callLLM({
    system: 'You are a crisp cricket commentator. Write exactly one short line using ONLY the delivery data provided. Never invent scores, players, statistics or events.',
    user: `Delivery: over ${ball.over}, ball ${ball.ball}, innings ${ball.innings}, ${ball.battingTeam} batting vs ${ball.bowlingTeam}. Batsman ${ball.batsman}, bowler ${ball.bowler}, runs ${ball.runs}, wicket ${ball.wicket ? 'yes' : 'no'}. Current score context: ${scoreLabel(score) || 'not available'}.`,
    maxTokens: 60,
    temperature: 0.8
  });
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 180) return fallback;
  return clean;
}

function stripHtml(text) {
  return String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function fmtRuns(runs) {
  return `${runs} run${runs === 1 ? '' : 's'}`;
}

function deterministicAnswer(question, stats) {
  const q = question.toLowerCase();
  const cur = stats.current;
  const inn = stats.currentInnings;

  if (/top\s*scorer|highest\s*scorer|most\s*runs|leading\s*run\s*scorer/.test(q)) {
    if (!inn?.topScorer) return 'There is no batting data yet, so I cannot name a top scorer.';
    const t = inn.topScorer;
    const sr = t.balls ? ((t.runs / t.balls) * 100).toFixed(1) : '0.0';
    return `In innings ${inn.innings} (cycle ${inn.cycle}), ${t.batsman} of ${t.batting_team} is the top scorer with ${t.runs} runs off ${t.balls} balls (SR ${sr}).`;
  }

  if (/best\s*bowler|top\s*bowler|most\s*wickets|leading\s*bowler|economy/.test(q)) {
    if (!inn?.bestBowler) return 'There is no bowling data yet, so I cannot name a best bowler.';
    const b = inn.bestBowler;
    const econ = b.balls ? ((b.runs_conceded / (b.balls / 6)).toFixed(2)) : '0.00';
    return `In innings ${inn.innings} (cycle ${inn.cycle}), ${b.bowler} of ${b.bowling_team} leads the bowling with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} and ${b.runs_conceded} runs conceded (economy ${econ}).`;
  }

  if (/what\s*is\s*the\s*score|current\s*score|score\s*now|how\s*is\s*.*batting|runs\s*and\s*wickets/.test(q)) {
    return `${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.oversText} overs in innings ${cur.innings} (cycle ${cur.cycle}). Run rate ${cur.runRate}.`;
  }

  if (/how\s*many\s*overs|overs\s*bowled|overs\s*done/.test(q)) {
    return `${cur.battingTeam} have faced ${cur.oversText} overs (${cur.balls} legal balls) in innings ${cur.innings}.`;
  }

  if (/run\s*rate|rr\b/.test(q)) {
    return `The current run rate for ${cur.battingTeam} in innings ${cur.innings} is ${cur.runRate}.`;
  }

  if (/total\s*runs|all\s*runs|match\s*total|runs\s*in\s*match/.test(q)) {
    return `Across all recorded deliveries, the match has seen ${stats.total.runs} runs and ${stats.total.wickets} wickets over ${stats.total.oversText} legal overs.`;
  }

  if (/next\s*over|predict/.test(q)) {
    const t = stats.nextOver;
    return `The next over to be predicted is innings ${t.innings}, over ${t.over} (cycle ${t.cycle}).`;
  }

  if (/last\s*(five|5)\s*balls|recent\s*balls|latest\s*balls/.test(q) && inn?.recentBalls?.length) {
    const lines = inn.recentBalls.slice(-5).map((b) => `${b.over}.${b.ball}: ${b.commentary || `${b.runs} run(s)${b.wicket ? ', wicket' : ''}`}`);
    return `Recent deliveries — ${lines.join(' | ')}`;
  }

  return null;
}

const REFUSAL = 'I can only answer from stored match data: live score, overs, run rate, wickets, top scorer, best bowler, next over and recent balls. I do not have that information.';

export async function answerQuestion(question, stats) {
  const q = stripHtml(question).slice(0, 500);
  if (!q) return 'Please ask a question about the match.';
  const direct = deterministicAnswer(q, stats);
  if (direct) return direct;

  if (!provider()) return REFUSAL;

  const context = JSON.stringify({
    match: stats.matchId,
    current: stats.current,
    innings: stats.innings,
    currentInnings: stats.currentInnings,
    nextOver: stats.nextOver,
    total: stats.total
  }).slice(0, 6000);

  const answer = await callLLM({
    system: 'You answer cricket questions using ONLY the provided JSON stats. Never invent numbers, players, events or predictions. If the stats do not contain the answer, reply exactly: I do not have that data.',
    user: `Stats JSON:\n${context}\n\nQuestion: ${q}`,
    maxTokens: 160,
    temperature: 0.2
  });
  const clean = String(answer || '').replace(/\s+/g, ' ').trim();
  if (!clean || /i do not have that data/i.test(clean)) return REFUSAL;
  return clean.slice(0, 600);
}

export async function summarizeInnings(context) {
  const fallbackHighlights = (context.fallbackHighlights || []).slice(0, 3);
  const fallback = {
    summary: context.fallbackSummary || `${context.battingTeam} finished ${context.score?.runs ?? 0}/${context.score?.wickets ?? 0}.`,
    highlights: fallbackHighlights
  };
  const text = await callLLM({
    system: 'You write a crisp 2-sentence cricket innings summary using ONLY the provided stats. Do not invent numbers.',
    user: `Innings stats JSON:\n${JSON.stringify(context).slice(0, 4000)}`,
    maxTokens: 120,
    temperature: 0.5
  });
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return {
    summary: clean && clean.length <= 400 ? clean : fallback.summary,
    highlights: fallbackHighlights
  };
}
