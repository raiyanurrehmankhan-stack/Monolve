import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 12 * 60 * 60 * 1000;
const COOKIE = 'monolve_session';

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map(part => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 32, SCRYPT), key);
}

// Compared against when the email is unknown, so timing does not reveal it.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

// The environment is the source of truth for the single admin account.
export async function syncAdmin(pool, { adminEmail, adminPassword }) {
  await pool.query('DELETE FROM admins WHERE email <> $1', [adminEmail]);
  const { rows: [admin] } = await pool.query('SELECT * FROM admins WHERE email = $1', [adminEmail]);
  if (admin && await verifyPassword(adminPassword, admin.password_hash)) return;

  const hash = await hashPassword(adminPassword);
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO admins (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET password_hash = $2, updated_at = now() RETURNING id`,
    [adminEmail, hash]);
  await pool.query('DELETE FROM sessions WHERE admin_id = $1', [id]);
  await pool.query('DELETE FROM login_attempts'); // a new password also lifts every lock
}

// Each round allows fewer tries (5, 5, 4, 3, 2) and ends in a longer wait. One more wrong
// try after the last wait locks sign-in until a new password is set.
// Counted per visitor address and not per account, because the admin email is public:
// otherwise any stranger could lock the owner out.
const WAIT_AFTER = { 5: 15, 10: 30, 14: 60, 17: 300, 19: 900 }; // total wrong tries: seconds
const LOCK_AFTER = 20;

// Counts the try before the password is checked, so parallel requests cannot skip a wait.
// Returns { allowed, locked, wait } where wait is in seconds.
export async function countLoginAttempt(pool, address) {
  const { rows: [counted] } = await pool.query(
    `INSERT INTO login_attempts AS a (address, failures) VALUES ($1, 1)
     ON CONFLICT (address) DO UPDATE SET
       last_attempt = now(),
       failures = CASE WHEN a.last_attempt < now() - interval '24 hours' THEN 1 ELSE a.failures + 1 END,
       blocked_until = CASE
         WHEN a.last_attempt < now() - interval '24 hours' THEN NULL
         WHEN a.failures + 1 >= $2 THEN 'infinity'::timestamptz
         ELSE now() + make_interval(secs => ($3::jsonb ->> (a.failures + 1)::text)::int) END
     WHERE a.blocked_until IS NULL OR a.blocked_until <= now()
     RETURNING failures`,
    [address, LOCK_AFTER, JSON.stringify(WAIT_AFTER)]);
  if (counted) {
    const { failures } = counted;
    return { allowed: true, locked: failures >= LOCK_AFTER, wait: WAIT_AFTER[failures] ?? null };
  }
  const { rows: [blocked] } = await pool.query(
    `SELECT blocked_until = 'infinity' AS locked,
       CASE WHEN blocked_until < 'infinity'
         THEN greatest(1, ceil(extract(epoch FROM blocked_until - now())))::int END AS wait
     FROM login_attempts WHERE address = $1`, [address]);
  return { allowed: false, locked: blocked?.locked ?? false, wait: blocked?.wait ?? 1 };
}

export const clearLoginAttempts = (pool, address) =>
  pool.query('DELETE FROM login_attempts WHERE address = $1', [address]);

export async function checkCredentials(pool, email, password) {
  const { rows: [admin] } = await pool.query(
    'SELECT * FROM admins WHERE email = $1', [email.trim().toLowerCase()]);
  const valid = await verifyPassword(password, admin?.password_hash ?? await dummyHash);
  return admin && valid ? admin : null;
}

const hashToken = token => createHash('sha256').update(token).digest('hex');

const cookieOptions = production => ({
  httpOnly: true, secure: production, sameSite: 'strict', path: '/api'
});

function readToken(req) {
  const pair = (req.headers.cookie || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

export async function startSession(pool, res, adminId, production) {
  const token = randomBytes(32).toString('base64url');
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  await pool.query('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES ($1, $2, $3)',
    [hashToken(token), adminId, new Date(Date.now() + SESSION_MS)]);
  res.cookie(COOKIE, token, { ...cookieOptions(production), maxAge: SESSION_MS });
}

export async function endSession(pool, req, res, production) {
  const token = readToken(req);
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  res.clearCookie(COOKIE, cookieOptions(production));
}

export const requireAdmin = pool => async (req, res, next) => {
  const token = readToken(req);
  if (token) {
    const { rows: [admin] } = await pool.query(
      `SELECT a.id, a.email FROM sessions s JOIN admins a ON a.id = s.admin_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
    if (admin) {
      req.admin = admin;
      return next();
    }
  }
  res.status(401).json({ error: 'Please sign in.' });
};
