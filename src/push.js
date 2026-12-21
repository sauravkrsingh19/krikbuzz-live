import { createRequire } from 'node:module';
import { deletePushSubscription, pushSubscriptionsForMatch } from './db.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

let configured = false;
let publicKey = null;

export function initPush() {
  const priv = process.env.VAPID_PRIVATE_KEY;
  publicKey = process.env.VAPID_PUBLIC_KEY || null;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live';
  if (publicKey && priv) {
    webpush.setVapidDetails(subject, publicKey, priv);
    configured = true;
  }
  return { enabled: configured, publicKey };
}

export async function sendWicketAlert(db, matchId, ball) {
  if (!configured) return { sent: 0 };
  const subs = pushSubscriptionsForMatch(db, matchId);
  if (!subs.length) return { sent: 0 };
  const payload = JSON.stringify({
    title: 'Wicket!',
    body: `${ball.battingTeam}: ${ball.batsman} dismissed by ${ball.bowler} (${ball.battingTeam} ${ball.runs} run${ball.runs === 1 ? '' : 's'} this ball)`,
    matchId,
    seq: ball.seq,
    url: '/'
  });
  let sent = 0;
  await Promise.allSettled(subs.map(async (sub) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: JSON.parse(sub.keys) }, payload);
      sent += 1;
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        deletePushSubscription(db, sub.endpoint);
      }
    }
  }));
  return { sent };
}
