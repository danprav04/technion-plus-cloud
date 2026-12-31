# Chrome Web Store Submission Kit — TechniOne (`v5.0.5`)

Copy-paste-ready metadata, justifications, Privacy Practices answers, and reviewer instructions for submitting **`technione-5.0.5-cws.zip`** (do **NOT** upload the self-hosted `technion-plus-plus-*.zip` containing `update_url`).

---

## 1. Store Listing Copy

### Category & Language
- **Primary Language:** Hebrew (`he`) — English metadata is also localized via `_locales/en/messages.json`
- **Category:** Productivity (or Education / Workflow & Planning)
- **Privacy Policy URL:** `https://github.com/danprav04/technion-plus-cloud/blob/main/docs/PRIVACY.md`
- **Homepage URL:** `https://github.com/danprav04/technion-plus-cloud`
- **Support URL:** `https://github.com/danprav04/technion-plus-cloud/issues`

### Name & Summary (Already in `_locales/*/messages.json`)
- **English Name (32/75):** `TechniOne — Toolkit for Technion`
- **English Summary (122/132):** `Unofficial companion for Technion students: assignments, GPA calculator, portal enhancements, PDF printing & campus tools.`
- **Hebrew Name (9/75):** `TechniOne`
- **Hebrew Summary (60/132):** `הכל במקום אחד — מטלות, ממוצע, כלים והתחברות חכמה לטכניון.`

### Detailed Description — English (Copy-Paste)
```text
TechniOne is an independent, unofficial open-source companion extension built for Technion – Israel Institute of Technology students. It is not affiliated with, endorsed by, or maintained by the Technion.

Everything a Technion student uses daily — in one fast, clean, local-first workspace:

• Unified Assignments & Deadlines: Combines homework and deadlines from Moodle, CS (GR++), WeBWorK, and personal tasks, with done/pin toggles, filters, search, and optional desktop/audio notifications.
• GPA Calculator & Grade Sync: Import grades directly from the Technion Grades Portal or via CSV/PDF transcript, fetch course credit points and overlap rules from the public SAP OData catalog, and calculate weighted averages in seconds.
• Technion Portal Enhancements:
  – Moodle: Dark mode, custom accent colors, PDF-in-new-tab opening, bulk course/section file downloads, and direct SAP course links.
  – Panopto: Dark mode, extended playback speed (up to 10x) & Shift boost, 200% audio boost, PiP, timestamp copy, snapshot capture, and bulk MP4/MP3 downloads.
  – CS (GR++): Bulk file downloads, readable course-name tabs, and one-click ICS calendar password copy.
  – WeBWorK: Optional 5-minute session keepalive on open tabs.
  – SAP Course Catalog: Optional opt-in CheeseFork histogram & student review embeds.
• Academic & Campus Tools:
  – Dark-to-light PDF inverter for printing dark lecture slides on A4 paper (100% local via bundled PDF.js).
  – Download queue manager & campus printing email shortcuts.
  – Campus food opening hours and optional real-time bus arrivals (CurlBus — requests optional permission only when enabled).
• Optional Auto-Login: Save your Technion sign-in locally to streamline repetitive logins across Technion portals. Microsoft SSO access (login.microsoftonline.com) is requested as an optional permission only if you enable auto-login.
• Optional Self-Hosted Cloud Sync (Off by Default): Optionally connect your own personal Cloudflare Worker + D1 instance over HTTPS for two-way sync, mobile PWA access, and deadline reminders. Includes a one-click Delete All Cloud Data option.

Privacy & Security:
• 100% local-first: zero developer backend, zero analytics, zero ads, zero tracking.
• Passwords, Israeli ID numbers, and calendar tokens are excluded from JSON backups by default.
• Based on Technion++ (GPL-3.0). Source code & Privacy Policy: https://github.com/danprav04/technion-plus-cloud
```

### Detailed Description — Hebrew (Copy-Paste)
```text
TechniOne הוא תוסף קוד פתוח עצמאי ובלתי רשמי שנועד לסטודנטים בטכניון. התוסף אינו מופעל, מאושר או נתמך על ידי הטכניון.

כל מה שסטודנט בטכניון צריך ביומיום — במקום אחד, מהיר, נקי ומקומי:

• מטלות והגשות מאוחדות: איגוד מטלות ממודל (Moodle), מדמ"ח (GR++), WeBWorK ומטלות אישיות, כולל סימון כבוצע, נעיצה, סינון, חיפוש והתראות.
• מחשבון ממוצע וסנכרון ציונים: משיכת ציונים מפורטל הציונים, ייבוא מ־CSV/PDF, שליפת נק"ז וחפיפות מקטלוג SAP הציבורי, וחישוב ממוצע משוקלל בקלות.
• שיפורי פורטלים לטכניון:
  – Moodle: מצב לילה, צבעים מותאמים אישית, פתיחת קבצי PDF בלשונית חדשה, הורדת קבצים מרוכזת וקישורים ישירים ל־SAP.
  – Panopto: מצב לילה, שליטת מהירות מתקדמת (עד 10x), הגברת שמע (200%), PiP, צילום מסך, העתקת חותמת זמן והורדה מרוכזת של MP4/MP3.
  – GR++ (מדמ"ח): הורדה מרוכזת של קבצים, שמות קורסים בלשוניות והעתקה מהירה של סיסמת היומן.
  – WeBWorK: שמירת חיבור פעיל אופציונלית בלשוניות פתוחות.
  – SAP: תצוגה אופציונלית (בהסכמת משתמש) של היסטוגרמות וחוות דעת מ־CheeseFork.
• כלים ללימודים ולקמפוס:
  – המרת PDF כהה לבהיר להדפסת מצגות והרצאות על דף A4 (מעובד מקומית לחלוטין בדפדפן).
  – מנהל הורדות וקיצורי שליחה להדפסה בקמפוס.
  – שעות פתיחה של עסקים בקמפוס וזמני אוטובוסים בזמן אמת (CurlBus — דורש הרשאה אופציונלית רק בהפעלה).
• התחברות אוטומטית (אופציונלי): שמירה מקומית לחיבור מהיר לאתרי הטכניון. הרשאה ל־login.microsoftonline.com מבוקשת כהרשאה אופציונלית רק בהפעלת התכונה.
• TechniOne Cloud (אופציונלי, כבוי כברירת מחדל): חיבור אופציונלי לשרת Cloudflare Worker + D1 אישי שלך ב־HTTPS לגישה מהנייד, סנכרון דו־כיווני ומחיקת כל הנתונים מהענן בלחיצה אחת.

פרטיות ואבטחה:
• עובד באופן מלא מקומית בדפדפן — ללא שרת של המפתח, ללא אנליטיקס, ללא פרסומות וללא מעקב.
• ייצוא גיבוי JSON אינו כולל סיסמאות, מספר זהות או אסימונים כברירת מחדל.
• מבוסס על Technion++ (GPL-3.0). קוד פתוח ומדיניות פרטיות: https://github.com/danprav04/technion-plus-cloud
```

---

## 2. Privacy Practices Tab — Copy-Paste Answers

### Single Purpose (max 1,000 chars)
```text
An all-in-one unofficial academic and campus companion extension for Technion – Israel Institute of Technology students, combining Technion portal enhancements (Moodle, Panopto, Grades, GR++, WeBWorK, SAP), unified assignment tracking, a GPA calculator, local lecture-slide PDF printing preparation, and campus utilities (food hours, printing shortcuts, and optional bus arrivals).
```

### Permission Justifications (each well under 1,000 chars)

- **`storage`**:
  ```text
  Stores all user data locally in chrome.storage.local (no chrome.storage.sync): preferences (theme, Moodle/Panopto display settings, notification toggles), unified assignments/done/pin states, GPA calculator courses/grades, optional cached course names/credits, and user-entered auto-login credentials, calendar tokens, or optional self-hosted Cloud Sync URL/token.
  ```
- **`offscreen`**:
  ```text
  Creates a short-lived MV3 offscreen document (reasons: DOM_PARSER and AUDIO_PLAYBACK) solely to (1) parse HTML responses fetched from Technion portals (Moodle course headings, calendar export form fields, WeBWorK LTI links) via DOMParser in the background service worker, and (2) play the locally bundled notification.mp3 sound when new-assignment or bus alerts trigger.
  ```
- **`notifications`**:
  ```text
  Displays local desktop notifications to the user for newly discovered Technion homework assignments (Moodle, CS GR++, WeBWorK), expiring GR++ calendar passwords, queued bulk downloads, password-change reminders, and user-armed campus bus arrival alerts.
  ```
- **`downloads`**:
  ```text
  Powers user-initiated single and queued bulk downloads of course materials and recordings from Technion Moodle, Panopto, and CS GR++ pages, plus tracking download progress in the extension's Download Manager tool.
  ```
- **`alarms`**:
  ```text
  Schedules periodic background checks via chrome.alarms: hourly Technion assignment/calendar refresh (TE_update_info), optional 30-minute self-hosted Cloud Sync when enabled by the user (TE_cloud_sync), and 1-minute bus alert polling only while the user has actively armed a bus arrival alert (TE_buses_start).
  ```
- **`scripting`**:
  ```text
  Used strictly with the optional host permission https://login.microsoftonline.com/* to dynamically register or unregister js/login_script.js via chrome.scripting.registerContentScripts only after the user explicitly enables Technion auto-login and grants the optional Microsoft SSO permission.
  ```

### Host Permission Justifications

- **`https://moodle26.technion.ac.il/*` through `https://moodle30.technion.ac.il/*`**:
  ```text
  Required for the service worker and extension UI to fetch the student's Moodle course list, generate/read the user's Moodle iCalendar feed for homework tracking, discover WeBWorK LTI links, and query open Moodle tabs to broadcast dark-mode/color theme updates in real time.
  ```
- **`https://grades.technion.ac.il/*`**:
  ```text
  Required when the user triggers grade sync (manually or via their optional self-hosted PWA) to read final course grades from their authenticated Grades Portal session into the local GPA calculator.
  ```
- **`https://grades.cs.technion.ac.il/*`**:
  ```text
  Required when the user enables CS GR++ calendar sync to fetch their upcoming CS homework iCalendar feed using their user-supplied GR++ calendar password.
  ```
- **`https://portalex.technion.ac.il/*`**:
  ```text
  Required to query Technion's public, unauthenticated SAP OData catalog API (credentials: "omit") for Hebrew course names, credit points, and course overlap relations used in the GPA calculator and assignment display.
  ```
- **`https://students.technion.ac.il/*`**:
  ```text
  Required when the user clicks the Students Portal shortcut to resolve the OIDC redirect URL and pass login_hint for faster Technion sign-in.
  ```
- **`https://webwork.technion.ac.il/*`**:
  ```text
  Required when the user enables WeBWorK assignment tracking to follow the Moodle-to-WeBWorK LTI launch chain and read upcoming homework sets into the unified assignments list.
  ```

### Optional Host Permissions (for reviewer clarity)
- **`https://login.microsoftonline.com/*`**:
  ```text
  Requested dynamically via chrome.permissions.request only if the user enables Technion auto-login and grants access, allowing completion of Technion's official Microsoft OIDC sign-in flow and optional background Moodle/Grades refresh.
  ```
- **`https://curlbus.app/*`**:
  ```text
  Requested dynamically via chrome.permissions.request only if the user enables Campus Bus & Food timings and approves access, fetching real-time arrival ETAs using only the numeric bus stop ID.
  ```

### Remote Code Declaration
- Select: **"No, I am not using remote code"**  
  *(All JS, Preact UI, `uqr`, and `pdfjs-dist` are locally bundled inside the ZIP. The previous build-time `share-histograms.js` download and legacy Cloudant request were removed.)*

### Data Usage Checkboxes
Check these **3 categories** (accurate even for local-only processing):
- [x] **Personally identifiable information** — Technion username/email, optional 9-digit Israeli ID (for CS GR++ calendar / print email preset), academic course/grade records.
- [x] **Authentication information** — Optional locally stored Technion password, CS GR++ calendar password, Moodle iCal auth token, and optional self-hosted Cloud Sync token.
- [x] **Website content** — Course names, assignments, deadlines, and final grades read from authenticated Technion portals (`moodle26..30`, `grades`, `grades.cs`, `webwork`, `portalex`, `panopto`).

Do **NOT** check: Health, Financial/payment, Personal communications, Location, Web history, User activity.

### Mandatory Certifications
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

---

## 3. Developer Dashboard — Test Instructions Tab

Paste into **Additional instructions** (max 500 chars; keep Username/Password blank):
```text
Technion portal features require personal university SSO/2FA accounts that cannot be shared. To test immediately WITHOUT login:
1. Click the toolbar icon -> opens Popup (assignments, quick jumps, toggles).
2. Click Hub/Settings -> test GPA Calculator (manual/CSV/PDF import), Tools -> PDF Dark-to-Light Inverter & Download Manager, Campus -> Food Hours/Links, and Settings -> Backup (secrets excluded by default), Optional Permissions, & optional Cloud Sync disclosure.
```
*(Recommended: also add a 60–90s unlisted YouTube walkthrough URL demonstrating Moodle/Panopto/Grades features if you have room in the listing or promo video field.)*

---

## 4. Visual Assets & Account Checklist

- [x] **Store Icon (`128×128` PNG with 96×96 inner art + 16px transparent margin):** [`docs/cws-store-icon-128.png`](cws-store-icon-128.png)
- [ ] **Screenshots (1–5 required):** `1280×800` (preferred) or `640×400`, JPEG or 24-bit PNG (**no alpha channel**). Capture real UI: (1) Hub Assignments view, (2) Hub GPA Calculator, (3) Popup, (4) PDF Dark-to-Light Inverter, (5) Moodle dark mode or Settings/Cloud tab.
- [ ] **Small Promo Tile (optional, strongly recommended):** `440×280`, JPEG or 24-bit PNG (**no alpha channel**).
- [ ] **Developer Account Prerequisites:** Google account with 2FA, one-time $5.00 USD registration fee, verified dedicated contact email, and **EU DSA Non-Trader declaration** (for free open-source personal distribution).
- [ ] **Upload Clean ZIP:** Use `technione-5.0.5-cws.zip` from GitHub Releases (or local `extension/dist.zip` built directly by `npx vite build`) — confirm `manifest.json` inside the ZIP has **no** `update_url`.
