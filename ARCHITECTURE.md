# Krikbuzz Live architecture

## Overview

Krikbuzz Live is a single Node.js 22 process that serves three things at once: the mobile-first PWA in `public/`, the REST API in `src/app.js`, and the WebSocket fan-out hub in `src/realtime.js`. A deterministic ball simulator (`src/simulator.js`) drives always-live matches, persists every delivery to SQLite, and emits realtime events. Optional integrations (Redis, LLM providers, web push) are enabled only by env vars.

## Diagram

```text
Browser PWA (public/)
  |-- HTTPS REST --> Express API (src/app.js)
  |-- WSS /ws ----> Realtime hub (src/realtime.js)
                         |
                         +-- local rooms (single instance)
                         +-- optional Redis pub/sub (multi-instance)

Simulator (src/simulator.js)
  produceBall()
    -> insert ball row (seq, match/cycle/innings/over/ball)
    -> update deterministic commentary
    -> broadcastBall over WS
    -> async AI commentary -> update row -> broadcast ai_commentary
    -> on over end: score predictions -> broadcast leaderboard + over_scored
    -> on innings end: summary -> store + broadcast innings_summary

Express API
  -> SQLite (src/db.js, node:sqlite)
  -> auth tokens (HMAC, src/auth.js)
  -> optional LLM providers (src/ai.js)
  -> optional web-push (src/push.js)
```

## Data model

SQLite schema lives in `src/db.js`.

| Table | Purpose | Key constraints |
|---|---|---|
| `users` | fan/admin accounts | `email` unique, `role IN ('fan','admin')` |
| `matches` | fixtures incl. required `demo` | seeded defaults, `team1`/`team2` |
| `sim_state` | current cycle/innings/over/bowler/striker | one row per match |
| `balls` | every delivery with monotonic `seq` | `UNIQUE(match_id, cycle, innings, over, ball_in_over)` |
| `predictions` | one bucket pick per fan per over | `UNIQUE(match_id, cycle, innings, over, user_id)` |
| `chat_messages` | moderated fan chat | indexed by `match_id, id` |
| `innings_summaries` | grounded end-of-innings recap | `UNIQUE(match_id, cycle, innings)` |
| `push_subscriptions` | web-push endpoints | `endpoint` unique |

`balls.seq` is a global autoincrement. Per-match ordering is preserved because deliveries are inserted in order; reconnect replay filters by `match_id` and `seq > since`.

## Core flows

- **Live feed:** simulator inserts a ball, broadcasts it immediately, then generates AI commentary asynchronously so the feed never blocks.
- **Reconnect replay:** WS connect accepts `since=<seq>`; server sends DB backlog `seq > since` in order, then live balls.
- **Predictions:** target is the next unstarted over. Once the first ball of that over is bowled, the target moves on and the over is locked. After the over completes, exact bucket = 10 pts, next bucket = 3 pts.
- **Chat:** per-match room, rate limit 5 messages / 10 s / user / match, local moderation rules plus optional LLM classifier; blocked messages return HTTP 422.
- **Ask the match:** deterministic answers come only from SQL aggregates; with an LLM provider configured, the model receives only stored stats JSON and is instructed to refuse unknowns.

## Trade-offs

- **SQLite vs Postgres/Supabase:** SQLite keeps the demo zero-config and fast, but is single-node and needs a persistent disk for durability. Postgres/Supabase is the right next step for multi-instance or long-lived public data.
- **Local WS vs Redis:** default is single-process rooms. `REDIS_URL` enables cross-instance fan-out without changing clients.
- **Simulated vs real data:** the brief requires an always-live demo feed, so matches are simulated. A real provider would need an official cricket data API and licensing.
- **LLM optional:** commentary/Q&A/moderation have deterministic fallbacks so the app works with no keys; providers only improve wording.
- **Security:** HMAC tokens, scrypt password hashes, server-side role checks, security headers, auth/chat rate limits. Secrets stay in env vars, never in the repo.
