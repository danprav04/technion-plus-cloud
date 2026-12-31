# Technion++ Cloud Sync — Shared Contract

Two components share this contract:

- `extension/` — the Technion++ browser extension (MV3, TypeScript, Vite). Gathers data and pushes it.
- `cloud/` — a single Cloudflare Worker (free plan) with a D1 database, which also serves the PWA dashboard
  as static assets (Workers Static Assets). URL form: `https://technion-plus-cloud.<your-subdomain>.workers.dev`
  (or an optional custom domain attached to the Worker).

## Auth

- One personal secret token, set with `wrangler secret put SYNC_TOKEN` (for local dev: `cloud/.dev.vars`).
- Every `/api/*` route except `GET /api/health` requires `Authorization: Bearer <SYNC_TOKEN>`.
  Compare in constant time. Wrong or missing token → `401 {"ok":false,"error":"unauthorized"}`.
- The extension stores `cloud_sync_url` + `cloud_sync_token` in `chrome.storage.local`.
  The PWA stores the token in `localStorage` (entered once on a login screen; same origin as the API).
- CORS on `/api/*`: `Access-Control-Allow-Origin: *`, allow headers `Authorization, Content-Type`,
  methods `GET, POST, OPTIONS`; answer `OPTIONS` preflight with 204. (The extension's service worker calls
  the API cross-origin without extra host permissions.)
- **Never** send passwords, the CS calendar password, session cookies, or ID numbers to the cloud.
  (The read-only Moodle iCal `authtoken` is sent **only** when the user explicitly opts into `cloud_autonomous_moodle` — default `false` — and is encrypted at rest with AES-256-GCM using `FEED_ENCRYPTION_KEY`.)

## Identifiers

`uid` = `"<sys>:<eventId>"`, where `sys ∈ {"moodle","cs","webwork","ua"}` (`ua` = user-added assignment)
and `eventId` is the numeric id the extension already uses (`HWAssignment.eventID`).

## `GET /api/health` (no auth)

`200 {"ok":true,"service":"technion-plus-cloud","schema":1}`

## `POST /api/sync` (extension → cloud)

Request body (JSON, max 1 MB):

```jsonc
{
  "schema": 1,
  "client": {"version": "4.7.5", "browser": "chrome"},     // browser: "chrome" | "firefox"
  "generatedAt": 1765900000000,                              // ms epoch
  "sources": {                                               // which sources were gathered in THIS run
    "moodle":  {"ok": true,  "error": null, "count": 7},
    "cs":      {"ok": false, "error": "disabled", "count": 0},
    "webwork": {"ok": true,  "error": null, "count": 3},
    "ua":      {"ok": true,  "error": null, "count": 1}
  },
  "assignments": [
    {
      "uid": "moodle:123456",
      "sys": "moodle",
      "eventId": 123456,
      "title": "תרגיל בית 3",
      "description": "plain text, ≤ 500 chars",
      "course": "מבני נתונים - חורף",   // display name, may be null
      "courseNum": "234218",             // may be null
      "dueAt": 1765990000000,            // ms epoch, null = no due date
      "done": false,
      "pinned": false,
      "url": "https://moodle26.technion.ac.il/calendar/view.php?view=day&course=1&time=1765990000#event_123456" // may be null
    }
  ],
  "courses": [{"num": "234218", "name": "מבני נתונים"}],   // from moodle_cal_courses; may be []
  "grades": [                                                // the calculator's CalculatorCourse[]; omit key = don't touch
    {"id": "course_1a2b3c4d", "num": "104031", "name": "חשבון אינפיניטסימלי 1מ'", "points": 5.5,
     "binary": false, "grade": 85, "year": 2025, "semester": "חורף", "perm_ignored": false, "selected": true}
  ]
}
```

Server semantics (do everything in one `D1.batch` where possible):

1. For each source `s` with `sources[s].ok === true`: upsert every assignment with `sys === s`, then delete
   rows of `sys === s` whose `uid` was not in the payload (source is authoritative), **except** for external feed
   sources (`moodle`, `cs`, `webwork`), rows that are either `pinned = 1` or overdue (`due_at IS NOT NULL AND due_at < syncedAt`)
   are preserved so past assignments never disappear when a feed's rolling window drops them.
   Sources with `ok:false` or absent → their rows are left untouched.
2. Preserve `first_seen` on upsert (set only on insert). Set `updated_at = now`.
3. If a **pending action** exists for a uid, the action's desired state wins over the incoming
   `done`/`pinned` (the extension has not applied it yet).
4. `courses`: upsert. `grades`: if the key is present, replace the whole grades table with it.
5. Insert one row into `sync_log` (keep only the latest 200 rows).

Response:

```jsonc
{
  "ok": true,
  "syncedAt": 1765900001234,
  "counts": {"assignments": 11, "grades": 32, "courses": 6},
  "pendingActions": [ {"id": 17, "uid": "cs:5521", "action": "done", "createdAt": 1765899000000} ]
}
```

`action ∈ {"done","undone","pin","unpin"}`. Validation errors → `400 {"ok":false,"error":"..."}`.

## `POST /api/actions/ack` (extension → cloud)

Body `{"ids": [17, 18]}` → deletes those pending actions. Response `{"ok":true,"deleted":2}`.

## `GET /api/dashboard` (PWA)

```jsonc
{
  "ok": true,
  "serverTime": 1765900002000,
  "assignments": [ {"uid","sys","eventId","title","description","course","courseNum","dueAt","done","pinned","url","firstSeen","updatedAt"} ],
  "courses": [{"num","name"}],
  "grades": [ CalculatorCourse... ],
  "lastSync": {"at": 1765900001234, "client": {...}, "sources": {...}} | null,
  "pendingActionCount": 0
}
```

## `POST /api/assignments/action` (PWA or extension)

Body `{"uid": "moodle:123456", "action": "done", "source"?: "pwa" | "extension"}` → updates the row's `done`/`pinned` immediately in D1,
and replaces any earlier pending action for the same uid of the same kind (done/undone are one kind, pin/unpin another).
When `source` is `"extension"`, no new pending action is enqueued (preventing echo back to the extension). Response `{"ok":true,"assignment":{...}}`.
Unknown uid → 404.

## Extension-side application of pending actions

| action | moodle | cs | webwork | ua |
|---|---|---|---|---|
| done / undone | add/remove id in `moodle_cal_finished` | add/remove id in `cs_cal_finished` | `webwork_cal_events[id].done = true/false` | `user_agenda[id].done = true/false` |
| pin / unpin | add/remove id in `pinned_assignments` | same | same | same + `user_agenda[id].pinned` |

After applying, the extension calls `/api/actions/ack` with the ids it applied (also ack ids whose
target no longer exists, so they don't pile up).

## Web Push Notifications (`/api/push/*`, PWA)

All routes require `Authorization: Bearer <SYNC_TOKEN>` and return `Cache-Control: no-store`.

- `GET /api/push/status` → `{"ok":true,"configured":true,"vapidPublicKey":"...","subscriptionCount":1,"prefs":{"notifyNew":true,"notify24h":true,"notify3h":true,"notify1h":false}}`
- `POST /api/push/subscribe` — body `{"subscription":{"endpoint":"https://...","keys":{"p256dh":"...","auth":"..."}},"userAgent":"..."}` → upserts device subscription.
- `POST /api/push/unsubscribe` — body `{"endpoint":"https://..."}` → removes device subscription.
- `POST /api/push/prefs` — body `{"notifyNew"?:bool,"notify24h"?:bool,"notify3h"?:bool,"notify1h"?:bool}` → updates notification rules.
- `POST /api/push/test` — sends a test VAPID push notification (`aes128gcm`) to all subscribed devices (or `{endpoint}` for a single device).

Notifications fire automatically on:
1. `POST /api/sync` when newly discovered open assignments arrive (skipped on initial empty-DB seed).
2. Cloudflare Cron Trigger (`*/30 * * * *`) for upcoming deadlines in the enabled `24h`, `3h`, and `1h` windows, deduplicated via `sent_notifications`.

## Persistent Session Cookies & QR Pairing (`/api/auth/*`, PWA)

- `POST /api/auth/session` (Bearer-only): sets a 1-year `HttpOnly; Secure; SameSite=Strict` cookie `tpp_session` derived via `HMAC-SHA256(SYNC_TOKEN, "tpp-session-cookie-v1")`.
- Cookie-authenticated `POST /api/*` requests enforce `Origin === request.origin` (`403` otherwise) to prevent CSRF.
- `POST /api/auth/logout`: clears `tpp_session` (`Max-Age=0`).
- QR Pairing format: `https://<host>/#pair=<URL-encoded SYNC_TOKEN>`. The fragment is never sent to the server and is scrubbed via `history.replaceState` on boot.

## Autonomous Cloud Moodle Sync (`feeds.moodle` & `POST /api/sync/cloud`)

- `POST /api/sync` accepts an optional `feeds` field:
  - `feeds.moodle = {"calProp":"userid=...&authtoken=...","filterToggles":{...}}` — strictly validated against `/^userid=\d+&authtoken=[a-zA-Z0-9_-]{8,128}$/` (SSRF-safe, read-only Moodle iCal token only), encrypted with AES-256-GCM using Worker secret `FEED_ENCRYPTION_KEY`, and stored in `cloud_feeds`.
  - `feeds.moodle = null` — deletes the stored encrypted feed immediately.
- `POST /api/sync/cloud` (Bearer or CSRF-checked session cookie; 60s cooldown unless `{"force":true}`) and the 30-minute Cron Trigger decrypt `calProp`, fetch `moodle26.technion.ac.il/calendar/export_execute.php?...` directly from Cloudflare, upsert Moodle assignments while preserving existing `done`/`pinned` and pending actions (retaining pinned and overdue Moodle rows even past 24h or after leaving the feed window), leave other sources (e.g. WeBWorK) untouched, and fire Web Push alerts for new assignments.
- `GET /api/dashboard` includes read-only `cloudSync: { moodleConfigured, lastRunAt, lastOk, lastError, lastCount }` (never exposing tokens or ciphertext).

## On-Demand Remote Grades Pull (`/api/grades/request-sync` & `/api/commands/complete`)

- `POST /api/grades/request-sync` (Bearer or CSRF-checked session cookie): queues `command = "sync_grades"` in `remote_commands` (`status = "pending"`).
- `GET /api/dashboard` includes `gradesSyncRequest: { requestedAt, status, completedAt, result } | null`.
- `POST /api/sync` returns `remoteCommands: [{ command: "sync_grades", requestedAt }]` alongside `pendingActions`.
- On seeing `"sync_grades"`, the extension runs an on-demand read-only pull from `grades.technion.ac.il` + SAP OData (`Points` + `SmRelations` overlap detection), reports `{ command: "sync_grades", ok, gradedCourses, added, updated, error }` to `POST /api/commands/complete`, and immediately pushes the updated `grades` array back to `POST /api/sync`.

## Upcoming Exam Dates (`exams`, `examSync`, & `POST /api/exams/refresh`)

- The Worker fetches active-semester exam dates (`FI`/`FB` מועד א׳/ב׳ and `MI`/`M2`/`M3` בחנים) for the unique 8-digit course numbers present in `courses` and `assignments.course_num` directly from Technion's public read-only SAP OData API (`Z_CM_EV_CDIR_DATA_SRV/SmObjectSet?$expand=Exams`), falling back to the public `technion-sap-info-fetcher` `gh-pages` snapshot when SAP returns errors (e.g. scheduled RFC outages).
- Results are cached in D1 (`exams` + `exam_sync_meta`), refreshed automatically on the 30-minute Cron Trigger (6h TTL when active courses are unchanged, 30m backoff on failure), lazily on `GET /api/dashboard`, after `POST /api/sync`, or manually via `POST /api/exams/refresh` (`{"force": true}`, 15s cooldown).
- `GET /api/dashboard` includes `exams: [{ uid, courseNum, courseName, peryr, perid, kind, label, examDate, startTime, endTime, examAt, notes, url, updatedAt }]` and `examSync: { lastRunAt, lastOk, lastSource, lastError, lastCount, peryr, perid }`.

## Data Wipe (`POST /api/data/wipe`)

- `POST /api/data/wipe` (Bearer or CSRF-checked session cookie): requires JSON body `{"confirm":"DELETE_ALL_DATA"}`.
- Deletes all rows across all 16 D1 tables (`assignments`, `courses`, `grades`, `pending_actions`, `sync_log`, `push_subscriptions`, `notification_prefs`, `sent_notifications`, `cloud_feeds`, `remote_commands`, `exams`, `exam_sync_meta`, `course_schedules`, `course_terms`, `schedule_prefs`, `schedule_sync_meta`).
- Returns `200 {"ok":true,"wiped":true,"deletedAt":<ms>}`.

## Automatic Weekly Schedule (`schedule`, `/api/schedule/*`)

- Automatically combines the student's active-semester courses from Moodle (`course_terms` observed from Moodle iCal `CATEGORIES`, `assignments` within the semester window, and `courses` excluding courses passed in strictly earlier semesters) with CheeseFork's daily SAP-derived catalog (`https://sap.cheesefork.cf/courses_{peryr}_{perid}.json`, falling back to `technion-sap-info-fetcher` `gh-pages`) and academic calendar dates/days off (`https://michael-maltsev.github.io/technion-calendar-events/latest.json`).
- Cached in D1 (`course_schedules`, `course_terms`, `schedule_prefs`, `schedule_sync_meta`) using zero-full-AST targeted extraction (never calling `JSON.parse()` on the full ~2.9 MB catalog).
- `GET /api/dashboard` includes `schedule: { peryr, perid, semesterStart, semesterEnd, daysOff, courses: [...], prefs: { selectedGroups, hiddenCourses, manualCourses }, sync: { lastRunAt, lastOk, lastSource, lastError, lastCount, peryr, perid } }`.
- `POST /api/schedule/refresh` (`{"force": true}`, 15s cooldown): forces refresh from CheeseFork + academic calendar and returns updated `{ ..., schedule }`.
- `POST /api/schedule/prefs` (`{ selectedGroups?, hiddenCourses?, manualCourses? }`): persists user group choices/overrides, hidden courses, and manually added courses in D1 (immediately fetching newly added manual courses from CheeseFork).
- `GET /api/schedule/search?q=<query>`: searches the active semester CheeseFork catalog using a compact isolate-level index cache.

