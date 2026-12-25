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
}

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
