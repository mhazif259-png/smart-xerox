# Smart Xerox

Live: https://smart-xerox-five.vercel.app
Code: https://github.com/mhazif259-png/smart-xerox

## What it is
Smart Xerox is a real print-shop app. A shopkeeper creates a shop, prints the shop QR code and puts it on the counter. A customer scans the QR, uploads documents, chooses print options, sees the price, pays by UPI or cash and places an order. The shopkeeper manages orders, payments, prices, services, printers and the payment QR from the admin panel.

## Run
Open https://smart-xerox-five.vercel.app in a browser. The admin panel is at `/`. A customer panel is at `/s/<shop-code>` (opened by scanning the shop QR).

To run the server locally, copy `.env.example` to `.env` and fill in values, then run `node server/server.js`.

## Data
Shops, orders, uploaded documents and settings are stored in PostgreSQL (Neon). Uploaded documents are stored in the database (up to 4 MB per file). The admin key is stored only in the browser where the shop was created. Copy the shop code and admin key to use the admin panel on another device.

## Server
The Express app runs as a Vercel function at `/api`. Routes:
- `/api/health`
- `/api/shops` and `/api/shops/:slug` (public shop for the customer panel)
- `/api/shops/:slug/admin`, PUT `/api/shops/:slug`, POST `/api/shops/:slug/new-link`
- `/api/shops/:slug/orders` and `/api/shops/:slug/orders/:code` (customer tracking)
- `/api/shops/:slug/orders/:id` and `/api/shops/:slug/orders/:id/files/:idx` (admin)
- `/api/webhooks/payment` (only when online payment is enabled)

Copy `.env.example` to `.env` and fill in values. Never commit `.env`.
Required: `DATABASE_URL`. Also used: `DATABASE_SSL`, `FLAG_ONLINE_PAYMENT`, `WEBHOOK_SECRET`, `SENTRY_DSN`.
In production the database connection uses TLS. The server returns a clear error if `DATABASE_URL` is missing.

## Security notes
- No API keys, passwords, tokens or connection strings are in the code. All secrets come from environment variables.
- Admin actions need the shop admin key. Customer order tracking needs the private order token.
- Security headers (CSP, HSTS, no-sniff, no-frame) are set in `vercel.json` for the page and in `server/server.js` for the API.
- The payment webhook only verifies the signature; it does not record payments yet.
- **Rotate any secret that was ever hardcoded in this repo or its history.** An audit of the git history found no hardcoded secrets at this time. If a secret is ever added by mistake, change it at the provider right away.
