const state = {
  matchId: 'demo',
  lastSeq: 0,
  token: localStorage.getItem('kb_token') || null,
  user: JSON.parse(localStorage.getItem('kb_user') || 'null'),
  nextOver: null,
  feedPaused: false,
  ws: null,
  wsRetry: 0,
  scoreTimer: null,
  scorecardTimer: null,
  authMode: 'login',
  lastFocus: null,
  leaderboard: [],
  matches: []
};

const $ = (id) => document.getElementById(id);
const els = {
  authArea: $('authArea'),
  connBadge: $('connBadge'),
  matchSelect: $('matchSelect'),
  matchChips: $('matchChips'),
  installBtn: $('installBtn'),
  pushBtn: $('pushBtn'),
  askMic: $('askMic'),
  scoreBody: $('scoreBody'),
  inningsList: $('inningsList'),
  scorecardBody: $('scorecardBody'),
  scorecardMeta: $('scorecardMeta'),
  feed: $('feed'),
  feedEmpty: $('feedEmpty'),
  feedToggle: $('feedToggle'),
  predictTarget: $('predictTarget'),
  predictButtons: $('predictButtons'),
  predictMsg: $('predictMsg'),
  leaderboard: $('leaderboard'),
  leaderboardEmpty: $('leaderboardEmpty'),
  chatLog: $('chatLog'),
  chatEmpty: $('chatEmpty'),
  chatForm: $('chatForm'),
  chatInput: $('chatInput'),
  chatMsg: $('chatMsg'),
  askForm: $('askForm'),
  askInput: $('askInput'),
  askAnswer: $('askAnswer'),
  modal: $('modal'),
  modalTitle: $('modalTitle'),
  authForm: $('authForm'),
  authName: $('authName'),
  authEmail: $('authEmail'),
  authPassword: $('authPassword'),
  authMsg: $('authMsg'),
  authToggle: $('authToggle')
};

const TEAM_FLAGS = {
  India: 'in',
  Australia: 'au',
  England: 'eng',
  'South Africa': 'za',
  Pakistan: 'pk',
  'New Zealand': 'nz',
  'West Indies': 'wi',
  'Sri Lanka': 'lk'
};

function flagHtml(team) {
  const code = TEAM_FLAGS[team];
  return code ? `<img class="flag" src="/flags/${code}.svg" alt="" aria-hidden="true">` : '';
}

function teamLabel(team) {
  return `${flagHtml(team)}<span>${escapeHtml(team)}</span>`;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(state.token ? { authorization: `Bearer ${state.token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function setBadge(text, cls) {
  els.connBadge.textContent = text;
  els.connBadge.className = `badge ${cls || ''}`;
}

function renderAuth() {
  if (state.user) {
    els.authArea.innerHTML = `<span class="user-chip">${escapeHtml(state.user.name)}</span><button class="ghost" id="logoutBtn" type="button">Log out</button>`;
    $('logoutBtn').addEventListener('click', () => {
      state.token = null;
      state.user = null;
      localStorage.removeItem('kb_token');
      localStorage.removeItem('kb_user');
      renderAuth();
    });
  } else {
    els.authArea.innerHTML = `<button class="ghost" id="loginBtn" type="button">Sign in</button>`;
    $('loginBtn').addEventListener('click', () => openAuth('login'));
  }
}

function openAuth(mode = 'login') {
  state.authMode = mode;
  state.lastFocus = document.activeElement;
  els.modal.hidden = false;
  els.modalTitle.textContent = mode === 'login' ? 'Sign in' : 'Create account';
  els.authToggle.textContent = mode === 'login' ? 'Need an account? Sign up' : 'Have an account? Sign in';
  const showName = mode === 'signup';
  els.authName.style.display = showName ? '' : 'none';
  const nameLabel = els.authName.previousElementSibling;
  if (nameLabel && nameLabel.tagName === 'LABEL') nameLabel.style.display = showName ? '' : 'none';
  els.authMsg.textContent = '';
  els.authEmail.focus();
}

function closeAuth() {
  els.modal.hidden = true;
  els.authForm.reset();
  const back = state.lastFocus;
  state.lastFocus = null;
  if (back && document.contains(back) && typeof back.focus === 'function') back.focus();
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function timeLabel(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderScore(scoreboard) {
  if (!scoreboard?.current) {
    delete els.scoreBody.dataset.rendered;
    els.scoreBody.innerHTML = '<p class="muted">Waiting for the first ball…</p>';
    els.inningsList.innerHTML = '';
    return;
  }
  const c = scoreboard.current;
  localStorage.setItem(`kb_score_${state.matchId}`, JSON.stringify(scoreboard));
  if (!els.scoreBody.dataset.rendered) {
    els.scoreBody.innerHTML = `
      <div class="score-hero">
        <div class="team-mark" aria-hidden="true"></div>
        <div class="score-info">
          <div class="score-team-row"><span class="score-team"></span><span class="innings-tag"></span></div>
          <div class="score-runs"></div>
          <div class="score-meta"><span class="overs"></span></div>
        </div>
        <div class="score-side">
          <div class="score-pill"><span class="pill-label">Run rate</span><span class="score-rr"></span></div>
          <div class="score-pill"><span class="pill-label">Bowling</span><span class="score-bowl"></span></div>
        </div>
      </div>`;
    els.scoreBody.dataset.rendered = '1';
  }
  els.scoreBody.querySelector('.score-team').innerHTML = teamLabel(c.battingTeam);
  els.scoreBody.querySelector('.innings-tag').textContent = `Inn ${c.innings} · Cycle ${c.cycle}`;
  const runsEl = els.scoreBody.querySelector('.score-runs');
  const nextScore = `${c.runs}/${c.wickets}`;
  if (runsEl.textContent && runsEl.textContent !== nextScore) {
    runsEl.classList.remove('bump');
    void runsEl.offsetWidth;
    runsEl.classList.add('bump');
  }
  runsEl.textContent = nextScore;
  els.scoreBody.querySelector('.overs').textContent = `${c.oversText} ov`;
  els.scoreBody.querySelector('.score-rr').textContent = c.runRate;
  els.scoreBody.querySelector('.score-bowl').innerHTML = teamLabel(c.bowlingTeam);
  const inningsHtml = (scoreboard.innings || []).map((inn) => `
    <div class="inning-pill${inn.complete ? ' complete' : ''}">
      <strong>${flagHtml(inn.battingTeam)}${escapeHtml(inn.battingTeam)} ${inn.runs}/${inn.wickets}</strong>
      ${inn.oversText} ov · RR ${inn.runRate}${inn.complete ? ' · done' : ''}
    </div>`).join('');
  if (els.inningsList.dataset.html !== inningsHtml) {
    els.inningsList.dataset.html = inningsHtml;
    els.inningsList.innerHTML = inningsHtml;
  }
}

function renderOfflineScore() {
  const raw = localStorage.getItem(`kb_score_${state.matchId}`);
  if (!raw) return false;
  try {
    renderScore(JSON.parse(raw));
    return true;
  } catch {
    return false;
  }
}

async function refreshMatch() {
  try {
    const data = await api(`/api/matches/${state.matchId}`);
    state.nextOver = data.nextOver || null;
    renderScore(data.scoreboard);
    renderPredictTarget();
  } catch (err) {
    if (!renderOfflineScore()) {
      els.scoreBody.innerHTML = `<p class="muted">Could not load score (${escapeHtml(err.message)}).</p>`;
    }
  }
}

function scheduleScoreRefresh() {
  if (state.scoreTimer) return;
  state.scoreTimer = setTimeout(() => {
    state.scoreTimer = null;
    refreshMatch();
  }, 250);
}

function scheduleScorecardRefresh() {
  if (state.scorecardTimer) return;
  state.scorecardTimer = setTimeout(() => {
    state.scorecardTimer = null;
    loadScorecard();
  }, 250);
}

async function loadScorecard() {
  const key = `kb_scorecard_${state.matchId}`;
  try {
    const data = await api(`/api/matches/${state.matchId}/scorecard`);
    localStorage.setItem(key, JSON.stringify(data.scorecard || null));
    renderScorecard(data.scorecard, false);
  } catch {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(key) || 'null'); } catch {}
    renderScorecard(cached, true);
  }
}

function computeMom(sc) {
  const batsmen = (sc.batsmen || []).slice().sort((a, b) => (b.runs - a.runs) || (b.strikeRate - a.strikeRate));
  const bowlers = (sc.bowlers || []).slice().sort((a, b) => (b.wickets - a.wickets) || (a.economy - b.economy));
  const bat = batsmen[0] || null;
  const bowl = bowlers[0] || null;
  const batImpact = bat ? bat.runs + (bat.sixes || 0) * 2 : 0;
  const bowlImpact = bowl ? bowl.wickets * 22 + Math.max(0, 12 - bowl.economy) : 0;
  if (bowl && bowlImpact >= batImpact) {
    return { kind: 'bowler', name: bowl.name, line: `${bowl.wickets}/${bowl.runsConceded} (${bowl.economy} eco)` };
  }
  if (bat) return { kind: 'batsman', name: bat.name, line: `${bat.runs} (${bat.balls} balls) · SR ${bat.strikeRate}` };
  if (bowl) return { kind: 'bowler', name: bowl.name, line: `${bowl.wickets}/${bowl.runsConceded} (${bowl.economy} eco)` };
  return null;
}

function renderScorecard(sc, offline = false) {
  if (!els.scorecardBody || !els.scorecardMeta) return;
  if (!sc || (!(sc.batsmen || []).length && !(sc.bowlers || []).length)) {
    els.scorecardMeta.textContent = '';
    els.scorecardBody.innerHTML = `<p class="muted">${offline ? 'Offline — no cached scorecard yet.' : 'No player stats yet — wait for the first innings balls.'}</p>`;
    return;
  }
  els.scorecardMeta.textContent = `Innings ${sc.innings} · Cycle ${sc.cycle}${offline ? ' · offline cache' : ''}`;
  const mom = computeMom(sc);
  const momHtml = mom ? `<div class="mom-badge">Man of the match · ${escapeHtml(mom.name)} — ${escapeHtml(mom.line)}</div>` : '';
  const batRows = (sc.batsmen || []).map((b) => `<tr><td>${escapeHtml(b.name)}${b.notOut ? ' <span class="notout" title="Not out">*</span>' : ''}</td><td>${b.runs}</td><td>${b.balls}</td><td>${b.fours}</td><td>${b.sixes}</td><td>${b.strikeRate}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No batting data</td></tr>';
  const bowlRows = (sc.bowlers || []).map((b) => {
    const d = b.dismissals || {};
    const parts = [
      d.bowled && `${d.bowled}b`,
      d.caught && `${d.caught}c`,
      d.lbw && `${d.lbw}lbw`,
      d.runOut && `${d.runOut}ro`,
      d.stumped && `${d.stumped}st`,
      d.hitWicket && `${d.hitWicket}hw`
    ].filter(Boolean);
    return `<tr><td>${escapeHtml(b.name)}</td><td>${b.wickets}/${b.runsConceded}</td><td>${b.balls}</td><td>${b.economy}</td><td>${parts.length ? parts.join(' ') : '—'}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="muted">No bowling data</td></tr>';
  els.scorecardBody.innerHTML = `
    ${momHtml}
    <div class="scorecard-grid">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Batsman</th><th>Runs</th><th>Balls</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
          <tbody>${batRows}</tbody>
        </table>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Bowler</th><th>W/R</th><th>Bls</th><th>Eco</th><th>Dismissals</th></tr></thead>
          <tbody>${bowlRows}</tbody>
        </table>
      </div>
    </div>`;
}

function feedItem(ball) {
  const li = document.createElement('li');
  const kind = ball.wicket ? 'wicket' : ball.runs === 6 ? 'six' : ball.runs === 4 ? 'four' : ball.runs === 0 ? 'dot' : '';
  li.className = `feed-item${kind ? ` ${kind}` : ''}`;
  li.dataset.seq = ball.seq;
  const label = ball.wicket ? 'W' : ball.runs === 0 ? '•' : String(ball.runs);
  li.innerHTML = `
    <div class="feed-top"><span>Over ${ball.over} · Ball ${ball.ball}</span><span>${escapeHtml(ball.batsman)} vs ${escapeHtml(ball.bowler)}</span></div>
    <div class="feed-main"><span class="feed-runs">${label}</span><div class="feed-text">${escapeHtml(ball.aiCommentary || ball.commentary || `${ball.runs} run(s)${ball.wicket ? ', wicket' : ''}`)}</div></div>
    <div class="ai"></div>`;
  return li;
}

function addFeedItem(ball) {
  if (state.feedPaused) return;
  els.feedEmpty.style.display = 'none';
  const li = feedItem(ball);
  li.classList.add('fresh');
  els.feed.prepend(li);
  while (els.feed.children.length > 80) els.feed.lastElementChild.remove();
}

async function loadRecentBalls() {
  try {
    const data = await api(`/api/matches/${state.matchId}/balls?tail=80`);
    state.lastSeq = Math.max(state.lastSeq, data.latestSeq || 0);
    localStorage.setItem(`kb_lastSeq_${state.matchId}`, String(state.lastSeq));
    const recent = (data.balls || []).slice(-80).reverse();
    els.feed.innerHTML = '';
    for (const ball of recent) els.feed.appendChild(feedItem(ball));
    els.feedEmpty.style.display = recent.length ? 'none' : '';
  } catch (err) {
    els.feedEmpty.textContent = `Could not load feed (${err.message}).`;
  }
}

function applyAiCommentary(seq, text) {
  const li = els.feed.querySelector(`li[data-seq="${seq}"]`);
  if (!li) return;
  const ai = li.querySelector('.ai');
  if (ai && text) ai.textContent = `AI: ${text}`;
}

function renderPredictTarget() {
  const t = state.nextOver;
  if (!t) {
    els.predictTarget.textContent = 'Loading next over…';
    els.predictButtons.innerHTML = '';
    return;
  }
  els.predictTarget.textContent = `Predict innings ${t.innings}, over ${t.over} (cycle ${t.cycle})`;
  els.predictButtons.innerHTML = '';
  for (const bucket of ['0-5', '6-10', '11+']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bucket';
    btn.innerHTML = `<span class="bucket-label">${bucket}</span><span class="bucket-sub">runs next over</span>`;
    btn.addEventListener('click', () => submitPrediction(bucket, btn));
    els.predictButtons.appendChild(btn);
  }
}

async function submitPrediction(bucket, btn) {
  if (!state.user) {
    openAuth('signup');
    return;
  }
  if (!state.nextOver) return;
  els.predictMsg.textContent = 'Locking prediction…';
  for (const b of els.predictButtons.children) b.disabled = true;
  try {
    await api(`/api/matches/${state.matchId}/predictions`, {
      method: 'POST',
      body: { innings: state.nextOver.innings, over: state.nextOver.over, bucket }
    });
    btn.classList.add('active');
    els.predictMsg.textContent = 'Locked in. Good luck!';
    loadLeaderboard();
  } catch (err) {
    els.predictMsg.textContent = err.status === 409 ? 'That over is locked or already predicted.' : err.message;
  } finally {
    for (const b of els.predictButtons.children) b.disabled = false;
  }
}

function renderLeaderboard(rows) {
  state.leaderboard = rows || [];
  els.leaderboard.innerHTML = '';
  els.leaderboardEmpty.style.display = state.leaderboard.length ? 'none' : '';
  state.leaderboard.slice(0, 20).forEach((row, index) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="rank-no">${index + 1}</span><span>${escapeHtml(row.name)}</span><span class="pts">${row.points} pts · ${row.correct}✓ ${row.close}≈</span>`;
    els.leaderboard.appendChild(li);
  });
}

async function loadLeaderboard() {
  try {
    const data = await api(`/api/matches/${state.matchId}/leaderboard`);
    renderLeaderboard(data.leaderboard || []);
  } catch {
    // leaderboard is non-critical
  }
}

function renderChat(messages) {
  els.chatLog.innerHTML = '';
  els.chatEmpty.style.display = messages.length ? 'none' : '';
  for (const msg of messages.slice(-60)) els.chatLog.appendChild(chatNode(msg));
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

function chatNode(msg) {
  const div = document.createElement('div');
  div.className = `chat-msg${msg.userId === state.user?.id ? ' mine' : ''}`;
  div.innerHTML = `<div class="chat-head"><strong>${escapeHtml(msg.name)}</strong><time>${escapeHtml(timeLabel(msg.createdAt))}</time></div><span class="chat-text">${escapeHtml(msg.text)}</span>`;
  return div;
}

function appendChat(msg) {
  els.chatEmpty.style.display = 'none';
  const node = chatNode(msg);
  node.classList.add('fresh');
  els.chatLog.appendChild(node);
  while (els.chatLog.children.length > 80) els.chatLog.firstElementChild.remove();
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

async function loadChat() {
  try {
    const data = await api(`/api/matches/${state.matchId}/chat`);
    renderChat(data.messages || []);
  } catch {
    // non-critical
  }
}

function connectWS() {
  if (state.ws) {
    try { state.ws.close(); } catch {}
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=${encodeURIComponent(state.matchId)}&since=${state.lastSeq}`);
  state.ws = ws;
  setBadge('connecting', '');

  ws.onopen = () => {
    if (state.ws !== ws) return;
    state.wsRetry = 0;
    setBadge('live', 'live');
  };
  ws.onmessage = (event) => {
    if (state.ws !== ws) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'ball') {
      if (msg.seq > state.lastSeq) {
        state.lastSeq = msg.seq;
        localStorage.setItem(`kb_lastSeq_${state.matchId}`, String(state.lastSeq));
      }
      addFeedItem(msg);
      scheduleScoreRefresh();
      scheduleScorecardRefresh();
    } else if (msg.type === 'resync') {
      state.lastSeq = msg.latestSeq || 0;
      localStorage.setItem(`kb_lastSeq_${state.matchId}`, String(state.lastSeq));
      refreshMatch();
      loadLeaderboard();
      loadChat();
      loadRecentBalls();
      loadScorecard();
    } else if (msg.type === 'chat') {
      appendChat(msg.message);
    } else if (msg.type === 'leaderboard') {
      renderLeaderboard(msg.leaderboard || []);
    } else if (msg.type === 'ai_commentary') {
      applyAiCommentary(msg.seq, msg.text);
    } else if (msg.type === 'over_scored') {
      refreshMatch();
      loadLeaderboard();
      loadScorecard();
    } else if (msg.type === 'innings_summary') {
      addSummaryItem(msg);
      refreshMatch();
      loadScorecard();
    }
  };
  ws.onclose = () => {
    if (state.ws !== ws) return;
    setBadge('reconnecting', 'reconnecting');
    state.wsRetry += 1;
    const delay = Math.min(5000, 500 * Math.pow(2, Math.min(state.wsRetry, 10)));
    setTimeout(connectWS, delay);
  };
  ws.onerror = () => {
    if (state.ws !== ws) return;
    try { ws.close(); } catch {}
  };
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (!state.ws || state.ws.readyState > WebSocket.OPEN) connectWS();
});

function renderMatchChips(matches) {
  if (!els.matchChips) return;
  els.matchChips.innerHTML = (matches || []).map((m) => `
    <button type="button" class="match-chip${m.id === state.matchId ? ' active' : ''}" data-match="${escapeHtml(m.id)}">
      ${flagHtml(m.team1)}${flagHtml(m.team2)}<span>${escapeHtml(m.team1)} v ${escapeHtml(m.team2)}</span>
    </button>`).join('');
  els.matchChips.querySelectorAll('.match-chip').forEach((btn) => {
    btn.addEventListener('click', () => selectMatch(btn.dataset.match));
  });
}

async function selectMatch(matchId) {
  if (!matchId || matchId === state.matchId) return;
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  state.matchId = matchId;
  state.lastSeq = Number(localStorage.getItem(`kb_lastSeq_${state.matchId}`) || 0);
  renderMatchChips(state.matches);
  els.feed.innerHTML = '';
  els.feedEmpty.style.display = '';
  els.feedEmpty.textContent = 'Loading deliveries…';
  setBadge('connecting', '');
  try {
    await Promise.all([refreshMatch(), loadLeaderboard(), loadChat(), loadRecentBalls(), loadScorecard()]);
  } finally {
    connectWS();
  }
}

async function loadMatches() {
  try {
    const data = await api('/api/matches');
    const matches = data.matches || [];
    if (!matches.length) throw new Error('no matches available');
    els.matchSelect.innerHTML = '';
    for (const match of matches) {
      const opt = document.createElement('option');
      opt.value = match.id;
      opt.textContent = match.name;
      els.matchSelect.appendChild(opt);
    }
    const preferred = matches.find((m) => m.id === 'demo') || matches[0];
    els.matchSelect.value = preferred.id;
    els.matchSelect.onchange = () => selectMatch(els.matchSelect.value);
    state.matchId = preferred.id;
    state.lastSeq = Number(localStorage.getItem(`kb_lastSeq_${state.matchId}`) || 0);
    state.matches = matches;
    renderMatchChips(matches);
    await Promise.all([refreshMatch(), loadLeaderboard(), loadChat(), loadRecentBalls(), loadScorecard()]);
    connectWS();
  } catch (err) {
    els.scoreBody.innerHTML = `<p class="muted">Could not load matches: ${escapeHtml(err.message)}</p>`;
    setBadge('offline', 'offline');
  }
}

els.authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.authMsg.textContent = '';
  const payload = {
    email: els.authEmail.value.trim(),
    password: els.authPassword.value
  };
  if (state.authMode === 'signup') payload.name = els.authName.value.trim();
  try {
    const data = await api(`/api/auth/${state.authMode}`, { method: 'POST', body: payload });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('kb_token', state.token);
    localStorage.setItem('kb_user', JSON.stringify(state.user));
    closeAuth();
    renderAuth();
    els.chatMsg.textContent = 'Signed in. You can now chat and predict.';
  } catch (err) {
    els.authMsg.textContent = err.message;
  }
});

els.authToggle.addEventListener('click', () => {
  openAuth(state.authMode === 'login' ? 'signup' : 'login');
});

els.modal.addEventListener('click', (event) => {
  if (event.target === els.modal) closeAuth();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !els.modal.hidden) closeAuth();
});

els.feedToggle.addEventListener('click', () => {
  state.feedPaused = !state.feedPaused;
  els.feedToggle.textContent = state.feedPaused ? 'Resume' : 'Pause';
  if (!state.feedPaused) loadRecentBalls();
});

els.chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;
  if (!state.user) {
    openAuth('signup');
    return;
  }
  els.chatMsg.textContent = '';
  try {
    await api(`/api/matches/${state.matchId}/chat`, { method: 'POST', body: { text } });
    els.chatInput.value = '';
  } catch (err) {
    els.chatMsg.textContent = err.status === 429 ? 'Slow down — max 5 messages per 10 seconds.' : err.message;
  }
});

els.askForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const question = els.askInput.value.trim();
  if (!question) return;
  els.askAnswer.textContent = 'Thinking…';
  try {
    const data = await api(`/api/matches/${state.matchId}/ask`, { method: 'POST', body: { question } });
    els.askAnswer.textContent = data.answer || 'No answer.';
  } catch (err) {
    els.askAnswer.textContent = err.message;
  }
});

function addSummaryItem(data) {
  els.feedEmpty.style.display = 'none';
  const li = document.createElement('li');
  li.className = 'feed-item six fresh';
  li.innerHTML = `
    <div class="feed-top"><span>Innings ${data.innings} summary</span><span>${escapeHtml(data.score || '')}</span></div>
    <div class="feed-text">${escapeHtml(data.summary || '')}</div>
    <div class="ai">${(data.highlights || []).map((h) => escapeHtml(h)).join(' • ')}</div>`;
  els.feed.prepend(li);
  while (els.feed.children.length > 80) els.feed.lastElementChild.remove();
}

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function setupPush() {
  try {
    const cfg = await api('/api/push/config');
    if (!cfg.enabled || !cfg.publicKey) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
    els.pushBtn.hidden = false;
    els.pushBtn.addEventListener('click', async () => {
      try {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          els.pushBtn.textContent = 'Blocked';
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey)
        });
        await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), matchId: state.matchId } });
        els.pushBtn.textContent = 'Alerts on';
      } catch {
        els.pushBtn.textContent = 'Alerts failed';
      }
    });
  } catch {
    // push is optional
  }
}

function setupVoiceAsk() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  els.askMic.hidden = false;
  let active = null;
  els.askMic.addEventListener('click', () => {
    if (active) {
      try { active.stop(); } catch {}
      active = null;
      els.askMic.textContent = 'Mic';
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    active = rec;
    els.askMic.textContent = 'Listening…';
    rec.onresult = (event) => {
      const text = event.results?.[0]?.[0]?.transcript || '';
      if (text) {
        els.askInput.value = text;
        if (els.askForm.requestSubmit) els.askForm.requestSubmit();
      }
    };
    rec.onerror = () => { els.askMic.textContent = 'Mic error'; };
    rec.onend = () => {
      active = null;
      els.askMic.textContent = 'Mic';
    };
    rec.start();
  });
}

let deferredInstallPrompt = null;
function setupInstall() {
  if (!els.installBtn) return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    els.installBtn.hidden = false;
  });
  els.installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });
}

renderAuth();
setupInstall();
setupPush();
setupVoiceAsk();
loadMatches();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
