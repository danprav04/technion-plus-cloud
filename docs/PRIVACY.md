# Privacy Policy — TechniOne / מדיניות פרטיות — TechniOne

> **Last updated / עודכן לאחרונה:** 2026-12-31

TechniOne is an unofficial, open-source browser extension for Technion students (based on [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus), GPL-3.0). It is not affiliated with, endorsed by, or maintained by the Technion – Israel Institute of Technology.

**TechniOne has no developer-operated backend server, no analytics, no advertising, and no tracking.** All core features work locally in your browser without creating any cloud account.

---

## English

### 1. What Data TechniOne Handles

Depending on which features you use or explicitly enable, TechniOne may process and store locally in Chrome (`chrome.storage.local`):

- **Optional auto-login credentials:** Your Technion username, email domain choice (`@campus.technion.ac.il` or `@technion.ac.il`), password, and 9-digit Israeli ID number (used only for optional CS GR++ calendar sync and print-email presets).
- **Course, assignment & grade data:** Moodle, CS (GR++), WeBWorK, and personally added assignments, completion/pin states, course numbers/names, and grades scraped from `grades.technion.ac.il` or imported/entered into the GPA calculator.
- **Calendar feed tokens (optional):** Moodle iCalendar export parameters (`userid` and `authtoken`) and CS GR++ calendar password (14 characters).
- **Preferences & campus settings:** Theme, notification toggles/volume, Moodle/Panopto display preferences, selected bus station ID, and optional custom quick-jump link.
- **Optional self-hosted cloud sync settings (off by default):** Your own Cloudflare Worker URL and personal access token (`SYNC_TOKEN`).

### 2. How Data Is Stored & Exported

- **Local browser storage only (`chrome.storage.local`):** By default, 100% of your data stays on your device inside Chrome's extension-isolated local storage. TechniOne does **not** use `chrome.storage.sync`.
- **Legacy credential compatibility note:** For compatibility with Technion++ JSON backups, locally saved passwords and ID numbers use reversible XOR encoding rather than a separate vault password. They stay isolated to your browser profile and are sent only over HTTPS directly to Technion/Microsoft sign-in pages when auto-login is enabled.
- **JSON backup exports:** By default, **Export JSON Backup** **excludes** passwords, Israeli ID numbers, CS calendar passwords, Moodle iCal tokens, and Cloud Sync tokens. Users can explicitly opt in (with an in-UI warning) to include sensitive fields for full backup/migration.
- **Optional self-hosted cloud (`TechniOne Cloud`):** Disabled by default. When you explicitly enable it and enter your own Cloudflare Worker URL + token, assignments, course names, grades, and done/pin states sync over **HTTPS** (`http://localhost` / `http://127.0.0.1` permitted only for local development) strictly to **your own** Cloudflare account (Worker + D1 database).
  - **Technion passwords, Israeli ID numbers, CS calendar passwords, and browser session cookies are never uploaded to TechniOne Cloud.**
  - Clicking **Sync Grades** in your personal PWA sends a `sync_grades` remote command allowing your extension to open `grades.technion.ac.il` in a background tab (using your browser session or enabled auto-login) and push the updated grades back to your Worker.
  - Your read-only Moodle iCalendar auth token (`userid` + `authtoken`) is uploaded **only** if you explicitly turn on the separate opt-in **Autonomous Moodle Cloud Sync** toggle (default: **OFF**) and confirm the disclosure prompt. It is encrypted with **AES-256-GCM** using your own `FEED_ENCRYPTION_KEY` before being stored in your D1 database. Toggling it off removes it from the server on the next sync.

### 3. External Services Contacted

| Service | When Contacted | Data Sent |
| :--- | :--- | :--- |
| `https://moodle26..30.technion.ac.il/*`, `https://grades.technion.ac.il/*`, `https://grades.cs.technion.ac.il/*`, `https://portalex.technion.ac.il/*`, `https://students.technion.ac.il/*`, `https://webwork.technion.ac.il/*` | Core portal features, assignments, grade sync, SAP course lookup, and optional auto-login | Session requests, public course numbers (SAP OData with `credentials: "omit"`), CS calendar ID + token (if enabled), and credentials only during user-enabled auto-login over HTTPS |
| `https://panoptotech.cloud.panopto.eu/*` | Only when visiting Panopto pages or downloading a lecture | Standard same-origin/download requests |
| `https://login.microsoftonline.com/*` *(optional permission)* | Only after the user explicitly grants optional host permission for Technion Microsoft SSO auto-login | Technion email/password submitted directly to Microsoft's official HTTPS login form |
| `https://curlbus.app/*` *(optional permission)* | Only after the user enables campus timings and explicitly grants optional host permission | Numeric bus station ID only (no personal data) |
| `https://cheesefork.cf/*` | Only when the user checks "Show histograms & reviews" on SAP course pages | Numeric course ID via embedded iframe only |
| **Your own Cloudflare Worker URL** *(optional, off by default)* | Only when the user enables TechniOne Cloud and configures their own Worker URL + token | Assignments, course names, grades, done/pin states, and (only if separately opted in) AES-256-GCM encrypted read-only Moodle iCal token |

TechniOne does **not** include any developer backend, remote code, analytics, ad SDKs, or third-party trackers.

### 4. Chrome Web Store Limited Use Compliance

The use of information received from Google APIs and browser extension permissions will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. Specifically, TechniOne **never**:

- Sells or transfers user data to third parties, data brokers, or information resellers
- Uses user data for personalized advertising
- Uses user data for creditworthiness or lending purposes
- Allows humans to read user data (the developer has zero access to user data)
- Collects unrelated web browsing history

### 5. Retention, User Controls & Deletion

- **Local data:** Stored on your device until you edit it, clear extension storage, or uninstall TechniOne (uninstalling deletes all local extension data).
- **Optional permissions:** You can revoke access to `login.microsoftonline.com` or `curlbus.app` at any time via Chrome's extension site-access settings.
- **Cloud data deletion:** You can permanently erase all synced data from your Cloudflare D1 database (assignments, courses, grades, schedules, exams, encrypted Moodle feed, logs, and push subscriptions) at any time via **Settings → TechniOne Cloud → Delete All Cloud Data**, via the **Delete All from Cloud** button in the PWA, or via `POST /api/data/wipe` with `{"confirm": "DELETE_ALL_DATA"}`. Disabling TechniOne Cloud immediately stops all sync requests and hides cached cloud items.

### 6. Changes & Contact

Material changes to these practices will be updated in this document and noted in release notes.

- **Support / Privacy / Security Issues:** https://github.com/danprav04/technion-plus-cloud/issues
- **Publisher Contact Email:** Listed on the official Chrome Web Store listing page.

---

## עברית

TechniOne הוא תוסף קוד פתוח בלתי רשמי לסטודנטים בטכניון (מבוסס על [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus), ברישיון GPL-3.0). התוסף אינו קשור, ממומן או נתמך על ידי הטכניון.

**ל־TechniOne אין שרת של המפתח, אין אנליטיקס, אין פרסומות ואין מעקב.** כל היכולות המרכזיות פועלות מקומית בדפדפן ללא חשבון ענן.

### 1. איזה מידע התוסף מעבד ושומר מקומית

- **פרטי התחברות (אופציונלי, לחיבור אוטומטי):** שם משתמש טכניוני, סיומת מייל (`campus` / `technion`), סיסמה ומספר זהות (9 ספרות — עבור יומן GR++ וקיצורי הדפסה בלבד).
- **מטלות, קורסים וציונים:** מטלות ממודל, GR++, WeBWorK ומטלות אישיות, שמות קורסים וציונים מ־`grades.technion.ac.il` או שהוזנו במחשבון הממוצע.
- **אסימוני יומן (אופציונלי):** אסימון ייצוא iCal של מודל (`userid` ו־`authtoken`) וסיסמת יומן GR++.
- **העדפות:** ערכת נושא, התראות, עיצוב מודל/Panopto, תחנת אוטובוס וקישור מהיר מותאם אישית.
- **הגדרות ענן עצמאי (אופציונלי, כבוי כברירת מחדל):** כתובת Worker אישית ב־Cloudflare ו־`SYNC_TOKEN`.

### 2. אחסון מקומי, גיבויים וסנכרון ענן

- **מקומית בלבד (`chrome.storage.local`):** כברירת מחדל כל המידע נשאר במכשיר שלך בלבד. התוסף אינו משתמש ב־`chrome.storage.sync`.
- **ייצוא גיבוי JSON:** כברירת מחדל, הקובץ המיוצא **אינו כולל** סיסמאות, מספר זהות, סיסמת GR++, אסימון Moodle או אסימון ענן (ניתן לכלול אותם רק בסימון תיבה מפורש מלווה באזהרה).
- **הרשאות אופציונליות:** גישה ל־`login.microsoftonline.com` (להתחברות Microsoft SSO אוטומטית) ול־`curlbus.app` (לזמני אוטובוסים) מבוקשת רק בהפעלה יזומה של המשתמש וניתנת לביטול בכל עת.
- **ענן אישי אופציונלי (TechniOne Cloud):** כבוי כברירת מחדל. בהפעלה מפורשת מסונכרנים מטלות, שמות קורסים, ציונים ומצבי ביצוע/נעיצה ב־HTTPS לשרת Cloudflare האישי שלך בלבד. סיסמאות, תעודת זהות, סיסמת GR++ ועוגיות **אינם נשלחים לעולם**. אסימון iCal לקריאה בלבד של מודל נשלח **רק** אם הפעלת במפורש את **סנכרון אוטונומי של מודל מהענן** (כבוי כברירת מחדל), ומוצפן ב־**AES-256-GCM** לפני השמירה ב־D1 שלך.
- **מחיקת מידע:** הסרת התוסף מוחקת את כל המידע המקומי. מחיקת **כל** הנתונים מהענן זמינה בלחיצה אחת דרך **הגדרות ← TechniOne Cloud ← מחק את כל הנתונים בענן**, דרך ה־PWA, או דרך `POST /api/data/wipe`.

### 3. עמידה במדיניות Limited Use של Chrome Web Store

השימוש במידע המתקבל מהרשאות הדפדפן עומד במלואו במדיניות נתוני המשתמשים של Chrome Web Store, לרבות דרישות השימוש המוגבל (Limited Use). TechniOne לעולם אינו מוכר נתונים, אינו מעביר אותם לצד ג' או לברוקרי מידע, אינו משתמש בהם לפרסום מותאם אישית או לדירוג אשראי, ואינו אוסף היסטוריית גלישה לא קשורה.

### 4. יצירת קשר

- **תמיכה, שאלות פרטיות ודיווח על תקלות/אבטחה:** https://github.com/danprav04/technion-plus-cloud/issues
- **מייל מפרסם:** מופיע בעמוד התוסף הרשמי ב־Chrome Web Store.
