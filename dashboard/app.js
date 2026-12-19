const loginPanel = document.querySelector('#login-panel');
const dashboardPanel = document.querySelector('#dashboard-panel');
const notice = document.querySelector('#notice');
const logoutButton = document.querySelector('#logout-button');
let previousGuardState = null;
let refreshTimer;

function showNotice(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle('notice-error', isError);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !url.endsWith('/login')) {
      showLogin();
    }
    throw new Error(result.error || 'The request could not be completed.');
  }
  return result;
}

function showLogin() {
  clearInterval(refreshTimer);
  loginPanel.classList.remove('hidden');
  dashboardPanel.classList.add('hidden');
  logoutButton.classList.add('hidden');
}

function showDashboard() {
  loginPanel.classList.add('hidden');
  dashboardPanel.classList.remove('hidden');
  logoutButton.classList.remove('hidden');
  refreshStatus();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshStatus, 5000);
}

async function refreshStatus() {
  try {
    const status = await api('/api/dashboard/status');
    const chat = await api('/api/dashboard/chat');
    document.querySelector('#bot-name').textContent = status.username;
    document.querySelector('#server-address').textContent = status.server;
    document.querySelector('#health-value').textContent = status.health === null ? 'Offline' : `${status.health} / 20`;
    document.querySelector('#player-count').textContent = status.players;
    document.querySelector('#busy-state').textContent = status.busy ? 'Busy' : 'Idle';
    const connection = document.querySelector('#connection-status');
    connection.textContent = status.connected ? 'Connected' : 'Disconnected';
    connection.classList.toggle('status-online', status.connected);
    connection.classList.toggle('status-offline', !status.connected);
    document.querySelector('#kitbot-toggle').checked = status.enabled;
    document.querySelector('#silent-toggle').checked = status.silent;
    const guardToggle = document.querySelector('#guard-toggle');
    guardToggle.checked = status.guarding;
    if (previousGuardState !== status.guarding) {
      document.querySelector('#guard-size').value = status.guardSize;
      previousGuardState = status.guarding;
    }
    document.querySelector('#last-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
    renderChatLog(chat.messages);
  } catch (error) {
    if (dashboardPanel.classList.contains('hidden')) return;
    showNotice(error.message, true);
  }
}

document.querySelector('#kitbot-toggle').addEventListener('change', async (event) => {
  const enabled = event.target.checked;
  event.target.disabled = true;
  try {
    await api('/api/dashboard/actions/kitbot', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    showNotice(enabled ? 'Kitbot reconnecting…' : 'Kitbot disconnecting…');
    refreshStatus();
  } catch (error) {
    event.target.checked = !enabled;
    showNotice(error.message, true);
  } finally {
    event.target.disabled = false;
  }
});

function renderChatLog(messages) {
  const log = document.querySelector('#chat-log');
  const shouldScroll = log.scrollTop + log.clientHeight >= log.scrollHeight - 24;
  const entries = messages.map((entry) => {
    const item = document.createElement('li');
    const meta = document.createElement('span');
    const text = document.createElement('span');
    meta.className = 'chat-meta';
    meta.textContent = `${new Date(entry.timestamp).toLocaleTimeString()} · ${entry.sender}${entry.direction === 'outgoing' ? ' · bot' : ''}`;
    text.className = 'chat-text';
    text.textContent = entry.message;
    item.append(meta, text);
    return item;
  });
  log.replaceChildren(...entries);
  if (shouldScroll) {
    log.scrollTop = log.scrollHeight;
  }
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/dashboard/login', {
      method: 'POST',
      body: JSON.stringify({ password: document.querySelector('#password').value }),
    });
    document.querySelector('#password').value = '';
    showNotice('');
    showDashboard();
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#say-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/dashboard/actions/say', {
      method: 'POST',
      body: JSON.stringify({ message: document.querySelector('#message').value }),
    });
    document.querySelector('#message').value = '';
    showNotice('Message sent.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#silent-toggle').addEventListener('change', async (event) => {
  try {
    await api('/api/dashboard/actions/silent', {
      method: 'POST',
      body: JSON.stringify({ enabled: event.target.checked }),
    });
    showNotice(`Silent mode ${event.target.checked ? 'enabled' : 'disabled'}.`);
    refreshStatus();
  } catch (error) {
    event.target.checked = !event.target.checked;
    showNotice(error.message, true);
  }
});

document.querySelector('#guard-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const enabled = document.querySelector('#guard-toggle').checked;
  const size = Number(document.querySelector('#guard-size').value);
  try {
    await api('/api/dashboard/actions/guard', {
      method: 'POST',
      body: JSON.stringify({ enabled, size }),
    });
    showNotice(`Guard mode ${enabled ? 'enabled' : 'disabled'}.`);
    refreshStatus();
  } catch (error) {
    showNotice(error.message, true);
  }
});

logoutButton.addEventListener('click', async () => {
  try {
    await api('/api/dashboard/logout', { method: 'POST', body: '{}' });
    showNotice('Logged out.');
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    showLogin();
  }
});

document.querySelectorAll('.movement-button').forEach((button) => {
  button.addEventListener('click', async () => {
    try {
      await api('/api/dashboard/actions/move', {
        method: 'POST',
        body: JSON.stringify({ direction: button.dataset.direction }),
      });
      showNotice(`Moving ${button.dataset.direction} for up to one second.`);
    } catch (error) {
      showNotice(error.message, true);
    }
  });
});

document.querySelector('#stop-movement').addEventListener('click', async () => {
  try {
    await api('/api/dashboard/actions/stop', { method: 'POST', body: '{}' });
    showNotice('Movement stopped.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

document.querySelector('#interact-button').addEventListener('click', async () => {
  try {
    await api('/api/dashboard/actions/interact', { method: 'POST', body: '{}' });
    showNotice('Interacted with the block in view.');
  } catch (error) {
    showNotice(error.message, true);
  }
});

api('/api/dashboard/status')
  .then(() => showDashboard())
  .catch(() => showLogin());
