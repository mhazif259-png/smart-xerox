# Your 16 items
In the app: dark mode, toasts, form errors, undo, feature flags (FLAGS), local error log.
In server code (not yet run or connected to the app): connection pooling, health check,
webhook verification, Sentry tracking, indexes, row level security, Dependabot.

Still to do:
- CDN: host index.html on Cloudflare Pages or Netlify, both serve over a CDN.
- Code splitting: the app is one small file. Split when it moves to React.
- Two-factor login: needs login first. Use an auth provider with TOTP.
- Staging: a second deployment from a `staging` branch with its own database.

# Video Part 4 (30 items)
In the app: autosaved print options, search, bulk accept, deep links, local money format, a short hint.
Server code (not connected to the app): request limit, signed URLs, field encryption, audit log table.
Hosting settings, not done: WAF, DDoS protection, admin gateway, egress control.
Needs login first: account enumeration protection, device sessions.
Not added: SSRF protection (server fetches no links), mutual TLS, onboarding tour,
progressive disclosure, multi-step form, command palette, tooltips beyond one button,
multi-region, customer quotas, cache stampede, priority queues, event streaming,
archival, service discovery, separate pools, materialized views.

# Payments and device search
Added: UPI ID, payment QR upload, UPI app link, copy buttons, reference and screenshot,
manual verification, cash. Bluetooth and USB search use browser APIs (not tested on a device).
Not possible in a web page: Wi-Fi network or printer scanning. Needs the Android app.
Demo only: each phone has its own data. Do not take real payments with it.
