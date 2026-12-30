"""Vercel Python Serverless entrypoint for VTU WhatNow (1RM25) core API.

Runs FastAPI with PLAYWRIGHT_DISABLED=1 (zero Chromium bundle overhead, zero sleep).
Heavy Playwright fallback, Admin Batch Scraper, and >4.5MB uploads stay on Render.
"""
import os
import sys
from pathlib import Path

os.environ.setdefault("PLAYWRIGHT_DISABLED", "1")
os.environ.setdefault("RUN_SCHEMA_INIT", "0")

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from backend.app.main import app  # noqa: E402,F401
