# Privacy Policy — TechniOne

> **Last updated:** 2026-12-29

TechniOne is an unofficial, open-source browser extension for Technion students (based on [Technion++](https://github.com/TheBooker66/Technion-Plus-Plus), GPL-3.0). It is not affiliated with, endorsed by, or maintained by the Technion – Israel Institute of Technology.

**TechniOne has no developer-operated backend server, no analytics, no advertising, and no tracking.** All core features work locally in your browser without creating any cloud account.

---

## 1. What Data TechniOne Handles

Depending on which optional features you turn on, TechniOne may store and use:

- **Technion login details (optional auto-login):** Your Technion username, email domain choice (`@campus.technion.ac.il` or `@technion.ac.il`), password, and 9-digit ID number (used only for CS GR++ calendar sync and print emails).
- **Course & assignment data:** Moodle, CS (GR++), WeBWorK, and personally added assignments, completion/pin states, course numbers/names, and grades imported into or entered in the GPA calculator.
- **Calendar feed tokens (optional):** Moodle iCalendar export parameters (`userid` and `authtoken`) and CS GR++ calendar password (14 characters).
- **Preferences & campus settings:** Theme, notification volume/toggles, moodle/Panopto visual preferences, selected bus station ID, and optional custom quick-jump link.
- **Self-hosted cloud sync settings (optional, off by default):** Your own Cloudflare Worker URL and personal access token (`SYNC_TOKEN`).

---

## 2. How Data Is Stored

- **Local browser storage only (`chrome.storage.local`):** By default, 100% of your data stays on your device inside Chrome's extension-isolated local storage. TechniOne does **not** use `chrome.storage.sync`.
- **Legacy backup compatibility note:** For compatibility with Technion++ JSON backups, locally saved passwords and ID numbers use reversible XOR encoding rather than a separate vault password. They remain isolated to your browser profile and are transmitted only over HTTPS directly to Technion/Microsoft sign-in pages (or exported locally if you click **Export JSON Backup**).
- **Optional self-hosted cloud:** If you explicitly enable **TechniOne Cloud** and provide your own Cloudflare Worker URL and token, your assignments, course names, and grades are synced over **HTTPS** (`http://localhost` / `127.0.0.1` permitted only for local development) strictly to **your own** Cloudflare account (Worker + D1 database).
  - **Passwords and ID numbers are never uploaded to TechniOne Cloud.**
  - Your read-only Moodle iCalendar token is uploaded **only** if you explicitly turn on the opt-in **Autonomous Moodle Cloud Sync** toggle, and is encrypted with **AES-256-GCM** using your own `FEED_ENCRYPTION_KEY` before being stored in your D1 database.

---

## 3. External Services Contacted

TechniOne communicates only with the services needed for the features you use:

| Service | Purpose | Data Sent |
| :--- | :--- | :--- |
| `https://*.technion.ac.il/*`, `https://login.microsoftonline.com/*`, `https://panoptotech.cloud.panopto.eu/*` | Course assignments, grades, public SAP course catalog names/credits, recordings, downloads, and optional auto-login | Your Technion credentials (only during user-enabled auto-login on official HTTPS login pages) and standard session requests |
| `https://curlbus.app/*` | Real-time campus bus arrival times (only when enabled) | Numeric bus station ID only (no personal data) |
| `https://cheesefork.cf/*` | Embedded course histogram/review iframes on SAP course pages (only when toggled on by the user) | Numeric course ID only |
| `https://12041543-fd22-49b6-bf91-5fa9cf6046b2-bluemix.cloudant.com/...` | Public read-only recorded lectures directory inherited from Technion++ | None (read-only GET request) |
| **Your own Cloudflare Worker URL** (off by default) | Optional self-hosted sync, mobile PWA, and deadline push reminders | Assignments, course names, grades, and (only if opted in) AES-256-GCM encrypted read-only Moodle iCal feed token. Never passwords or ID numbers. |

TechniOne does **not** send data to the extension developer or to any analytics, ad network, or data broker.

---

## 4. Chrome Web Store Limited Use Compliance

TechniOne's use of information accessed through Chrome extension permissions and authorized Technion web sessions is strictly limited to providing and improving the user-facing features described in its single purpose. TechniOne **never**:

- Sells or transfers user data to third parties, data brokers, or information resellers
- Uses user data for personalized advertising
- Uses user data for creditworthiness or lending purposes
- Collects unrelated web browsing history outside Technion/Panopto/Microsoft sign-in flows required for enabled features

---

## 5. Data Sharing, Retention, and User Controls

- **Data sharing:** Zero sharing with third parties, except the user-configured services listed above.
- **Retention & deletion:**
  - Local data remains on your device until you change it, clear extension data, or uninstall TechniOne (uninstalling removes all local extension storage).
  - You can export or restore your data locally as JSON in **Settings → Backup & Restore**.
  - Disabling **TechniOne Cloud** stops all cloud requests immediately and stops showing cached cloud items.
  - To delete cloud data, delete the Worker and D1 database in your own Cloudflare dashboard.

---

## 6. Changes to This Policy

If TechniOne's data handling practices change in a future version, this policy will be updated in the repository and any material change will be disclosed prominently in the Chrome Web Store listing and extension release notes.

---

## 7. Contact

For privacy questions or security reports:

- **GitHub Issues:** https://github.com/danprav04/technion-plus-cloud/issues
- **Developer Email:** `[REPLACE_WITH_PUBLISHER_EMAIL]` *(update before submitting to the Chrome Web Store)*
