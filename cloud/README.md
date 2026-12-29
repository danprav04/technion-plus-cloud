# TechniOne Cloud

הצד השרתי ואפליקציית ה־PWA של מערכת הסנכרון האישית עבור התוסף **TechniOne** (לשעבר Technion++), בנוי לפריסה חינמית לחלוטין על גבי חשבון **Cloudflare Free** (**Workers + D1 + Workers Static Assets + Cron Triggers**), עם תמיכה בהתראות **Web Push (VAPID)** וסנכרון אוטונומי של מודל מהענן.

## דרישות מוקדמות

- Node.js 22+
- חשבון **Cloudflare חינמי** (ללא צורך בדומיין משלכם — Cloudflare נותן כתובת `https://technion-plus-cloud.<your-subdomain>.workers.dev` בחינם; ניתן גם לחבר דומיין אישי אם יש)

## פריסה לחשבון Cloudflare החינמי שלכם

1. התקינו תלויות והעתיקו את קובץ התצורה לדוגמה:
   ```bash
   cd cloud
   npm install
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   *(ב־Windows PowerShell: `Copy-Item wrangler.example.jsonc wrangler.jsonc`)*

2. התחברו לחשבון ה־Cloudflare שלכם דרך Wrangler:
   ```bash
   npx wrangler login
   ```

3. צרו מסד נתונים D1 חינמי בחשבון שלכם:
   ```bash
   npx wrangler d1 create technion-plus-db
   ```
   העתיקו את ה־`database_id` שהודפס והדביקו אותו במקום `REPLACE_WITH_D1_ID` בתוך `cloud/wrangler.jsonc`.
   *(מומלץ גם לעדכן את `VAPID_SUBJECT` לכתובת המייל שלכם, למשל `mailto:you@example.com`.)*

4. הריצו את המיגרציות על מסד הנתונים המרוחק (`0001_init.sql`, `0002_push.sql`, `0003_cloud_feeds.sql`):
   ```bash
   npm run db:migrate:remote
   ```

5. הגדירו את סודות ה־Worker (נשמרים מוצפנים ב־Cloudflare בלבד ולא בקוד):
   ```bash
   # 1. בחרו טוקן סנכרון אישי חזק (למשל באמצעות node):
   node -e "console.log('tpp_' + require('crypto').randomBytes(24).toString('base64url'))"
   npx wrangler secret put SYNC_TOKEN

   # 2. צרו מפתחות VAPID עבור התראות Push:
   npm run vapid:gen
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY

   # 3. מפתח הצפנה (AES-256-GCM) עבור שמירת קישור לוח השנה של מודל:
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   npx wrangler secret put FEED_ENCRYPTION_KEY
   ```

6. פרסו את ה־Worker ואת אפליקציית ה־PWA:
   ```bash
   npm run deploy
   ```
   בסיום הפריסה Wrangler ידפיס את הכתובת האישית שלכם, למשל:
   `https://technion-plus-cloud.<your-subdomain>.workers.dev`
   בנוסף, יופעל אוטומטית ה־Cron Trigger (`*/30 * * * *`) לסנכרון מודל והתראות דדליין כל 30 דקות.

### אופציונלי: חיבור דומיין אישי (Custom Domain)

אם יש לכם דומיין המנוהל באותו חשבון Cloudflare, הסירו את ההערה מבלוק `routes` ב־`cloud/wrangler.jsonc` והחליפו לכתובת הרצויה:

```jsonc
"routes": [
  {
    "pattern": "technionpp.yourdomain.com",
    "custom_domain": true
  }
],
```

הריצו שוב `npm run deploy` — Cloudflare יצור אוטומטית את רשומת ה־DNS ותעודת ה־SSL עבור הדומיין שלכם.

## חיבור התוסף והנייד (PWA + QR)

1. פתחו את **הגדרות** התוסף בדפדפן ← **סנכרון לענן (Cloudflare)**.
2. סמנו **הפעל סנכרון לענן**, הזינו את כתובת ה־Worker שלכם (מ־שלב 6) ואת ה־`SYNC_TOKEN` שבחרתם, ולחצו **שמור שינויים** ← **בדיקת חיבור** ← **סנכרן עכשיו**.
3. לחיבור מהיר בנייד בלי להקליד את הטוקן: לחצו על **הצג קוד QR לנייד** בהגדרות התוסף וסרקו אותו במצלמת הטלפון (או דרך כפתור **סריקת קוד QR** במסך ההתחברות של האפליקציה).

### התקנת האפליקציה והתראות בנייד

- **Android (Chrome / Edge / Brave):** פתחו את כתובת ה־Worker שלכם ← התחברו (או סרקו QR) ← ב**סטטוס והגדרות** לחצו על **התקן אפליקציה** ← **הפעל התראות במכשיר זה**.
- **iOS / iPadOS (Safari 16.4+):** פתחו את כתובת ה־Worker שלכם ב־**Safari** ← לחצו **Share** ← **הוסף למסך הבית (Add to Home Screen)** ← פתחו את האפליקציה **מתוך מסך הבית** ← סרקו QR או הדביקו טוקן ← ב**סטטוס והגדרות** לחצו על **הפעל התראות במכשיר זה**.

## פיתוח והרצה מקומית

```bash
cd cloud
npm install
cp .dev.vars.example .dev.vars
npm run vapid:gen
# העתיקו את VAPID_PUBLIC_KEY ו-VAPID_PRIVATE_KEY לתוך .dev.vars
# והגדירו FEED_ENCRYPTION_KEY אקראי (32 בתים base64url) ב-.dev.vars
npm run icons
npm run db:migrate:local
npm run typecheck
npm run dev
```

ברירת המחדל של הטוקן המקומי ב־`.dev.vars.example` היא `dev-token-change-me`.
