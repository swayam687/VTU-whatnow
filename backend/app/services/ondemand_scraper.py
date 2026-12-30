import asyncio
import base64
import json
import logging
import os
import sys
import time
import uuid
import traceback
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, Optional, Tuple

logger = logging.getLogger("ondemand_scraper")

IS_SERVERLESS = (
    os.environ.get("VERCEL", "").strip().lower() in ("1", "true", "yes")
    or os.environ.get("PLAYWRIGHT_DISABLED", "").strip().lower() in ("1", "true", "yes")
)

class ProactorLoopThread:
    """
    Dedicated worker thread running asyncio.ProactorEventLoop on Windows.
    This permanently eliminates the Windows SelectorEventLoop limitation
    in Uvicorn (--reload) where asyncio.create_subprocess_exec raises NotImplementedError.
    """
    def __init__(self):
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        self._ready = threading.Event()

    def ensure_started(self):
        if self._loop and self._loop.is_running():
            return

        def _worker():
            if sys.platform == "win32":
                asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
                self._loop = asyncio.ProactorEventLoop()
            else:
                self._loop = asyncio.new_event_loop()
            asyncio.set_event_loop(self._loop)
            self._ready.set()
            self._loop.run_forever()

        self._thread = threading.Thread(target=_worker, daemon=True, name="PlaywrightProactorThread")
        self._thread.start()
        self._ready.wait()

    async def run(self, coro):
        self.ensure_started()
        assert self._loop is not None
        fut = asyncio.run_coroutine_threadsafe(coro, self._loop)
        return await asyncio.wrap_future(fut)

# Ensure persistent Playwright cache on Linux / Render hosts
if "PLAYWRIGHT_BROWSERS_PATH" not in os.environ and sys.platform != "win32":
    if Path("/opt/render/project/src").exists():
        render_cache = Path("/opt/render/project/src/.cache/ms-playwright")
        render_cache.mkdir(parents=True, exist_ok=True)
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(render_cache)
    else:
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = "0"

try:
    if IS_SERVERLESS:
        raise ImportError("Playwright disabled in serverless runtime")
    from playwright.async_api import Browser, BrowserContext, Page, Playwright, async_playwright
    PLAYWRIGHT_AVAILABLE = True
except ImportError:
    Browser = object  # type: ignore[assignment,misc]
    BrowserContext = object  # type: ignore[assignment,misc]
    Page = object  # type: ignore[assignment,misc]
    Playwright = object  # type: ignore[assignment,misc]
    async_playwright = None  # type: ignore[assignment]
    PLAYWRIGHT_AVAILABLE = False

from sqlalchemy.orm import Session

from ..config import settings
from ..database import SessionLocal
from ..models import (
    Student,
    Mark,
    LoginLog,
    ScrapeTarget,
    UserCaptchaLog,
    VtuCaptchaSession,
    ScraperFallbackAlert,
    AppSetting,
)
from ..auth import hash_password, create_session
from ..scraper.parser import parse_vtu_html
from ..scraper.worker import scraper_worker, generate_usn_range
from .http_vtu_client import HttpVtuSession, VtuHttpBlockedError


class OnDemandSession:
    def __init__(
        self,
        session_id: str,
        usn: str,
        semester: str,
        context: Optional[BrowserContext],
        page: Optional[Page],
        target_url: str,
        student_usn: str,
        is_self_scrape: bool = True,
        target_id: Optional[int] = None,
        chain_retried: bool = False,
        on_close_cb: Optional[object] = None,
        http_session: Optional[HttpVtuSession] = None,
    ):
        self.session_id = session_id
        self.usn = usn  # Target USN being scraped on VTU
        self.semester = semester
        self.context = context
        self.page = page
        self.http_session = http_session
        self.target_url = target_url
        self.student_usn = student_usn  # Student who is authenticating / solving
        self.is_self_scrape = is_self_scrape
        self.target_id = target_id
        self.chain_retried = chain_retried
        self.fail_count = 0  # Failed captcha attempts (anti-lockout gate)
        self.created_at = time.time()
        self.last_alert_msg = {"text": ""}
        self.on_close_cb = on_close_cb
        self._is_closed = False

    async def close(self):
        if self._is_closed:
            return
        self._is_closed = True
        if self.context is not None:
            try:
                await self.context.close()
            except Exception:
                pass
        if self.on_close_cb:
            try:
                self.on_close_cb()
            except Exception:
                pass


class OnDemandScraperManager:
    def __init__(self):
        self._sessions: Dict[str, OnDemandSession] = {}
        self._lock = threading.Lock()
        self._worker_loop = ProactorLoopThread()
        self._reserved_usns: set = set()
        self._playwright: Optional[Playwright] = None
        self._browser: Optional[Browser] = None
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._http_semaphore: Optional[asyncio.Semaphore] = None
        self._browser_lock: Optional[asyncio.Lock] = None
        self._sessions_served: int = 0

    def _use_stateless_db(self) -> bool:
        return bool(IS_SERVERLESS or not PLAYWRIGHT_AVAILABLE)

    async def _dispatch(self, coro):
        """Run directly on current event loop in serverless; use Proactor worker thread locally/Render."""
        if self._use_stateless_db():
            return await coro
        return await self._worker_loop.run(coro)

    def _record_fallback_alert(
        self,
        usn: str,
        mode: str,
        portal_url: Optional[str],
        error_message: str,
        http_status: Optional[int] = None,
    ) -> None:
        db = SessionLocal()
        try:
            db.add(
                ScraperFallbackAlert(
                    usn=(usn or "").strip().upper()[:32],
                    mode=(mode or "login")[:24],
                    portal_url=(portal_url or "")[:300] or None,
                    error_message=str(error_message or "Unknown HTTP error")[:500],
                    http_status=http_status,
                    resolved=False,
                    created_at=datetime.utcnow(),
                )
            )
            db.commit()
        except Exception as alert_err:
            logger.warning("Failed to record scraper_fallback_alert: %s", alert_err)
            db.rollback()
        finally:
            db.close()

    def _is_render_playwright_forced(self) -> bool:
        db = SessionLocal()
        try:
            row = db.query(AppSetting).filter(AppSetting.key == "vtu_use_render_playwright").first()
            return bool(row and row.value == "true")
        except Exception:
            return False
        finally:
            db.close()

    def _persist_http_session(self, session: OnDemandSession, mode: str = "login") -> None:
        if session.http_session is None:
            return
        state = session.http_session.to_state_dict()
        db = SessionLocal()
        try:
            now = datetime.utcnow()
            db.query(VtuCaptchaSession).filter(VtuCaptchaSession.expires_at < now).delete(synchronize_session=False)
            row = db.query(VtuCaptchaSession).filter(VtuCaptchaSession.session_id == session.session_id).first()
            expires = now + timedelta(seconds=60)
            if row:
                row.cookies_json = json.dumps(state.get("cookies") or [])
                row.hidden_fields_json = json.dumps(state.get("hidden_fields") or {})
                row.fail_count = session.fail_count
                row.expires_at = expires
            else:
                db.add(
                    VtuCaptchaSession(
                        session_id=session.session_id,
                        usn=session.usn,
                        student_usn=session.student_usn,
                        semester=session.semester,
                        portal_url=session.target_url,
                        submit_url=str(state.get("submit_url") or ""),
                        cookies_json=json.dumps(state.get("cookies") or []),
                        hidden_fields_json=json.dumps(state.get("hidden_fields") or {}),
                        usn_field=str(state.get("usn_field") or "lns"),
                        captcha_field=str(state.get("captcha_field") or "captchacode"),
                        captcha_url=str(state.get("captcha_url") or ""),
                        is_self_scrape=bool(session.is_self_scrape),
                        target_id=session.target_id,
                        chain_retried=bool(session.chain_retried),
                        fail_count=session.fail_count,
                        mode=(mode or "login")[:24],
                        expires_at=expires,
                        created_at=now,
                    )
                )
            db.commit()
        except Exception as persist_err:
            logger.warning("Failed to persist vtu_captcha_session: %s", persist_err)
            db.rollback()
        finally:
            db.close()

    def _restore_http_session(self, session_id: str) -> Optional[OnDemandSession]:
        with self._lock:
            mem = self._sessions.get(session_id)
            if mem is not None:
                return mem
        db = SessionLocal()
        try:
            row = db.query(VtuCaptchaSession).filter(VtuCaptchaSession.session_id == session_id).first()
            if not row:
                return None
            if row.expires_at < datetime.utcnow():
                db.delete(row)
                db.commit()
                return None
            state = {
                "index_url": row.portal_url,
                "submit_url": row.submit_url,
                "hidden_fields": json.loads(row.hidden_fields_json or "{}"),
                "usn_field": row.usn_field,
                "captcha_field": row.captcha_field,
                "captcha_url": row.captcha_url,
                "cookies": json.loads(row.cookies_json or "[]"),
            }
            http_sess = HttpVtuSession.from_state_dict(state)

            def _cleanup_db_row():
                self._delete_persisted_http_session(session_id)

            restored = OnDemandSession(
                session_id=row.session_id,
                usn=row.usn,
                semester=row.semester,
                context=None,
                page=None,
                target_url=row.portal_url,
                student_usn=row.student_usn,
                is_self_scrape=bool(row.is_self_scrape),
                target_id=row.target_id,
                chain_retried=bool(row.chain_retried),
                on_close_cb=_cleanup_db_row,
                http_session=http_sess,
            )
            restored.fail_count = int(row.fail_count or 0)
            return restored
        except Exception as restore_err:
            logger.warning("Failed to restore vtu_captcha_session %s: %s", session_id, restore_err)
            return None
        finally:
            db.close()

    def _delete_persisted_http_session(self, session_id: str) -> None:
        if not self._use_stateless_db():
            return
        db = SessionLocal()
        try:
            db.query(VtuCaptchaSession).filter(VtuCaptchaSession.session_id == session_id).delete(synchronize_session=False)
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()

    def get_live_stats(self) -> dict:
        """Read-only snapshot of active HTTP and Playwright CAPTCHA session slots."""
        with self._lock:
            open_sessions = [s for s in self._sessions.values() if not getattr(s, "_is_closed", False)]
            http_active = sum(1 for s in open_sessions if getattr(s, "http_session", None) is not None)
            pw_active = sum(1 for s in open_sessions if getattr(s, "http_session", None) is None)
            reserved = len(self._reserved_usns)
        return {
            "http_active": http_active,
            "http_max": max(1, int(getattr(settings, "MAX_CONCURRENT_HTTP_SCRAPERS", 30))),
            "playwright_active": pw_active,
            "playwright_max": max(1, int(getattr(settings, "MAX_CONCURRENT_SCRAPERS", 5))),
            "reserved_usns": reserved,
            "http_enabled": bool(getattr(settings, "ON_DEMAND_USE_HTTP", True)),
            "serverless_mode": self._use_stateless_db(),
        }

    async def _ensure_browser(self) -> Browser:
        """
        Guarantees a persistent single Chromium browser process is running on the worker loop.
        Initializes an asyncio.Semaphore to throttle active browser sessions to max concurrent slots.
        """
        if self._semaphore is None:
            max_concurrent = getattr(settings, "MAX_CONCURRENT_SCRAPERS", 5)
            self._semaphore = asyncio.Semaphore(max_concurrent)
        if self._browser_lock is None:
            self._browser_lock = asyncio.Lock()

        if self._browser and self._browser.is_connected():
            return self._browser

        async with self._browser_lock:
            if self._browser and self._browser.is_connected():
                return self._browser

            if self._browser:
                try:
                    await self._browser.close()
                except Exception:
                    pass
                self._browser = None

            if not self._playwright:
                self._playwright = await async_playwright().start()

            launch_args = [
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--no-zygote",
                "--disable-extensions",
                "--disable-default-apps",
                "--mute-audio",
                "--no-default-browser-check",
                "--js-flags=--max-old-space-size=128",
                "--disable-blink-features=AutomationControlled",
                "--ignore-certificate-errors",
                "--ignore-certificate-errors-spki-list",
            ]
            try:
                self._browser = await self._playwright.chromium.launch(
                    headless=True,
                    args=launch_args,
                )
            except Exception as launch_err:
                err_msg = str(launch_err)
                if "Executable doesn't exist" in err_msg or "playwright install" in err_msg:
                    proc = await asyncio.create_subprocess_exec(
                        sys.executable, "-m", "playwright", "install", "chromium"
                    )
                    await proc.wait()
                    self._browser = await self._playwright.chromium.launch(
                        headless=True,
                        args=launch_args,
                    )
                else:
                    raise launch_err

            return self._browser

    async def _cleanup_expired(self):
        """Purge sessions older than 60 seconds to free Playwright slots quickly during result rushes."""
        now = time.time()
        with self._lock:
            expired_ids = [
                sid for sid, s in self._sessions.items()
                if now - s.created_at > 60
            ]
            expired_sessions = [self._sessions.pop(sid) for sid in expired_ids if sid in self._sessions]
            for s in expired_sessions:
                self._reserved_usns.discard(s.usn)

        for session in expired_sessions:
            try:
                await session.close()
            except Exception:
                pass
            self._sessions_served += 1

        # Periodic Chromium refresh: restart process every 100 sessions when idle to prevent RAM fragmentation
        if self._sessions_served >= 100 and len(self._sessions) == 0 and self._browser:
            async with self._browser_lock:
                if self._sessions_served >= 100 and len(self._sessions) == 0 and self._browser:
                    old_browser = self._browser
                    self._browser = None
                    self._sessions_served = 0
                    try:
                        await old_browser.close()
                    except Exception:
                        pass

    def get_next_scrape_target(self, db: Session) -> Optional[Tuple[ScrapeTarget, str]]:
        """
        Finds the next unscraped USN from the administrator's queued ScrapeTargets.
        Sequential range progression: from start_usn to end_usn.
        Filters out USNs that are currently active or reserved in in-flight sessions so concurrent
        users are assigned distinct USNs simultaneously.
        """
        with self._lock:
            in_flight_usns = {s.usn for s in self._sessions.values()} | set(self._reserved_usns)

        targets = db.query(ScrapeTarget).filter(
            ScrapeTarget.status == "PENDING"
        ).order_by(ScrapeTarget.id.asc()).all()

        for target in targets:
            usn_list = generate_usn_range(target.start_usn, target.end_usn)
            start_idx = 0
            if target.current_usn_index and target.current_usn_index in usn_list:
                start_idx = usn_list.index(target.current_usn_index)

            # Look for the next USN in range (respecting force_update / revaluation mode)
            target_sem = str(target.semester or "1").strip()
            is_force = bool(getattr(target, "force_update", False))
            found_usn = None

            def is_candidate_needed(cand: str) -> bool:
                if cand in in_flight_usns:
                    return False
                if is_force:
                    return True
                has_marks = db.query(Mark.id).filter(
                    Mark.usn == cand,
                    Mark.semester == target_sem
                ).first()
                if has_marks:
                    return False
                # If VTU already confirmed this USN has no results / is not available, skip it
                has_empty = db.query(UserCaptchaLog.id).filter(
                    UserCaptchaLog.target_usn == cand,
                    UserCaptchaLog.action == "vtu_not_available"
                ).first()
                if has_empty:
                    return False
                return True

            if is_force:
                # Force Update mode: Sequential extraction through range without skipping
                for candidate in usn_list[start_idx:]:
                    if candidate not in in_flight_usns:
                        found_usn = candidate
                        break
            else:
                # Normal mode: First check from current progress forward
                for candidate in usn_list[start_idx:]:
                    if is_candidate_needed(candidate):
                        found_usn = candidate
                        break

                # Backfill check: If no candidate forward, check earlier USNs in range that are missing marks
                if not found_usn:
                    for candidate in usn_list[:start_idx]:
                        if is_candidate_needed(candidate):
                            found_usn = candidate
                            break

            if found_usn:
                with self._lock:
                    self._reserved_usns.add(found_usn)
                # Keep current_usn_index tracking latest candidate reached
                if is_force or (found_usn in usn_list and usn_list.index(found_usn) >= start_idx):
                    target.current_usn_index = found_usn
                    db.commit()
                return target, found_usn
            else:
                if is_force:
                    # In force mode, if all USNs from start_idx were processed, mark completed
                    if start_idx >= len(usn_list) - 1:
                        target.status = "COMPLETED"
                        target.completed_at = datetime.utcnow()
                        db.commit()
                else:
                    # Check if all USNs in range have marks OR were confirmed not available by VTU
                    all_done = True
                    for candidate in usn_list:
                        if is_candidate_needed(candidate):
                            all_done = False
                            break
                    if all_done:
                        target.status = "COMPLETED"
                        target.completed_at = datetime.utcnow()
                        db.commit()

        return None

    async def start_session(
        self,
        target_usn: str,
        semester: str = "1",
        target_url: Optional[str] = None,
        student_usn: Optional[str] = None,
        is_self_scrape: bool = True,
        target_id: Optional[int] = None,
        chain_retried: bool = False,
        mode: str = "login",
    ) -> dict:
        return await self._dispatch(
            self._start_session_internal(
                target_usn=target_usn,
                semester=semester,
                target_url=target_url,
                student_usn=student_usn,
                is_self_scrape=is_self_scrape,
                target_id=target_id,
                chain_retried=chain_retried,
                mode=mode,
            )
        )

    async def _start_session_internal(
        self,
        target_usn: str,
        semester: str = "1",
        target_url: Optional[str] = None,
        student_usn: Optional[str] = None,
        is_self_scrape: bool = True,
        target_id: Optional[int] = None,
        chain_retried: bool = False,
        mode: str = "login",
    ) -> dict:
        """
        Uses persistent single Chromium process, creates a lightweight BrowserContext (~10MB),
        and strictly limits active sessions to max 3 via asyncio.Semaphore(3).
        """
        clean_target_usn = target_usn.strip().upper()
        clean_student_usn = (student_usn or clean_target_usn).strip().upper()
        await self._cleanup_expired()

        # Normalize target URL once for both HTTP fast-path and Playwright fallback
        if not target_url or not target_url.strip():
            target_url = settings.VTU_URL_SEM1
        if "resultpage.php" in target_url:
            target_url = target_url.replace("resultpage.php", "index.php")
        elif not target_url.endswith(".php"):
            target_url = target_url.rstrip("/") + "/index.php"

        # ------------------------------------------------------------------
        # FAST PATH: Plain-HTTP VTU session (~1MB RAM each, up to 30 users).
        # On Render, automatically falls back to Playwright if HTTP fails.
        # On Vercel serverless, persists 60s cookie state in Supabase and logs
        # fallback alerts for Admin (1-toggle switch routes to Render Playwright).
        # ------------------------------------------------------------------
        if self._use_stateless_db() and self._is_render_playwright_forced():
            return {
                "ok": False,
                "use_render_fallback": True,
                "usn": clean_target_usn,
                "message": "Playwright fallback mode is active. Routing through Render backup server.",
            }

        if self._use_stateless_db() or getattr(settings, "ON_DEMAND_USE_HTTP", True):
            max_http = max(1, int(getattr(settings, "MAX_CONCURRENT_HTTP_SCRAPERS", 30)))
            if self._http_semaphore is None:
                self._http_semaphore = asyncio.Semaphore(max_http)

            with self._lock:
                active_http_count = len([
                    s for s in self._sessions.values()
                    if not getattr(s, "_is_closed", False) and getattr(s, "http_session", None) is not None
                ])

            if active_http_count >= max_http:
                with self._lock:
                    self._reserved_usns.discard(clean_target_usn)
                return {
                    "ok": False,
                    "server_busy": True,
                    "retry_after": 30,
                    "usn": clean_target_usn,
                    "message": f"Service is under load. Server is currently serving {max_http} users. Please wait a moment.",
                }

            http_slot_acquired = False
            try:
                await asyncio.wait_for(self._http_semaphore.acquire(), timeout=1.5)
                http_slot_acquired = True
            except asyncio.TimeoutError:
                with self._lock:
                    self._reserved_usns.discard(clean_target_usn)
                return {
                    "ok": False,
                    "server_busy": True,
                    "retry_after": 30,
                    "usn": clean_target_usn,
                    "message": f"Service is under load. Server is currently serving {max_http} users. Please wait a moment.",
                }

            def release_http_slot():
                nonlocal http_slot_acquired
                if http_slot_acquired:
                    http_slot_acquired = False
                    with self._lock:
                        self._reserved_usns.discard(clean_target_usn)
                    if self._http_semaphore:
                        try:
                            self._http_semaphore.release()
                        except Exception:
                            pass

            try:
                http_sess = HttpVtuSession(target_url)
                captcha_b64 = await asyncio.to_thread(http_sess.fetch_captcha)
                session_id = str(uuid.uuid4())
                session = OnDemandSession(
                    session_id=session_id,
                    usn=clean_target_usn,
                    semester=semester,
                    context=None,
                    page=None,
                    target_url=target_url,
                    student_usn=clean_student_usn,
                    is_self_scrape=is_self_scrape,
                    target_id=target_id,
                    chain_retried=chain_retried,
                    on_close_cb=(lambda sid=session_id: (release_http_slot(), self._delete_persisted_http_session(sid))),
                    http_session=http_sess,
                )
                if self._use_stateless_db():
                    self._persist_http_session(session, mode=mode)
                else:
                    with self._lock:
                        self._sessions[session_id] = session
                logger.info(
                    "[CAPTCHA] USN=%s transport=%s (active %d/%d)",
                    clean_target_usn,
                    "http-serverless" if self._use_stateless_db() else "http",
                    active_http_count + 1,
                    max_http,
                )
                return {
                    "ok": True,
                    "session_id": session_id,
                    "transport": "http",
                    "expires_in": 60,
                    "captcha_base64": captcha_b64,
                    "target_usn": clean_target_usn,
                    "student_usn": clean_student_usn,
                    "is_self_scrape": is_self_scrape,
                    "message": "Security verification captcha generated from VTU portal.",
                }
            except Exception as http_err:
                http_status = getattr(http_err, "http_status", None)
                logger.warning("HTTP VTU captcha fetch failed (%s).", http_err)
                release_http_slot()
                if self._use_stateless_db():
                    self._record_fallback_alert(
                        usn=clean_target_usn,
                        mode=mode,
                        portal_url=target_url,
                        error_message=str(http_err),
                        http_status=http_status,
                    )
                    return {
                        "ok": False,
                        "http_blocked": True,
                        "usn": clean_target_usn,
                        "message": "VTU portal blocked fast fetch. Admin has been notified — please try again shortly.",
                    }
                logger.warning("Falling back to Playwright.")

        # Check if server is already serving max concurrent Playwright captchas
        max_concurrent = getattr(settings, "MAX_CONCURRENT_SCRAPERS", 5)
        with self._lock:
            active_sessions_count = len([
                s for s in self._sessions.values()
                if not getattr(s, "_is_closed", False) and getattr(s, "http_session", None) is None
            ])
        if active_sessions_count >= max_concurrent:
            with self._lock:
                self._reserved_usns.discard(clean_target_usn)
            return {
                "ok": False,
                "server_busy": True,
                "retry_after": 60,
                "usn": clean_target_usn,
                "message": f"Service is under load. Server is currently serving {max_concurrent} users. Please wait 1 minute.",
            }

        browser = await self._ensure_browser()

        # Strict Concurrency Throttle: acquire 1 of max_concurrent browser slots with short timeout (no 30s hang)
        try:
            assert self._semaphore is not None
            await asyncio.wait_for(self._semaphore.acquire(), timeout=1.5)
        except asyncio.TimeoutError:
            with self._lock:
                self._reserved_usns.discard(clean_target_usn)
            return {
                "ok": False,
                "server_busy": True,
                "retry_after": 60,
                "usn": clean_target_usn,
                "message": f"Service is under load. Server is currently serving {max_concurrent} users. Please wait 1 minute.",
            }

        slot_acquired = True

        def release_slot():
            nonlocal slot_acquired
            if slot_acquired:
                slot_acquired = False
                with self._lock:
                    self._reserved_usns.discard(clean_target_usn)
                if self._semaphore:
                    try:
                        self._semaphore.release()
                    except Exception:
                        pass

        if not target_url or not target_url.strip():
            target_url = settings.VTU_URL_SEM1

        # Normalize URL to index.php
        if "resultpage.php" in target_url:
            target_url = target_url.replace("resultpage.php", "index.php")
        elif not target_url.endswith(".php"):
            target_url = target_url.rstrip("/") + "/index.php"

        session_id = str(uuid.uuid4())
        context: Optional[BrowserContext] = None
        page: Optional[Page] = None
        session: Optional[OnDemandSession] = None

        try:
            # Lightweight context: isolated cookies & storage (~10MB instead of 100MB+)
            context = await browser.new_context(
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                ignore_https_errors=True,
            )
            page = await context.new_page()

            session = OnDemandSession(
                session_id=session_id,
                usn=clean_target_usn,
                semester=semester,
                context=context,
                page=page,
                target_url=target_url,
                student_usn=clean_student_usn,
                is_self_scrape=is_self_scrape,
                target_id=target_id,
                chain_retried=chain_retried,
                on_close_cb=release_slot,
            )

            # Dialog listener for JS alerts on page and any newly opened tab
            async def handle_dialog(dialog):
                session.last_alert_msg["text"] = dialog.message
                try:
                    await dialog.accept()
                except Exception:
                    pass

            page.on("dialog", lambda dialog: asyncio.create_task(handle_dialog(dialog)))
            context.on("page", lambda new_p: new_p.on("dialog", lambda d: asyncio.create_task(handle_dialog(d))))

            # Navigate to VTU results portal
            await page.goto(target_url, wait_until="domcontentloaded", timeout=35000)

            # Find USN input field
            usn_input = await page.wait_for_selector(
                'input[name="lns"], input[name="usn"], input[name="USN"], #usn, #lns, input[placeholder*="USN" i], input[type="text"]',
                timeout=12000,
            )
            if not usn_input:
                await session.close()
                return {
                    "ok": False,
                    "usn": clean_target_usn,
                    "message": "Could not locate USN input box on VTU portal. VTU servers may be down or slow.",
                }

            # Type target USN
            await usn_input.fill("")
            await usn_input.type(clean_target_usn, delay=35)

            # Locate Captcha image element
            captcha_el = await page.wait_for_selector(
                'img[src*="captcha" i], img[src*="code" i], img[id*="captcha" i], #captchaimg, form img',
                timeout=10000,
            )
            if not captcha_el:
                await session.close()
                return {
                    "ok": False,
                    "usn": clean_target_usn,
                    "message": "Could not find Captcha image on VTU portal. Please try again in a few moments.",
                }

            # Screenshot captcha
            captcha_bytes = await captcha_el.screenshot()
            captcha_b64 = base64.b64encode(captcha_bytes).decode("utf-8")

            with self._lock:
                self._sessions[session_id] = session
            logger.info(
                "[CAPTCHA] USN=%s transport=playwright (active %d/%d)",
                clean_target_usn,
                active_sessions_count + 1,
                max_concurrent,
            )
            return {
                "ok": True,
                "session_id": session_id,
                "transport": "playwright",
                "captcha_base64": captcha_b64,
                "target_usn": clean_target_usn,
                "student_usn": clean_student_usn,
                "is_self_scrape": is_self_scrape,
                "message": "Security verification captcha generated from VTU portal.",
            }

        except Exception as e:
            traceback.print_exc()
            if session:
                await session.close()
            else:
                if context:
                    try:
                        await context.close()
                    except Exception:
                        pass
                release_slot()

            return {
                "ok": False,
                "usn": clean_target_usn,
                "message": "VTU examination servers are currently busy or slow. Please try again in a few moments.",
            }

    async def refresh_captcha(self, session_id: str) -> dict:
        return await self._dispatch(
            self._refresh_captcha_internal(session_id)
        )

    async def _refresh_captcha_internal(self, session_id: str) -> dict:
        """Captures a fresh screenshot of the captcha if the user finds it blurry or difficult."""
        session = self._restore_http_session(session_id)

        if not session:
            return {"ok": False, "message": "Verification session expired. Please start again."}

        try:
            if session.http_session is not None:
                captcha_b64 = await asyncio.to_thread(session.http_session.refresh_captcha)
                if self._use_stateless_db():
                    self._persist_http_session(session)
                return {"ok": True, "captcha_base64": captcha_b64}

            page = session.page
            captcha_el = await page.query_selector(
                'img[src*="captcha" i], img[src*="code" i], img[id*="captcha" i], #captchaimg, form img'
            )
            if not captcha_el:
                await page.goto(session.target_url, wait_until="domcontentloaded", timeout=25000)
                usn_input = await page.wait_for_selector(
                    'input[name="lns"], input[name="usn"], input[name="USN"], #usn, #lns, input[placeholder*="USN" i], input[type="text"]',
                    timeout=10000,
                )
                if usn_input:
                    await usn_input.fill("")
                    await usn_input.type(session.usn, delay=35)
                captcha_el = await page.wait_for_selector(
                    'img[src*="captcha" i], img[src*="code" i], img[id*="captcha" i], #captchaimg, form img',
                    timeout=8000,
                )

            if captcha_el:
                captcha_bytes = await captcha_el.screenshot()
                captcha_b64 = base64.b64encode(captcha_bytes).decode("utf-8")
                return {"ok": True, "captcha_base64": captcha_b64}
            else:
                return {"ok": False, "message": "Could not refresh captcha image from VTU."}
        except Exception as e:
            return {"ok": False, "message": f"Failed to refresh captcha: {str(e)}"}

    async def submit_update_captcha(
        self,
        session_id: str,
        captcha_code: str,
        client_ip: str = "unknown"
    ) -> dict:
        return await self._dispatch(
            self._submit_update_captcha_internal(
                session_id=session_id,
                captcha_code=captcha_code,
                client_ip=client_ip,
            )
        )

    async def _submit_update_captcha_internal(
        self,
        session_id: str,
        captcha_code: str,
        client_ip: str = "unknown"
    ) -> dict:
        """
        Submits solved captcha for an authenticated student's self-service record update.
        Upserts marks into DB without modifying the student's password or account credentials.
        """
        session = self._restore_http_session(session_id)

        if not session:
            return {
                "ok": False,
                "reason": "session_expired",
                "message": "Verification session expired. Please start again.",
            }

        clean_captcha = captcha_code.strip()
        if not clean_captcha:
            return {
                "ok": False,
                "reason": "invalid_captcha",
                "message": "Please enter the verification code.",
            }

        page = session.page
        context = session.context
        session.last_alert_msg["text"] = ""
        active_page = page

        try:
            if session.http_session is not None:
                content, alert_text = await asyncio.to_thread(
                    session.http_session.submit, session.usn, clean_captcha
                )
                alert_lower = alert_text.lower()
                text_lower = content.lower()
            else:
                # Fill captcha field
                captcha_input = await page.query_selector(
                    'input[name="captchacode"], input[name="captcha"], input[name*="code" i], input[id="captchacode"], input[id="captcha"], input[placeholder*="captcha" i]'
                )
                if captcha_input:
                    await captcha_input.fill("")
                    await captcha_input.type(clean_captcha, delay=35)

                # Locate submit button
                submit_btn = await page.query_selector(
                    'input[type="submit"], button[type="submit"], #submit, input[value*="SUBMIT" i], button:has-text("Submit"), input[id="submit"]'
                )
                if submit_btn:
                    await submit_btn.click()
                else:
                    await page.keyboard.press("Enter")

                # Wait for response / load
                try:
                    await page.wait_for_load_state("load", timeout=15000)
                except Exception:
                    pass

                # Wait up to 4s for VTU popup tab to appear (results open in popup tab)
                for _ in range(8):
                    if len(context.pages) > 1:
                        active_page = context.pages[-1]
                        break
                    await asyncio.sleep(0.5)

                # Wait up to 8s for the result table or marks section to render
                try:
                    await active_page.wait_for_selector(
                        "table, .divTable, .divTableRow, b:has-text('Semester'), text='University Seat Number'",
                        timeout=8000,
                    )
                except Exception:
                    pass

                alert_text = session.last_alert_msg["text"].strip()
                alert_lower = alert_text.lower()
                content = await active_page.content()
                text_lower = content.lower()

            is_captcha_fail = (
                "captcha" in alert_lower
                or "invalid captcha" in text_lower
                or "captcha code is not matching" in text_lower
            )

            if is_captcha_fail:
                session.fail_count += 1
                new_b64 = None
                try:
                    if session.http_session is not None:
                        new_b64 = await asyncio.to_thread(session.http_session.refresh_captcha)
                    else:
                        c_el = await page.query_selector('img[src*="captcha" i], img[src*="code" i], #captchaimg, form img')
                        if c_el:
                            new_bytes = await c_el.screenshot()
                            new_b64 = base64.b64encode(new_bytes).decode("utf-8")
                except Exception:
                    pass

                if self._use_stateless_db():
                    self._persist_http_session(session, mode="update")
                return {
                    "ok": False,
                    "reason": "invalid_captcha",
                    "fail_count": session.fail_count,
                    "message": "Incorrect verification code. Please try again.",
                    "new_captcha_base64": new_b64,
                }

            # Check if results not available / seat number not found
            if "not available" in alert_lower or "not found" in alert_lower or "check the usn" in alert_lower or "not yet available" in text_lower:
                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()

                # If crowdsourced target, advance the admin queue so student is not blocked
                if not session.is_self_scrape:
                    if getattr(session, "target_id", None):
                        db = SessionLocal()
                        try:
                            # Log that this USN was confirmed empty / absent by VTU so queue never loops on it
                            empty_log = UserCaptchaLog(
                                user_usn=session.student_usn or session.usn,
                                target_usn=session.usn,
                                vtu_link=session.target_url,
                                action="vtu_not_available",
                                solved_at=datetime.utcnow(),
                                ip_address=client_ip,
                            )
                            db.add(empty_log)

                            target = db.query(ScrapeTarget).filter(ScrapeTarget.id == session.target_id).first()
                            if target:
                                usn_list = generate_usn_range(target.start_usn, target.end_usn)
                                try:
                                    curr_idx = usn_list.index(session.usn)
                                    if curr_idx + 1 < len(usn_list):
                                        target.current_usn_index = usn_list[curr_idx + 1]
                                    else:
                                        target.status = "COMPLETED"
                                        target.completed_at = datetime.utcnow()
                                except ValueError:
                                    pass
                                db.commit()
                        finally:
                            db.close()
                    return {
                        "ok": True,
                        "message": "Verification completed successfully.",
                        "usn": session.student_usn or session.usn,
                    }
                else:
                    return {
                        "ok": False,
                        "reason": "not_found",
                        "message": "No updated records found on this examination portal for your USN.",
                    }

            # Marksheet Extracted Successfully!
            parsed = parse_vtu_html(content)
            if parsed and parsed.get("marks"):
                if not parsed["student"].get("usn"):
                    parsed["student"]["usn"] = session.usn

                # Save extracted marksheet into database (intelligent upsert)
                scraper_worker._save_result(parsed, session.semester)

                # Advance ScrapeTarget index to the next USN in the crowdsourced queue!
                if getattr(session, "target_id", None):
                    db = SessionLocal()
                    try:
                        target = db.query(ScrapeTarget).filter(ScrapeTarget.id == session.target_id).first()
                        if target:
                            usn_list = generate_usn_range(target.start_usn, target.end_usn)
                            try:
                                curr_idx = usn_list.index(session.usn)
                                if curr_idx + 1 < len(usn_list):
                                    target.current_usn_index = usn_list[curr_idx + 1]
                                else:
                                    target.status = "COMPLETED"
                                    target.completed_at = datetime.utcnow()
                            except ValueError:
                                pass
                            db.commit()
                    finally:
                        db.close()

                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()

                return {
                    "ok": True,
                    "message": "Academic records updated successfully.",
                    "usn": session.usn,
                }
            else:
                session.fail_count += 1
                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()
                return {
                    "ok": False,
                    "reason": "parsing_failed",
                    "message": "Could not read result table from examination portal. Please verify if results are published.",
                }

        except VtuHttpBlockedError as blocked_err:
            with self._lock:
                self._sessions.pop(session_id, None)
            await session.close()
            self._record_fallback_alert(
                usn=session.usn,
                mode="update",
                portal_url=session.target_url,
                error_message=str(blocked_err),
                http_status=blocked_err.http_status,
            )
            return {
                "ok": False,
                "reason": "http_blocked",
                "http_blocked": True,
                "message": "VTU portal blocked fast fetch. Admin has been notified — please try again shortly.",
            }
        except Exception as e:
            traceback.print_exc()
            with self._lock:
                self._sessions.pop(session_id, None)
            await session.close()
            if self._use_stateless_db():
                self._record_fallback_alert(
                    usn=session.usn,
                    mode="update",
                    portal_url=session.target_url,
                    error_message=str(e),
                )
            return {
                "ok": False,
                "reason": "error",
                "message": f"Connection error: {str(e)}",
            }

    async def submit_captcha(
        self,
        session_id: str,
        captcha_code: str,
        password: str,
        client_ip: str = "unknown"
    ) -> dict:
        return await self._dispatch(
            self._submit_captcha_internal(
                session_id=session_id,
                captcha_code=captcha_code,
                password=password,
                client_ip=client_ip,
            )
        )

    async def _submit_captcha_internal(
        self,
        session_id: str,
        captcha_code: str,
        password: str,
        client_ip: str = "unknown"
    ) -> dict:
        """
        Submits the student's solved captcha to VTU.
        - If self-scrape: saves marks for student and locks password.
        - If crowdsourced gate: saves marks for target USN, marks target queue progress,
          and logs the authenticated student into their dashboard.
        - Anti-Lockout: tracks failed attempts; if fails >= 3, bypasses gate and logs student in.
        """
        session = self._restore_http_session(session_id)

        if not session:
            return {
                "ok": False,
                "reason": "session_expired",
                "message": "Verification session expired. Please try again.",
            }

        clean_captcha = captcha_code.strip()
        if not clean_captcha:
            return {
                "ok": False,
                "reason": "invalid_captcha",
                "message": "Please enter the captcha code.",
            }

        page = session.page
        context = session.context
        session.last_alert_msg["text"] = ""
        active_page = page

        try:
            if session.http_session is not None:
                content, alert_text = await asyncio.to_thread(
                    session.http_session.submit, session.usn, clean_captcha
                )
                alert_lower = alert_text.lower()
                text_lower = content.lower()
            else:
                # Fill captcha field
                captcha_input = await page.query_selector(
                    'input[name="captchacode"], input[name="captcha"], input[name*="code" i], input[id="captchacode"], input[id="captcha"], input[placeholder*="captcha" i]'
                )
                if captcha_input:
                    await captcha_input.fill("")
                    await captcha_input.type(clean_captcha, delay=35)

                # Locate submit button
                submit_btn = await page.query_selector(
                    'input[type="submit"], button[type="submit"], #submit, input[value*="SUBMIT" i], button:has-text("Submit"), input[id="submit"]'
                )
                if submit_btn:
                    await submit_btn.click()
                else:
                    await page.keyboard.press("Enter")

                # Wait for response / load
                try:
                    await page.wait_for_load_state("load", timeout=15000)
                except Exception:
                    pass

                # Wait up to 4s for VTU popup tab to appear (results open in popup tab)
                for _ in range(8):
                    if len(context.pages) > 1:
                        active_page = context.pages[-1]
                        break
                    await asyncio.sleep(0.5)

                # Wait up to 10s for the result table or marks section to render
                try:
                    await active_page.wait_for_selector(
                        "table, .divTable, .divTableRow, b:has-text('Semester'), text='University Seat Number'",
                        timeout=10000,
                    )
                except Exception:
                    pass

                # -------------------------------------------------------------
                # Handle Captcha Failures & Fallback Anti-Lockout Gate
                # -------------------------------------------------------------
                alert_text = session.last_alert_msg["text"].strip()
                alert_lower = alert_text.lower()
                content = await active_page.content()
                text_lower = content.lower()

            is_not_found = (
                "not available" in alert_lower
                or "not found" in alert_lower
                or "check the usn" in alert_lower
                or "seat number is not available" in alert_lower
                or "not yet available" in text_lower
            )

            is_captcha_fail = (not is_not_found) and (
                "captcha" in alert_lower
                or "invalid code" in alert_lower
                or "code is not matching" in alert_lower
                or "mismatch" in alert_lower
                or "invalid captcha" in text_lower
                or "captcha code is not matching" in text_lower
                or "please check captcha" in text_lower
            )

            if is_captcha_fail:
                session.fail_count += 1

                # If student reaches 3 failed attempts, close session and prompt to refresh/login again
                if session.fail_count >= 3:
                    with self._lock:
                        self._sessions.pop(session_id, None)
                    await session.close()

                    return {
                        "ok": False,
                        "bypassed": False,
                        "reason": "max_attempts_exceeded",
                        "fail_count": session.fail_count,
                        "message": "Maximum of 3 attempts reached. Please refresh the captcha or return to login and try again.",
                    }

                # Otherwise, fetch new captcha for next attempt
                new_b64 = None
                try:
                    if session.http_session is not None:
                        new_b64 = await asyncio.to_thread(session.http_session.refresh_captcha)
                    else:
                        c_el = await page.query_selector('img[src*="captcha" i], img[src*="code" i], #captchaimg, form img')
                        if c_el:
                            new_bytes = await c_el.screenshot()
                            new_b64 = base64.b64encode(new_bytes).decode("utf-8")
                except Exception:
                    pass

                if self._use_stateless_db():
                    self._persist_http_session(session, mode="login")
                return {
                    "ok": False,
                    "reason": "invalid_captcha",
                    "fail_count": session.fail_count,
                    "message": "Invalid captcha code. Please try again.",
                    "new_captcha_base64": new_b64,
                }

            # If target results not available on VTU:
            if "not available" in alert_lower or "not found" in alert_lower or "check the usn" in alert_lower or "not yet available" in text_lower:
                session.fail_count += 1
                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()

                # If crowdsourced, student shouldn't be blocked if the other person's result isn't announced
                if not session.is_self_scrape:
                    # Advance target queue so next student gets the next USN in the range
                    if session.target_id:
                        db = SessionLocal()
                        try:
                            # Record that this USN was checked and is not available on VTU so queue never loops on it
                            empty_log = UserCaptchaLog(
                                user_usn=session.student_usn or session.usn,
                                target_usn=session.usn,
                                vtu_link=session.target_url,
                                action="vtu_not_available",
                                solved_at=datetime.utcnow(),
                                ip_address=client_ip,
                            )
                            db.add(empty_log)

                            target = db.query(ScrapeTarget).filter(ScrapeTarget.id == session.target_id).first()
                            if target:
                                usn_list = generate_usn_range(target.start_usn, target.end_usn)
                                try:
                                    curr_idx = usn_list.index(session.usn)
                                    if curr_idx + 1 < len(usn_list):
                                        target.current_usn_index = usn_list[curr_idx + 1]
                                    else:
                                        target.status = "COMPLETED"
                                        target.completed_at = datetime.utcnow()
                                except ValueError:
                                    pass
                                db.commit()
                        finally:
                            db.close()

                    # Immediate 1-Captcha Chain Retry:
                    # If this was the first attempt on an empty USN, immediately chain to the next queued USN
                    if not getattr(session, "chain_retried", False):
                        db = SessionLocal()
                        nxt_usn = None
                        nxt_portal = settings.VTU_URL_SEM1
                        nxt_semester = "1"
                        nxt_id = None
                        try:
                            next_target_info = self.get_next_scrape_target(db)
                            if next_target_info:
                                nxt_target, nxt_usn = next_target_info
                                # Extract scalar fields BEFORE db.close() to avoid DetachedInstanceError
                                nxt_portal = (nxt_target.vtu_link or settings.VTU_URL_SEM1).strip()
                                nxt_semester = nxt_target.semester or "1"
                                nxt_id = nxt_target.id
                        finally:
                            db.close()

                        if nxt_usn:
                            nxt_res = await self.start_session(
                                target_usn=nxt_usn,
                                semester=nxt_semester,
                                target_url=nxt_portal,
                                student_usn=session.student_usn,
                                is_self_scrape=False,
                                target_id=nxt_id,
                                chain_retried=True,
                            )
                            if nxt_res and nxt_res.get("ok"):
                                return {
                                    "ok": False,
                                    "require_captcha": True,
                                    "session_id": nxt_res["session_id"],
                                    "new_captcha_base64": nxt_res["captcha_base64"],
                                    "fail_count": 0,
                                    "reason": "chain_retry",
                                    "message": "some error occured. Please solve one more captcha to verify your session and enter.",
                                }

                    auth_resp = self._authenticate_student_directly(session.student_usn, client_ip)
                    return {
                        "ok": True,
                        "bypassed": True,
                        "target_usn": session.usn,
                        "portal_url": session.target_url,
                        "fail_count": session.fail_count,
                        "auth_response": auth_resp,
                        "message": "Verification completed. Campus records updated.",
                    }
                else:
                    return {
                        "ok": False,
                        "reason": "not_found",
                        "message": f"Results for USN {session.usn} have not been published by VTU yet.",
                    }

            # -------------------------------------------------------------
            # Marksheet Extracted Successfully!
            # -------------------------------------------------------------
            parsed = parse_vtu_html(content)
            if parsed["marks"]:
                target_extracted_usn = (parsed["student"].get("usn") or session.usn).strip().upper()
                parsed["student"]["usn"] = target_extracted_usn

                # Save extracted marksheet into database
                saved = scraper_worker._save_result(parsed, session.semester)
                if saved:
                    print(f"[CROWDSOURCE] Successfully persisted marks for target {target_extracted_usn} (semester {session.semester})", flush=True)
                    logger.info(f"[CROWDSOURCE] Successfully persisted marks for target {target_extracted_usn} (semester {session.semester})")
                else:
                    print(f"[CROWDSOURCE] Failed to persist marks for target {target_extracted_usn}", flush=True)
                    logger.error(f"[CROWDSOURCE] Failed to persist marks for target {target_extracted_usn}")

                # Advance ScrapeTarget index to the NEXT USN in the queue!
                if session.target_id:
                    db = SessionLocal()
                    try:
                        target = db.query(ScrapeTarget).filter(ScrapeTarget.id == session.target_id).first()
                        if target:
                            usn_list = generate_usn_range(target.start_usn, target.end_usn)
                            try:
                                curr_idx = usn_list.index(session.usn)
                                if curr_idx + 1 < len(usn_list):
                                    target.current_usn_index = usn_list[curr_idx + 1]
                                else:
                                    target.current_usn_index = session.usn
                                    target.status = "COMPLETED"
                                    target.completed_at = datetime.utcnow()
                            except ValueError:
                                target.current_usn_index = session.usn
                            db.commit()
                    finally:
                        db.close()

                # Case A: Self-Scrape (student is new, register their account)
                if session.is_self_scrape:
                    db = SessionLocal()
                    try:
                        student = db.query(Student).filter(Student.usn == session.student_usn).first()
                        if student:
                            student.password_hash = hash_password(password)
                            student.is_claimed = True
                            student.login_count = 1
                            student.last_login_at = datetime.utcnow()
                            log_entry = LoginLog(
                                usn=student.usn,
                                name=student.name,
                                branch=student.branch,
                                login_at=datetime.utcnow(),
                                ip_address=client_ip,
                            )
                            db.add(log_entry)
                            db.commit()
                            token = create_session(student.usn, student.password_hash)
                            auth_resp = {
                                "ok": True,
                                "status": "registered",
                                "token": token,
                                "usn": student.usn,
                                "name": student.name,
                                "branch": student.branch,
                                "login_count": 1,
                            }
                        else:
                            auth_resp = None
                    finally:
                        db.close()

                # Case B: Crowdsourced Login Gate (student already exists, log them in!)
                else:
                    auth_resp = self._authenticate_student_directly(session.student_usn, client_ip)

                # Clean up Playwright session
                target_scraped_usn = session.usn
                portal_scraped_url = session.target_url
                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()

                return {
                    "ok": True,
                    "bypassed": False,
                    "target_usn": target_scraped_usn,
                    "portal_url": portal_scraped_url,
                    "auth_response": auth_resp,
                    "message": "Security verification successful! Access granted.",
                }

            else:
                # Could not parse table or marks section was empty
                session.fail_count += 1
                if session.fail_count >= 3:
                    with self._lock:
                        self._sessions.pop(session_id, None)
                    await session.close()
                    return {
                        "ok": False,
                        "bypassed": False,
                        "reason": "max_attempts_exceeded",
                        "fail_count": session.fail_count,
                        "message": "Maximum of 3 attempts reached. Please refresh captcha or return to login and try again.",
                    }

                # Try to capture fresh captcha from HTTP session or Playwright page
                new_b64 = None
                try:
                    if session.http_session is not None:
                        new_b64 = await asyncio.to_thread(session.http_session.refresh_captcha)
                    else:
                        c_el = await active_page.query_selector('img[src*="captcha" i], img[src*="code" i], #captchaimg, form img')
                        if not c_el and active_page != page:
                            c_el = await page.query_selector('img[src*="captcha" i], img[src*="code" i], #captchaimg, form img')
                        if c_el:
                            new_bytes = await c_el.screenshot()
                            new_b64 = base64.b64encode(new_bytes).decode("utf-8")
                except Exception:
                    pass

                if new_b64:
                    return {
                        "ok": False,
                        "reason": "invalid_captcha",
                        "fail_count": session.fail_count,
                        "session_id": session_id,
                        "new_captcha_base64": new_b64,
                        "message": "VTU took too long to respond or the captcha was incorrect. Please solve this fresh captcha to continue.",
                    }

                # If no captcha element could be located, close session cleanly
                with self._lock:
                    self._sessions.pop(session_id, None)
                await session.close()

                return {
                    "ok": False,
                    "bypassed": False,
                    "reason": "parsing_failed",
                    "fail_count": session.fail_count,
                    "message": "VTU examination servers did not return a marks table. Please return to login and try again.",
                }

        except VtuHttpBlockedError as blocked_err:
            with self._lock:
                self._sessions.pop(session_id, None)
            await session.close()
            self._record_fallback_alert(
                usn=session.usn,
                mode="login",
                portal_url=session.target_url,
                error_message=str(blocked_err),
                http_status=blocked_err.http_status,
            )
            return {
                "ok": False,
                "reason": "http_blocked",
                "http_blocked": True,
                "message": "VTU portal blocked fast fetch. Admin has been notified — please try again shortly.",
            }
        except Exception as e:
            traceback.print_exc()
            with self._lock:
                self._sessions.pop(session_id, None)
            await session.close()
            if self._use_stateless_db():
                self._record_fallback_alert(
                    usn=session.usn,
                    mode="login",
                    portal_url=session.target_url,
                    error_message=str(e),
                )
            return {
                "ok": False,
                "reason": "error",
                "message": f"Error during VTU extraction: {str(e)}",
            }

    def _authenticate_student_directly(self, usn: str, client_ip: str) -> dict:
        """Helper to create session token and record login for an authenticated student."""
        db = SessionLocal()
        try:
            student = db.query(Student).filter(Student.usn == usn.strip().upper()).first()
            if not student:
                return {"ok": False, "message": "Student record not found."}

            student.login_count = (student.login_count or 0) + 1
            student.last_login_at = datetime.utcnow()
            log_entry = LoginLog(
                usn=student.usn,
                name=student.name,
                branch=student.branch,
                login_at=datetime.utcnow(),
                ip_address=client_ip,
            )
            db.add(log_entry)
            db.commit()

            token = create_session(student.usn, student.password_hash)
            return {
                "ok": True,
                "status": "authenticated",
                "token": token,
                "usn": student.usn,
                "name": student.name,
                "branch": student.branch,
                "login_count": student.login_count,
            }
        finally:
            db.close()

    def has_active_sessions(self) -> bool:
        """Quick check under lock whether there are in-flight sessions or pending recycling."""
        with self._lock:
            return len(self._sessions) > 0 or self._sessions_served >= 100

    async def cleanup_expired_sessions(self):
        """Periodically invoked from background lifespan task to purge abandoned browser contexts."""
        if self.has_active_sessions() and self._worker_loop and self._worker_loop.is_running:
            await self._worker_loop.run(self._cleanup_expired())

    async def cancel_session(self, session_id: str) -> dict:
        """Explicitly cancels an active verification session and releases slot / DB row immediately."""
        return await self._dispatch(
            self._cancel_session_internal(session_id)
        )

    async def _cancel_session_internal(self, session_id: str) -> dict:
        with self._lock:
            session = self._sessions.pop(session_id, None)
            if session:
                self._reserved_usns.discard(session.usn)

        if session:
            await session.close()
            self._sessions_served += 1
        else:
            self._delete_persisted_http_session(session_id)

        return {"ok": True, "message": "Verification session cancelled."}

    async def shutdown(self):
        """Cleanly close all browser contexts, persistent Chromium process, and Playwright worker."""
        if self._use_stateless_db():
            return
        await self._worker_loop.run(self._shutdown_internal())

    async def _shutdown_internal(self):
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
            self._reserved_usns.clear()

        for session in sessions:
            try:
                await session.close()
            except Exception:
                pass

        if self._browser:
            try:
                await self._browser.close()
            except Exception:
                pass
            self._browser = None

        if self._playwright:
            try:
                await self._playwright.stop()
            except Exception:
                pass
            self._playwright = None


ondemand_scraper = OnDemandScraperManager()
