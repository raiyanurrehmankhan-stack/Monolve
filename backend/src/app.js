import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { checkCredentials, clearLoginAttempts, countLoginAttempt, endSession, requireAdmin, startSession } from './auth.js';
import { logger } from './logger.js';
import { parseEnquiry, parseId, STATUSES } from './validation.js';

const frontendDir = fileURLToPath(new URL('../../frontend/', import.meta.url));
const PAGE_SIZE = 20;
const FIELDS = 'id, name, email, company, message, status, created_at AS "createdAt"';

// `state.ready` becomes true once migrations have run (see server.js).
export function createApp({ pool, config, state }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'https://syntriq-demo.onrender.com'], // frontend/syntriq/wake.js
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.production ? [] : null
      }
    }
  }));

  app.use((req, res, next) => {
    const start = Date.now();
    const { method, path } = req;
    res.on('finish', () => {
      if (path.startsWith('/api') || res.statusCode >= 400) {
        logger.info('request', { method, path, status: res.statusCode, ms: Date.now() - start });
      }
    });
    next();
  });

  // Liveness only: the website should stay up even if the database is down.
  app.get('/healthz', (req, res) => res.json({ status: 'ok' }));

  app.use('/api', apiRouter({ pool, config, state }));
  app.use(express.static(frontendDir));

  app.use((req, res) => res.status(404).type('text').send('Page not found'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) logger.error('Request failed', error, { method: req.method, path: req.path });
    const messages = { 400: 'The request could not be read.', 413: 'The request is too large.' };
    res.status(status).json({ error: messages[status] ?? (status === 500 ? 'Something went wrong on our side.' : 'Invalid request.') });
  });
  return app;
}

function apiRouter({ pool, config, state }) {
  const api = express.Router();
  const admin = requireAdmin(pool);

  const addressOf = req => ipKeyGenerator(
    (config.clientIpHeader && req.headers[config.clientIpHeader]) || req.socket.remoteAddress);

  const limiter = (windowMinutes, limit, message) => rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: addressOf,
    message: { error: message }
  });

  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      if (!state.ready) throw new Error('Migrations have not finished');
      res.json({ status: 'ok', database: 'ok' });
    } catch (error) {
      logger.error('Health check failed', error);
      res.status(503).json({ status: 'unavailable', database: 'unavailable' });
    }
  });

  api.use((req, res, next) => state.ready ? next()
    : res.status(503).json({ error: 'The service is starting. Please try again in a moment.' }));

  // CSRF defence, on top of the SameSite=Strict cookie.
  api.use((req, res, next) => {
    const { origin, host } = req.headers;
    if (['GET', 'HEAD'].includes(req.method) || !origin) return next();
    const sameHost = URL.canParse(origin) && new URL(origin).host === host;
    if (sameHost || config.allowedOrigins.includes(origin)) return next();
    res.status(403).json({ error: 'Requests from this site are not allowed.' });
  });

  api.use(express.json({ limit: '32kb' }));

  api.post('/enquiries',
    limiter(60, 20, 'Too many messages from your connection. Please try again later.'),
    async (req, res) => {
      // Hidden field that only bots fill in. Say so plainly rather than faking success.
      if (req.body?.hp_ref) return res.status(400).json({ error: 'Your message could not be accepted.' });
      const { value, errors } = parseEnquiry(req.body);
      if (errors) return res.status(422).json({ error: 'Please check the highlighted fields.', fields: errors });
      const { rows: [row] } = await pool.query(
        'INSERT INTO enquiries (name, email, company, message) VALUES ($1, $2, $3, $4) RETURNING id',
        [value.name, value.email, value.company, value.message]);
      logger.info('Enquiry received', { id: row.id });
      res.status(201).json({ id: row.id });
    });

  api.post('/auth/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || password.length > 1000) {
      return res.status(400).json({ error: 'Enter your email and password.' });
    }
    const address = addressOf(req);
    const attempt = await countLoginAttempt(pool, address);
    const refuse = (status, error) => {
      if (attempt.locked) {
        return res.status(429).json({
          error: 'Sign-in is locked after too many wrong tries. Set a new ADMIN_PASSWORD in Render to unlock it.',
          locked: true
        });
      }
      if (attempt.wait) res.set('Retry-After', String(attempt.wait));
      res.status(status).json({ error, retryAfter: attempt.wait });
    };
    if (!attempt.allowed) return refuse(429, 'Too many wrong tries. Please wait before trying again.');

    const account = await checkCredentials(pool, email.replaceAll('\0', ''), password);
    if (!account) return refuse(401, 'Email or password is incorrect.');
    await clearLoginAttempts(pool, address);
    await startSession(pool, res, account.id, config.production);
    res.json({ email: account.email });
  });

  api.post('/auth/logout', async (req, res) => {
    await endSession(pool, req, res, config.production);
    res.status(204).end();
  });

  api.get('/auth/me', admin, (req, res) => res.json({ email: req.admin.email }));

  api.get('/admin/enquiries', admin, async (req, res) => {
    const { status } = req.query;
    if (status !== undefined && !STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Unknown status.' });
    }
    const page = Math.min(parseId(req.query.page ?? '1') ?? 1, 100000);
    const [list, counts] = await Promise.all([
      pool.query(
        `SELECT ${FIELDS} FROM enquiries WHERE ($1::text IS NULL OR status = $1)
         ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
        [status ?? null, PAGE_SIZE, (page - 1) * PAGE_SIZE]),
      pool.query('SELECT status, count(*)::int AS count FROM enquiries GROUP BY status')
    ]);
    const totals = Object.fromEntries(STATUSES.map(s => [s, 0]));
    for (const row of counts.rows) totals[row.status] = row.count;
    const total = status ? totals[status] : Object.values(totals).reduce((a, b) => a + b, 0);
    res.json({ enquiries: list.rows, counts: totals, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
  });

  api.patch('/admin/enquiries/:id', admin, async (req, res) => {
    const status = req.body?.status;
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status.' });
    const { rows: [row] } = await pool.query(
      `UPDATE enquiries SET status = $2, updated_at = now() WHERE id = $1 RETURNING ${FIELDS}`,
      [parseId(req.params.id), status]);
    if (!row) return res.status(404).json({ error: 'Enquiry not found.' });
    res.json(row);
  });

  api.delete('/admin/enquiries/:id', admin, async (req, res) => {
    const { rowCount } = await pool.query('DELETE FROM enquiries WHERE id = $1', [parseId(req.params.id)]);
    if (!rowCount) return res.status(404).json({ error: 'Enquiry not found.' });
    res.status(204).end();
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return api;
}
