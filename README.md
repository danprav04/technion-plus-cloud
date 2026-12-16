# Technion++ Cloud

Automatic cloud sync and a modern RTL Hebrew Progressive Web App (PWA) for the [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus) browser extension, running entirely on **Cloudflare Workers + D1 (free tier)**.

## Architecture

| Directory | Description |
| :--- | :--- |
| [`extension/`](./extension) | Fork of Technion++ (MV3, TypeScript, Vite, based on upstream commit `7a64480`) with automatic background cloud sync, bidirectional done/pin sync, and JSON settings backup/restore. |
| [`cloud/`](./cloud) | Cloudflare Worker API + D1 database + RTL Hebrew PWA dashboard (assignments timeline, GPA calculator, offline cache, and VAPID Web Push notifications with Cron deadline reminders). |
| [`SYNC_CONTRACT.md`](./SYNC_CONTRACT.md) | Shared JSON API contract between the extension and the Cloudflare Worker. |

## Features

- **Automatic Sync:** Extension pushes Moodle, CS (`grades.cs`), WeBWorK, and user-added assignments plus course names and grade-calculator entries every 30 minutes and whenever data changes. Credentials and passwords are never uploaded.
- **Two-Way Status:** Marking an assignment done/pinned in the phone PWA syncs back into Chrome storage on the next cycle.
- **Modern RTL PWA:** Dark-mode native glassmorphism UI with light/system themes, mobile bottom tab bar, swipe-to-complete, desktop `Ctrl+K` command palette, GPA trend chart, and offline support.
- **Web Push Notifications:** Real VAPID push notifications for new assignments and configurable upcoming deadline reminders (24h / 3h / 1h before due) powered by Cloudflare Cron Triggers.

## Quick Start

### 1. Build the Extension
```bash
cd extension
npm ci
npm run prod
```
Load `extension/dist` as an unpacked extension in `chrome://extensions` (Developer mode).

### 2. Deploy the Cloudflare Backend & PWA
See [`cloud/README.md`](./cloud/README.md) for full D1 migration, `SYNC_TOKEN` / VAPID secret setup, custom domain (`routes`), and `wrangler deploy` steps.

## Attribution & License

`extension/` is based on [TheBooker66/Technion-Plus-Plus](https://github.com/TheBooker66/Technion-Plus-Plus) (GPL-3.0).
