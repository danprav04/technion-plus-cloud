# Chrome Web Store Listing — TechniOne

> Last Updated: 2026-12-29

## Store Listing

**Extension Name** [REQUIRED]
TechniOne

**Short Description** [REQUIRED]
<!-- 57 chars in manifest.json (max 132 chars) -->
הכל במקום אחד — מטלות, ממוצע, כלים והתחברות חכמה לטכניון.

*(English equivalent, 117 chars, if adding English locale later: "Track Technion assignments, calculate GPA, convert dark PDFs, check campus buses, and streamline Technion portal access.")*

**Detailed Description** [REQUIRED]
<!-- Plain text with line breaks — CWS strips markdown. User benefits only, no implementation details. -->
TechniOne brings your Technion assignments, GPA calculator, study tools, and campus portal shortcuts together in one clean, RTL-first dashboard that works completely locally in your browser.

KEY FEATURES
• Unified assignments view — Track upcoming tasks from Moodle, CS (GR++), WeBWorK, and your own personal reminders, with filtering, pinning, and completion tracking.
• Built-in GPA calculator — Manage courses and credits, import grades from the Technion grades portal or a transcript PDF, export CSV, and preview semester averages.
• Dark-to-light PDF inverter — Convert dark lecture slides into clean, print-ready A4 PDFs directly in your browser.
• Smart Technion portal tools — Optional auto-login for Technion sites (Moodle, SAP, Grades, Panopto, GR++), Moodle dark mode and color themes, Panopto playback shortcuts and allowed session downloads, CheeseFork histograms on SAP/Grades, batch course downloads, and campus print email helpers.
• Campus utilities — Live bus arrivals and alerts for Technion stations, campus food directory, software links, and quick-jump portal shortcuts.
• Optional self-hosted cloud sync — Works 100% offline/locally by default. Advanced users who want phone access and deadline push notifications can optionally connect their own free Cloudflare account using the step-by-step setup guide on GitHub.

HOW TO USE
1. Install TechniOne and click its icon in the browser toolbar to view upcoming assignments and quick shortcuts.
2. Open Settings to configure optional auto-login, task sources (Moodle, GR++, WeBWorK), or appearance preferences.
3. Open the full Hub to manage assignments, calculate your GPA, convert dark PDFs, check campus buses, or export/import a JSON backup.
4. (Optional) To sync with your phone, follow the self-hosting guide in Settings → TechniOne Cloud and paste your personal Cloudflare Worker URL and access token.

PRIVACY & SECURITY
All features work locally on your device with no developer-operated server, no ads, no analytics, and no tracking. Your Technion password and ID number never leave your browser except when signing directly into official Technion/Microsoft pages. Optional cloud sync is disabled by default and sends data only to your own self-hosted Cloudflare Worker over HTTPS.

DISCLAIMER
TechniOne is an unofficial, open-source student project (GPL-3.0) based on Technion++ (TheBooker66/Technion-Plus-Plus). It is not affiliated with, endorsed by, or supported by the Technion – Israel Institute of Technology.

SUPPORT & PRIVACY POLICY
Support / bug reports: https://github.com/danprav04/technion-plus-cloud/issues
Privacy policy: https://github.com/danprav04/technion-plus-cloud/blob/main/docs/PRIVACY.md
Cloudflare self-hosting guide: https://github.com/danprav04/technion-plus-cloud/blob/main/docs/CLOUDFLARE_DEPLOY.md

Version 5.0.4 — Full cloud-free local operation, tighter HTTPS-only permissions, opt-in autonomous Moodle sync, and guided Cloudflare self-hosting setup.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Helps Technion students manage their coursework, assignments, grades, and campus portal access in one place.

**Primary Language** [REQUIRED]
Hebrew (he)

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/src/icons/technione/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | Popup dashboard + upcoming assignments |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | Hub assignments view with filters |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | GPA calculator view |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | Dark-to-light PDF inverter |
| Screenshot 5 | 1280×800 or 640×400 | ⬜ Not created | Settings (local-first + optional Cloudflare guide) |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | |

### Screenshot Notes
Show real UI states with sample/redacted student data (never expose real ID numbers, passwords, grades of real individuals, or real `SYNC_TOKEN` QR codes!).

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores user preferences, GPA courses, personal tasks, cached course names, download queue state, optional Technion auto-login settings, and optional self-hosted cloud settings locally on the user's device. |
| `offscreen` | permissions | Parses fetched HTML pages from Technion portals (Moodle course lists, calendar export forms, WeBWorK task lists) and plays notification alert sounds when the popup is not open. |
| `tabs` | permissions | Reuses an existing TechniOne Hub tab when navigating from the popup, broadcasts Moodle theme changes only to open `*.technion.ac.il` tabs, and completes user-enabled background SSO login checks for Moodle and the Grades portal. |
| `notifications` | permissions | Alerts the user when new assignments are detected, when a CS (GR++) calendar password expires, when a tracked campus bus is approaching, or when batch downloads finish/fail. |
| `downloads` | permissions | Downloads course materials and allowed (non-blocked) Panopto recordings requested by the user and manages the sequential download queue. |
| `alarms` | permissions | Runs periodic background checks for new assignments (hourly), optional campus bus arrival alerts (every 1 minute while active), and optional self-hosted cloud sync (every 30 minutes only when enabled). |
| `https://*.technion.ac.il/*` | host_permissions | Fetches Moodle/CS/WeBWorK assignment feeds, reads Grades portal data on user request, looks up public SAP course names and credit points, and runs optional auto-login and page enhancements on Technion websites. |
| `https://panoptotech.cloud.panopto.eu/*` | host_permissions | Enhances the Panopto video player with user preferences (speed, lighting, shortcuts) and checks/downloads recordings only when permitted by course staff. |
| `https://login.microsoftonline.com/*` | host_permissions | Supports optional user-enabled Technion Microsoft SSO auto-login redirects for Moodle and student portals. |
| `https://curlbus.app/*` | host_permissions | Fetches public real-time bus arrival times for Technion campus stations when the user enables bus timings or alerts. |

*(Removed in v5.0.4: `https://passwordreset.microsoftonline.com/*` was dropped from `host_permissions` because it only needs declarative content script matching; `*://` wildcard schemes were tightened to `https://`.)*

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (stored locally in `chrome.storage.local`; transmitted off-device **only** to official Technion/Microsoft portals for requested features, public `curlbus.app` station ID lookup, public `cheesefork.cf` iframe widget, or the user's own optional self-hosted Cloudflare Worker). **Zero** data is collected by the extension developer.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | Yes (optional username, ID number, courses/grades) | Only to official Technion/Microsoft portals, or (courses/grades only, NEVER ID/password) to user's own optional self-hosted Cloudflare Worker | Coursework organization, GPA calculator, optional auto-login, optional self-hosted sync | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | Yes (optional Technion password, Moodle/CS calendar tokens, optional self-hosted Worker token) | Technion password only to official Technion/Microsoft login pages; optional read-only Moodle iCal token only to user's own Cloudflare Worker when opt-in toggle is enabled (AES-256-GCM encrypted) | Optional auto-login, assignment feed sync, optional autonomous Moodle sync | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (Moodle, WeBWorK, CS GR++, Grades portal pages) | No (parsed locally); extracted assignments/grades synced only if user enables self-hosted Cloudflare Worker | Display assignments, course names, and grades inside the extension | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/danprav04/technion-plus-cloud/blob/main/docs/PRIVACY.md

*(Verify the repository is public and the URL loads HTTP 200 before submitting. Update `[REPLACE_WITH_PUBLISHER_EMAIL]` inside `docs/PRIVACY.md` first.)*

---

## Distribution

**Visibility**: Public (or Unlisted while testing)
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
`[REPLACE_WITH_PUBLISHER_NAME]`

**Contact Email** [REQUIRED]
`[REPLACE_WITH_PUBLISHER_EMAIL]` *(do NOT use the upstream Technion++ author's email)*

**Support URL / Email** [RECOMMENDED]
https://github.com/danprav04/technion-plus-cloud/issues

**Homepage URL** [RECOMMENDED]
https://github.com/danprav04/technion-plus-cloud

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 5.0.4 | 2026-12-29 | Full cloud-free local operation (gated cloud cache & alarms, fixed local Moodle alert tracking, local SAP course-name resolution, external-user login banner fix, neutral local-mode UI), tightened HTTPS-only `host_permissions` and removed unused `passwordreset.microsoftonline.com` host permission, scoped Moodle tab queries, removed `innerHTML`/`dangerouslySetInnerHTML`, opt-in autonomous Moodle sync default, added `docs/CLOUDFLARE_DEPLOY.md`, `cloud/scripts/setup.mjs`, and `docs/PRIVACY.md`. | Draft |
| 5.0.3 | — | Previous tagged release (`v5.0.3`). | Local/GitHub |

---

## Review Notes & Pre-Submission Audit

### Reviewer Testing Instructions (Paste in CWS Dashboard)
Technion portals require an active Technion student account. Reviewers without one can test core functionality immediately without any account or cloud setup:
- Click the toolbar icon to view the popup dashboard and quick shortcuts.
- Click the Settings gear to open the full Hub: add/edit/complete/pin **Personal Assignments**, add courses or import a CSV/PDF in the **GPA Calculator**, convert any PDF in **Tools → Dark-to-Light PDF**, browse **Campus → Food/Links/Software**, and test **Settings → Backup & Restore**.
- **TechniOne Cloud** is strictly optional and disabled by default.

### Known Findings Requiring Publisher Decision Before Submitting
1. **Publisher email placeholder:** Replace `[REPLACE_WITH_PUBLISHER_EMAIL]` in `docs/PRIVACY.md` and `CHROMEWEBSTORE.md`.
2. **Build-time download (`extension/vite.config.ts`):** `downloadPlugin` downloads `share-histograms.js` from GitHub during build (not at runtime). Consider vendoring a reviewed copy into the repository with attribution so `source.zip` is 100% self-contained for reviewers.
3. **Legacy Cloudant credential (`extension/src/js/background/updaters.ts`):** `updateVideosCache` contains an inherited Technion++ read-only `Authorization: Basic ...` header for `12041543-fd22-49b6-bf91-5fa9cf6046b2-bluemix.cloudant.com`. Automated security/store scanners may flag hardcoded `Authorization` headers; confirm whether this legacy DB is still live or remove/replace it.
4. **Legacy XOR encoding (`extension/src/js/core/storage.ts`):** Kept intentionally for 100% Technion++ JSON backup compatibility; disclosed honestly in `docs/PRIVACY.md`.
5. **2-Step Verification & Graphics:** Confirm 2SV is enabled on the Google Developer Account and capture at least one `1280×800` or `640×400` screenshot before submitting.
6. **ZIP check:** Upload `extension/dist.zip` (built via `npm run prod`). Verify it excludes `.git/`, `node_modules/`, `.env`, `*.map`, `CHROMEWEBSTORE.md`, `README.md`, and contains no `update_url` or `key` in `manifest.json`.
7. **Feature eligibility note:** Per CWS guidelines, extensions containing video download features (Panopto downloads, which respect course-staff blocks) are allowed on the store but typically ineligible for Featured placement.
