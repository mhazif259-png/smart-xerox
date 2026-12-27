// Smart Xerox API server. Shops, orders and uploaded documents live in PostgreSQL.
// All secrets and connection strings come from environment variables only.
const express = require('express'), crypto = require('crypto'), { Pool } = require('pg');
const rateLimit = require('express-rate-limit');
const Sentry = require('@sentry/node');

if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN, sendDefaultPii: false });
const flags = { onlinePayment: process.env.FLAG_ONLINE_PAYMENT === 'true' };

// ---- Database pool (created on first use, so a missing URL gives a clear 503) ----
let pool = null;
function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    const useSsl = process.env.VERCEL || process.env.NODE_ENV === 'production'
      ? process.env.DATABASE_SSL !== 'false'
      : process.env.DATABASE_SSL === 'true';
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: true } : false,
      max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 8000
    });
    pool.on('error', e => console.error('db pool error:', e.message));
  }
  return pool;
}

// ---- Defaults and limits ----
const DEFAULT_SERVICES = [
  'Xerox / Photocopy', 'Black & White Printing', 'Colour Printing', 'Single-Side Printing',
  'Double-Side Printing', 'Document Scanning', 'Photo Printing', 'PDF Printing',
  'ID Card Copy', 'Document Printing', 'Custom Service'
];
const DEFAULT_PRICE = { bw: 2, colour: 10, duplex: 1.6, a3: 2, staple: 5, bind: 40 };
const PRICE_KEYS = Object.keys(DEFAULT_PRICE);
const ORDER_STATUSES = ['New', 'Accepted', 'Processing', 'Completed', 'Rejected', 'Cancelled'];
const PAYMENT_STATUSES = ['Pending', 'Submitted', 'Verified', 'Failed', 'Paid'];
const UPI_RX = /^[\w.\-]{2,}@[a-zA-Z]{2,}$/;
const PHONE_RX = /^[0-9+\-\s]{6,20}$/;
const MAX_FILE_BYTES = 4 * 1024 * 1024; // Vercel request body limit is 4.5 MB
const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

// ---- Small helpers ----
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const tokEq = (raw, stored) => {
  const a = Buffer.from(hash(raw)), b = Buffer.from(String(stored));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const newToken = () => crypto.randomBytes(24).toString('base64url');
const newSlug = () => crypto.randomBytes(6).toString('hex');
const SLUG_RX = /^[a-f0-9]{12}$/;
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const num = (v, min, max, dflt) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
};
const cleanFileName = n => String(n || 'document').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'document';

// Server-side price calculation. The client estimate uses the same formula.
function calcAmount(price, options, pagesArr) {
  const p = {};
  for (const k of PRICE_KEYS) p[k] = num(price && price[k], 0, 10000, DEFAULT_PRICE[k]);
  const copies = Math.max(1, Math.min(100, Math.trunc(num(options.copies, 1, 100, 1))));
  const rate = (options.colour === 'Colour' ? p.colour : p.bw) * (options.size === 'A3' ? p.a3 : 1);
  let print;
  if (options.side === 'Double side') {
    print = pagesArr.reduce((s, n) => s + Math.floor(n / 2) * rate * p.duplex + (n % 2) * rate, 0) * copies;
  } else {
    print = pagesArr.reduce((s, n) => s + n, 0) * copies * rate;
  }
  const extra = options.extra === 'Stapling' ? p.staple * copies * pagesArr.length
    : options.extra === 'Binding' ? p.bind * copies : 0;
  return Math.round((print + extra) * 100) / 100;
}

const publicUpi = u => ({
  id: str(u && u.id, 80), name: str(u && u.name, 80), note: str(u && u.note, 200),
  qr: typeof (u && u.qr) === 'string' && u.qr.startsWith('data:image/') ? u.qr : '',
  on: !!(u && u.on && UPI_RX.test(str(u && u.id, 80)))
});
const upiEnabled = u => publicUpi(u).on;

function publicShop(s) {
  const upi = publicUpi(s.upi);
  return {
    slug: s.slug, name: s.name, owner: s.owner, phone: s.phone, address: s.address,
    city: s.city, pin: s.pin, price: s.price || DEFAULT_PRICE, services: s.services || [],
    printers: Array.isArray(s.printers) ? s.printers : [],
    upi: { id: upi.id, name: upi.name, note: upi.note, qr: upi.qr, on: upiEnabled(s.upi) }
  };
}
function adminShop(s) {
  return Object.assign(publicShop(s), { printers: Array.isArray(s.printers) ? s.printers : [], createdAt: s.created_at });
}
function publicOrder(o) {
  return {
    id: o.id, code: o.code, service: o.service, options: o.options || {}, amount: Number(o.amount),
    pay: o.pay, paymentStatus: o.payment_status, txnRef: o.txn_ref, status: o.status, note: o.note,
    customerName: o.customer_name, customerPhone: o.customer_phone,
    files: Array.isArray(o.files) ? o.files : [], createdAt: o.created_at, updatedAt: o.updated_at
  };
}

// ---- App and middleware ----
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(rateLimit({ windowMs: 60000, limit: 300 }));
app.use('/api', (req, res, next) => {
  if (!getPool()) return res.status(503).json({ error: 'Server database is not configured yet.' });
  next();
});

// ---- File upload: raw body, must be registered before express.json ----
app.post('/api/shops/:slug/orders/:code/files/:idx', express.raw({ type: '*/*', limit: '4mb' }),
  ah(async (req, res) => {
    const db = getPool();
    const { rows } = await db.query(
      'select o.* from orders o join shops s on s.id = o.shop_id where s.slug = $1 and o.code = $2',
      [req.params.slug, req.params.code]);
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!tokEq(req.get('x-order-token') || '', order.token_hash)) return res.status(401).json({ error: 'Order access denied' });
    const idx = Number(req.params.idx);
    const files = Array.isArray(order.files) ? order.files : [];
    if (!Number.isInteger(idx) || idx < 0 || idx >= files.length) return res.status(400).json({ error: 'Invalid file index' });
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || !buf.length) return res.status(400).json({ error: 'Empty file' });
    if (buf.length > MAX_FILE_BYTES) return res.status(413).json({ error: 'File is too large. Maximum 4 MB per file.' });
    const name = cleanFileName(files[idx].name);
    if (!/\.(pdf|jpe?g|png|docx?)$/i.test(name)) return res.status(400).json({ error: 'File type not allowed' });
    const ct = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mime = ALLOWED_MIME.includes(ct) ? ct : 'application/octet-stream';
    await db.query(
      `insert into order_files (order_id, idx, name, mime, size, data) values ($1,$2,$3,$4,$5,$6)
       on conflict (order_id, idx) do update set name = excluded.name, mime = excluded.mime, size = excluded.size, data = excluded.data`,
      [order.id, idx, name, mime, buf.length, buf]);
    files[idx].uploaded = true;
    files[idx].size = buf.length;
    const upd = await db.query('update orders set files = $2::jsonb, updated_at = now() where id = $1 returning *', [order.id, JSON.stringify(files)]);
    res.json({ ok: true, order: publicOrder(upd.rows[0]) });
  }));

// ---- Payment webhook (raw body) ----
app.post(['/webhooks/payment', '/api/webhooks/payment'], express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
  if (!flags.onlinePayment) return res.sendStatus(404);
  if (!process.env.WEBHOOK_SECRET) return res.sendStatus(500);
  if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Invalid body' });
  const want = Buffer.from(crypto.createHmac('sha256', process.env.WEBHOOK_SECRET).update(req.body).digest('hex'));
  const got = Buffer.from(req.get('x-signature') || '');
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.sendStatus(401);
  res.sendStatus(200);
});

app.use(express.json({ limit: '1mb' }));

// ---- Health ----
const health = ah(async (req, res) => {
  try { await getPool().query('select 1'); res.json({ ok: true }); }
  catch (e) { console.error('health check failed:', e.message); res.status(503).json({ ok: false }); }
});
app.get('/health', ah(async (req, res) => {
  try { await getPool().query('select 1'); res.json({ ok: true }); }
  catch (e) { console.error('health check failed:', e.message); res.status(503).json({ ok: false }); }
}));
app.get('/api/health', health);

// ---- Shop lookup middleware ----
const shopFromReq = ah(async (req, res, next) => {
  const slug = req.params.slug;
  if (!SLUG_RX.test(slug)) return res.status(404).json({ error: 'Shop not found' });
  const { rows } = await getPool().query('select * from shops where slug = $1', [slug]);
  if (!rows[0]) return res.status(404).json({ error: 'Shop not found' });
  req.shop = rows[0];
  next();
});
const requireAdmin = (req, res, next) => {
  if (!tokEq(req.get('x-shop-token') || '', req.shop.token_hash)) return res.status(401).json({ error: 'Admin access denied' });
  next();
};

// ---- Create shop ----
const createLimit = rateLimit({ windowMs: 10 * 60 * 1000, limit: 10, message: { error: 'Too many shops created from this address. Try again later.' } });
app.post('/api/shops', createLimit, ah(async (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 80);
  if (!name) return res.status(400).json({ error: 'Shop name is required.' });
  const phone = str(b.phone, 20), pin = str(b.pin, 10);
  if (phone && !PHONE_RX.test(phone)) return res.status(400).json({ error: 'Enter a valid phone number.' });
  if (pin && !/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'PIN code must be 6 digits.' });
  const values = [name, str(b.owner, 80), phone, str(b.address, 200), str(b.city, 60), pin];
  const token = newToken();
  const db = getPool();
  for (let i = 0; i < 5; i++) {
    const slug = newSlug();
    try {
      const { rows } = await db.query(
        `insert into shops (slug, token_hash, name, owner, phone, address, city, pin, price, services)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb) returning *`,
        [slug, hash(token), ...values, JSON.stringify(DEFAULT_PRICE), JSON.stringify(DEFAULT_SERVICES)]);
      return res.status(201).json({ token, shop: adminShop(rows[0]) });
    } catch (e) {
      if (e.code !== '23505') throw e;
    }
  }
  throw new Error('Could not create shop');
}));

// ---- Public shop for the customer panel ----
app.get('/api/shops/:slug', shopFromReq, (req, res) => {
  res.json({ shop: publicShop(req.shop) });
});

// ---- Admin: read shop ----
app.get('/api/shops/:slug/admin', shopFromReq, requireAdmin, (req, res) => {
  res.json({ shop: adminShop(req.shop) });
});

// ---- Admin: update shop (partial update; only sent fields change) ----
app.put('/api/shops/:slug', shopFromReq, requireAdmin, ah(async (req, res) => {
  const b = req.body || {};
  const sets = [], params = [];
  const put = (col, val, cast) => { params.push(val); sets.push(`${col} = $${params.length}${cast || ''}`); };

  if ('name' in b) { const v = str(b.name, 80); if (!v) return res.status(400).json({ error: 'Shop name is required.' }); put('name', v); }
  if ('owner' in b) put('owner', str(b.owner, 80));
  if ('phone' in b) { const v = str(b.phone, 20); if (v && !PHONE_RX.test(v)) return res.status(400).json({ error: 'Enter a valid phone number.' }); put('phone', v); }
  if ('address' in b) put('address', str(b.address, 200));
  if ('city' in b) put('city', str(b.city, 60));
  if ('pin' in b) { const v = str(b.pin, 10); if (v && !/^\d{6}$/.test(v)) return res.status(400).json({ error: 'PIN code must be 6 digits.' }); put('pin', v); }

  if ('price' in b) {
    if (!b.price || typeof b.price !== 'object') return res.status(400).json({ error: 'Invalid price list.' });
    const cur = req.shop.price || DEFAULT_PRICE, next = {};
    for (const k of PRICE_KEYS) next[k] = num(k in b.price ? b.price[k] : cur[k], 0, 10000, DEFAULT_PRICE[k]);
    put('price', JSON.stringify(next), '::jsonb');
  }
  if ('services' in b) {
    if (!Array.isArray(b.services)) return res.status(400).json({ error: 'Invalid service list.' });
    const list = [];
    for (const raw of b.services.slice(0, 40)) {
      const s = str(raw, 60);
      if (s && !list.includes(s)) list.push(s);
    }
    if (!list.length) return res.status(400).json({ error: 'Keep at least one service.' });
    put('services', JSON.stringify(list), '::jsonb');
  }
  if ('printers' in b) {
    if (!Array.isArray(b.printers)) return res.status(400).json({ error: 'Invalid printer list.' });
    const list = [];
    for (const raw of b.printers.slice(0, 20)) {
      const conn = str(raw && raw.connection, 20);
      const p = { name: str(raw && raw.name, 60), type: str(raw && raw.type, 40), note: str(raw && raw.note, 120), connection: ['Wi-Fi', 'Bluetooth', 'USB', 'Cable'].includes(conn) ? conn : (str(raw && raw.connection, 20) || 'Wi-Fi') };
      if (p.name) list.push(p);
    }
    put('printers', JSON.stringify(list), '::jsonb');
  }
  if ('upi' in b) {
    const u = b.upi || {}, cur = req.shop.upi || {};
    const next = {
      id: str('id' in u ? u.id : cur.id, 80), name: str('name' in u ? u.name : cur.name, 80),
      note: str('note' in u ? u.note : cur.note, 200),
      qr: 'qr' in u ? u.qr : cur.qr, on: 'on' in u ? !!u.on : !!cur.on
    };
    if (next.id && !UPI_RX.test(next.id)) return res.status(400).json({ error: 'Enter a valid UPI ID (like name@bank).' });
    if (next.qr) {
      if (typeof next.qr !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(next.qr) || next.qr.length > 500000) {
        return res.status(400).json({ error: 'Payment QR must be a PNG or JPG image.' });
      }
    } else next.qr = '';
    if (next.on && !UPI_RX.test(next.id)) return res.status(400).json({ error: 'Add a valid UPI ID before enabling UPI payment.' });
    put('upi', JSON.stringify(next), '::jsonb');
  }

  if (!sets.length) return res.status(400).json({ error: 'Nothing to save.' });
  params.push(req.shop.id);
  const { rows } = await getPool().query(
    `update shops set ${sets.join(', ')}, updated_at = now() where id = $${params.length} returning *`, params);
  res.json({ shop: adminShop(rows[0]) });
}));

// ---- Admin: new QR link (new permanent slug; old link stops working) ----
app.post('/api/shops/:slug/new-link', shopFromReq, requireAdmin, ah(async (req, res) => {
  const db = getPool();
  for (let i = 0; i < 5; i++) {
    const slug = newSlug();
    try {
      const { rows } = await db.query('update shops set slug = $1, updated_at = now() where id = $2 returning *', [slug, req.shop.id]);
      return res.json({ shop: adminShop(rows[0]) });
    } catch (e) { if (e.code !== '23505') throw e; }
  }
  throw new Error('Could not create new link');
}));

// ---- Customer: create order ----
app.post('/api/shops/:slug/orders', shopFromReq, ah(async (req, res) => {
  const db = getPool(), shop = req.shop, b = req.body || {};
  const services = Array.isArray(shop.services) ? shop.services : [];
  const service = str(b.service, 60);
  if (!service || !services.includes(service)) return res.status(400).json({ error: 'Choose a service from the list.' });

  const rawFiles = Array.isArray(b.files) ? b.files.slice(0, 10) : [];
  if (!rawFiles.length) return res.status(400).json({ error: 'Add at least one document.' });
  const files = rawFiles.map(f => ({
    name: cleanFileName(f && f.name),
    size: Math.max(0, Math.trunc(num(f && f.size, 0, 20000000, 0))),
    pages: Math.max(1, Math.min(500, Math.trunc(num(f && f.pages, 1, 500, 1)))),
    uploaded: false
  }));
  for (const f of files) if (!/\.(pdf|jpe?g|png|docx?)$/i.test(f.name)) return res.status(400).json({ error: 'Only PDF, JPG, PNG or Word files are allowed.' });

  const o = b.options || {};
  const opts = {
    colour: ['Black & white', 'Colour'].includes(o.colour) ? o.colour : 'Black & white',
    side: ['Single side', 'Double side'].includes(o.side) ? o.side : 'Single side',
    size: ['A4', 'A3', 'A5', 'Legal'].includes(o.size) ? o.size : 'A4',
    orient: ['Portrait', 'Landscape'].includes(o.orient) ? o.orient : 'Portrait',
    extra: ['None', 'Stapling', 'Binding'].includes(o.extra) ? o.extra : 'None',
    copies: Math.max(1, Math.min(100, Math.trunc(num(o.copies, 1, 100, 1)))),
    range: str(o.range, 60) || 'All',
    note: str(o.note, 300)
  };
  if (opts.range !== 'All' && !/^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(opts.range)) {
    return res.status(400).json({ error: 'Which pages: type All, or numbers like 1-3, 5.' });
  }
  const pay = (b.pay === 'UPI' || b.pay === 'Online / UPI') && upiEnabled(shop.upi) ? 'UPI' : 'Cash';
  const customerName = str(b.customerName, 80), customerPhone = str(b.customerPhone, 20);
  if (customerPhone && !PHONE_RX.test(customerPhone)) return res.status(400).json({ error: 'Enter a valid phone number.' });
  const amount = calcAmount(shop.price || {}, opts, files.map(f => f.pages));
  const token = newToken();

  for (let i = 0; i < 5; i++) {
    const code = 'SX-' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
    try {
      const { rows } = await db.query(
        `insert into orders (shop_id, code, token_hash, service, options, amount, pay, note, customer_name, customer_phone, files)
         values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11::jsonb) returning *`,
        [shop.id, code, hash(token), service, JSON.stringify(opts), amount, pay, opts.note, customerName, customerPhone, JSON.stringify(files)]);
      const order = publicOrder(rows[0]);
      order.token = token;
      return res.status(201).json({ order, shop: { name: shop.name, upi: publicUpi(shop.upi) } });
    } catch (e) { if (e.code !== '23505') throw e; }
  }
  throw new Error('Could not create order');
}));

// ---- Customer: track order (needs the private order token) ----
const orderByCode = ah(async (req, res, next) => {
  if (!SLUG_RX.test(req.params.slug)) return res.status(404).json({ error: 'Order not found' });
  const { rows } = await getPool().query(
    'select o.* from orders o join shops s on s.id = o.shop_id where s.slug = $1 and o.code = $2',
    [req.params.slug, req.params.code]);
  const order = rows[0];
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (!tokEq(req.get('x-order-token') || '', order.token_hash)) return res.status(401).json({ error: 'Order access denied' });
  req.order = order;
  next();
});
app.get('/api/shops/:slug/orders/:code', orderByCode, (req, res) => {
  res.json({ order: publicOrder(req.order) });
});
app.post('/api/shops/:slug/orders/:code/ref', orderByCode, ah(async (req, res) => {
  if (req.order.pay !== 'UPI') return res.status(400).json({ error: 'This order is not a UPI payment order.' });
  const ref = str(req.body && req.body.txnRef, 80);
  const ps = ref ? 'Submitted' : (req.order.payment_status === 'Submitted' ? 'Pending' : req.order.payment_status);
  const { rows } = await getPool().query(
    'update orders set txn_ref = $2, payment_status = $3, updated_at = now() where id = $1 returning *',
    [req.order.id, ref, ps]);
  res.json({ order: publicOrder(rows[0]) });
}));

// ---- Admin: orders ----
app.get('/api/shops/:slug/orders', shopFromReq, requireAdmin, ah(async (req, res) => {
  const { rows } = await getPool().query(
    'select * from orders where shop_id = $1 order by created_at desc limit 300', [req.shop.id]);
  res.json({ orders: rows.map(publicOrder) });
}));

app.patch('/api/shops/:slug/orders/:id', shopFromReq, requireAdmin, ah(async (req, res) => {
  const b = req.body || {};
  const sets = [], params = [];
  const put = (col, val, cast) => { params.push(val); sets.push(`${col} = $${params.length}${cast || ''}`); };
  if ('status' in b) {
    if (!ORDER_STATUSES.includes(b.status)) return res.status(400).json({ error: 'Invalid order status.' });
    put('status', b.status);
  }
  if ('paymentStatus' in b) {
    if (!PAYMENT_STATUSES.includes(b.paymentStatus)) return res.status(400).json({ error: 'Invalid payment status.' });
    put('payment_status', b.paymentStatus);
  }
  if ('amount' in b) {
    const n = Number(b.amount);
    if (!Number.isFinite(n) || n < 0 || n > 1000000) return res.status(400).json({ error: 'Enter a valid amount.' });
    put('amount', Math.round(n * 100) / 100);
  }
  if ('txnRef' in b) put('txn_ref', str(b.txnRef, 80));
  if (!sets.length) return res.status(400).json({ error: 'Nothing to save.' });
  params.push(req.params.id, req.shop.id);
  const { rows } = await getPool().query(
    `update orders set ${sets.join(', ')}, updated_at = now() where id = $${params.length - 1} and shop_id = $${params.length} returning *`, params);
  if (!rows[0]) return res.status(404).json({ error: 'Order not found' });
  res.json({ order: publicOrder(rows[0]) });
}));

app.delete('/api/shops/:slug/orders/:id', shopFromReq, requireAdmin, ah(async (req, res) => {
  const { rows } = await getPool().query('delete from orders where id = $1 and shop_id = $2 returning id', [req.params.id, req.shop.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Order not found' });
  res.json({ ok: true });
}));

// ---- Admin: download an uploaded document ----
app.get('/api/shops/:slug/orders/:id/files/:idx', shopFromReq, requireAdmin, ah(async (req, res) => {
  const idx = Number(req.params.idx);
  if (!Number.isInteger(idx) || idx < 0) return res.status(400).json({ error: 'Invalid file index' });
  const { rows } = await getPool().query(
    `select f.name, f.mime, f.data from order_files f join orders o on o.id = f.order_id
     where o.id = $1 and o.shop_id = $2 and f.idx = $3`, [req.params.id, req.shop.id, idx]);
  const f = rows[0];
  if (!f) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${cleanFileName(f.name)}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(f.data);
}));

// ---- 404 and error handling ----
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

if (process.env.SENTRY_DSN) Sentry.setupExpressErrorHandler(app);

app.use((err, req, res, next) => {
  const id = crypto.randomUUID();
  if (err && err.type === 'entity.too.large') {
    console.warn(`[${id}]`, 'request too large');
    if (res.headersSent) return next(err);
    return res.status(413).json({ error: 'File is too large. Maximum 4 MB per file.', id });
  }
  if (err && err.type === 'entity.parse.failed') {
    if (res.headersSent) return next(err);
    return res.status(400).json({ error: 'Invalid JSON body', id });
  }
  console.error(`[${id}]`, err && err.message ? err.message : 'unknown error');
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error', id });
});

// Vercel imports this file and calls app(req, res); only listen when run directly.
if (require.main === module) app.listen(process.env.PORT || 3000);
module.exports = app;
