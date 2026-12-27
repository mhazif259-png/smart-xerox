// Starter server: pooling, health check, webhook signatures, feature flags, errors.
const express = require('express'), crypto = require('crypto'), { Pool } = require('pg');
const Sentry = require('@sentry/node');
if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 });
const flags = { onlinePayment: process.env.FLAG_ONLINE_PAYMENT === 'true' };
const app = express();
app.set('trust proxy', 1); // Vercel sits in front of the app
app.use(require('express-rate-limit')({ windowMs: 60000, limit: 100 })); // request limit per address

const health = async (req, res) => {
  try { await pool.query('select 1'); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false }); }
};
app.get('/health', health);
app.get('/api/health', health);

// Raw body is required to check the signature. Header name depends on your payment provider.
const webhook = async (req, res) => {
  if (!flags.onlinePayment) return res.sendStatus(404);
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(500);
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(req.body).digest('hex'));
  const got = Buffer.from(req.get('x-signature') || '');
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.sendStatus(401);
  res.sendStatus(200); // TODO: record payment once per event id
};
for (const p of ['/webhooks/payment', '/api/webhooks/payment']) {
  app.post(p, express.raw({ type: 'application/json' }), webhook);
}

if (process.env.SENTRY_DSN) Sentry.setupExpressErrorHandler(app);

// Vercel imports this file and calls app(req, res); only listen when run directly.
if (require.main === module) app.listen(process.env.PORT || 3000);
module.exports = app;
