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
  totals: $('totals'),
  matchesTable: $('matchesTable'),
  usersTable: $('usersTable'),
  refreshBtn: $('refreshBtn')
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
  els.totals.innerHTML = `
    <div class="inning-pill"><strong>${totals.matches}</strong>matches</div>
    <div class="inning-pill"><strong>${totals.balls}</strong>balls</div>
    <div class="inning-pill"><strong>${totals.predictions}</strong>predictions</div>
    <div class="inning-pill"><strong>${totals.chat}</strong>chat msgs</div>
    <div class="inning-pill"><strong>${totals.users}</strong>users</div>`;

  const tbody = els.matchesTable.querySelector('tbody');
  tbody.innerHTML = '';
  for (const m of matches) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(m.name)}</strong><br><span class="muted">${escapeHtml(m.id)}</span></td>
      <td>${escapeHtml(m.team1 || '')} vs ${escapeHtml(m.team2 || '')}</td>
      <td>${m.balls ?? 0}</td>
      <td>${m.predictions ?? 0}</td>
      <td>${m.chat_messages ?? 0}</td>
      <td>${m.latest_seq ?? 0}</td>
      <td><button class="simulate-btn" type="button" data-id="${escapeHtml(m.id)}">Simulate ball</button></td>`;
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('.simulate-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Bowling…';
      try {
        await api(`/api/matches/${btn.dataset.id}/simulate`, { method: 'POST', body: {} });
        btn.textContent = 'Done';
        loadOverview().catch(() => {});
      } catch (err) {
        btn.textContent = err.message;
        btn.disabled = false;
      }
    });
  });

  const utbody = els.usersTable.querySelector('tbody');
  utbody.innerHTML = '';
  for (const u of usersList) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(u.name)}</td>
      <td>${escapeHtml(u.email)}</td>
      <td>${escapeHtml(u.role)}</td>
      <td>${escapeHtml(u.created_at || '')}</td>`;
    utbody.appendChild(tr);
  }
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
      loadOverview().catch((err) => { els.totals.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`; });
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
} else if (state.user) {
  showDenied();
} else {
  showLogin();
}
