# Self-Hosting TechniOne Cloud on Cloudflare (Free Tier)

> **Optional feature:** TechniOne works **100% locally in your browser** without any cloud account or server. Set up TechniOne Cloud only if you want automatic sync to your phone (PWA), two-way done/pin status, autonomous Moodle updates when your PC is off, or Web Push deadline reminders.

TechniOne Cloud runs for **\$0/month** on your own **Cloudflare Free** account (**Workers + D1 SQLite + Static Assets + Cron Triggers**) with a free `https://technion-plus-cloud.<your-subdomain>.workers.dev` URL — no credit card and no custom domain required.

Your data stays strictly inside **your own** Cloudflare account. TechniOne **never** uploads your Technion password or ID number.

---

## Prerequisites

- [Node.js 22+](https://nodejs.org/) (`node -v` to check)
- A free [Cloudflare account](https://dash.cloudflare.com/sign-up)

---

## Option 1 — One-Command Automated Setup (Recommended)

This script logs you into Cloudflare, creates (or reuses) your D1 database, runs all database migrations, generates and securely uploads all 4 encrypted Worker secrets, deploys your Worker & PWA, and prints your ready-to-paste **Worker URL** and **Access Token (`SYNC_TOKEN`)**.

**macOS / Linux:**

```bash
git clone https://github.com/danprav04/technion-plus-cloud.git && cd technion-plus-cloud/cloud && npm install && npm run setup
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/danprav04/technion-plus-cloud.git; cd technion-plus-cloud\cloud; npm install; npm run setup
```

What the script handles for you:
1. Copies `wrangler.example.jsonc` to `wrangler.jsonc` (gitignored, stays only on your machine).
2. Opens your browser for `wrangler login` if you are not signed in yet.
   *(If this is your first Worker, Cloudflare will ask you to choose a free `*.workers.dev` subdomain in the dashboard.)*
3. Creates a free D1 database named `technion-plus-db` (or reuses it if it already exists) and writes its `database_id` into `wrangler.jsonc`.
4. Optionally asks for your contact email for Web Push notifications (`VAPID_SUBJECT`). You can press **Enter** to skip.
5. Applies all database migrations (`0001_init.sql` through `0006_schedule.sql`) using the `DB` binding.
6. Generates strong cryptographic secrets and uploads them directly to Cloudflare via stdin (never saved to git or printed in shell history):
   - `SYNC_TOKEN` — personal access token used by the extension and phone PWA
   - `VAPID_PUBLIC_KEY` & `VAPID_PRIVATE_KEY` — Web Push notification keys
   - `FEED_ENCRYPTION_KEY` — AES-256-GCM key for encrypting your optional read-only Moodle iCalendar token at rest in D1
7. Deploys the Worker + PWA and prints your live URL and `SYNC_TOKEN`.

> **Safe to re-run:** If you run `npm run setup` again later, it preserves existing secrets on Cloudflare (so your extension and phone stay paired) and only applies new migrations and deploys updates. Pass `npm run setup -- --rotate-secrets` only if you intentionally want to replace all secrets.

---

## Option 2 — Manual Step-by-Step Setup

Use this option if you prefer running each Wrangler command yourself.

1. Clone the repo and install dependencies:
   ```bash
   git clone https://github.com/danprav04/technion-plus-cloud.git
   cd technion-plus-cloud/cloud
   npm install
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   *(Windows PowerShell: `Copy-Item wrangler.example.jsonc wrangler.jsonc`)*

2. Sign in to Cloudflare:
   ```bash
   npx wrangler login
   ```

3. Create your free D1 database:
   ```bash
   npx wrangler d1 create technion-plus-db
   ```
   Copy the returned `database_id` into `cloud/wrangler.jsonc` (replacing `REPLACE_WITH_D1_ID`). Optionally replace `VAPID_SUBJECT` (`mailto:you@example.com`) with your email.

4. Apply all D1 migrations remotely (`0001`–`0006`):
   ```bash
   npm run db:migrate:remote
   ```

5. Generate and upload your Worker secrets:
   ```bash
   # 1. Personal access token (save this value for the extension!)
   node -e "console.log('tpp_' + require('crypto').randomBytes(24).toString('base64url'))"
   npx wrangler secret put SYNC_TOKEN

   # 2. Web Push VAPID keys (optional, required only for push notifications)
   npm run vapid:gen
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY

   # 3. AES-256-GCM encryption key (optional, required only for autonomous Moodle cloud sync)
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   npx wrangler secret put FEED_ENCRYPTION_KEY
   ```

6. Deploy to Cloudflare:
   ```bash
   npm run deploy
   ```
   Wrangler prints your live URL: `https://technion-plus-cloud.<your-subdomain>.workers.dev`.

---

## Option 3 — Fork + "Deploy to Cloudflare" Button (Zero Local CLI)

This repository keeps `cloud/wrangler.jsonc` gitignored so maintainers can keep personal `database_id` values and custom domains out of git. If you prefer deploying from the browser without installing Node.js locally:

1. Fork `danprav04/technion-plus-cloud` on GitHub.
2. In your fork, copy `cloud/wrangler.example.jsonc` to `cloud/wrangler.jsonc` (remove `cloud/wrangler.jsonc` from `.gitignore` in your fork if pushing via git, or create the file directly in GitHub's web editor).
3. Open Cloudflare's deploy URL with your fork:
   `https://deploy.workers.cloudflare.com/?url=https://github.com/<YOUR_USERNAME>/technion-plus-cloud/tree/main/cloud`
4. Cloudflare automatically provisions the D1 database, prompts you for `SYNC_TOKEN` (and optional secrets defined in `cloud/.dev.vars.example`, with setup descriptions from `cloud/package.json`), runs the `DB` migrations, and deploys the Worker.

> **Note:** `SYNC_TOKEN` is the only secret required for basic sync. `VAPID_*` (push notifications) and `FEED_ENCRYPTION_KEY` (must be 32 random bytes encoded as base64url, for autonomous Moodle cloud sync) are optional and can be added later in **Cloudflare Dashboard → Workers & Pages → your Worker → Settings → Variables and Secrets**.

---

## Connect the TechniOne Extension

1. Click the **TechniOne** icon in Chrome → click the **Settings** gear icon → open the **TechniOne Cloud** tab.
2. Turn on **הפעל סנכרון עם TechniOne Cloud**.
3. Paste your **Worker URL** (`https://technion-plus-cloud.<your-subdomain>.workers.dev`) and **`SYNC_TOKEN`**.
4. *(Optional)* Turn on **סנכרון אוטונומי של מודל מהענן** only if you want your read-only Moodle iCalendar feed token stored encrypted (AES-256-GCM) in your D1 database so Cloudflare keeps Moodle synced every 30 minutes even when your PC is off. Leave it off if you only want sync while your browser is open.
5. Click **שמור הגדרות** → **בדיקת חיבור** → **סנכרן עכשיו**.

---

## Pair Your Phone & Install the PWA

1. In TechniOne **Settings → TechniOne Cloud**, click **קוד QR לנייד**.
2. Scan the QR code with your phone camera (opens your PWA and signs in automatically) — never share a screenshot of this QR code because it contains your `SYNC_TOKEN`.
3. Install to Home Screen:
   - **Android (Chrome / Edge / Brave):** Tap **התקן אפליקציה** in the PWA settings, then **הפעל התראות במכשיר זה**.
   - **iOS / iPadOS (Safari 16.4+):** Open your Worker URL in **Safari** → **Share** → **Add to Home Screen** → open the installed icon → scan QR or paste `SYNC_TOKEN` → tap **הפעל התראות במכשיר זה**.

---

## Optional: Custom Domain

If you manage a domain in the same Cloudflare account, uncomment the `routes` block in `cloud/wrangler.jsonc`, set `"pattern"` to your subdomain (e.g. `technione.yourdomain.com`), and run `npm run deploy`. Cloudflare creates the DNS record and TLS certificate automatically.

---

## Updating Later

```bash
cd technion-plus-cloud
git pull
cd cloud
npm install
npm run db:migrate:remote
npm run deploy
```

---

## Troubleshooting

- **`You must choose a workers.dev subdomain`:** Open [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → pick a free subdomain once, then re-run `npm run setup`.
- **401 Unauthorized in the extension:** Verify `SYNC_TOKEN` matches the secret uploaded to Cloudflare with no extra spaces. If you forgot it, run `npx wrangler secret put SYNC_TOKEN` to set a new one and update the extension.
- **Push notifications unavailable:** Make sure `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set on the Worker, and on iOS make sure the app is opened from the Home Screen icon (Safari 16.4+).
- **Autonomous Moodle sync skipped:** Verify `FEED_ENCRYPTION_KEY` is a 32-byte base64url string and the toggle **סנכרון אוטונומי של מודל מהענן** is turned on in the extension.

---

## Remove / Delete Your Cloud Deployment

1. Turn off **הפעל סנכרון עם TechniOne Cloud** in the extension (TechniOne immediately returns to local-only mode with all your local data intact).
2. In **Cloudflare Dashboard → Workers & Pages**, delete the `technion-plus-cloud` Worker.
3. In **Storage & Databases → D1 SQLite Database**, delete `technion-plus-db`.

---

## תקציר מהיר בעברית

- **הענן אופציונלי לחלוטין:** התוסף עובד באופן מלא מקומית בדפדפן גם בלי שום פריסה בענן.
- **פריסה בפקודה אחת (חינם ב־Cloudflare Free, ללא כרטיס אשראי):**
  - **Windows PowerShell:**
    ```powershell
    git clone https://github.com/danprav04/technion-plus-cloud.git; cd technion-plus-cloud\cloud; npm install; npm run setup
    ```
  - **macOS / Linux:**
    ```bash
    git clone https://github.com/danprav04/technion-plus-cloud.git && cd technion-plus-cloud/cloud && npm install && npm run setup
    ```
- הסקריפט פותח התחברות לדפדפן, יוצר את מסד הנתונים D1, מריץ את כל 6 המיגרציות, מייצר ומעלה מוצפן את כל הסודות (`SYNC_TOKEN`, מפתחות `VAPID` להתראות ו־`FEED_ENCRYPTION_KEY`), פורס את השרת וה־PWA, ומדפיס בסוף את **כתובת ה־Worker** ואת **אסימון הגישה (`SYNC_TOKEN`)**.
- הדביקו את שני הערכים ב־**הגדרות ← TechniOne Cloud**, הפעילו את המתג, ולחצו **שמור הגדרות ← בדיקת חיבור ← סנכרן עכשיו**.
- סיסמאות ומספר הזהות של הטכניון **לעולם לא נשלחים לענן**.
