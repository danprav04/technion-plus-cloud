# TechniOne & TechniOne Cloud

Automatic cloud sync and a modern RTL Hebrew Progressive Web App (PWA) for the **TechniOne** browser extension (a clean Preact + TypeScript rewrite based on [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus)), designed to be self-hosted for **$0/month** on your own **Cloudflare Free** account (**Workers + D1 + Cron Triggers**).

## Architecture

| Directory | Description |
| :--- | :--- |
| [`extension/`](./extension) | **TechniOne** MV3 Chromium extension (Preact, TypeScript, Vite 8) with a lean 360px dashboard popup, unified Hub tab (assignments, GPA calculator, PDF dark-to-light inverter, recordings, print, downloads, campus buses/food/links, settings), automatic background cloud sync, bidirectional done/pin sync, offline QR pairing, and legacy-compatible JSON backup/restore. |
| [`cloud/`](./cloud) | Cloudflare Worker API + D1 database + RTL Hebrew PWA dashboard (assignments timeline, GPA calculator, offline cache, persistent sessions, QR login scanner, autonomous Moodle Cron sync, and VAPID Web Push notifications). |
| [`SYNC_CONTRACT.md`](./SYNC_CONTRACT.md) | Shared JSON API contract between the extension and the Cloudflare Worker. |

## Features

- **100% Free Self-Hosting:** Runs entirely within Cloudflare's free tier (Workers, D1 SQLite, Static Assets, and 30-minute Cron Triggers) using your free `*.workers.dev` URL — no credit card or custom domain required.
- **Automatic Sync + Autonomous Moodle Cloud Sync:** The extension pushes Moodle, CS (`grades.cs`), WeBWorK, and user-added assignments plus course names and grades. It also optionally transfers your read-only Moodle iCalendar feed token (encrypted with AES-256-GCM at rest) so Cloudflare keeps Moodle synced every 30 minutes even when your PC is off. Passwords and Microsoft credentials are never uploaded.
- **Two-Way Status:** Marking an assignment done or pinned on your phone syncs back into the browser extension automatically.
- **Offline QR Pairing & Persistent Login:** Generate a pairing QR code locally inside the extension Options page and scan it with your phone camera or the PWA's built-in QR scanner. Sessions persist across restarts via a 1-year `HttpOnly` HMAC cookie, `IndexedDB`, and `localStorage`.
- **Web Push Notifications:** Real VAPID push notifications on Android, Desktop, and iOS (installed PWA) for new assignments and configurable upcoming deadline reminders (24h / 3h / 1h).

---

## Self-Hosting Guide (Your Own Free Cloudflare Account)

### Prerequisites
- [Node.js](https://nodejs.org/) 22+
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account

### Step 1: Deploy Your Own Backend & PWA on Cloudflare

1. Clone this repository and install dependencies for `cloud/`:
   ```bash
   git clone https://github.com/danprav04/technion-plus-cloud.git
   cd technion-plus-cloud/cloud
   npm install
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   *(On Windows PowerShell: `Copy-Item wrangler.example.jsonc wrangler.jsonc`)*

2. Sign in to your Cloudflare account via Wrangler:
   ```bash
   npx wrangler login
   ```
   *(If this is your first Worker on the account, Cloudflare will prompt you to pick your free `*.workers.dev` subdomain.)*

3. Create your free D1 database:
   ```bash
   npx wrangler d1 create technion-plus-db
   ```
   Copy the returned `database_id` into `cloud/wrangler.jsonc` (replacing `REPLACE_WITH_D1_ID`), and set `VAPID_SUBJECT` to your email (`mailto:you@example.com`).

4. Apply the D1 schema migrations remotely:
   ```bash
   npm run db:migrate:remote
   ```

5. Generate and upload your personal Worker secrets (stored encrypted in Cloudflare, never committed to git):
   ```bash
   # Personal sync token (save this for the extension!)
   node -e "console.log('tpp_' + require('crypto').randomBytes(24).toString('base64url'))"
   npx wrangler secret put SYNC_TOKEN

   # Web Push VAPID keys
   npm run vapid:gen
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY

   # AES-256-GCM key for encrypting the read-only Moodle iCal feed in D1
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   npx wrangler secret put FEED_ENCRYPTION_KEY
   ```

6. Deploy to Cloudflare:
   ```bash
   npm run deploy
   ```
   Wrangler will print your live PWA & API URL:
   `https://technion-plus-cloud.<your-subdomain>.workers.dev`

> **Optional — Using your own domain:** If you already manage a domain in the same Cloudflare account, uncomment the `routes` block in `cloud/wrangler.jsonc`, replace `technionpp.yourdomain.com` with your desired subdomain, and run `npm run deploy` again. Cloudflare will automatically create the DNS record and edge TLS certificate.

### Step 2: Build & Load the Extension

```bash
cd ../extension
npm ci
npm run prod
```

1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `extension/dist`.
2. *(Optional)* If you already use the official Chrome Web Store version of Technion++, disable it after transferring your settings so both extensions don't auto-login at once.
3. Open the new extension's **Options (הגדרות)** → **סנכרון לענן (Cloudflare)**:
   - Check **הפעל סנכרון לענן** (and optionally **סנכרון אוטונומי של מודל מהענן**).
   - Paste your Worker URL (`https://technion-plus-cloud.<your-subdomain>.workers.dev` or your custom domain) and your `SYNC_TOKEN`.
   - Click **שמור שינויים**, then **בדיקת חיבור** and **סנכרן עכשיו**.

### Step 3: Pair Your Phone & Install the PWA

1. In the extension's **Options**, click **הצג קוד QR לנייד**.
2. Scan the QR code with your phone camera (opens your PWA and signs in automatically) or install the PWA to your Home Screen first and tap **סריקת קוד QR מהתוסף** on the login screen.
3. Open **סטטוס והגדרות** in the PWA to enable **Web Push notifications** and test them with **שלח התראת בדיקה**.

For Hebrew deployment instructions and local development commands, see [`cloud/README.md`](./cloud/README.md).

## Attribution & License

`extension/` is based on [TheBooker66/Technion-Plus-Plus](https://github.com/TheBooker66/Technion-Plus-Plus) (GPL-3.0).
