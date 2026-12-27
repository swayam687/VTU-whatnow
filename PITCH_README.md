# VTU WhatNow

**One fast place for VTU students to check results, know how many classes they can bunk, track who is actually coding, find notes, join hackathons, and study together.**

---

## 1. What Is It?

**VTU WhatNow** is a free college web app built for VTU engineering students.  
Instead of opening 6 different slow portals, broken Google Drive links, WhatsApp groups, and random Excel sheets, students open **one clean app** on their phone or laptop.

It works in both **Obsidian Dark Mode** (with an interactive tech grid) and **Clean Paper Light Mode**, and runs on a **\$0/month infrastructure stack**.

---

## 2. What Problem Does It Solve?

Every semester, VTU students run into the same frustrating problems:

- **Result day chaos:** The official VTU portal is slow, crashes under load, shows one USN at a time, and gives no rankings, no CGPA trend, and no easy way to compare with friends.
- **Blind attendance guessing:** Students keep doing mental math to figure out *"Can I skip tomorrow without dropping below 75%?"*
- **Scattered notes & dead links:** Notes and previous year question papers (PYQs) sit buried in WhatsApp chats or old Drive folders that often say *"File not found."*
- **Missed circulars:** Important VTU exam, fee, and revaluation PDFs get posted quietly on the official website where nobody checks.
- **Marks vs. real skills gap:** Traditional toppers lists only show who scored high in exams — nobody knows who is actually building projects on GitHub or grinding DSA on LeetCode.
- **Lonely studying & finding teams:** Finding a hackathon squad in Bengaluru or just studying with friends late at night takes way too much effort.

**VTU WhatNow solves all of these in one place.**

---

## 3. Core Features (What It Does & How It Works)

### Results, Rankings & Peer Comparison
- **Instant search & filters:** Find any student by name or USN, filter by branch, sort by percentage/backlogs/USN, and switch between Card Grid and dense Spreadsheet Table view.
- **Full marksheets:** View semester-wise marks, SGPA, CGPA, and credits in one tap.
- **Side-by-side Compare:** Pick two students and instantly see where one beats the other across SGPA, total marks, and individual subjects.
- **Privacy controls:** Claimed students can sign in with their USN and control what others see (e.g., hide pending backlogs).

### Subject Gravity Analytics (Interactive Physics Canvas)
- Instead of boring bar charts, every subject floats as a physics orb sized by how many students failed it.
- Cross-references your own marksheet automatically:
  - Passed a brutal paper? Emerald ring — **"SURVIVED"**
  - Failed it? Pulsing crimson ring — **"NOT ALONE"**
- Tap any orb for the clean pass-vs-fail split and a 1-line reality check.

### Attendance Calculator + Private Friend Bunk Invites
- Enter your current attendance (whole numbers) and target threshold (e.g., 75%) to instantly see how many classes you can **bunk safely** or **must attend**.
- Includes a live **what-if simulator** (+1 skip / +1 attend) and a fun shuffled loading reveal.
- Requires **USN sign-in** for verified use.
- **Private Friend Share:** Send a bunk-check link to a friend — once they open it and check theirs, *you* see their safe bunk count in your inbox with **read receipts (`✓ Sent` / `✓✓ Seen`)** and an unread dot.

### Academic Hub & Live VTU Circulars
- Organized notes, PYQs, model papers, and lab manuals filtered by **year, cycle (P/C), and branch**.
- **Automated Link Health:** Dead Google Drive links get flagged automatically instead of wasting students' time.
- **Faculty Portal:** Faculty can upload verified PDFs (pinned above synced items), moderate/archive resources, and restore archived links after a live health check.
- **VTU Circular Alerts:** Automatically pulls official VTU circulars/PDFs and supports **Web Push notifications** so students don't miss deadlines.

### Batchmate Dev Radar & "CGPA vs. Grinding" Leaderboards
- After signing in, a one-time onboarding step links **GitHub**, **LinkedIn**, and **Sunstone Builder ID** (plus optional **LeetCode**, **Codeforces**, **Instagram**, and **Snapchat**).
- **3-way Leaderboard toggle:**
  - **Academics** — ranked by aggregate percentage
  - **Builders** — ranked by GitHub commits (last 30 days)
  - **DSA Grinders** — ranked by LeetCode solved + Codeforces rating
- Clicking any student opens their **Dossier** with top languages, GitHub activity heatmap, LeetCode breakdown, Codeforces rating, and social links.

### Daily Coding Problem (Batch PotD) & Live Grind Ticker
- Shows today's **LeetCode Daily Problem** with difficulty pill, link, and count of batchmates who solved it today.
- Click **Verify Solve** to check your recent accepted submissions and build a **fire streak (`🔥 4d`)** tracked on server IST time (cannot be faked with device clock edits).
- **Live Grind Ticker:** A slim scrolling bar at the top showing real recent wins (PotD solves, GitHub pushes, LeetCode milestones). Clicking any item opens that student's Dossier.

### "Study With Me" Floating Pomodoro Focus Room
- A quiet floating pill in the bottom-left corner shows how many batchmates are focusing right now.
- Opens a minimal Pomodoro timer (`25/5`, `50/10`, `15m`) with subject tags (`DSA`, `Academics`, `Project`, `Exam Prep`), circular progress ring, and **built-in Web Audio rain noise** (0 MB audio files).
- Shows real active students (clickable to view their Dossier) plus a quiet stealth count.

### Bengaluru Events & Squad Finder
- Live feed of **free tech events, workshops, and hackathons in Bengaluru** (updated automatically via Edge cache).
- Filter by `All`, `Hackathons`, `Workshops`, `Friends Going`, or `Needs Squad`.
- Mark **"I'm Going"** or **"Looking for Squad"** with a role tag (Frontend, Backend, AI/ML) and invite batchmates directly to your team.

### Unified Inbox, Campus Live Chat & Labs Voting
- **Inbox:** One place for bunk invites and event squad invites with read receipts.
- **Live Chat:** Chat with the **Whole College** or **Your Branch Only**, choosing between your **Name**, **Branch**, or **truly anonymous** mode (sender USN is never stored in the database for anonymous messages). Admin can pause/resume or clear chats anytime.
- **Labs Voting:** Students cast 1 vote for upcoming features (like *Semester Wrapped*, *AI Roast Mode*, *Senior → Junior Mentorship*, or *Confession / Shoutout Wall*). Results stay hidden until the admin reveals the winner.

---

## 4. How It Works Under the Hood (High Level)

To keep hosting **100% free** while handling hundreds of students smoothly:

- **Frontend (Next.js + Vercel):** Delivers the UI and runs lightweight **Edge-cached API routes** for GitHub, LeetCode, Codeforces, PotD, and Bengaluru events. When 50 students check the same topper's profile, Vercel serves the cached copy in milliseconds — zero load on the backend.
- **Backend (FastAPI + Render free tier):** Handles authentication, privacy rules, leaderboards (30s in-memory cache), attendance, chat, inbox, PotD streaks, focus sessions, and admin tools.
- **Database (Supabase PostgreSQL):** Stores marks, student profiles, attendance logs, study resources, circulars, events RSVPs, votes, chat messages, grind events, and active focus sessions.
- **Smart Result Fetching:** Uses a lightweight **30-slot plain-HTTP session client** (~1 MB RAM per user) instead of heavy browsers, with **automatic Playwright fallback** if the portal ever blocks HTTP. Idle sessions expire in **60 seconds** and release immediately on tab close.
- **Admin Dashboard (`/admin`):** Full control panel with live session slot counts (`HTTP` vs `Playwright`), structured attempt history, pause/resume/stop controls for batch scrapes, chat moderation, Focus Room controls (with read-only view of real active users), and Labs winner reveal.

---

## 5. Why Will Students Use This (Instead of Other Sites)?

| Other Sites / Official Portal | VTU WhatNow |
|---|---|
| Official VTU site shows 1 USN at a time and crashes | Fast search across the whole batch, cached in Postgres |
| Only shows marks, zero context | Shows **ranks, SGPA/CGPA, subject difficulty orbs, & peer compare** |
| Separate random sites for attendance math | Built-in **Attendance Calculator + friend bunk-sharing** |
| Dead Google Drive links in WhatsApp groups | **Health-checked Academic Hub** + faculty-verified uploads |
| Marks-only leaderboards | **Academics vs. GitHub vs. LeetCode** leaderboards |
| No social layer around exams & coding | **PotD streaks, Focus Room, Bengaluru hackathons, Squad Finder, Live Chat** |
| Cluttered ad-heavy result websites | Clean, ad-free, mobile-first dark/light UI |

**The real hook:** Results bring students in once — **Attendance, Dev Radar, PotD streaks, Focus Room, Events, and Live Chat** keep them coming back every single week.

---

## 6. Current Limitations & Honest Next Steps

- **Free-tier cold starts:** Render's free backend sleeps when idle, so the very first request after quiet hours can take ~15–20s to wake up (handled with clear warmup/retry states in the UI).
- **Scale headroom:** Built comfortably for a college batch (hundreds to ~1,000 students). Moving to larger multi-college traffic later would mainly mean adding a small Redis cache and server-side verification for coding-stats syncs.
- **Junior batch (`1RM26`):** Architected for multi-batch support; the separate junior database can be resumed whenever their results drop.

---

*Built as a practical, free, student-first campus platform — combining academic utility with developer culture and real-time community.*
