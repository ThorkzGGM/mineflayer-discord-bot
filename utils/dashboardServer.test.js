const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const createDashboardHandler = require('./dashboardServer.js');

async function createServer() {
  const calls = [];
  const handler = createDashboardHandler({
    password: 'a-test-dashboard-password',
    secureCookies: false,
    getStatus: () => ({ connected: true, username: 'TestBot' }),
    actions: {
      say: (message) => calls.push(['say', message]),
      setSilent: (enabled) => calls.push(['silent', enabled]),
      setGuard: (enabled, size) => calls.push(['guard', enabled, size]),
    },
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    baseUrl,
    calls,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

test('requires a password and protects dashboard status and actions', async (t) => {
  assert.throws(
    () => createDashboardHandler({ password: '', getStatus: () => ({}), actions: {} }),
    /DASHBOARD_PASSWORD/,
  );

  const server = await createServer();
  t.after(server.close);

  const pageResponse = await fetch(`${server.baseUrl}/dashboard`);
  assert.equal(pageResponse.status, 200);
  assert.match(pageResponse.headers.get('content-security-policy'), /frame-ancestors 'none'/);

  const unauthorized = await fetch(`${server.baseUrl}/api/dashboard/status`);
  assert.equal(unauthorized.status, 401);

  const wrongPassword = await fetch(`${server.baseUrl}/api/dashboard/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-password' }),
  });
  assert.equal(wrongPassword.status, 401);

  const login = await fetch(`${server.baseUrl}/api/dashboard/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'a-test-dashboard-password' }),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const statusResponse = await fetch(`${server.baseUrl}/api/dashboard/status`, {
    headers: { Cookie: cookie },
  });
  assert.deepEqual(await statusResponse.json(), { connected: true, username: 'TestBot' });

  const messageResponse = await fetch(`${server.baseUrl}/api/dashboard/actions/say`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Hello server!' }),
  });
  assert.equal(messageResponse.status, 200);

  const guardResponse = await fetch(`${server.baseUrl}/api/dashboard/actions/guard`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, size: 15 }),
  });
  assert.equal(guardResponse.status, 200);
  const silentResponse = await fetch(`${server.baseUrl}/api/dashboard/actions/silent`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(silentResponse.status, 200);
  assert.deepEqual(server.calls, [
    ['say', 'Hello server!'],
    ['guard', true, 15],
    ['silent', true],
  ]);
});

test('rejects invalid controls, blocks cross-origin actions, and logs out', async (t) => {
  const server = await createServer();
  t.after(server.close);

  const login = await fetch(`${server.baseUrl}/api/dashboard/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'a-test-dashboard-password' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const invalidGuard = await fetch(`${server.baseUrl}/api/dashboard/actions/guard`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, size: 1000 }),
  });
  assert.equal(invalidGuard.status, 400);

  const crossOrigin = await fetch(`${server.baseUrl}/api/dashboard/actions/silent`, {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
      Origin: 'https://attacker.example',
    },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(crossOrigin.status, 403);

  const logout = await fetch(`${server.baseUrl}/api/dashboard/logout`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(logout.status, 200);
  assert.equal((await fetch(`${server.baseUrl}/api/dashboard/status`, { headers: { Cookie: cookie } })).status, 401);
});
