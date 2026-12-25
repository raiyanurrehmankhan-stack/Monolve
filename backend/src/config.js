export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const missing = ['DATABASE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'].filter(k => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  if (env.ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');

  return {
    production,
    port: Number(env.PORT) || 3000,
    databaseUrl: env.DATABASE_URL,
    databaseSsl: env.DATABASE_SSL === 'true',
    adminEmail: env.ADMIN_EMAIL.trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD,
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    clientIpHeader: (env.CLIENT_IP_HEADER || '').toLowerCase()
  };
}
