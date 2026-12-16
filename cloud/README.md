# Technion++ Cloud

הצד השרתי ואפליקציית ה־PWA של מערכת הסנכרון האישית עבור התוסף **Technion++**, בנוי לפריסה חינמית על גבי **Cloudflare Workers + D1 + Workers Static Assets**, עם תמיכה בהתראות **Web Push (VAPID)** ותזמוני דדליינים אוטומטיים (**Cron Triggers**).

כתובת הייצור המוגדרת ב־`wrangler.jsonc`: `https://technionpp.danprav.me`

## דרישות מוקדמות

- Node.js 22+
- חשבון Cloudflare (תוכנית חינמית מספיקה לחלוטין)

## פיתוח והרצה מקומית

```powershell
cd cloud
npm install
Copy-Item .dev.vars.example .dev.vars
npm run vapid:gen
# העתיקו את VAPID_PUBLIC_KEY ו-VAPID_PRIVATE_KEY מתוך הפלט לתוך .dev.vars
npm run icons
npm run db:migrate:local
npm run typecheck
npm run dev
```

ברירת המחדל של הטוקן המקומי ב־`.dev.vars` היא `dev-token-change-me`.

## פריסה ל־Cloudflare

1. התחברו ל־Cloudflare עם Wrangler:
   ```powershell
   npx wrangler login
   ```
2. (אם טרם נוצר מסד נתונים) צרו מסד D1 ועדכנו את `database_id` ב־`wrangler.jsonc`:
   ```powershell
   npx wrangler d1 create technion-plus-db
   ```
3. הריצו את המיגרציות על מסד הנתונים המרוחק (`0001_init.sql`, `0002_push.sql`, `0003_cloud_feeds.sql`):
   ```powershell
   npm run db:migrate:remote
   ```
4. הגדירו את סודות ה־Worker (טוקן סנכרון, מפתחות VAPID, ומפתח הצפנה להזנת Moodle):
   ```powershell
   npx wrangler secret put SYNC_TOKEN
   npm run vapid:gen
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   npx wrangler secret put FEED_ENCRYPTION_KEY
   ```
   (משתנה `VAPID_SUBJECT` כבר מוגדר תחת `vars` ב־`wrangler.jsonc` כ־`mailto:admin@danprav.me`.)
5. פרסו את ה־Worker ואת אפליקציית ה־PWA:
   ```powershell
   npm run deploy
   ```

Cloudflare יחבר אוטומטית את הדומיין `technionpp.danprav.me` ואת ה־Cron Trigger (`*/30 * * * *`) לבדיקת דדליינים קרובים כל 30 דקות.
הזינו את הכתובת `https://technionpp.danprav.me` ואת ה־`SYNC_TOKEN` בהגדרות של תוסף Technion++ בדפדפן.

## התקנת האפליקציה (PWA) והתראות בנייד

### Android (Chrome / Edge / Brave)
1. פתחו את `https://technionpp.danprav.me` בדפדפן והתחברו עם הטוקן האישי.
2. במסך **סטטוס והגדרות**, לחצו על **התקן אפליקציה** (או מתפריט הדפדפן ⋮ ← **התקן אפליקציה** / **הוסף למסך הבית**).
3. לחצו על **הפעל התראות במכשיר זה** ואשרו הרשאה.

### iOS / iPadOS (Safari 16.4+)
1. פתחו את `https://technionpp.danprav.me` בדפדפן **Safari** והתחברו עם הטוקן האישי.
2. לחצו על כפתור השיתוף (**Share**) בתחתית המסך ← **הוסף למסך הבית** (**Add to Home Screen**).
3. פתחו את האפליקציה **מתוך מסך הבית**, היכנסו ל**סטטוס והגדרות**, ולחצו על **הפעל התראות במכשיר זה**.
