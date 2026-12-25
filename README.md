# Krikbuzz Live

A mobile-first live cricket match centre: sequenced ball feed, sub-second WebSocket fan-out with reconnect replay, predictions + leaderboard, moderated fan chat, and grounded "Ask the match" answers.

**Live:** https://krikbuzz-live-qfu8.onrender.com · **Admin:** https://krikbuzz-live-qfu8.onrender.com/admin

## Stack

- Node.js 22.5+ (uses built-in `node:sqlite`, `node:test`, `fetch`)
- Express + `ws`
- Vanilla JS PWA in `public/`

## Quick start

```bash
npm install
npm start
```

Open http://localhost:3000. Several simulated matches are seeded (`demo`, `ind-sa`, `eng-aus`, `pak-nz`, `wi-sl`) and the UI has a match selector. The required `demo` match (India vs Australia) always stays live and bowls at least one legal delivery every `BALL_INTERVAL_MS` (default 3000 ms), looping forever through repeated innings cycles. These are simulated fixtures, not real-life results.

Copy `.env.example` to `.env` if you want an admin user or an LLM provider. `npm start` loads `.env` automatically; real environment variables still take precedence.

## Admin

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before startup to upsert an admin user. Sign in at `/admin` for the admin panel: match overview counts, user list, and per-match “Simulate ball” controls. Admin tokens can also call `POST /api/matches/:id/simulate` and `GET /api/admin/overview` / `GET /api/admin/users`; fan tokens get `403`.

## Deploy for public use

- **Render:** `render.yaml` is included. Push the repo, create a Blueprint, and set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in the dashboard. `AUTH_SECRET` is generated automatically.
- **Docker/VPS:** `Dockerfile` + `.dockerignore` are included. Run the container with env vars `PORT`, `HOST=0.0.0.0`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `AI_PROVIDER`/keys, `REDIS_URL`, `VAPID_*`.

Persistence note: the app uses SQLite at `DB_PATH` (default `./data/krikbuzz.db`). On hosts with ephemeral filesystems (e.g. Render free), data resets on redeploy/restart. For durable public data, mount a persistent disk at `/app/data` or migrate to Postgres.

## Submission notes

Test logins: no real credentials are committed. Create a fan account with **Sign up** in the UI. For admin, set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` locally or in Render env vars; `.env.example` contains placeholders only.

Feature status:

| Requirement | Status |
|---|---|
| M1 auth + fan/admin roles | Done — server-enforced |
| M2 live feed + scoreboard | Done — sequenced balls, legal-ball overs, run rate |
| M3 realtime + replay | Done — WS fan-out, `since=<seq>` backlog then live |
| M4 predictions + leaderboard | Done — lock at over start, 10/3 scoring |
| M5 fan chat | Done — 5 msgs/10s/user/match, moderation → 422 |
| M6 AI commentary + ask | Done — async commentary, grounded answers/refusals |
| M7 product quality | Done — responsive UI, loading/empty/error, a11y basics |
| Player scorecard + MOTM | Done — batting/bowling aggregates, 4s/6s, SR/eco, dismissal kinds |
| PWA install + offline scorecard | Done — manifest/SW, install prompt, cached scorecard fallback |
| Bonus: Redis, summaries, push wicket alerts, voice ask, Bedrock | Optional via env vars/browser support |

AI usage log: `npm test` runs with no external AI keys, so commentary/ask/moderation use deterministic fallbacks. When `AI_PROVIDER` plus keys are configured, Gemini/Groq/OpenRouter/Bedrock are used only for wording/classification; answers still come from stored stats and refuse unknowns.

## 60-second demo

1. Open the live link in an incognito window and sign up as a fan.
2. Show the live score, ball-by-ball feed, and player scorecard/man of the match.
3. Submit a prediction for the next over, send a normal chat message, then an abusive one to show moderation/`422`.
4. Use **Ask the match**: ask "who is the top scorer?" then an unknown question to show the refusal.
5. If admin login is ready, open `/admin` and simulate one ball.

## Contract

- `GET /api/health` → `{ "status": "ok" }`
- `GET /api/ready` → `{ "ready": true, "status": "ok", "uptime": <seconds> }` (503 if DB is unavailable)
- `GET /api/realtime` → `{ "mode": "local" | "redis" }`
- `POST /api/auth/signup` `{email,password,name}` / `POST /api/auth/login` `{email,password}` → `{ token, user }`
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- `GET /api/matches/:id/leaderboard` → `{ leaderboard: [...] }`
- `GET /api/matches/:id/scorecard` → `{ scorecard: { innings, battingTeam, bowlingTeam, batsmen, bowlers, cycle } }`
- `GET /api/matches/:id/chat`, `POST /api/matches/:id/chat` `{text}`
- `POST /api/matches/:id/ask` `{question}` → `{ answer }`
- `POST /api/matches/:id/predictions` `{innings, over, bucket}` where bucket is `0-5`, `6-10`, `11+`
- `POST /api/matches/:id/simulate` — admin only
- WebSocket `/ws?matchId=<id>&since=<seq>` streams `{ "type": "ball", "seq": n, ... }` plus chat/leaderboard/AI commentary messages.

## Realtime replay

Every delivery is stored with a monotonically increasing `seq`. On WS connect the server sends all balls with `seq > since` from SQLite first, then live balls. Because replay is DB-backed, a fan who drops offline catches up in order before new balls arrive.

## Predictions

Fans predict the next unstarted over. The target is locked once the first ball of that over is bowled; one prediction per fan per over per cycle. After six legal balls the over is scored: exact bucket = 10 pts, next higher bucket = 3 pts, otherwise 0.

## AI guardrails

- Ball commentary is generated from the stored delivery row only and is produced asynchronously so it never blocks the live feed.
- "Ask the match" answers supported stat questions (score, overs, run rate, wickets, top scorer, best bowler, next over, recent balls) directly from SQL aggregates. Unknown questions get a refusal unless an LLM provider is configured; when configured, the model receives only the stored stats JSON and is instructed never to invent numbers.
- Chat moderation combines local abuse rules with an optional LLM classifier. Blocked messages return HTTP 422; chat is rate-limited to 5 messages / 10 s / user / match.

## Optional scale / bonus features

- **Redis pub/sub WS fan-out (G1):** set `REDIS_URL` and run multiple app instances to fan ball/chat/leaderboard/AI/summary events across them; `GET /api/realtime` reports `mode: "redis"`. Without it the hub runs single-process. For a correct multi-instance demo, run one simulator leader and share the DB (SQLite is per-instance; Redis only fans out events).
- **AI innings summary (G2):** when an innings ends, a grounded 3-highlight summary is generated, stored and pushed over WS.
- **Push notifications:** set `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`, click “Alerts” in the UI, and wicket alerts are sent via web push.
- **Voice ask:** browsers with Web Speech API show a “Mic” button that fills and submits Ask the match.
- **Bedrock:** set `AI_PROVIDER=bedrock` plus `BEDROCK_MODEL` and AWS credentials to use Amazon Bedrock for commentary/Q&A/moderation.

## Tests

```bash
npm test
```

`tests/contract.test.js` boots the server on an ephemeral port with a temp DB and verifies health, auth/roles, sequenced REST replay, WS replay ordering, prediction locking/scoring, chat rate limit + moderation, grounded ask, and admin-only simulate.

## PWA / offline

`public/manifest.json` + `public/sw.js` cache the app shell and API reads. The last scoreboard and player scorecard are also kept in `localStorage`, so both can render from cache when the network drops; the scorecard card marks itself as `offline cache`.
