// Needs a disposable PostgreSQL database: its tables are dropped on every run.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { countLoginAttempt, syncAdmin } from '../src/auth.js';
import { createPool, migrate } from '../src/db.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a disposable database');

const config = {
  production: false,
  adminEmail: 'admin@example.com',
  adminPassword: 'correct horse battery',
  allowedOrigins: ['https://partner.example'],
  clientIpHeader: 'x-test-ip'
};
const pool = createPool({ databaseUrl });
const state = { ready: true };
let server, base;
let ip = 0;

before(async () => {
  await pool.query('DROP TABLE IF EXISTS sessions, admins, enquiries, login_attempts, schema_migrations');
  await migrate(pool);
  await migrate(pool); // running twice must be harmless
  await syncAdmin(pool, config);
  await new Promise(resolve => {
    server = createApp({ pool, config, state }).listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await pool.end();
});
beforeEach(() => { ip++; }); // a fresh rate-limit bucket per test

const call = (path, { method = 'GET', body, headers } = {}) => fetch(base + path, {
  method,
  headers: { 'x-test-ip': `10.0.0.${ip}`, ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
  body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body)
});
const valid = { name: 'Sara', email: 'sara@example.com', company: 'Acme', message: 'Too many spreadsheets.' };
const submit = (extra, headers) => call('/api/enquiries', { method: 'POST', body: { ...valid, ...extra }, headers });
const login = (password = config.adminPassword, email = 'Admin@Example.com') =>
  call('/api/auth/login', { method: 'POST', body: { email, password } });
const signIn = async () => ({ Cookie: (await login()).headers.get('set-cookie').split(';')[0] });

test('serves the website with security headers', async () => {
  const res = await call('/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /One solution for your many problems/);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('does not serve backend files', async () => {
  for (const path of ['/backend/package.json', '/..%2fbackend/package.json', '/.env']) {
    assert.equal((await call(path)).status >= 400, true, path);
  }
});

test('health checks report the database', async () => {
  assert.equal((await call('/healthz')).status, 200);
  assert.deepEqual(await (await call('/api/health')).json(), { status: 'ok', database: 'ok' });
  state.ready = false;
  try {
    assert.equal((await call('/')).status, 200);
    assert.equal((await call('/api/health')).status, 503);
    assert.equal((await submit()).status, 503);
  } finally {
    state.ready = true;
  }
});

test('stores a valid enquiry', async () => {
  const res = await submit({ name: '  Sara   Khan ', message: "Robert'); DROP TABLE enquiries;-- \0 <b>hi</b>" });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const { rows: [row] } = await pool.query('SELECT * FROM enquiries WHERE id = $1', [id]);
  assert.equal(row.name, 'Sara Khan');
  assert.equal(row.message, "Robert'); DROP TABLE enquiries;--  <b>hi</b>");
  assert.equal(row.status, 'new');
});

test('rejects invalid enquiries with per-field messages', async () => {
  const res = await submit({ name: ' ', email: 'nope', company: 'x'.repeat(151), message: 'short' });
  assert.equal(res.status, 422);
  assert.deepEqual(Object.keys((await res.json()).fields).sort(), ['company', 'email', 'message', 'name']);
  assert.equal((await submit({ name: { a: 1 } })).status, 422);
  assert.equal((await submit({ message: '😀'.repeat(5000) })).status, 201);
  assert.equal((await submit({ message: 'x'.repeat(5001) })).status, 422);
});

test('rejects bots, malformed, oversized and cross-site requests', async () => {
  assert.equal((await submit({ hp_ref: 'spam' })).status, 400);
  assert.equal((await call('/api/enquiries', { method: 'POST', body: '{bad' })).status, 400);
  assert.equal((await call('/api/enquiries', { method: 'POST', body: { message: 'x'.repeat(40000) } })).status, 413);
  assert.equal((await submit({}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await submit({}, { Origin: 'null' })).status, 403);
  assert.equal((await submit({}, { Origin: 'https://partner.example' })).status, 201);
  assert.equal((await submit({}, { Origin: base })).status, 201);
});

test('limits enquiries per visitor', async () => {
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await submit()).status);
  assert.deepEqual([codes[19], codes[20]], [201, 429]);
});

test('admin routes need a valid session', async () => {
  for (const headers of [{}, { Cookie: 'monolve_session=forged' }]) {
    assert.equal((await call('/api/auth/me', { headers })).status, 401);
    assert.equal((await call('/api/admin/enquiries', { headers })).status, 401);
    assert.equal((await call('/api/admin/enquiries/1', { method: 'PATCH', body: { status: 'closed' }, headers })).status, 401);
    assert.equal((await call('/api/admin/enquiries/1', { method: 'DELETE', headers })).status, 401);
  }
});

test('login, session and logout', async () => {
  assert.equal((await login('wrong')).status, 401);
  assert.equal((await login(config.adminPassword, 'other@example.com')).status, 401);
  const cookie = (await login()).headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);

  const headers = await signIn();
  assert.deepEqual(await (await call('/api/auth/me', { headers })).json(), { email: 'admin@example.com' });
  assert.equal((await call('/api/auth/logout', { method: 'POST', headers })).status, 204);
  assert.equal((await call('/api/auth/me', { headers })).status, 401);
});

test('expired sessions are refused', async () => {
  const headers = await signIn();
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  assert.equal((await call('/api/auth/me', { headers })).status, 401);
});

test('wrong passwords bring growing waits, then a lock', async () => {
  const skipWait = () => pool.query("UPDATE login_attempts SET blocked_until = now() WHERE address = $1", [`10.0.0.${ip}`]);
  const waits = [];
  for (let i = 0; i < 19; i++) {
    const res = await login('wrong');
    assert.equal(res.status, 401);
    const { retryAfter } = await res.json();
    waits.push(retryAfter);
    if (retryAfter) {
      const early = await login(); // even the right password has to wait
      assert.equal(early.status, 429);
      assert.ok(Number(early.headers.get('retry-after')) <= retryAfter);
      await skipWait();
    }
  }
  assert.deepEqual(waits, [
    null, null, null, null, 15,
    null, null, null, null, 30,
    null, null, null, 60,
    null, null, 300,
    null, 900
  ]);
  assert.equal((await (await login('wrong')).json()).locked, true);
  assert.equal((await (await login()).json()).locked, true);

  ip++; // another connection is not affected
  assert.equal((await login()).status, 200);
  ip--;
  await syncAdmin(pool, { ...config, adminPassword: 'a brand new password' }); // a new password unlocks
  assert.equal((await login('a brand new password')).status, 200);
  await syncAdmin(pool, config);
});

test('a successful login or a quiet day restarts the count', async () => {
  for (let i = 0; i < 4; i++) await login('wrong');
  assert.equal((await login()).status, 200);
  assert.equal((await (await login('wrong')).json()).retryAfter, null);
  await pool.query("UPDATE login_attempts SET failures = 19, last_attempt = now() - interval '25 hours' WHERE address = $1", [`10.0.0.${ip}`]);
  assert.equal((await (await login('wrong')).json()).retryAfter, null);
});

test('parallel tries cannot skip a wait', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => countLoginAttempt(pool, 'parallel')));
  assert.equal(results.filter(r => r.allowed).length, 5);
});

test('admin can list, filter, page, update and delete', async () => {
  const headers = await signIn();
  const get = async query => (await call('/api/admin/enquiries' + query, { headers })).json();
  await pool.query('TRUNCATE enquiries');
  await pool.query(`INSERT INTO enquiries (name, email, message)
    SELECT 'P' || n, 'p@example.com', 'message' FROM generate_series(1, 21) n`);

  const first = await get('');
  assert.deepEqual([first.enquiries.length, first.pages, first.counts.new], [20, 2, 21]);
  assert.equal((await get('?page=2')).enquiries.length, 1);

  const { id } = first.enquiries[0];
  const patch = (target, status) => call(`/api/admin/enquiries/${target}`, { method: 'PATCH', headers, body: { status } });
  assert.equal((await (await patch(id, 'replied')).json()).status, 'replied');
  assert.equal((await get('?status=replied')).enquiries[0].id, id);
  assert.equal((await patch(id, 'bogus')).status, 400);
  for (const bad of ['abc', '0', '99999999999']) assert.equal((await patch(bad, 'new')).status, 404);
  assert.equal((await call('/api/admin/enquiries?status=bogus', { headers })).status, 400);

  assert.equal((await call(`/api/admin/enquiries/${id}`, { method: 'DELETE', headers })).status, 204);
  assert.equal((await call(`/api/admin/enquiries/${id}`, { method: 'DELETE', headers })).status, 404);
});

test('changing the admin password revokes old sessions', async () => {
  const headers = await signIn();
  await syncAdmin(pool, config);
  assert.equal((await call('/api/auth/me', { headers })).status, 200);
  await syncAdmin(pool, { ...config, adminPassword: 'a brand new password' });
  assert.equal((await call('/api/auth/me', { headers })).status, 401);
  assert.equal((await login()).status, 401);
  await syncAdmin(pool, config);
});
