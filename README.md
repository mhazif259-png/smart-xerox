# Smart Xerox (demo)

Live: https://smart-xerox-five.vercel.app
Code: https://github.com/mhazif259-png/smart-xerox

## Run
Open index.html in Chrome or Edge, or run the server with Node.
The page needs no build step. The server needs `DATABASE_URL` (see `.env.example`).

## Works
Phone layout with bottom tabs, customer ordering, upload and camera, price estimate, payment choice, order status, printer setup guide, demo QR.
Data is saved only in this browser (localStorage). Use "Delete my saved data" on the Shop tab to remove it.

## Server
The Express app runs as a Vercel function at `/api`. Routes: `/api/health`, `/api/webhooks/payment`.
Copy `.env.example` to `.env` and fill in values. Never commit `.env`.
Required: `DATABASE_URL`. Also used: `DATABASE_SSL`, `FLAG_ONLINE_PAYMENT`, `WEBHOOK_SECRET`, `SENTRY_DSN`.
In production the database connection uses TLS. The server refuses to start if `DATABASE_URL` is missing.
The payment webhook only verifies the signature; it does not record payments yet.

## Security notes
- No API keys, passwords, tokens or connection strings are in the code. All secrets come from environment variables.
- The page is a browser-only demo. It has no login, no passwords and no server copy of shop or order data.
- Shop details, orders, UPI ID and payment screenshots are stored in localStorage on this device. Do not use real payment data with this demo.
- Security headers (CSP, HSTS, no-sniff, no-frame) are set in `vercel.json` for the page and in `server/server.js` for the API.
- **Rotate any secret that was ever hardcoded in this repo or its history.** An audit of the git history found no hardcoded secrets at this time. If a secret is ever added by mistake, change it at the provider right away.

## Not built yet
Login/registration, server and database tables in use, multiple shops, real QR ordering links,
QR poster PNG/PDF download, document viewing by the shop, payments, reports,
and real printing (Wi-Fi, Bluetooth, USB), which needs a native Android app (no computer).
