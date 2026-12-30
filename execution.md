# VTU WhatNow — Hybrid Zero-Sleep Migration Plan (`execution.md`)

> **Goal:** Students **never** see "Render is sleeping / Wake the server" when opening the site, viewing results, signing in, updating marks via CAPTCHA, using chat/focus/PotD/events, or browsing analytics.
> **Same visuals, same features, same data — zero DB wipes.**
> Render stays alive **only** for:
> 1. **Admin Batch Scraper** (`ScraperWorker` long-running loop with Pause/Resume)
> 2. **Playwright Chromium Fallback** (activated by **1 Admin toggle** if VTU ever blocks plain HTTP)
> 3. **Big PDF / File Uploads (>4.5 MB)** (uses the existing Wake Server modal only when someone tries to view/upload a Render-hosted file while Render is asleep)

---

## Target Architecture

```mermaid
flowchart LR
    U["Student Browser (Phone / Laptop)"] --> V["Vercel Next.js App + Serverless API Routes (Zero Sleep)"]
    A["Admin Browser (/admin)"] --> V
    A --> R["Render FastAPI (Sleeps OK — Admin & Heavy Only)"]
    V --> SB[("Supabase Postgres (Existing 1RM25 DB)")]
    V -->|"Plain HTTP (60s session)"| VTU["results.vtu.ac.in"]
    V -.->|"Only if Admin Toggle ON (Playwright fallback)"| R
    R --> SB
    R -->|"Chromium / Batch / Big PDFs"| VTU
    U -.->|"Only for Render-hosted PDFs (>4.5MB)"| R
```

### Who Does What

| Feature / Portal | Runs On | Sleeps? | Notes |
| :--- | :--- | :--- | :--- |
| Public results, leaderboard, marksheets, analytics | **Vercel API + Supabase** | No | Instant load, Edge cache headers |
| Student login, session verify, profiles, avatars | **Vercel API + Supabase** | No | Same `X-Student-Token` format |
| Student VTU CAPTCHA fetch + submit (new USN & Update Record) | **Vercel API (plain HTTP)** | No | 60s cookie/token stored in Supabase `vtu_captcha_sessions` |
| HTTP fallback alert + 1-toggle switch to Render | **Supabase (`app_settings` + `scraper_fallback_alerts`)** | No | Admin sees which USN failed & flips switch ON/OFF |
| Chat, Inbox, Read Receipts, Events, RSVPs, Squad Invites | **Vercel API + Supabase** | No | Zero 4s polling timeouts |
| Focus Room, Batch PotD, Grind Ticker, Labs Voting, Attendance | **Vercel API + Supabase** | No | Instant writes |
| Faculty Portal login & views | **Vercel API + Supabase** | No | Same auth |
| Admin Dashboard, Insights, Focus Control, Labs Reveal, Chat Switch | **Vercel API + Supabase** | No | Works even when Render is asleep |
| Admin Batch Scraper (`ScraperWorker` + Pause/Resume) | **Render FastAPI** | OK (admin only) | Long-running loop stays untouched |
| Playwright Chromium fallback (when Admin Toggle is ON) | **Render FastAPI** | OK (admin/fallback) | Reuses existing `ondemand_scraper.py` |
| Big PDF / file uploads (>4.5 MB) & local `/uploads/*` serving | **Render FastAPI** | OK (Wake modal) | Existing Wake Server modal only fires here if asleep |
| Daily VTU Adda + Circulars + Web Push | **GitHub Actions** | No | Already off Render (`resource-sync.yml`) |

---

## Phase 0 — Preparation & Safety (Zero Code Breakage)

### Steps
1. **Confirm env vars on Vercel** (Settings → Environment Variables):
   - `DATABASE_URL` (same Supabase pooler URL used by Render — **do not** wipe or reset anything)
   - `SECRET_KEY` (must match Render's `SECRET_KEY` so existing `X-Student-Token` sessions keep working!)
   - `ADMIN_PASSWORD` (matches Render)
   - `VTU_URL_SEM1`, `VTU_URL_SEM2`, `VTU_URL_MAKEUP`
   - `NEXT_PUBLIC_RENDER_API_URL` (keep pointing to `https://vtu-whatnow.onrender.com` for admin batch, Playwright toggle, and big PDFs)
2. **Add 2 tiny non-destructive tables in Supabase** (no existing tables dropped or altered):

```sql
-- 1. Stores short-lived (60s) plain-HTTP VTU session cookies/tokens across stateless Vercel calls
CREATE TABLE IF NOT EXISTS vtu_captcha_sessions (
    session_id TEXT PRIMARY KEY,
    usn TEXT NOT NULL,
    semester TEXT NOT NULL,
    portal_url TEXT NOT NULL,
    submit_url TEXT NOT NULL,
    cookies_json TEXT NOT NULL,
    hidden_fields_json TEXT NOT NULL,
    usn_field TEXT NOT NULL DEFAULT 'lns',
    captcha_field TEXT NOT NULL DEFAULT 'captchacode',
    captcha_url TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'login', -- 'login' | 'update' | 'compare' | 'analytics'
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vtu_captcha_sessions_expires_at
    ON vtu_captcha_sessions (expires_at);

-- 2. Logs any plain-HTTP failure on Vercel so Admin sees it immediately and can flip the Render switch
CREATE TABLE IF NOT EXISTS scraper_fallback_alerts (
    id BIGSERIAL PRIMARY KEY,
    usn TEXT NOT NULL,
    mode TEXT NOT NULL,
    portal_url TEXT,
    error_message TEXT NOT NULL,
    http_status INT,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

3. **Reuse existing `app_settings` table** for the 1-toggle switch:
   - Key: `vtu_use_render_playwright`
   - Value: `"false"` (default — fast Vercel plain HTTP) | `"true"` (routes all student VTU CAPTCHA calls to Render Playwright fallback)

### Tests for Phase 0
- [ ] Run both `CREATE TABLE IF NOT EXISTS` statements on Supabase → confirm **0 existing rows** modified.
- [ ] Confirm `SELECT count(*) FROM students;` is unchanged.
- [ ] Confirm Vercel env vars `DATABASE_URL` and `SECRET_KEY` match Render.

---

## Phase 1 — Shared Fast API Layer & Feature Routing on Frontend

### Goal
Create a single clean routing helper so the frontend knows **automatically** which requests go to Vercel (`/api/v2/...` or Next.js route handlers) vs Render (`getRenderApiBase()`).

### Steps
1. **Create `frontend/lib/apiRouter.ts`**:
   - `getCoreApiBase()`: returns `""` (same-origin Vercel API routes — zero CORS, zero sleep!).
   - `getRenderApiBase()`: returns `https://vtu-whatnow.onrender.com` (for batch scraper, big PDFs, and Playwright fallback when toggle is ON).
   - Keep `getApiBase()` compatible during migration so you can switch one feature group at a time behind a flag (zero big-bang breakage).
2. **Add a clean DB helper for Vercel API routes** (recommended: **Next.js App Router Python/Node route handlers** — pick one runtime; see Open Questions below):
   - Uses Supabase Postgres pooler with `prepare_threshold: null` / `sslmode: require`.
   - Reuses the exact same `X-Student-Token` HMAC verification logic from `backend/app/auth.py` so existing logged-in phones stay logged in.
3. **Restrict the `Wake Server` modal**:
   - Remove the global top-level `Server Offline` banner for normal student browsing.
   - Show the `Wake Server` instruction modal **only** when:
     - Admin opens Batch Scraper / Playwright fallback while Render is asleep, **or**
     - A user clicks a Render-hosted big PDF / uploads a file >4.5 MB while Render is asleep.

### Tests for Phase 1
- [ ] Open `vtu-whatnow.vercel.app` while Render is completely asleep → **no** "Server Offline" banner appears on homepage.
- [ ] Existing logged-in student stays logged in without re-entering password (`SECRET_KEY` parity check).

---

## Phase 2 — Migrate Fast Read Endpoints (Instant Opening)

### Endpoints to move to Vercel + Supabase
- `GET /api/health` (checks Supabase connectivity, instant)
- `GET /api/leaderboard` / `GET /api/students` (with `Cache-Control: s-maxage=30, stale-while-revalidate=60`)
- `GET /api/branches` & stats
- `GET /api/students/{usn}` & marksheet subjects/marks
- `GET /api/students/{usn}/insights` & `GET /api/admin/insights`
- `GET /api/students/{usn}/compare` (when both USNs already exist in DB)
- `GET /api/radar/ticker`
- `GET /api/focus/active`
- `GET /api/events/rsvps` & `GET /api/events/invites`
- `GET /api/labs/state` / votes
- `GET /api/chat/messages` & `GET /api/inbox`
- `GET /api/circulars` & `GET /api/resources` (list/metadata from Supabase — file links stay intact!)

### Tests for Phase 2
- [ ] With Render stopped/asleep: load homepage on phone & laptop in **<1.5s** with all students, ranks, and branch stats visible.
- [ ] Open any student marksheet → marks, SGPA, CGPA, compact social icons, real views/compares all match production exactly.
- [ ] Switch branches (`ALL`, `CSE`, `DS`, `CY`, `ISE`, `AIML`, `ECE`) → instant filter, zero console errors.
- [ ] Verify `/api/focus/active` never throws `ERR_TIMED_OUT` / `ERR_CONNECTION_CLOSED`.

---

## Phase 3 — Migrate Fast Student Write Endpoints

### Endpoints to move to Vercel + Supabase
- Auth: `POST /api/auth/login` (existing USN password check), `POST /api/auth/verify-session`, `POST /api/auth/logout`, password reset/claim metadata
- Onboarding & Dev Radar: `POST /api/student/onboarding`, `PATCH /api/student/radar-cache/{usn}`, avatar pixel save, privacy toggles
- Engagement: `POST /api/focus/heartbeat`, `POST /api/focus/leave`, `POST /api/potd/verify`, `POST /api/events/rsvp`, `POST /api/events/invite`, `POST /api/labs/vote`
- Chat & Inbox: `POST /api/chat/messages`, `POST /api/inbox/read`
- Attendance Calculator: log/share endpoints
- Admin quick controls (non-scraper): focus room override, chat on/off toggle, labs winner reveal, views/compares offsets, `vtu_use_render_playwright` toggle

### Tests for Phase 3
- [ ] Student logs in with existing USN + password while Render is asleep → instant entry.
- [ ] Complete/skip onboarding popup (`Later` / `Verify`, `✓ Verified` badges) → persists correctly across reloads.
- [ ] Start/stop Focus Room timer, verify PotD, send a chat message, toggle event RSVP, vote in Labs → all succeed in `<500ms` with Render asleep.
- [ ] Open `/admin` → toggle chat, adjust focus room count, edit marksheet view offset → all persist instantly.

---

## Phase 4 — Stateless 60s Plain-HTTP VTU CAPTCHA & Result Scrape (Zero Sleep!)

### How it works (no RAM, no Playwright in normal mode)
1. **Before fetching CAPTCHA**, the Vercel route reads `app_settings` key `vtu_use_render_playwright`:
   - If `"true"` → **proxy/redirect the frontend call to Render** (Playwright fallback mode).
   - If `"false"` (default) → run plain HTTP right on Vercel!
2. **Start / Fetch CAPTCHA** (`POST .../start` or `login-or-register` for new USN):
   - `GET index.php` (using the exact logic already proven in `backend/app/services/http_vtu_client.py`).
   - Capture `VISRE` cookie, `Token`, `js_token` field, form `action`, and download CAPTCHA PNG → base64.
   - Insert 1 row in `vtu_captcha_sessions` with `expires_at = NOW() + 60 seconds`.
   - Opportunistically delete expired rows (`DELETE FROM vtu_captcha_sessions WHERE expires_at < NOW()`).
   - Return `{ session_id, captcha_base64, expires_in: 60, transport: "http" }`.
3. **Submit CAPTCHA** (`POST .../submit`):
   - Load row from `vtu_captcha_sessions` by `session_id`.
   - If missing or expired → return clear `410` / `"Captcha expired (60s). Please refresh."`.
   - Reconstruct `CookieJar` + hidden fields + `js_token = base64("student_access_" + year)`.
   - `POST resultpage.php` with user's `usn` + typed `captcha_code`.
   - Run the exact same `extract_js_alert()` + `parse_vtu_html()` logic (`backend/app/scraper/parser.py`).
   - Check outcomes:
     - **Wrong CAPTCHA** → keep session or refresh image, increment attempt count, return clear message.
     - **USN not found** → delete session row, return clean message.
     - **Success** → save student + marks + SGPA/CGPA directly into Supabase (same calculation as `backend/app/credits.py`), delete `vtu_captcha_sessions` row, return updated profile/marks + `transport: "http"`.
4. **Automatic Failure Alert (No Silent Breakage):**
   - If plain HTTP fails because of a block (`403`, Cloudflare challenge detected, missing `Token`/CAPTCHA `<img>`, timeout, or unexpected HTML structure):
     - Insert a row into `scraper_fallback_alerts` (`usn`, `mode`, `portal_url`, `error_message`, `http_status`).
     - Return a friendly message to the student: `"VTU portal blocked fast fetch. Admin has been notified — please try again shortly."`.
     - **Do not** silently crash or show a Python traceback.

### Endpoints covered
- `POST /api/auth/login-or-register` (new USN self-scrape path)
- `POST /api/student/update-record/start` & `/submit` & `/refresh`
- `POST /api/compare/solve-captcha` & `/submit-captcha`
- `POST /api/analytics/request-captcha` & `/submit-captcha`

### Tests for Phase 4
- [ ] **New USN login** while Render is asleep → receives CAPTCHA in `<2s` (`transport: "http"`), submits valid CAPTCHA → marks parsed & saved to Supabase, student logged in.
- [ ] **Existing student clicks "Update Record" (Sem 1 / Sem 2 / Makeup)** → receives CAPTCHA in `<2s`, enters valid CAPTCHA → marks updated in Supabase, refresh shows updated results immediately.
- [ ] **Wrong CAPTCHA** → clean error message, never crashes, user can retry/refresh.
- [ ] **Wait >60s before submitting** → clean `"Captcha expired"` message, row deleted from `vtu_captcha_sessions`.
- [ ] **Simulated HTTP block** (temporarily point test URL to a page without `<form>` / `<img>`) → row appears in `scraper_fallback_alerts` AND user sees the friendly error message.
- [ ] **Two different students simultaneously** → each gets their own `session_id` and `VISRE` cookie (no cross-contamination!).

---

## Phase 5 — Admin Fallback Alert Banner & 1-Toggle Render Switch

### Steps
1. In `/admin` (`frontend/app/admin/page.tsx`), add a compact **"VTU Fetch Mode & Alerts"** card:
   - **1-Toggle Switch:** `Fast HTTP (Vercel)` ⇄ `Playwright Fallback (Render)` (reads/writes `app_settings.vtu_use_render_playwright`).
   - **Unresolved Alerts List:** Shows rows from `scraper_fallback_alerts` (`USN`, `mode`, `error_message`, `time`) with a **`Mark Resolved`** button.
   - **Render Status indicator** (only inside `/admin`!) + existing Wake Server modal if the admin toggles Playwright ON or starts a Batch Scrape while Render is asleep.
2. When toggle is flipped **ON**:
   - Student frontend automatically routes CAPTCHA start/submit calls to Render's existing `ondemand_scraper.py` (which has Playwright Chromium).
3. When toggle is flipped **OFF**:
   - Student frontend immediately returns to Vercel's zero-sleep plain-HTTP flow.

### Tests for Phase 5
- [ ] Trigger a test alert in `scraper_fallback_alerts` → appears immediately in `/admin` with USN + reason.
- [ ] Flip switch **ON** → verify next student CAPTCHA call hits Render (`vtu-whatnow.onrender.com`).
- [ ] Flip switch **OFF** → verify next student CAPTCHA call hits Vercel (zero sleep, fast HTTP).
- [ ] Click **Mark Resolved** → alert disappears from active list.

---

## Phase 6 — Keep Big PDFs & Admin Batch Scraper on Render (Clean UX)

### Steps
1. **Admin Batch Scraper:** Leave completely untouched on Render (`ScraperWorker`, `POST /api/scrape/start`, `/pause`, `/resume`, `/captcha`, `GET /api/scrape/status`). If Render is asleep when admin opens the Batch Scraper tab, show the existing **Wake Server** modal.
2. **Big PDF / Resource Uploads (>4.5 MB):**
   - Route `multipart/form-data` uploads and `/uploads/*` file downloads to `getRenderApiBase()`.
   - When a student taps a Render-hosted uploaded PDF while Render is asleep, show the existing **Wake Server** instruction modal (`Click Me — Open Server ↗` + `/render-online.png` preview + auto-open once awake).
   - External links (Google Drive, VTU Adda, official VTU PDFs) open directly with zero Render involvement!

### Tests for Phase 6
- [ ] Google Drive / VTU Adda notes open instantly while Render is asleep.
- [ ] Opening a Render-hosted uploaded PDF while Render is asleep shows the Wake Server modal cleanly and works once awake.
- [ ] Admin Batch Scraper starts, pauses, resumes, and records attempt history on Render identically to today.

---

## Phase 7 — Cutover, Cleanup & Monitoring

### Steps
1. Switch default frontend routing to Vercel for all migrated endpoints.
2. Keep the old Render endpoints live for 1 week as an instant rollback safety net.
3. Update `PITCH_README.md` architecture notes (optional).
4. **Instant Rollback Plan:** If anything breaks after cutover, flipping a single env flag (`NEXT_PUBLIC_USE_VERCEL_CORE_API=false`) sends all traffic straight back to Render with **zero data loss**.

### Final Smoke Test Checklist
- [ ] Phone (mobile Safari/Chrome) + Laptop (dark & light modes) — homepage loads with Render completely asleep.
- [ ] Student login, new USN scrape, Update Record (Sem 1/2/Makeup), Compare, Marksheet Dossier all work end-to-end.
- [ ] Chat, Inbox unread dot + read receipts, Focus Room, PotD, Events, Labs, Attendance all work end-to-end.
- [ ] Admin Dashboard, Insights, Focus Control, Fallback Alert + 1-toggle switch all work end-to-end.
- [ ] GitHub Actions `Resource Sync & Link Health Check` stays green.
- [ ] `npx tsc --noEmit --noUnusedLocals` passes with 0 errors.

---

## Questions to Confirm Before Writing Code

1. **Vercel API Runtime:** Do you want the new Vercel API routes written in **TypeScript/Node.js** (fastest cold starts on Vercel, native Next.js App Router) or **Python serverless functions** (lets us copy/reuse `http_vtu_client.py`, `parser.py`, and `credits.py` directly with less rewriting)?
2. **Migration Scope Order:** Do you want to ship **Phase 0 + Phase 4 (VTU CAPTCHA & Update Record on Vercel)** first as the biggest win, or **Phase 0 → Phase 2 → Phase 3 → Phase 4** in order?
3. **1RM26 (Juniors) Backend:** Keep `1RM26` paused/untouched for now, and apply this migration only to `1RM25` first?
