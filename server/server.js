// Server: pooling, health check, webhook signatures, feature flags, errors.
// All secrets and connection strings come from environment variables only.
const express = require('express'), crypto = require('crypto'), { Pool } = require('pg');
const Sentry = require('@sentry/node');

// Fail fast with a clear message when a critical variable is missing.
for (const name of ['DATABASE_URL']) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}
const flags = { onlinePayment: process.env.FLAG_ONLINE_PAYMENT === 'true' };
if (flags.onlinePayment && !process.env.WEBHOOK_SECRET) {
  throw new Error('Missing required environment variable: WEBHOOK_SECRET (needed when FLAG_ONLINE_PAYMENT=true)');
}

if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN, sendDefaultPii: false });

// Use TLS for the database connection in production (Vercel). Set DATABASE_SSL=false only for local dev.
const useSsl = process.env.VERCEL || process.env.NODE_ENV === 'production'
  ? process.env.DATABASE_SSL !== 'false'
  : process.env.DATABASE_SSL === 'true';
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: true } : false,
  max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Vercel sits in front of the app

// Security headers on every API response.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(require('express-rate-limit')({ windowMs: 60000, limit: 100 })); // request limit per address

const health = async (req, res) => {
  try { await pool.query('select 1'); res.json({ ok: true }); }
  catch (e) { console.error('health check failed:', e.message); res.status(503).json({ ok: false }); }
};
app.get('/health', health);
app.get('/api/health', health);

// Raw body is required to check the signature. Header name depends on your payment provider.
// Payment recording is not enabled yet: this endpoint only verifies the signature.
const webhook = async (req, res) => {
  if (!flags.onlinePayment) return res.sendStatus(404);
  if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Invalid body' });
  const secret = process.env.WEBHOOK_SECRET;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(req.body).digest('hex'));
  const got = Buffer.from(req.get('x-signature') || '');
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.sendStatus(401);
  res.sendStatus(200);
};
for (const p of ['/webhooks/payment', '/api/webhooks/payment']) {
  app.post(p, express.raw({ type: 'application/json', limit: '1mb' }), webhook);
}

app.use((req, res) => res.status(404).json({ error: 'Not found' }));

if (process.env.SENTRY_DSN) Sentry.setupExpressErrorHandler(app);

// Generic error response with a correlation ID. Details stay in server logs only.
app.use((err, req, res, next) => {
  const id = crypto.randomUUID();
  console.error(`[${id}]`, err && err.message ? err.message : 'unknown error');
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error', id });
});

// Vercel imports this file and calls app(req, res); only listen when run directly.
if (require.main === module) app.listen(process.env.PORT || 3000);
module.exports = app;
