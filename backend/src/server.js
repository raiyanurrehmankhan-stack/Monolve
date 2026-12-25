import { createApp } from './app.js';
import { syncAdmin } from './auth.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { logger } from './logger.js';

const config = loadConfig();
const pool = createPool(config);
const state = { ready: false };

const server = createApp({ pool, config, state })
  .listen(config.port, '0.0.0.0', error => {
    if (error) throw error;
    logger.info('Server listening', { port: config.port });
  });

// Prepared in the background with retries, so a database outage takes down the
// contact form but never the website itself.
let retry;
async function prepareDatabase() {
  try {
    await migrate(pool);
    await syncAdmin(pool, config);
    state.ready = true;
    logger.info('Database ready');
  } catch (error) {
    logger.error('Database not ready, retrying in 10 seconds', error);
    retry = setTimeout(prepareDatabase, 10000);
  }
}
prepareDatabase();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    logger.info('Shutting down', { signal });
    clearTimeout(retry);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
