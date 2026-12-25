import { WebSocketServer } from 'ws';
import Redis from 'ioredis';
import { ballsSince, latestBallSeq } from './db.js';
import { serializeBall } from './match.js';

const CHANNEL = 'krikbuzz:events';

export function attachRealtime(server, db, { redisUrl = process.env.REDIS_URL || '' } = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map();
  const useRedis = Boolean(redisUrl);
  let publisher = null;
  let subscriber = null;

  function roomFor(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function send(ws, payload) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
  }

  function localBroadcast(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room) return;
    const text = JSON.stringify(payload);
    for (const client of room) {
      if (client.ws.readyState === client.ws.OPEN) client.ws.send(text);
    }
  }

  function localBall(matchId, ball) {
    const room = rooms.get(matchId);
    if (!room) return;
    const text = JSON.stringify({ type: 'ball', ...ball });
    for (const client of room) {
      if (ball.seq > client.lastSentSeq && client.ws.readyState === client.ws.OPEN) {
        client.ws.send(text);
        client.lastSentSeq = ball.seq;
      }
    }
  }

  function localChat(matchId, message) {
    const room = rooms.get(matchId);
    if (!room) return;
    for (const client of room) {
      if ((message.id || 0) > (client.lastChatId || 0) && client.ws.readyState === client.ws.OPEN) {
        client.ws.send(JSON.stringify({ type: 'chat', message }));
        client.lastChatId = message.id || client.lastChatId;
      }
    }
  }

  function localHandle(event) {
    if (!event || !event.matchId) return;
    switch (event.event) {
      case 'ball': localBall(event.matchId, event.ball); break;
      case 'chat': localChat(event.matchId, event.message); break;
      case 'leaderboard': localBroadcast(event.matchId, { type: 'leaderboard', matchId: event.matchId, leaderboard: event.leaderboard }); break;
      case 'ai_commentary': localBroadcast(event.matchId, { type: 'ai_commentary', matchId: event.matchId, seq: event.seq, text: event.text }); break;
      case 'over_scored': localBroadcast(event.matchId, { type: 'over_scored', ...event.data }); break;
      case 'innings_summary': localBroadcast(event.matchId, { type: 'innings_summary', ...event.data }); break;
      default: localBroadcast(event.matchId, event.payload || event);
    }
  }

  function emit(event) {
    if (useRedis && publisher) {
      publisher.publish(CHANNEL, JSON.stringify(event)).catch(() => localHandle(event));
      return;
    }
    localHandle(event);
  }

  if (useRedis) {
    publisher = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
    subscriber = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
    subscriber.subscribe(CHANNEL).catch(() => {});
    subscriber.on('message', (channel, message) => {
      if (channel !== CHANNEL) return;
      try { localHandle(JSON.parse(message)); } catch {}
    });
    publisher.on('error', () => {});
    subscriber.on('error', () => {});
  }

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const requestedSince = Number.parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const latest = latestBallSeq(db, matchId);
    const resync = requestedSince > latest;
    const since = resync ? latest : requestedSince;
    const client = { ws, matchId, lastSentSeq: since, lastChatId: 0 };

    const backlog = ballsSince(db, matchId, since);
    for (const row of backlog) {
      const ball = serializeBall(row);
      send(ws, { type: 'ball', ...ball });
      client.lastSentSeq = ball.seq;
    }

    roomFor(matchId).add(client);
    if (resync) send(ws, { type: 'resync', matchId, latestSeq: latest });
    send(ws, { type: 'connected', matchId, lastSeq: client.lastSentSeq });

    ws.on('close', () => roomFor(matchId).delete(client));
    ws.on('error', () => roomFor(matchId).delete(client));
  });

  return {
    wss,
    mode: useRedis ? 'redis' : 'local',
    broadcast(matchId, payload) {
      emit({ matchId, event: 'message', payload });
    },
    broadcastBall(matchId, row) {
      emit({ matchId, event: 'ball', ball: serializeBall(row) });
    },
    broadcastChat(matchId, message) {
      emit({ matchId, event: 'chat', message });
    },
    broadcastLeaderboard(matchId, leaderboard) {
      emit({ matchId, event: 'leaderboard', leaderboard });
    },
    broadcastAiCommentary(matchId, seq, text) {
      emit({ matchId, event: 'ai_commentary', seq, text });
    },
    broadcastOverScored(matchId, data) {
      emit({ matchId, event: 'over_scored', data });
    },
    broadcastInningsSummary(matchId, data) {
      emit({ matchId, event: 'innings_summary', data });
    },
    close() {
      for (const room of rooms.values()) {
        for (const client of room) client.ws.close();
      }
      rooms.clear();
      wss.close();
      if (publisher) publisher.disconnect();
      if (subscriber) subscriber.disconnect();
    }
  };
}
