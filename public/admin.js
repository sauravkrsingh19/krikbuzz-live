const state = {
  token: localStorage.getItem('kb_token') || null,
  user: JSON.parse(localStorage.getItem('kb_user') || 'null')
};

const $ = (id) => document.getElementById(id);
const els = {
  authArea: $('authArea'),
  loginCard: $('loginCard'),
  deniedCard: $('deniedCard'),
  adminPanel: $('adminPanel'),
  loginForm: $('loginForm'),
  email: $('email'),
  password: $('password'),
  loginMsg: $('loginMsg'),
  refreshBtn: $('refreshBtn'),
  lastUpdated: $('lastUpdated'),
  statsGrid: $('statsGrid'),
  matchCount: $('matchCount'),
  matchesGrid: $('matchesGrid'),
  matchesEmpty: $('matchesEmpty'),
  userCount: $('userCount'),
  usersTable: $('usersTable'),
  usersEmpty: $('usersEmpty')
};

async function api(path, { method = 'GET', body, token = state.token } = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || 'KB';
}

function fmtDate(value) {
  if (!value) return '—';
  try { return new Date(value).toLocaleDateString(); } catch { return String(value); }
}

function renderAuthArea() {
  if (state.user) {
    els.authArea.innerHTML = `<span class="user-chip">${escapeHtml(state.user.name)} · ${escapeHtml(state.user.role)}</span><button class="ghost" id="logoutBtn" type="button">Log out</button>`;
    $('logoutBtn').addEventListener('click', () => {
      state.token = null;
      state.user = null;
      localStorage.removeItem('kb_token');
      localStorage.removeItem('kb_user');
      location.reload();
    });
  } else {
    els.authArea.innerHTML = '';
  }
}

function showPanel() {
  els.loginCard.hidden = true;
  els.deniedCard.hidden = true;
  els.adminPanel.hidden = false;
}

function showLogin() {
  els.loginCard.hidden = false;
  els.deniedCard.hidden = true;
  els.adminPanel.hidden = true;
}

function showDenied() {
  els.loginCard.hidden = true;
  els.deniedCard.hidden = false;
  els.adminPanel.hidden = true;
}

function statCard(label, value, accent = '') {
  return `<div class="stat-card ${accent}"><span class="stat-num">${value}</span><span class="stat-label">${label}</span></div>`;
}

function renderStats(totals) {
  els.statsGrid.innerHTML = [
    statCard('Matches', totals.matches, 'blue'),
    statCard('Balls', totals.balls, 'green'),
    statCard('Predictions', totals.predictions, 'gold'),
    statCard('Chat msgs', totals.chat, 'pink'),
    statCard('Users', totals.users, 'purple')
  ].join('');
}

function renderMatches(matches) {
  els.matchCount.textContent = `${matches.length} active`;
  els.matchesEmpty.hidden = matches.length > 0;
  els.matchesGrid.innerHTML = '';
  for (const m of matches) {
    const card = document.createElement('article');
    card.className = 'match-card';
    card.innerHTML = `
      <div class="match-card-head">
        <div>
          <div class="match-name">${escapeHtml(m.name)}</div>
          <div class="match-id muted">${escapeHtml(m.id)}</div>
        </div>
        <span class="match-status ${m.status === 'live' ? 'live' : ''}">${escapeHtml(m.status || 'live')}</span>
      </div>
      <div class="match-teams">${escapeHtml(m.team1 || 'Team 1')} <span>vs</span> ${escapeHtml(m.team2 || 'Team 2')}</div>
      <div class="match-meta">
        <span><strong>${m.balls ?? 0}</strong> balls</span>
        <span><strong>${m.predictions ?? 0}</strong> predictions</span>
        <span><strong>${m.chat_messages ?? 0}</strong> chat</span>
        <span><strong>${m.latest_seq ?? 0}</strong> seq</span>
      </div>
      <button class="simulate-btn" type="button" data-id="${escapeHtml(m.id)}">Simulate ball</button>`;
    els.matchesGrid.appendChild(card);
  }
  els.matchesGrid.querySelectorAll('.simulate-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Bowling…';
      try {
        await api(`/api/matches/${btn.dataset.id}/simulate`, { method: 'POST', body: {} });
        loadOverview().catch(() => {});
      } catch (err) {
        btn.textContent = err.message;
        btn.disabled = false;
      }
    });
  });
}

function renderUsers(usersList) {
  els.userCount.textContent = `${usersList.length} total`;
  els.usersEmpty.hidden = usersList.length > 0;
  const tbody = els.usersTable.querySelector('tbody');
  tbody.innerHTML = '';
  for (const u of usersList) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><div class="user-cell"><span class="user-avatar">${escapeHtml(initials(u.name))}</span><strong>${escapeHtml(u.name)}</strong></div></td>
      <td>${escapeHtml(u.email)}</td>
      <td><span class="role-badge ${u.role === 'admin' ? 'admin' : 'fan'}">${escapeHtml(u.role)}</span></td>
      <td>${escapeHtml(fmtDate(u.created_at))}</td>`;
    tbody.appendChild(tr);
  }
}

async function loadOverview() {
  const [overview, users] = await Promise.all([
    api('/api/admin/overview'),
    api('/api/admin/users')
  ]);
  const matches = overview.matches || [];
  const usersList = users.users || [];
  const totals = {
    matches: matches.length,
    balls: matches.reduce((s, m) => s + (m.balls || 0), 0),
    predictions: matches.reduce((s, m) => s + (m.predictions || 0), 0),
    chat: matches.reduce((s, m) => s + (m.chat_messages || 0), 0),
    users: usersList.length
  };
  renderStats(totals);
  renderMatches(matches);
  renderUsers(usersList);
  els.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
}

els.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.loginMsg.textContent = '';
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      token: null,
      body: { email: els.email.value.trim(), password: els.password.value }
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('kb_token', state.token);
    localStorage.setItem('kb_user', JSON.stringify(state.user));
    renderAuthArea();
    if (state.user.role === 'admin') {
      showPanel();
      loadOverview().catch((err) => { els.statsGrid.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`; });
    } else {
      showDenied();
    }
  } catch (err) {
    els.loginMsg.textContent = err.message;
  }
});

els.refreshBtn.addEventListener('click', () => loadOverview().catch(() => {}));

renderAuthArea();
if (state.user?.role === 'admin') {
  showPanel();
  loadOverview().catch(() => showLogin());
  setInterval(() => { if (!els.adminPanel.hidden) loadOverview().catch(() => {}); }, 8000);
} else if (state.user) {
  showDenied();
} else {
  showLogin();
}
