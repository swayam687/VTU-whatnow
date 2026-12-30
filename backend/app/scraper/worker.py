import asyncio
import base64
from datetime import datetime
import os
import random
import re
import sys
import threading
import traceback
from pathlib import Path
from typing import List, Optional

# Ensure persistent Playwright cache on Linux / Render hosts
if "PLAYWRIGHT_BROWSERS_PATH" not in os.environ and sys.platform != "win32":
    # If on Render, prefer package-level persistence (PLAYWRIGHT_BROWSERS_PATH=0) so Chromium survives sleep/wakeups
    if Path("/opt/render/project/src").exists():
        render_cache = Path("/opt/render/project/src/.cache/ms-playwright")
        render_cache.mkdir(parents=True, exist_ok=True)
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(render_cache)
    else:
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = "0"

try:
    from playwright.async_api import BrowserContext, Page, async_playwright
    PLAYWRIGHT_AVAILABLE = True
except ImportError:
    BrowserContext = object  # type: ignore[assignment,misc]
    Page = object  # type: ignore[assignment,misc]
    async_playwright = None  # type: ignore[assignment]
    PLAYWRIGHT_AVAILABLE = False

from ..config import settings
from ..database import SessionLocal
from ..models import Student, Subject, Mark, RescrapeRequest
from .parser import parse_vtu_html
from ..services.job_manager import job_manager
from ..services.subject_catalog import get_catalog_subject_name
from ..services.vtu_credits import calculate_student_credits_and_gpa

BRANCH_MAP = {
    "CS": "CSE",
    "CD": "DS",
    "DS": "DS",
    "CY": "CY",
    "IS": "ISE",
    "CI": "AIML",
    "AI": "AIML",
    "AD": "AIML",
    "AM": "AIML",
    "CB": "CSBS",
    "CG": "CSE",
    "RI": "ROBOTICS",
    "BT": "BIO",
    "IE": "ECE",
    "EC": "ECE",
    "EE": "EEE",
    "ME": "MECH",
    "CV": "CIVIL",
}

def extract_branch(usn: str) -> str:
    """Extracts branch name from standard USN, e.g., 1RM25CS001 -> CSE, 1RM25CD052 -> DS"""
    clean_usn = usn.strip().upper()
    if len(clean_usn) >= 7:
        code = clean_usn[5:7]
        return BRANCH_MAP.get(code, code)
    return "OTHER"

def extract_batch(usn: str) -> Optional[int]:
    """Extracts batch year from USN, e.g., 1RM25CS001 -> 2025"""
    clean_usn = usn.strip().upper()
    if len(clean_usn) >= 5 and clean_usn[3:5].isdigit():
        return 2000 + int(clean_usn[3:5])
    return None

def generate_usn_range(start_usn: str, end_usn: Optional[str] = None) -> List[str]:
    """
    Generates list of USNs between start and end (inclusive).
    Supports single USN when start == end or end is omitted.
    """
    start = start_usn.strip().upper()
    if not end_usn or not end_usn.strip() or start == end_usn.strip().upper():
        return [start]

    end = end_usn.strip().upper()

    match_start = re.match(r"^([A-Z0-9]+?)(\d+)$", start)
    match_end = re.match(r"^([A-Z0-9]+?)(\d+)$", end)

    if not match_start or not match_end:
        return [start] if start == end else [start, end]

    prefix_start, num_start_str = match_start.groups()
    prefix_end, num_end_str = match_end.groups()

    if prefix_start != prefix_end:
        return [start, end]

    num_start = int(num_start_str)
    num_end = int(num_end_str)
    pad_len = max(len(num_start_str), len(num_end_str), 3)

    if num_start > num_end:
        num_start, num_end = num_end, num_start

    return [f"{prefix_start}{str(n).zfill(pad_len)}" for n in range(num_start, num_end + 1)]


class ScraperWorker:
    def __init__(self):
        self._thread: Optional[threading.Thread] = None

    def is_active(self) -> bool:
        return bool(job_manager.is_running and self._thread and self._thread.is_alive())

    def start(self, start_usn: str, end_usn: Optional[str], semester: str, custom_url: Optional[str] = None) -> bool:
        if self.is_active():
            return False

        usn_list = generate_usn_range(start_usn, end_usn)
        if not usn_list:
            return False

        job_manager.reset(start_usn, end_usn or start_usn, len(usn_list))

        self._thread = threading.Thread(
            target=self._thread_runner,
            args=(usn_list, semester, custom_url),
            daemon=True
        )
        self._thread.start()
        return True

    def stop(self):
        job_manager.stop()

    def _thread_runner(self, usn_list: List[str], semester: str, custom_url: Optional[str] = None):
        """Dedicated background thread running its own ProactorEventLoop on Windows."""
        if sys.platform == "win32":
            loop = asyncio.ProactorEventLoop()
        else:
            loop = asyncio.new_event_loop()
        
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(self._async_run_loop(usn_list, semester, custom_url))
        except Exception as e:
            err_msg = str(e).strip() or type(e).__name__
            job_manager.log(f"❌ Fatal scraper error: {err_msg} ({type(e).__name__})")
            traceback.print_exc()
            job_manager.finish(f"Scraper error: {err_msg}")
        finally:
            try:
                loop.close()
            except Exception:
                pass

    async def _async_run_loop(self, usn_list: List[str], semester: str, custom_url: Optional[str] = None):
        try:
            # Determine target URL
            if custom_url and custom_url.strip():
                target_url = custom_url.strip()
            elif semester == "2":
                target_url = settings.VTU_URL_SEM2
            else:
                target_url = settings.VTU_URL_SEM1

            # Normalization: VTU results entry form is always index.php
            if "resultpage.php" in target_url:
                target_url = target_url.replace("resultpage.php", "index.php")
            elif not target_url.endswith(".php"):
                target_url = target_url.rstrip("/") + "/index.php"

            job_manager.log(f"Connecting to VTU results portal: {target_url}")

            async with async_playwright() as p:
                try:
                    browser = await p.chromium.launch(
                        headless=True,
                        args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-blink-features=AutomationControlled"]
                    )
                except Exception as launch_err:
                    err_msg = str(launch_err)
                    if "Executable doesn't exist" in err_msg or "playwright install" in err_msg:
                        try:
                            job_manager.log("📥 Chromium not found. Automatically downloading Playwright Chromium...")
                            import subprocess
                            subprocess.run([sys.executable, "-m", "playwright", "install", "chromium"], check=True)
                            job_manager.log("✅ Chromium downloaded successfully. Launching browser...")
                            browser = await p.chromium.launch(
                                headless=True,
                                args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-blink-features=AutomationControlled"]
                            )
                        except Exception as auto_install_err:
                            err_msg = str(auto_install_err).strip() or type(auto_install_err).__name__
                            job_manager.log(f"❌ Chromium launch error: {err_msg}. Add 'playwright install chromium' to Render Build Command.")
                            job_manager.finish(f"Scraper halted: {err_msg}")
                            return
                    else:
                        err_msg = str(launch_err).strip() or type(launch_err).__name__
                        job_manager.log(f"❌ Chromium launch error: {err_msg}. Run 'playwright install chromium' in terminal.")
                        job_manager.finish(f"Scraper halted: {err_msg}")
                        return

                context: BrowserContext = await browser.new_context(
                    user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
                )
                page: Page = await context.new_page()

                # Handle VTU JavaScript alerts asynchronously
                last_alert_msg = {"text": ""}
                async def handle_dialog(dialog):
                    last_alert_msg["text"] = dialog.message
                    job_manager.log(f"🔔 VTU Alert: {dialog.message}")
                    try:
                        await dialog.accept()
                    except Exception:
                        pass
                page.on("dialog", lambda dialog: asyncio.create_task(handle_dialog(dialog)))

                for idx, usn in enumerate(usn_list):
                    if job_manager.is_paused:
                        await asyncio.to_thread(job_manager.pause_event.wait)
                    if not job_manager.is_running:
                        job_manager.log("Scraping task stopped by user.")
                        break

                    job_manager.current_usn = usn
                    job_manager.processed_count = idx + 1
                    job_manager.log(f"[{idx+1}/{len(usn_list)}] Loading portal for USN: {usn}...")

                    retries = 3
                    success = False

                    while retries > 0 and job_manager.is_running and not success:
                        active_page = page
                        try:
                            last_alert_msg["text"] = ""
                            await page.goto(target_url, wait_until="domcontentloaded", timeout=35000)

                            # Find USN input field (support standard VTU names and IDs)
                            usn_input = await page.wait_for_selector(
                                'input[name="lns"], input[name="usn"], input[name="USN"], #usn, #lns, input[placeholder*="USN" i], input[type="text"]',
                                timeout=12000
                            )
                            if not usn_input:
                                job_manager.log("❌ Could not find USN input box on portal page.")
                                break

                            # Type USN with natural keystroke delay
                            await usn_input.fill("")
                            await usn_input.type(usn, delay=40)

                            # Locate Captcha image
                            captcha_el = await page.wait_for_selector(
                                'img[src*="captcha" i], img[src*="code" i], img[id*="captcha" i], #captchaimg, form img',
                                timeout=10000
                            )
                            if not captcha_el:
                                job_manager.log("❌ No captcha image found on portal page.")
                                break

                            # Screenshot captcha image
                            captcha_bytes = await captcha_el.screenshot()
                            captcha_b64 = base64.b64encode(captcha_bytes).decode("utf-8")

                            # Request Admin to solve captcha
                            job_manager.request_captcha(captcha_b64, usn)

                            # Wait for admin captcha submission in a non-blocking way
                            await asyncio.to_thread(job_manager.captcha_event.wait)

                            if not job_manager.is_running:
                                break

                            entered_captcha = job_manager.captcha_input or ""
                            if not entered_captcha:
                                job_manager.log("⚠️ Empty captcha entered. Skipping.")
                                break

                            # Fill captcha field
                            captcha_input = await page.query_selector(
                                'input[name="captchacode"], input[name="captcha"], input[name*="code" i], input[id="captchacode"], input[id="captcha"], input[placeholder*="captcha" i]'
                            )
                            if captcha_input:
                                await captcha_input.fill("")
                                await captcha_input.type(entered_captcha, delay=40)

                            # Locate submit button
                            submit_btn = await page.query_selector(
                                'input[type="submit"], button[type="submit"], #submit, input[value*="SUBMIT" i], button:has-text("Submit"), input[id="submit"]'
                            )

                            # Click submit and properly wait for navigation or new tab
                            if submit_btn:
                                await submit_btn.click()
                            else:
                                await page.keyboard.press("Enter")

                            # Wait for page navigation / response
                            try:
                                await page.wait_for_load_state("load", timeout=15000)
                            except Exception:
                                pass

                            # Wait up to 4s for VTU popup tab to appear (results open in popup tab)
                            for _ in range(8):
                                if len(context.pages) > 1:
                                    active_page = context.pages[-1]
                                    job_manager.log(f"Switched to result popup tab: {active_page.url}")
                                    break
                                await asyncio.sleep(0.5)

                            # Wait up to 8s for the result table or marks section to render
                            try:
                                await active_page.wait_for_selector(
                                    "table, .divTable, .divTableRow, b:has-text('Semester'), text='University Seat Number'",
                                    timeout=8000
                                )
                            except Exception:
                                pass

                            # Check if JavaScript alert popped up
                            alert_lower = last_alert_msg["text"].lower()
                            if "captcha" in alert_lower:
                                job_manager.record_attempt(usn, "retry", "Invalid captcha (alert)")
                                job_manager.log(f"⚠️ Invalid Captcha for {usn}. Refreshing captcha...")
                                retries -= 1
                                continue
                            elif "not available" in alert_lower or "not found" in alert_lower or "check the usn" in alert_lower:
                                job_manager.record_attempt(usn, "not_found", last_alert_msg["text"])
                                job_manager.log(f"ℹ️ VTU Alert: {last_alert_msg['text']}")
                                success = True
                                break

                            # Get content and parse
                            content = await active_page.content()
                            page_title = await active_page.title()
                            job_manager.log(f"Result URL: {active_page.url} (title: '{page_title}')")

                            # Check for in-page error messages
                            text_lower = content.lower()
                            if "invalid captcha" in text_lower or "captcha code is not matching" in text_lower:
                                job_manager.record_attempt(usn, "retry", "Captcha mismatch")
                                job_manager.log(f"⚠️ Captcha did not match for {usn}. Retrying...")
                                retries -= 1
                                continue

                            parsed = parse_vtu_html(content)

                            if parsed["marks"]:
                                if not parsed["student"].get("usn"):
                                    parsed["student"]["usn"] = usn

                                self._save_result(parsed, semester)
                                job_manager.record_attempt(
                                    usn,
                                    "saved",
                                    f"{parsed['total_marks']}/{parsed['max_marks']} • {len(parsed['marks'])} subj",
                                )
                                job_manager.log(
                                    f"✅ Saved {usn} ({parsed['student'].get('name', 'Student')}): "
                                    f"{parsed['total_marks']}/{parsed['max_marks']} marks, "
                                    f"{parsed['total_backlogs']} backlogs, {len(parsed['marks'])} subjects."
                                )
                                success = True
                            else:
                                # Save HTML snapshot for debugging
                                try:
                                    with open("debug_vtu_response.html", "w", encoding="utf-8") as f:
                                        f.write(content)
                                    job_manager.log(f"ℹ️ Could not extract marks table (saved debug snapshot to debug_vtu_response.html). URL: {active_page.url}")
                                except Exception:
                                    pass

                                if "not yet available" in text_lower or "check the usn" in text_lower or "not available" in text_lower:
                                    job_manager.record_attempt(usn, "not_found", "Not published / absent")
                                    job_manager.log(f"ℹ️ Results not published or student absent for {usn}.")
                                    success = True
                                else:
                                    job_manager.record_attempt(usn, "retry", "No marks table returned")
                                    job_manager.log(f"ℹ️ No marks parsed for {usn}. If portal was slow, retrying...")
                                    retries -= 1

                        except Exception as err:
                            err_str = str(err).strip() or type(err).__name__
                            job_manager.record_attempt(usn, "error", err_str)
                            job_manager.log(f"⚠️ Error on {usn} (attempt {4-retries}): {err_str}")
                            traceback.print_exc()
                            retries -= 1
                            await asyncio.sleep(2)
                        finally:
                            # Close popup tab to prevent leaking tabs across USN loop
                            if active_page != page:
                                try:
                                    await active_page.close()
                                except Exception:
                                    pass

                    # Politeness delay before next USN
                    if job_manager.is_running and idx + 1 < len(usn_list):
                        delay = random.uniform(settings.DELAY_MIN, settings.DELAY_MAX)
                        job_manager.log(f"Waiting {delay:.1f}s before checking next USN...")
                        await asyncio.sleep(delay)

                await browser.close()
                job_manager.finish("Scraping job completed.")

        except Exception as fatal_e:
            err_msg = str(fatal_e).strip() or type(fatal_e).__name__
            job_manager.log(f"❌ Fatal scraper error: {err_msg} ({type(fatal_e).__name__})")
            traceback.print_exc()
            job_manager.finish(f"Scraper error: {err_msg}")

    def _save_result(self, parsed: dict, semester: str):
        """
        Persists extracted student and mark records in database using intelligent upsert.
        Safely merges multi-semester makeup (e.g. SME26cbcs) and revaluation exams without
        wiping out previously cleared semester subjects.
        """
        db = SessionLocal()
        try:
            usn = parsed["student"]["usn"].strip().upper()
            scraped_name = parsed["student"].get("name", "").strip()
            branch = extract_branch(usn)
            batch = extract_batch(usn)

            student = db.query(Student).filter(Student.usn == usn).first()
            if not student:
                student = Student(usn=usn)
                student.name = scraped_name or usn
                student.is_hidden = False
                db.add(student)
            elif scraped_name and scraped_name != usn:
                # Update existing student's name if new semester portal has corrected/official spelling
                student.name = scraped_name
            elif not student.name:
                student.name = scraped_name or usn
            student.branch = branch
            student.batch = batch
            if student.is_hidden is None:
                student.is_hidden = False

            for m in parsed["marks"]:
                code = m["subject_code"].strip().upper()
                resolved_name = get_catalog_subject_name(code, m.get("subject_name"))
                subj = db.query(Subject).filter(Subject.code == code).first()
                if not subj:
                    subj = Subject(code=code, name=resolved_name)
                    db.add(subj)
                elif resolved_name and (not subj.name or subj.name.strip().upper() == code):
                    subj.name = resolved_name

                mark_sem = str(m.get("semester") or semester or "1").strip()

                # Intelligent upsert per (usn, subject_code)
                existing = db.query(Mark).filter(Mark.usn == usn, Mark.subject_code == code).first()
                if existing:
                    # If this attempt is passed (P), always upgrade/update to passed
                    if m["status"] == "P":
                        existing.semester = mark_sem
                        existing.internal_marks = m["internal_marks"]
                        existing.external_marks = m["external_marks"]
                        existing.total = m["total"]
                        existing.max_marks = m["max_marks"]
                        existing.status = "P"
                    elif existing.status != "P":
                        # Neither is P: retain the better score attempt
                        if m["total"] >= (existing.total or 0):
                            existing.semester = mark_sem
                            existing.internal_marks = m["internal_marks"]
                            existing.external_marks = m["external_marks"]
                            existing.total = m["total"]
                            existing.max_marks = m["max_marks"]
                            existing.status = m["status"]

                    # Clean up any duplicate records for the same (usn, subject_code)
                    dups = db.query(Mark).filter(Mark.usn == usn, Mark.subject_code == code, Mark.id != existing.id).all()
                    for d in dups:
                        db.delete(d)
                else:
                    new_mark = Mark(
                        usn=usn,
                        subject_code=code,
                        semester=mark_sem,
                        internal_marks=m["internal_marks"],
                        external_marks=m["external_marks"],
                        total=m["total"],
                        max_marks=m["max_marks"],
                        status=m["status"],
                    )
                    db.add(new_mark)

            db.flush()

            # Recalculate cumulative multi-semester totals for this student across all semesters.
            # Handles VTU re-exam & revaluation: If the same subject_code was attempted in multiple
            # semesters (e.g. backlog cleared in supplementary), deduplicate so the paper is only
            # counted ONCE towards degree total and max marks (preferring the passing/higher attempt).
            all_marks = db.query(Mark).filter(Mark.usn == usn).all()
            if all_marks:
                effective_subjects = {}
                for m in all_marks:
                    code = (m.subject_code or "").strip().upper()
                    if not code:
                        continue
                    st = (m.status or "").strip().upper()
                    if code not in effective_subjects:
                        effective_subjects[code] = m
                    else:
                        existing = effective_subjects[code]
                        ext_st = (existing.status or "").strip().upper()
                        if st in ("P", "PASS") and ext_st not in ("P", "PASS"):
                            effective_subjects[code] = m
                        elif st in ("P", "PASS") and ext_st in ("P", "PASS") and (m.total or 0) > (existing.total or 0):
                            effective_subjects[code] = m
                        elif st not in ("P", "PASS") and ext_st not in ("P", "PASS") and (m.total or 0) > (existing.total or 0):
                            effective_subjects[code] = m

                final_marks = list(effective_subjects.values())
                student.total_marks = sum(m.total or 0 for m in final_marks)
                student.max_marks = sum(m.max_marks or 0 for m in final_marks)
                student.total_backlogs = sum(1 for m in final_marks if (m.status or "").strip().upper() in ("F", "A", "AB", "W", "NE", "FAIL", "ABSENT"))
                student.percentage = round((student.total_marks / student.max_marks * 100), 2) if student.max_marks > 0 else 0.0
                gpa_info = calculate_student_credits_and_gpa(final_marks)
                student.cgpa = gpa_info.get("cgpa", 0.0)
            else:
                student.total_marks = parsed["total_marks"]
                student.max_marks = parsed["max_marks"]
                student.percentage = parsed["percentage"]
                student.total_backlogs = parsed["total_backlogs"]

            # Automatically mark pending student re-scrape requests as resolved for this semester
            pending_requests = db.query(RescrapeRequest).filter(
                RescrapeRequest.usn == usn,
                RescrapeRequest.status.in_(["pending", "in_progress"])
            ).all()
            for pr in pending_requests:
                if pr.request_type != "DATA_DELETION" and (pr.target_semester == semester or pr.target_semester in ("all", "both")):
                    pr.status = "resolved"
                    pr.resolved_at = datetime.utcnow()
                    pr.admin_notes = f"Automatically resolved via scraper run on semester {semester}."

            db.commit()
            return True
        except Exception as e:
            db.rollback()
            job_manager.log(f"Database error saving {usn}: {str(e)}")
            import traceback
            traceback.print_exc()
            return False
        finally:
            db.close()

scraper_worker = ScraperWorker()
