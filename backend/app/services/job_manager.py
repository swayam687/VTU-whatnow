from datetime import datetime
import threading
from typing import List, Optional

class JobManager:
    def __init__(self):
        self.is_running: bool = False
        self.is_paused: bool = False
        self.status: str = "idle"  # idle, running, paused, waiting_captcha, finished, stopped, error
        self.status_message: str = "Ready to scrape"
        self.current_usn: Optional[str] = None
        self.start_usn: Optional[str] = None
        self.end_usn: Optional[str] = None
        self.processed_count: int = 0
        self.total_count: int = 0
        
        # Interactive Captcha HITL & pause/resume (Events are safe across threads)
        self.captcha_base64: Optional[str] = None
        self.captcha_input: Optional[str] = None
        self.captcha_event: threading.Event = threading.Event()
        self.pause_event: threading.Event = threading.Event()
        self.pause_event.set()  # set = running (unpaused)
        
        # In-memory activity log (keep last 50 entries) & structured attempts (last 20)
        self.logs: List[str] = []
        self.attempts: List[dict] = []

    def record_attempt(self, usn: str, status: str, detail: str = ""):
        self.attempts.append({
            "usn": (usn or "").strip().upper(),
            "status": status,  # saved | retry | not_found | error
            "detail": (detail or "").strip()[:120],
            "timestamp": datetime.now().strftime("%H:%M:%S"),
        })
        if len(self.attempts) > 20:
            self.attempts.pop(0)

    def log(self, message: str):
        timestamp = datetime.now().strftime("%H:%M:%S")
        print(f"[{timestamp}][SCRAPER] {message}", flush=True)
        self.status_message = message
        self.logs.append(message)
        if len(self.logs) > 50:
            self.logs.pop(0)

    def reset(self, start_usn: str, end_usn: str, total_count: int):
        self.is_running = True
        self.is_paused = False
        self.status = "running"
        self.start_usn = start_usn
        self.end_usn = end_usn
        self.current_usn = start_usn
        self.total_count = total_count
        self.processed_count = 0
        self.captcha_base64 = None
        self.captcha_input = None
        self.captcha_event.clear()
        self.pause_event.set()
        self.logs.clear()
        self.attempts.clear()
        self.log(f"Initialized scraping queue: {start_usn} to {end_usn} ({total_count} USNs)")

    def pause(self):
        if not self.is_running or self.is_paused:
            return
        self.is_paused = True
        self.pause_event.clear()
        if self.status == "running":
            self.status = "paused"
        self.log("⏸️ Scraper paused by admin.")

    def resume(self):
        if not self.is_running or not self.is_paused:
            return
        self.is_paused = False
        self.status = "waiting_captcha" if self.captcha_base64 else "running"
        self.pause_event.set()
        self.log("▶️ Scraper resumed by admin.")

    def request_captcha(self, base64_img: str, usn: str):
        self.status = "waiting_captcha"
        self.captcha_base64 = base64_img
        self.captcha_input = None
        self.captcha_event.clear()
        self.log(f"⚠️ Captcha required for USN: {usn}. Waiting for admin input...")

    def provide_captcha(self, text: str):
        self.captcha_input = text.strip()
        self.captcha_base64 = None
        self.status = "paused" if self.is_paused else "running"
        self.log(f"Received captcha input: {self.captcha_input}. Resuming...")
        self.captcha_event.set()

    def finish(self, reason: str = "Scraping completed successfully."):
        self.is_running = False
        self.is_paused = False
        self.status = "finished"
        self.captcha_base64 = None
        self.captcha_event.set()
        self.pause_event.set()
        self.log(reason)

    def stop(self):
        self.is_running = False
        self.is_paused = False
        self.status = "stopped"
        self.captcha_base64 = None
        # Always wake BOTH events so a paused or waiting worker never deadlocks
        self.captcha_event.set()
        self.pause_event.set()
        self.log("Scraper was stopped by admin.")

job_manager = JobManager()
