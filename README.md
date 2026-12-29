# TechniOne & TechniOne Cloud

**TechniOne** is a modern RTL Hebrew browser extension for Technion students (a clean Preact + TypeScript rewrite based on [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus)) that works **100% locally without any cloud server**. For students who also want phone access, two-way completion sync, autonomous Moodle updates, and Web Push reminders, the optional **TechniOne Cloud** companion self-hosts for **\$0/month** on your own **Cloudflare Free** account (**Workers + D1 + Cron Triggers**).

## Architecture

| Directory | Description |
| :--- | :--- |
| [`extension/`](./extension) | **TechniOne** MV3 Chromium extension (Preact, TypeScript, Vite 8) with a lean 360px dashboard popup, unified Hub tab (assignments, GPA calculator, PDF dark-to-light inverter, recordings, print, downloads, campus buses/food/links, settings), optional background cloud sync, bidirectional done/pin sync, offline QR pairing, and legacy-compatible JSON backup/restore. |
| [`cloud/`](./cloud) | Optional Cloudflare Worker API + D1 database + RTL Hebrew PWA dashboard (assignments timeline, GPA calculator, exams, schedule, offline cache, persistent sessions, QR login scanner, autonomous Moodle Cron sync, and VAPID Web Push notifications). |
| [`docs/CLOUDFLARE_DEPLOY.md`](./docs/CLOUDFLARE_DEPLOY.md) | Step-by-step guide to deploying your own free Cloudflare instance (1-command automated setup, manual CLI, and fork deploy button options). |
| [`docs/PRIVACY.md`](./docs/PRIVACY.md) | Privacy policy covering local-only defaults, external endpoints, and Chrome Web Store Limited Use compliance. |
| [`CHROMEWEBSTORE.md`](./CHROMEWEBSTORE.md) | Chrome Web Store listing copy, permission justifications, data disclosures, and pre-submission checklist. |
| [`SYNC_CONTRACT.md`](./SYNC_CONTRACT.md) | Shared JSON API contract between the extension and the Cloudflare Worker. |

## Features

- **Works Fully Without the Cloud:** Assignments (Moodle, CS GR++, WeBWorK, personal tasks), GPA calculator, dark-to-light PDF inverter, Panopto/Moodle/SAP enhancements, batch downloads, campus buses/food/links, and JSON backup/restore all work locally with zero cloud setup.
- **\$0/Month Self-Hosting (Optional):** Runs entirely within Cloudflare's free tier (Workers, D1 SQLite, Static Assets, and 30-minute Cron Triggers) using your free `*.workers.dev` URL — no credit card or custom domain required.
- **Automatic Sync + Autonomous Moodle Cloud Sync:** When enabled, the extension pushes Moodle, CS (`grades.cs`), WeBWorK, and user-added assignments plus course names and grades. An opt-in toggle optionally transfers your read-only Moodle iCalendar feed token (encrypted with AES-256-GCM at rest) so Cloudflare keeps Moodle synced every 30 minutes even when your PC is off. Passwords and ID numbers are never uploaded.
- **Two-Way Status:** Marking an assignment done or pinned on your phone syncs back into the browser extension automatically.
- **Offline QR Pairing & Persistent Login:** Generate a pairing QR code locally inside the extension Settings page and scan it with your phone camera or the PWA's built-in QR scanner.
- **Web Push Notifications:** Real VAPID push notifications on Android, Desktop, and iOS (installed PWA) for new assignments and configurable upcoming deadline reminders (24h / 3h / 1h).

---

## Quick Start — Optional Cloudflare Self-Hosting

Full guide (including manual commands, fork deploy button, troubleshooting, custom domain, and Hebrew summary): **[`docs/CLOUDFLARE_DEPLOY.md`](./docs/CLOUDFLARE_DEPLOY.md)**

### One-Command Automated Setup (Recommended)

Requires [Node.js 22+](https://nodejs.org/) and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account:

**macOS / Linux:**
```bash
git clone https://github.com/danprav04/technion-plus-cloud.git && cd technion-plus-cloud/cloud && npm install && npm run setup
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/danprav04/technion-plus-cloud.git; cd technion-plus-cloud\cloud; npm install; npm run setup
```

The script signs you in via Wrangler, creates (or reuses) your D1 database, applies all 6 migrations (`0001`–`0006`), generates and securely uploads `SYNC_TOKEN`, VAPID keys, and `FEED_ENCRYPTION_KEY`, deploys your Worker & PWA, and prints the exact **Worker URL** and **`SYNC_TOKEN`** to paste into **TechniOne → Settings → TechniOne Cloud**.

For Hebrew deployment instructions and local development commands, see [`cloud/README.md`](./cloud/README.md).

---

## Build & Load the Extension

```bash
cd extension
npm ci
npm run prod
```

1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `extension/dist`.
2. *(Optional)* If you already use the official Chrome Web Store version of Technion++, disable it after transferring your settings so both extensions don't auto-login at once.
3. *(Optional)* To connect your self-hosted cloud, open **Settings (הגדרות וסנכרון)** → **TechniOne Cloud**, enable sync, paste your Worker URL and `SYNC_TOKEN`, and click **שמור הגדרות** → **בדיקת חיבור** → **סנכרן עכשיו**.

## Attribution & License

`extension/` is based on [TheBooker66/Technion-Plus-Plus](https://github.com/TheBooker66/Technion-Plus-Plus) (GPL-3.0).

