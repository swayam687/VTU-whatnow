# VTU WhatNow

> **One unified academic companion for engineering students and faculty — bringing batch-isolated semester results, verified study resources, attendance planning, and department-wide insights into a single fast web app.**

![Status](https://img.shields.io/badge/Status-Active-0ea5e9?style=flat-square)
![Next.js](https://img.shields.io/badge/Frontend-Next.js%2014-000000?style=flat-square&logo=next.js&logoColor=white)
![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![TypeScript](https://img.shields.io/badge/Language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Database](https://img.shields.io/badge/Database-PostgreSQL%20%7C%20SQLite-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/License-Proprietary-dc2626?style=flat-square)

![App Demo](./assets/demo.gif)

---

## The Problem

Engineering students and faculty navigate fragmented academic tools every single semester:

- **Isolated result lookups:** Official university result portals only show one scorecard at a time, giving students and departments zero visibility into class averages, branch standings, or subject-level difficulty.
- **Disorganized study material:** Notes, previous year question papers (PYQs), and official circulars get buried in chat threads and mixed up across different graduation years and syllabus schemes.
- **Manual attendance guesswork:** Figuring out how many classes you can safely skip—or how many consecutive sessions you need to recover—usually means manual math on every subject.
- **No dedicated faculty workspace:** Teachers lack a single, focused portal to monitor their own batch's performance, spot at-risk students early, and distribute verified notes to the right cohort.

---

## Why This Solution? (Design Philosophy)

**VTU WhatNow** is built around four practical engineering choices:

- **Batch-first isolation over a monolithic feed:** Rather than mixing Seniors (`1RM25`) and Juniors (`1RM26`) into one cluttered dashboard, the app routes each cohort through a batch gateway to its own results, rankings, circulars, study hub, and faculty workspace.
- **Decoupled frontend and API with externalized storage:** Separating the Next.js interface from the FastAPI backend lets both scale and deploy independently while connecting seamlessly to either local SQLite (zero-setup development) or managed PostgreSQL in production.
- **Privacy-aware access tiers:** Public browsing stays intentionally lightweight, while personal rankings, profile customization, privacy toggles, and update workflows are gated behind student verification and role-based faculty/admin authorization.
- **High-craft, responsive usability:** Clean **Paper White** and **Obsidian Dark** themes, tabular numeric typography, subtle tactile motion and audio feedback, client-side caching, and installable PWA support make daily checks fast on both mobile phones and laptops.

---

## Key Features

- **Separate Senior & Junior Batch Portals:** Dedicated experiences for `1RM25` (Seniors) and `1RM26` (Juniors) so every student sees rankings, analytics, and coursework tailored to their own year and scheme.
- **Dedicated Faculty Portal & Moderation:** Teachers get a batch-scoped workspace to review cohort metrics, filter at-risk students, inspect backlog distributions, compare student progress, export CSV reports, publish verified study material directly to their batch, and approve student-submitted resources.
- **Batch-Scoped Academic Hub:** Searchable library of module-wise notes and PYQs with community upvoting and official university circular updates.
- **Departmental Results & Live Benchmarks:** Instant branch-wise aggregations (`CSE`, `DS`, `CY`, `ISE`, `AIML`, `ECE`, and more), class averages, leaderboards, and multi-semester progress views.
- **Subject Analytics & Backlog Matrix:** Highlights which subjects see the highest failure rates across branches so students and faculty can prioritize revision.
- **Head-to-Head Peer Comparison:** Side-by-side subject breakdowns showing internal marks, external marks, and visual deltas between students.
- **Interactive Campus Network Graph:** Visualizes branch clusters and student standings on a responsive HTML5 canvas.
- **Attendance Skip Calculator:** Lets students check how many classes they can skip before hitting a target percentage—or how many consecutive sessions they need to attend to recover—with interactive simulations and shareable friend links.
- **Verified Student Profiles & Privacy Controls:** USN-verified accounts supporting custom 10×10 pixel avatars, developer links (GitHub/LinkedIn), visibility settings, and marksheet reconciliation requests.
- **Installable Web App (PWA):** Mobile-first layout with offline caching for recently viewed records and dual light/dark themes.

---

## Visual Showcase

> Drop captured screenshots into `./assets/` using the filenames below to populate this gallery.

| Student Dashboard (Results & Benchmarks) | Academic Hub (Notes, PYQs & Circulars) |
| :---: | :---: |
| ![Dashboard View](./assets/dashboard.png) | ![Academic Hub View](./assets/academic-hub.png) |

| Faculty Portal (Batch Analytics & Resources) | Attendance Skip Calculator |
| :---: | :---: |
| ![Faculty Portal View](./assets/faculty-portal.png) | ![Attendance Calculator View](./assets/attendance-calculator.png) |

| Peer Comparison Matrix | Backlog & Subject Analytics |
| :---: | :---: |
| ![Peer Comparison View](./assets/peer-comparison.png) | ![Backlog Matrix View](./assets/backlog-matrix.png) |

---

## High-Level Architecture

```mermaid
flowchart LR
    Student["Student Browser / PWA"] --> WebApp["Next.js Frontend"]
    Faculty["Faculty Portal"] --> WebApp
    Admin["Admin Dashboard"] --> WebApp

    WebApp -->|"REST API (JSON)"| API["FastAPI Backend"]

    API --> DB[("PostgreSQL / SQLite")]
    API --> Ingestion["Background Data Service"]
    Ingestion --> Portal["Official University Portal"]
```

*Note: Specific parsing rules, ranking/credit formulas, verification internals, and operational safeguards are intentionally kept out of this public overview.*

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS |
| **Motion & UI** | Motion (`framer-motion`), GSAP, `@animateicons/react`, Custom SVG Iconography, Web Audio API |
| **Backend** | Python 3.10+, FastAPI, Uvicorn, Pydantic v2, Starlette |
| **Database & ORM** | PostgreSQL (via `psycopg` v3) / SQLite, SQLAlchemy 2.0 |
| **Data & Security** | Playwright, BeautifulSoup4, `pyjwt`, `slowapi`, `python-dotenv` |
| **Deployment** | Render (`render.yaml`) or any persistent Docker/VPS host for Backend; Vercel or Node host for Frontend |

---

## Getting Started (Quickstart)

### Prerequisites
- **Node.js** `18.x` or higher (`npm` included)
- **Python** `3.10` or higher

### 1. Clone the repository
```bash
git clone <YOUR_REPOSITORY_URL>
cd "VTU whatnow"
```

### 2. Backend Setup
```bash
python -m venv backend/venv

# Windows (PowerShell)
.\backend\venv\Scripts\activate
# macOS / Linux
# source backend/venv/bin/activate

pip install -r backend/requirements.txt
playwright install chromium
```

Create `backend/.env` using the safe template below, then start the API server:
```bash
uvicorn backend.app.main:app --reload --port 8000
```
- API base: `http://localhost:8000`
- Interactive docs: `http://localhost:8000/docs`

### 3. Frontend Setup
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
- Web app: `http://localhost:3000`
- Faculty portal: `http://localhost:3000/faculty`
- Admin console: `http://localhost:3000/admin`

### Environment Variables (`.env.example`)

Create `backend/.env` for the backend (defaults to local SQLite if `DATABASE_URL` is omitted):

```env
# Database connection (SQLite default for local dev, or PostgreSQL connection URI)
DATABASE_URL=sqlite:///./vtuwhatnow.db
# DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE_NAME

# External semester result portal entry URLs
VTU_URL_SEM1=https://example.com/sem1/index.php
VTU_URL_SEM2=https://example.com/sem2/index.php
VTU_URL_MAKEUP=https://example.com/makeup/index.php

# Request pacing & concurrency limits
DELAY_MIN=2
DELAY_MAX=3
MAX_CONCURRENT_SCRAPERS=3

# Browser & CORS configuration
PLAYWRIGHT_BROWSERS_PATH=0
ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000

# Secrets (ALWAYS replace with strong random values in production)
ADMIN_PASSWORD=YOUR_STRONG_ADMIN_PASSWORD_HERE
SECRET_KEY=YOUR_RANDOM_SECRET_KEY_HERE
```

Optionally create `frontend/.env.local` to point the UI at a specific backend URL:

```env
NEXT_PUBLIC_API_URL=http://localhost:8000
# Optional batch-specific backend overrides
# NEXT_PUBLIC_API_URL_1RM25=https://YOUR_SENIOR_BACKEND_URL
# NEXT_PUBLIC_API_URL_1RM26=https://YOUR_JUNIOR_BACKEND_URL
```

---

## Project Structure

```text
.
├── app/                      # Root ASGI entrypoint wrapper
├── backend/                  # FastAPI backend service
│   ├── app/
│   │   ├── scraper/          # Background ingestion & HTML parsing modules
│   │   ├── services/         # Academic analytics, catalog & job services
│   │   ├── auth.py           # Session & role authentication helpers
│   │   ├── config.py         # Environment-driven settings
│   │   ├── database.py       # SQLAlchemy engine & session setup
│   │   ├── main.py           # API routes & startup lifecycle
│   │   ├── models.py         # Relational database models
│   │   ├── schemas.py        # Pydantic request/response schemas
│   │   └── security.py       # Input sanitization & URL validation
│   ├── tests/                # Unit & endpoint tests
│   ├── .env.example          # Safe environment variable template
│   └── requirements.txt      # Python dependencies
├── frontend/                 # Next.js 14 web application
│   ├── app/                  # App Router pages (student, faculty, admin, privacy)
│   ├── components/           # Dashboard, Academic Hub, Calculator & UI components
│   ├── lib/                  # API client, batch config, caching & sound engine
│   ├── public/               # Icons, manifest, service worker & audio slots
│   └── package.json          # Node dependencies & scripts
├── render.yaml               # Deployment blueprint for Render
└── README.md                 # Project overview & quickstart
```

---

## Roadmap

- **Per-subject attendance tracker:** Save ongoing attended/total counts per subject for verified students.
- **SGPA target predictor:** Estimate required semester-end exam scores from internal marks.
- **Expanded resource filtering:** Tagging and quick search by scheme, module, and exam cycle across batches.
- **Docker packaging:** Ready-to-run container image for one-command deployment on VPS or container platforms.

---

## License

**Copyright © 2026. All Rights Reserved.**

This project, its design, workflows, branding, and custom logic are proprietary. Published for portfolio review, evaluation, and demonstration purposes only — no unauthorized copying, redistribution, or derivative works without written permission from the author.
