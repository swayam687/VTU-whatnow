"""Lightweight plain-HTTP VTU portal client (zero Chromium RAM overhead).

Uses Python stdlib urllib + per-user CookieJar + BeautifulSoup to fetch VTU's
index.php form, hidden Token, captcha image, and POST to resultpage.php.
Reuses the exact same downstream parse_vtu_html() and DB save pipeline.
"""

import base64
import http.cookiejar
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from bs4 import BeautifulSoup

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

_ALERT_RE = re.compile(r"alert\s*\(\s*(['\"])(.*?)\1\s*\)", re.IGNORECASE | re.DOTALL)


_BOT_BLOCK_MARKERS = (
    "cf-browser-verification",
    "cf_chl_",
    "just a moment...",
    "attention required! | cloudflare",
    "checking your browser",
    "enable javascript and cookies to continue",
)


class VtuHttpBlockedError(RuntimeError):
    """Raised when VTU returns an anti-bot challenge, HTTP 403/503, or unexpected page structure."""

    def __init__(self, message: str, http_status: Optional[int] = None):
        super().__init__(message)
        self.http_status = http_status


def _check_for_bot_block(html: str, status_code: Optional[int] = None) -> None:
    if status_code in (403, 429, 503):
        raise VtuHttpBlockedError(f"VTU portal returned HTTP {status_code}.", http_status=status_code)
    low = (html or "").lower()
    for marker in _BOT_BLOCK_MARKERS:
        if marker in low:
            raise VtuHttpBlockedError(
                f"Anti-bot / JS challenge detected on VTU portal ({marker}).",
                http_status=status_code,
            )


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

    def to_state_dict(self) -> Dict[str, Any]:
        """Serialize cookie jar + form metadata for stateless 60s persistence (Vercel -> Supabase)."""
        cookies: List[Dict[str, Any]] = []
        for c in self.cookie_jar:
            cookies.append({
                "version": c.version,
                "name": c.name,
                "value": c.value,
                "port": c.port,
                "domain": c.domain,
                "path": c.path,
                "secure": c.secure,
                "expires": c.expires,
                "discard": c.discard,
                "comment": c.comment,
                "comment_url": c.comment_url,
                "rfc2109": c.rfc2109,
            })
        return {
            "index_url": self.index_url,
            "submit_url": self.submit_url,
            "hidden_fields": dict(self.hidden_fields),
            "usn_field": self.usn_field,
            "captcha_field": self.captcha_field,
            "captcha_url": self.captcha_url or "",
            "cookies": cookies,
        }

    @classmethod
    def from_state_dict(cls, state: Dict[str, Any], timeout: float = 15.0) -> "HttpVtuSession":
        """Reconstruct an HttpVtuSession (including its exact VISRE cookie jar) from persisted JSON."""
        sess = cls(str(state.get("index_url") or ""), timeout=timeout)
        sess.submit_url = str(state.get("submit_url") or sess.submit_url)
        sess.hidden_fields = dict(state.get("hidden_fields") or {})
        sess.usn_field = str(state.get("usn_field") or "lns")
        sess.captcha_field = str(state.get("captcha_field") or "captchacode")
        sess.captcha_url = str(state.get("captcha_url") or "") or None
        for c in state.get("cookies") or []:
            if not isinstance(c, dict) or not c.get("name"):
                continue
            cookie = http.cookiejar.Cookie(
                version=int(c.get("version") or 0),
                name=str(c["name"]),
                value=str(c.get("value") or ""),
                port=c.get("port"),
                port_specified=c.get("port") is not None,
                domain=str(c.get("domain") or ""),
                domain_specified=bool(c.get("domain")),
                domain_initial_dot=str(c.get("domain") or "").startswith("."),
                path=str(c.get("path") or "/"),
                path_specified=True,
                secure=bool(c.get("secure", False)),
                expires=c.get("expires"),
                discard=bool(c.get("discard", True)),
                comment=c.get("comment"),
                comment_url=c.get("comment_url"),
                rest={},
                rfc2109=bool(c.get("rfc2109", False)),
            )
            sess.cookie_jar.set_cookie(cookie)
        return sess

    def _get(self, url: str, referer: Optional[str] = None) -> bytes:
        headers = {"User-Agent": _UA}
        if referer:
            headers["Referer"] = referer
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with self._opener.open(req, timeout=self.timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as e:
            raise VtuHttpBlockedError(f"VTU portal returned HTTP {e.code}.", http_status=e.code) from e

    def fetch_captcha(self) -> str:
        """GET index.php, parse form + captcha URL, download PNG bytes, return base64."""
        html_bytes = self._get(self.index_url)
        html = html_bytes.decode("utf-8", errors="ignore")
        _check_for_bot_block(html)
        parsed = parse_vtu_form(html, self.index_url)

        captcha_url = parsed["captcha_url"]
        if not captcha_url:
            raise VtuHttpBlockedError("Captcha image URL not found on VTU index page.")

        self.submit_url = str(parsed["submit_url"])
        self.hidden_fields = dict(parsed["hidden_fields"])  # type: ignore[arg-type]
        self.usn_field = str(parsed["usn_field"])
        self.captcha_field = str(parsed["captcha_field"])
        self.captcha_url = str(captcha_url)

        img_bytes = self._get(self.captcha_url, referer=self.index_url)
        if not img_bytes or len(img_bytes) < 200:
            raise VtuHttpBlockedError("Received empty or invalid captcha image from VTU.")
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
        try:
            with self._opener.open(req, timeout=self.timeout) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as e:
            raise VtuHttpBlockedError(f"VTU submit returned HTTP {e.code}.", http_status=e.code) from e
        html = raw.decode("utf-8", errors="ignore")
        _check_for_bot_block(html)
        return html, extract_js_alert(html)
