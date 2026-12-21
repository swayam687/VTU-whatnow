import hashlib
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from ..models import StudyResource
from ..scraper.parser import infer_semester_from_code

USER_AGENT = "VTUWhatNowLinkChecker/1.0 (+academic-resource-health-check)"

TRACKING_QUERY_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "fbclid",
    "gclid",
}

DRIVE_DEAD_PATTERNS = (
    "page not found",
    "sorry, the file you have requested does not exist",
    "file is in owner's trash",
    "file is in the owner's trash",
    "you need access",
    "request access",
    "item has been deleted",
    "deleted by the owner",
    "access denied",
)

P_CYCLE_MARKERS = ("PHY", "ELE", "CIV", "ESC", "MEC", "POP", "IDT", "CED", "MATS1", "MATE1", "MATC1", "MATM1")
C_CYCLE_MARKERS = ("CHE", "CSD", "PLC", "ENG", "SFH", "ICO", "KBK", "KSK", "MATS2", "MATE2", "MATC2", "MATM2")

BRANCH_CODE_PREFIXES = (
    ("BCS", "CSE"),
    ("BCD", "DS"),
    ("BDS", "DS"),
    ("BCY", "CY"),
    ("BIS", "ISE"),
    ("BAI", "AIML"),
    ("BCI", "AIML"),
    ("BAD", "AIML"),
    ("BEC", "ECE"),
    ("BEE", "EEE"),
    ("BME", "MECH"),
    ("BCV", "CIVIL"),
    ("CS", "CSE"),
    ("CD", "DS"),
    ("DS", "DS"),
    ("CY", "CY"),
    ("IS", "ISE"),
    ("CI", "AIML"),
    ("EC", "ECE"),
    ("EE", "EEE"),
    ("ME", "MECH"),
    ("CV", "CIVIL"),
)


def normalize_resource_url(url: str) -> str:
    """Normalizes a resource URL for stable hashing and deduplication."""
    raw = (url or "").strip()
    if not raw:
        return ""
    parsed = urllib.parse.urlsplit(raw)
    scheme = parsed.scheme.lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/")
    query_items = [
        (k, v)
        for k, v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
        if k.lower() not in TRACKING_QUERY_PARAMS
    ]
    query_items.sort()
    query = urllib.parse.urlencode(query_items)
    return urllib.parse.urlunsplit((scheme, netloc, path, query, ""))


def compute_source_hash(url: str) -> str:
    """Returns a deterministic SHA-256 hash of a normalized resource URL."""
    normalized = normalize_resource_url(url)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def is_google_drive_url(url: str) -> bool:
    try:
        host = urllib.parse.urlsplit(url or "").netloc.lower()
        return "drive.google.com" in host or "docs.google.com" in host
    except Exception:
        return False


def infer_subject_metadata(
    subject_code: str,
    explicit_year: Optional[int] = None,
    explicit_cycle_or_branch: Optional[str] = None,
) -> Tuple[int, str]:
    """Infers academic year (1-4) and cycle/branch tag from a VTU subject code."""
    clean_code = (subject_code or "").strip().upper()
    year = explicit_year if explicit_year in (1, 2, 3, 4) else None

    if year is None:
        sem_str = infer_semester_from_code(clean_code)
        if sem_str and sem_str.isdigit():
            sem_num = int(sem_str)
            year = max(1, min(4, (sem_num + 1) // 2))
        else:
            year = 1

    if explicit_cycle_or_branch and explicit_cycle_or_branch.strip():
        cycle_or_branch = explicit_cycle_or_branch.strip().upper()
        return year, cycle_or_branch

    if year == 1:
        if any(m in clean_code for m in P_CYCLE_MARKERS):
            return 1, "P-CYCLE"
        if any(m in clean_code for m in C_CYCLE_MARKERS):
            return 1, "C-CYCLE"
        return 1, "ALL"

    # Strip leading scheme digits (e.g. "21CS51" -> "CS51", "1BMAT101" -> "BMAT101")
    alpha_part = re.sub(r"^\d+", "", clean_code)
    for prefix, branch in BRANCH_CODE_PREFIXES:
        if alpha_part.startswith(prefix):
            return year, branch
    return year, "ALL"


def _inspect_body_for_dead_drive(body_bytes: bytes) -> Optional[str]:
    text = body_bytes.decode("utf-8", errors="ignore").lower()
    for phrase in DRIVE_DEAD_PATTERNS:
        if phrase in text:
            return f"Google Drive error: {phrase}"
    return None


def check_link_health(url: str, timeout: float = 8.0) -> Dict[str, Any]:
    """
    Checks whether a resource URL is reachable and healthy.
    Uses HEAD first for non-Drive links, falling back to a bounded GET when needed.
    Inspects Google Drive/Docs HTML bodies for trash/404/access-denied pages returning 200 OK.
    """
    clean_url = (url or "").strip()
    now = datetime.utcnow()
    parsed = urllib.parse.urlsplit(clean_url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return {
            "healthy": False,
            "status_code": None,
            "error": "Invalid HTTP(S) URL",
            "checked_at": now,
        }

    drive_url = is_google_drive_url(clean_url)

    if not drive_url:
        try:
            head_req = urllib.request.Request(
                clean_url,
                method="HEAD",
                headers={"User-Agent": USER_AGENT},
            )
            with urllib.request.urlopen(head_req, timeout=timeout) as resp:
                code = int(getattr(resp, "status", 200))
                if 200 <= code < 400:
                    return {"healthy": True, "status_code": code, "error": None, "checked_at": now}
                return {
                    "healthy": False,
                    "status_code": code,
                    "error": f"HTTP {code}",
                    "checked_at": now,
                }
        except urllib.error.HTTPError as exc:
            # Many hosts block HEAD (405/403/400/501) — fall through to GET below.
            if exc.code not in (400, 403, 405, 501):
                return {
                    "healthy": False,
                    "status_code": int(exc.code),
                    "error": f"HTTP {exc.code}",
                    "checked_at": now,
                }
        except Exception:
            # Fall through to GET once before marking dead.
            pass

    try:
        get_req = urllib.request.Request(
            clean_url,
            method="GET",
            headers={"User-Agent": USER_AGENT, "Range": "bytes=0-65535"},
        )
        with urllib.request.urlopen(get_req, timeout=timeout) as resp:
            code = int(getattr(resp, "status", 200))
            if code >= 400:
                return {
                    "healthy": False,
                    "status_code": code,
                    "error": f"HTTP {code}",
                    "checked_at": now,
                }
            if drive_url:
                sample = resp.read(65536)
                dead_reason = _inspect_body_for_dead_drive(sample)
                if dead_reason:
                    return {
                        "healthy": False,
                        "status_code": code,
                        "error": dead_reason,
                        "checked_at": now,
                    }
            return {"healthy": True, "status_code": code, "error": None, "checked_at": now}
    except urllib.error.HTTPError as exc:
        return {
            "healthy": False,
            "status_code": int(exc.code),
            "error": f"HTTP {exc.code}",
            "checked_at": now,
        }
    except Exception as exc:
        return {
            "healthy": False,
            "status_code": None,
            "error": str(exc)[:180] or "Request failed",
            "checked_at": now,
        }


def check_existing_resources_health(
    db: Session,
    resource_ids: Optional[List[int]] = None,
    limit: int = 50,
    delay_seconds: float = 0.2,
    checker: Callable[[str], Dict[str, Any]] = check_link_health,
) -> Dict[str, Any]:
    """Checks existing ACTIVE/PENDING_REVIEW/BROKEN links and flags dead resources."""
    query = db.query(StudyResource).filter(
        StudyResource.status.in_(["ACTIVE", "PENDING_REVIEW", "BROKEN"])
    )
    if resource_ids:
        query = query.filter(StudyResource.id.in_(resource_ids))

    resources = query.order_by(StudyResource.last_checked_at.asc().nullsfirst(), StudyResource.id.asc()).limit(limit).all()

    checked = 0
    healthy = 0
    marked_broken = 0
    recovered = 0
    details: List[Dict[str, Any]] = []

    for idx, res in enumerate(resources):
        if idx > 0 and delay_seconds > 0:
            time.sleep(delay_seconds)
        result = checker(res.file_url)
        checked += 1
        res.last_checked_at = result.get("checked_at") or datetime.utcnow()
        res.http_status = result.get("status_code")
        res.last_error = result.get("error")

        if result.get("healthy"):
            healthy += 1
            if res.status == "BROKEN":
                res.status = "ACTIVE"
                res.is_verified = True
                res.last_error = None
                recovered += 1
        else:
            if res.status != "DELETED_BY_FACULTY":
                if res.status != "BROKEN":
                    marked_broken += 1
                res.status = "BROKEN"
                res.is_verified = False

        details.append({
            "id": res.id,
            "subject_code": res.subject_code,
            "title": res.title,
            "healthy": bool(result.get("healthy")),
            "status_code": result.get("status_code"),
            "status": res.status,
            "error": result.get("error"),
        })

    db.commit()
    return {
        "checked": checked,
        "healthy": healthy,
        "marked_broken": marked_broken,
        "recovered": recovered,
        "details": details,
    }
