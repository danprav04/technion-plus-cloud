# TechniOne — Chrome Extension

תוסף קוד פתוח (GPL-3.0) בלתי רשמי לסטודנטים בטכניון, מבוסס על [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus) מאת מאור לוי ואיתן עמירן. אינו מוגש, מאושר או נתמך על ידי הטכניון.

## יכולות עיקריות

- **מטלות מאוחדות והתראות:** איגוד מטלות ממודל (Moodle), מדמ"ח (GR++), WeBWorK ומטלות אישיות, כולל סימון כבוצע, נעיצה וסינון.
- **מחשבון ממוצע:** סנכרון ציונים מפורטל הציונים (`grades.technion.ac.il`), שליפת נק"ז וחפיפות מ־SAP OData, וייבוא ידני / CSV / PDF.
- **שיפורי פורטלים:** מצב לילה וצבעים למודל, הורדת קבצים מרוכזת במודל / GR++ / Panopto, נגן Panopto משופר, שמירת חיבור ב־WeBWorK, ו־widgets אופציונליים של CheeseFork ב־SAP.
- **כלים וקמפוס:** המרת PDF כהה לבהיר להדפסה, תור הורדות, קיצורי הדפסה, שעות פתיחה של עסקים בקמפוס וזמני אוטובוסים (CurlBus, הרשאה אופציונלית).
- **התחברות אוטומטית (אופציונלית):** מילוי אוטומטי באתרי הטכניון (גישה ל־`login.microsoftonline.com` מבוקשת כהרשאה אופציונלית רק בהפעלה יזומה).
- **TechniOne Cloud (אופציונלי, כבוי כברירת מחדל):** סנכרון דו־כיווני מוצפן HTTPS לשרת Cloudflare Worker + D1 אישי שאתה פורס בעצמך.

## פרטיות ואבטחה

לפרטים מלאים על הנתונים המעובדים, ההרשאות, השירותים החיצוניים, עמידה במדיניות Limited Use של Chrome Web Store ומחיקת נתונים:

- **מדיניות פרטיות (EN + HE):** [`../docs/PRIVACY.md`](../docs/PRIVACY.md)
- **מדיניות אבטחה:** [`SECURITY.md`](SECURITY.md)
- **מדריך פריסה לענן אישי:** [`../docs/CLOUDFLARE_DEPLOY.md`](../docs/CLOUDFLARE_DEPLOY.md)

## פיתוח ובנייה

```bash
npm ci
npm run check   # prettier + eslint + tsc
npm test        # unit tests
npx vite build  # builds dist/, dist.zip, and source.zip
```

## דיווח על תקלות וקרדיט

- **דיווח על באגים / תמיכה:** https://github.com/danprav04/technion-plus-cloud/issues
- **רישיון:** GNU General Public License v3.0 ([`LICENSE`](LICENSE)).
- **פרויקט מקורי:** [TheBooker66/Technion-Plus-Plus](https://github.com/TheBooker66/Technion-Plus-Plus) (מאור לוי ואיתן עמירן).
