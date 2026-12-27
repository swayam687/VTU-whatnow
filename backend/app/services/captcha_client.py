"""Server-side client for the deployed VTU captcha OCR service."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import time
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)

_BASE = os.getenv("CAPTCHA_OCR_URL", "https://debugging-fyww.onrender.com").rstrip("/")
_PREDICT_URL = f"{_BASE}/predict-b64"
_DOCS_URL = f"{_BASE}/docs"

COLD_TIMEOUT = 90.0
WARM_TIMEOUT = 15.0
MIN_CONFIDENCE = 0.5
EXPECTED_LEN = 6
MAX_ATTEMPTS = 3

_warm = False
_cache: dict[str, str] = {}


class CaptchaSolveError(RuntimeError):
    def __init__(self, reason: str, image_b64: str = "") -> None:
        super().__init__(reason)
        self.reason = reason
        self.image_b64 = image_b64


def warm() -> None:
    global _warm
    try:
        with urllib.request.urlopen(_DOCS_URL, timeout=COLD_TIMEOUT):
            pass
    except Exception:
        pass
    finally:
        _warm = True


def _post(image_b64: str) -> dict:
    global _warm
    payload = json.dumps({"image_b64": image_b64}).encode()
    req = urllib.request.Request(
        _PREDICT_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    timeout = WARM_TIMEOUT if _warm else COLD_TIMEOUT
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    finally:
        _warm = True


def solve(image_b64: str, use_cache: bool = True) -> str:
    if not image_b64:
        raise CaptchaSolveError("empty image")

    key = hashlib.sha256(image_b64.encode()).hexdigest()
    if use_cache and key in _cache:
        return _cache[key]

    try:
        data = _post(image_b64)
    except urllib.error.HTTPError as exc:
        raise CaptchaSolveError(f"http {exc.code}", image_b64) from exc
    except urllib.error.URLError as exc:
        raise CaptchaSolveError(f"unreachable: {exc.reason}", image_b64) from exc
    except Exception as exc:
        raise CaptchaSolveError(f"transport: {exc}", image_b64) from exc

    text = str(data.get("text") or "").strip()
    confidence = float(data.get("confidence") or 0.0)

    if confidence < MIN_CONFIDENCE or len(text) != EXPECTED_LEN:
        raise CaptchaSolveError(
            f"low confidence ({confidence:.3f}) or bad length ({len(text)})",
            image_b64,
        )

    _cache[key] = text
    logger.info("[CAPTCHA] solved conf=%.3f len=%d", confidence, len(text))
    return text


def solve_with_refetch(fetch_image) -> tuple[str, str]:
    last: CaptchaSolveError | None = None
    for attempt in range(MAX_ATTEMPTS):
        try:
            image_b64 = fetch_image()
        except Exception as exc:
            last = CaptchaSolveError(f"image fetch failed: {exc}")
            continue
        try:
            return solve(image_b64, use_cache=False), image_b64
        except CaptchaSolveError as exc:
            last = exc
            logger.warning(
                "[CAPTCHA] attempt %d/%d failed: %s",
                attempt + 1, MAX_ATTEMPTS, exc.reason,
            )
            if attempt < MAX_ATTEMPTS - 1:
                time.sleep(1.0 + attempt * 2.0)
    raise last or CaptchaSolveError("exhausted")
