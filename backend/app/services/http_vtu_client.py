"""Lightweight plain-HTTP VTU portal client (zero Chromium RAM overhead).

Uses Python stdlib urllib + per-user CookieJar + BeautifulSoup to fetch VTU's
index.php form, hidden Token, captcha image, and POST to resultpage.php.
Reuses the exact same downstream parse_vtu_html() and DB save pipeline.
"""

import base64
import http.cookiejar
import re
import ssl
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Dict, Optional, Tuple

from bs4 import BeautifulSoup

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

_ALERT_RE = re.compile(r"alert\s*\(\s*(['\"])(.*?)\1\s*\)", re.IGNORECASE | re.DOTALL)


def extract_js_alert(html: str) -> str:
    """Extract inline JS alert('...') message returned by VTU PHP pages."""
    if not html:
        return ""
    m = _ALERT_RE.search(html)
    if not m:
        return ""
    return m.group(2).replace("\\n", " ").replace("\\'", "'").strip()


def parse_vtu_form(html: str, page_url: str) -> Dict[str, object]:
    """Parse VTU result form action, hidden fields, input names, and captcha URL."""
    soup = BeautifulSoup(html or "", "html.parser")
    form = soup.find("form")

    action_raw = form.get("action") if form else None
    submit_url = urllib.parse.urljoin(page_url, action_raw) if action_raw else urllib.parse.urljoin(page_url, "resultpage.php")

    hidden_fields: Dict[str, str] = {}
    usn_field = "lns"
    captcha_field = "captchacode"

    search_root = form or soup
    for inp in search_root.find_all("input"):
        name = (inp.get("name") or "").strip()
        if not name:
            continue
        inp_type = (inp.get("type") or "text").strip().lower()
        val = inp.get("value") or ""
        if inp_type == "hidden":
            hidden_fields[name] = val
        elif name.lower() in ("lns", "usn"):
            usn_field = name
        elif "captcha" in name.lower() or "code" in name.lower():
            captcha_field = name

    captcha_img = (
        search_root.find("img", src=re.compile(r"captcha|code", re.IGNORECASE))
        or soup.find("img", src=re.compile(r"captcha|code", re.IGNORECASE))
        or soup.find("img", id=re.compile(r"captcha", re.IGNORECASE))
        or (form.find("img") if form else None)
    )
    captcha_url: Optional[str] = None
    if captcha_img and captcha_img.get("src"):
        captcha_url = urllib.parse.urljoin(page_url, str(captcha_img.get("src")).strip())

    return {
        "submit_url": submit_url,
        "hidden_fields": hidden_fields,
        "usn_field": usn_field,
        "captcha_field": captcha_field,
        "captcha_url": captcha_url,
    }


class HttpVtuSession:
    """Isolated per-user HTTP session holding VTU's VISRE cookie and form tokens."""

    def __init__(self, index_url: str, timeout: float = 15.0):
        self.index_url = index_url
        self.timeout = timeout
        self.cookie_jar = http.cookiejar.CookieJar()
        ctx = ssl.create_default_context()
        # Match Playwright's ignore_https_errors=True for VTU's occasionally flaky cert chain
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        self._opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cookie_jar),
            urllib.request.HTTPSHandler(context=ctx),
        )
        self.submit_url: str = urllib.parse.urljoin(index_url, "resultpage.php")
        self.hidden_fields: Dict[str, str] = {}
        self.usn_field: str = "lns"
        self.captcha_field: str = "captchacode"
        self.captcha_url: Optional[str] = None

    def _get(self, url: str, referer: Optional[str] = None) -> bytes:
        headers = {"User-Agent": _UA}
        if referer:
            headers["Referer"] = referer
        req = urllib.request.Request(url, headers=headers, method="GET")
        with self._opener.open(req, timeout=self.timeout) as resp:
            return resp.read()

    def fetch_captcha(self) -> str:
        """GET index.php, parse form + captcha URL, download PNG bytes, return base64."""
        html_bytes = self._get(self.index_url)
        html = html_bytes.decode("utf-8", errors="ignore")
        parsed = parse_vtu_form(html, self.index_url)

        captcha_url = parsed["captcha_url"]
        if not captcha_url:
            raise RuntimeError("Captcha image URL not found on VTU index page.")

        self.submit_url = str(parsed["submit_url"])
        self.hidden_fields = dict(parsed["hidden_fields"])  # type: ignore[arg-type]
        self.usn_field = str(parsed["usn_field"])
        self.captcha_field = str(parsed["captcha_field"])
        self.captcha_url = str(captcha_url)

        img_bytes = self._get(self.captcha_url, referer=self.index_url)
        if not img_bytes or len(img_bytes) < 200:
            raise RuntimeError("Received empty or invalid captcha image from VTU.")
        return base64.b64encode(img_bytes).decode("utf-8")

    def refresh_captcha(self) -> str:
        """Re-fetch captcha image using the same VISRE cookie jar."""
        if not self.captcha_url:
            return self.fetch_captcha()
        img_bytes = self._get(self.captcha_url, referer=self.index_url)
        if not img_bytes or len(img_bytes) < 200:
            return self.fetch_captcha()
        return base64.b64encode(img_bytes).decode("utf-8")

    def submit(self, usn: str, captcha_code: str) -> Tuple[str, str]:
        """POST form payload to resultpage.php and return (html_content, alert_text)."""
        payload: Dict[str, str] = dict(self.hidden_fields)
        # VTU's form onsubmit sets: js_token = btoa('student_access_' + new Date().getFullYear())
        if "js_token" in payload and not payload["js_token"]:
            token_raw = f"student_access_{datetime.now().year}".encode("utf-8")
            payload["js_token"] = base64.b64encode(token_raw).decode("ascii")
        payload[self.usn_field] = usn.strip().upper()
        payload[self.captcha_field] = captcha_code.strip()

        data = urllib.parse.urlencode(payload).encode("utf-8")
        headers = {
            "User-Agent": _UA,
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": self.index_url,
            "Origin": urllib.parse.urljoin(self.index_url, "/").rstrip("/"),
        }
        req = urllib.request.Request(self.submit_url, data=data, headers=headers, method="POST")
        with self._opener.open(req, timeout=self.timeout) as resp:
            raw = resp.read()
        html = raw.decode("utf-8", errors="ignore")
        return html, extract_js_alert(html)
