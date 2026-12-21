import { WebSocketServer } from 'ws';
import { ballsSince } from './db.js';
import { serializeBall } from './match.js';

export function attachRealtime(server, db) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map();

  function roomFor(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function send(ws, payload) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcast(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room) return;
    const text = JSON.stringify(payload);
    for (const client of room) {
      if (client.ws.readyState === client.ws.OPEN) client.ws.send(text);
    }
  }

  function broadcastBall(matchId, row) {
    const ball = serializeBall(row);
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

  function broadcastChat(matchId, message) {
    broadcast(matchId, { type: 'chat', message });
  }

  function broadcastLeaderboard(matchId, leaderboard) {
    broadcast(matchId, { type: 'leaderboard', matchId, leaderboard });
  }

  function broadcastAiCommentary(matchId, seq, text) {
    broadcast(matchId, { type: 'ai_commentary', matchId, seq, text });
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
    const since = Number.parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const client = { ws, matchId, lastSentSeq: since };

    const backlog = ballsSince(db, matchId, since);
    for (const row of backlog) {
      const ball = serializeBall(row);
      send(ws, { type: 'ball', ...ball });
      client.lastSentSeq = ball.seq;
    }

    roomFor(matchId).add(client);
    send(ws, { type: 'connected', matchId, lastSeq: client.lastSentSeq });

    ws.on('close', () => roomFor(matchId).delete(client));
    ws.on('error', () => roomFor(matchId).delete(client));
  });

  return {
    wss,
    broadcast,
    broadcastBall,
    broadcastChat,
    broadcastLeaderboard,
    broadcastAiCommentary,
    close() {
      for (const room of rooms.values()) {
        for (const client of room) client.ws.close();
      }
      rooms.clear();
      wss.close();
    }
  };
}
