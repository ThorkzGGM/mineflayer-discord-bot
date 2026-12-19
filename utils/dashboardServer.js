const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const SESSION_COOKIE = 'bot_dashboard_session';
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_BODY_BYTES = 4096;
const DASHBOARD_DIR = path.resolve(__dirname, '../dashboard');

function sendJson(response, statusCode, body, headers = {}) {
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let oversized = false;
    request.on('data', (chunk) => {
      if (oversized) {
        return;
      }
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        oversized = true;
        body = '';
      }
    });
    request.on('end', () => {
      if (oversized) {
        reject(Object.assign(new Error('Request body is too large.'), { statusCode: 413 }));
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((cookie) => cookie.trim().split('='))
      .filter(([name, value]) => name && value !== undefined)
      .map(([name, ...value]) => [name, value.join('=')]),
  );
}

function passwordsMatch(submitted, expected) {
  if (typeof submitted !== 'string') {
    return false;
  }

  const submittedDigest = crypto.createHash('sha256').update(submitted).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(submittedDigest, expectedDigest);
}

function createDashboardHandler({ password, getStatus, actions, secureCookies = true }) {
  if (!password) {
    throw new Error('DASHBOARD_PASSWORD must be configured before starting the dashboard.');
  }
  if (typeof getStatus !== 'function' || !actions) {
    throw new Error('Dashboard status and actions are required.');
  }

  const sessions = new Map();
  const loginAttempts = new Map();
  const cookieSecure = secureCookies ? '; Secure' : '';

  function pruneExpiredState() {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now) {
        sessions.delete(token);
      }
    }
    for (const [ip, attempts] of loginAttempts) {
      if (now - attempts.startedAt >= LOGIN_WINDOW_MS) {
        loginAttempts.delete(ip);
      }
    }
  }

  function getSession(request) {
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    const session = token && sessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
      if (token) {
        sessions.delete(token);
      }
      return null;
    }

    return { token, session };
  }

  async function handleApi(request, response, url) {
    if (url.pathname === '/api/dashboard/login' && request.method === 'POST') {
      const ip = request.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const attempts = loginAttempts.get(ip);
      if (attempts && now - attempts.startedAt >= LOGIN_WINDOW_MS) {
        loginAttempts.delete(ip);
      }
      const activeAttempts = loginAttempts.get(ip);
      if (activeAttempts?.count >= MAX_LOGIN_ATTEMPTS) {
        sendJson(response, 429, { error: 'Too many login attempts. Try again later.' });
        return;
      }

      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(response, 400, { error: 'Request body must be a JSON object.' });
        return;
      }

      if (!body || typeof body !== 'object' || Array.isArray(body) || !passwordsMatch(body.password, password)) {
        const record = loginAttempts.get(ip) || { count: 0, startedAt: now };
        record.count += 1;
        loginAttempts.set(ip, record);
        sendJson(response, 401, { error: 'Incorrect password.' });
        return;
      }

      loginAttempts.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { expiresAt: now + SESSION_DURATION_MS });
      sendJson(
        response,
        200,
        { authenticated: true },
        { 'Set-Cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION_MS / 1000}${cookieSecure}` },
      );
      return;
    }

    const currentSession = getSession(request);
    if (!currentSession) {
      sendJson(response, 401, { error: 'Authentication required.' });
      return;
    }

    currentSession.session.expiresAt = Date.now() + SESSION_DURATION_MS;

    if (url.pathname === '/api/dashboard/logout' && request.method === 'POST') {
      sessions.delete(currentSession.token);
      sendJson(response, 200, { authenticated: false }, {
        'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookieSecure}`,
      });
      return;
    }

    if (url.pathname === '/api/dashboard/status' && request.method === 'GET') {
      sendJson(response, 200, getStatus());
      return;
    }

    if (url.pathname === '/api/dashboard/chat' && request.method === 'GET') {
      sendJson(response, 200, { messages: actions.getChatLog() });
      return;
    }

    if (request.method !== 'POST') {
      sendJson(response, 405, { error: 'Method not allowed.' }, { Allow: 'GET, POST' });
      return;
    }

    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(response, 400, { error: 'Request body must be a JSON object.' });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/say') {
      if (typeof body.message !== 'string' || body.message.trim().length === 0 || body.message.length > 256) {
        sendJson(response, 400, { error: 'Message must contain 1 to 256 characters.' });
        return;
      }
      actions.say(body.message.trim());
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/silent') {
      if (typeof body.enabled !== 'boolean') {
        sendJson(response, 400, { error: 'enabled must be a boolean.' });
        return;
      }
      actions.setSilent(body.enabled);
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/guard') {
      if (typeof body.enabled !== 'boolean' || (body.size !== undefined && (!Number.isInteger(body.size) || body.size < 1 || body.size > 100))) {
        sendJson(response, 400, { error: 'Provide a boolean enabled value and an optional guard size from 1 to 100.' });
        return;
      }
      actions.setGuard(body.enabled, body.size);
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/kitbot') {
      if (typeof body.enabled !== 'boolean') {
        sendJson(response, 400, { error: 'enabled must be a boolean.' });
        return;
      }
      actions.setKitbotEnabled(body.enabled);
      sendJson(response, 200, { ok: true, enabled: body.enabled });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/move') {
      if (!['forward', 'back', 'left', 'right', 'jump'].includes(body.direction)) {
        sendJson(response, 400, { error: 'Choose a valid movement direction.' });
        return;
      }
      actions.move(body.direction);
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/stop') {
      actions.stopMovement();
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/dashboard/actions/interact') {
      await actions.interact();
      sendJson(response, 200, { ok: true });
      return;
    }

    sendJson(response, 404, { error: 'Not found.' });
  }

  return async function dashboardHandler(request, response) {
    pruneExpiredState();
    const url = new URL(request.url, 'http://localhost');

    if (url.pathname === '/health' && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('ok');
      return;
    }

    if (url.pathname.startsWith('/api/dashboard/')) {
      try {
        if (request.method === 'POST' && request.headers.origin) {
          const origin = new URL(request.headers.origin);
          if (origin.host !== request.headers.host) {
            sendJson(response, 403, { error: 'Cross-origin requests are not allowed.' });
            return;
          }
        }
        await handleApi(request, response, url);
      } catch (error) {
        if (!response.headersSent) {
          sendJson(response, error.statusCode || 500, {
            error: error.statusCode ? error.message : 'Dashboard request failed.',
          });
        }
      }
      return;
    }

    const asset = {
      '/dashboard': ['index.html', 'text/html; charset=utf-8'],
      '/dashboard/': ['index.html', 'text/html; charset=utf-8'],
      '/dashboard/app.js': ['app.js', 'text/javascript; charset=utf-8'],
      '/dashboard/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    }[url.pathname];

    if (!asset || request.method !== 'GET') {
      response.writeHead(404);
      response.end();
      return;
    }

    const [filename, contentType] = asset;
    const content = fs.readFileSync(path.join(DASHBOARD_DIR, filename));
    response.writeHead(200, {
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    response.end(content);
  };
}

module.exports = createDashboardHandler;
