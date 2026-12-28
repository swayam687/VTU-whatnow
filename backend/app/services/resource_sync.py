import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from bs4 import BeautifulSoup
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models import StudyResource
from ..security import sanitize_text, sanitize_url
from .resource_health import (
    USER_AGENT,
    check_existing_resources_health,
    check_link_health,
    compute_source_hash,
    infer_subject_metadata,
)

SUBJECT_CODE_RE = re.compile(r"\b(\d{0,2}[A-Z]{2,5}\d{3}[A-Z]?|\d{2}[A-Z]{2,4}\d{2})\b")
MODULE_RE = re.compile(r"\b(?:module|mod|unit)\s*[-:]?\s*([1-5])\b", re.IGNORECASE)
ALLOWED_RESOURCE_TYPES = {"notes", "pyq", "model_paper", "question_bank", "syllabus", "lab"}

VTU_ADDA_PAGES = (
    "https://vtuadda.com/",
    "https://vtuadda.com/pyq",
)

VTU_ADDA_BRANCH_MAP = {
    "cse": "CSE",
    "ise": "ISE",
    "aiml": "AIML",
    "ds": "DS",
    "cy": "CY",
    "ece": "ECE",
    "ect": "ECE",
    "eee": "EEE",
    "civil": "CIVIL",
    "mech": "MECH",
    "bt": "BIO",
}


def _infer_resource_type(label: str) -> str:
    low = (label or "").lower()
    if "model paper" in low or "model question" in low:
        return "model_paper"
    if any(k in low for k in ("pyq", "question paper", "qp")):
        return "pyq"
    if "question bank" in low or "qb" in low:
        return "question_bank"
    if "syllabus" in low:
        return "syllabus"
    if "lab" in low or "manual" in low:
        return "lab"
    return "notes"


def _infer_module_number(label: str) -> int:
    match = MODULE_RE.search(label or "")
    return int(match.group(1)) if match else 0


def _extract_scheme(raw_scheme: Any, branch_list: List[str]) -> str:
    text = str(raw_scheme or "").lower()
    m = re.search(r"\b(20\d{2})\b", text)
    if m:
        return m.group(1)
    if any("25" in b.lower() for b in branch_list):
        return "2025"
    return "2022"


def _map_vtu_adda_branch(raw_branch: Any, subject_code: str, year: int) -> str:
    branches: List[str] = []
    if isinstance(raw_branch, list):
        branches = [str(b).strip().lower() for b in raw_branch if str(b).strip()]
    elif isinstance(raw_branch, str) and raw_branch.strip():
        branches = [raw_branch.strip().lower()]

    if year == 1 or any(b in ("first-year", "firstyear25", "firstyear22") for b in branches):
        _, inferred = infer_subject_metadata(subject_code, explicit_year=1)
        return inferred

    for b in branches:
        if b in VTU_ADDA_BRANCH_MAP:
            return VTU_ADDA_BRANCH_MAP[b]

    _, inferred = infer_subject_metadata(subject_code, explicit_year=year)
    return inferred


def _resolve_rsc_value(
    val: Any,
    entries: Dict[str, str],
    depth: int = 0,
    seen: Optional[Set[str]] = None,
) -> Any:
    if depth > 12:
        return val
    if seen is None:
        seen = set()
    if isinstance(val, str) and re.fullmatch(r"\$[0-9a-f]+", val):
        key = val[1:]
        if key in entries and key not in seen:
            raw = entries[key]
            next_seen = seen | {key}
            try:
                return _resolve_rsc_value(json.loads(raw), entries, depth + 1, next_seen)
            except Exception:
                return raw
    if isinstance(val, list):
        return [_resolve_rsc_value(x, entries, depth + 1, seen) for x in val]
    if isinstance(val, dict):
        return {k: _resolve_rsc_value(v, entries, depth + 1, seen) for k, v in val.items()}
    return val


def _extract_links_from_entry(entry: Any) -> List[Tuple[str, str]]:
    """Extracts (label, url) pairs from a resolved VTU Adda RSC entry."""
    found: List[Tuple[str, str]] = []
    if isinstance(entry, dict):
        url = entry.get("url") or entry.get("link") or entry.get("href")
        if isinstance(url, str) and url.strip().startswith(("http://", "https://")):
            name = str(entry.get("name") or entry.get("title") or "").strip()
            found.append((name, url.strip()))
    elif isinstance(entry, list):
        for sub in entry:
            found.extend(_extract_links_from_entry(sub))
    return found


def parse_vtu_adda_rsc(
    html: str,
    source_page_url: str = "https://vtuadda.com/",
) -> List[Dict[str, Any]]:
    """
    Parses Next.js RSC Flight payloads embedded in VTU Adda HTML pages.
    Extracts structured subject metadata (code, year, cycle/branch, scheme, module, resource type)
    along with underlying Google Drive / PDF URLs.
    """
    chunks = re.findall(r'self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)', html or "")
    if not chunks:
        return []

    decoded_chunks: List[str] = []
    for chunk in chunks:
        try:
            decoded_chunks.append(json.loads(f'"{chunk}"'))
        except Exception:
            continue

    flight = "".join(decoded_chunks)
    entries: Dict[str, str] = {}
    for line in flight.splitlines():
        m = re.match(r"^([0-9a-f]+):(.*)$", line)
        if m:
            entries[m.group(1)] = m.group(2)

    results: List[Dict[str, Any]] = []
    seen_hashes: Set[str] = set()

    def _collect_subject_node(obj: Dict[str, Any]) -> None:
        resolved = _resolve_rsc_value(obj, entries)
        if not isinstance(resolved, dict) or not resolved.get("code"):
            return
        code = sanitize_text(str(resolved.get("code") or ""), max_length=32).strip().upper()
        if not code:
            return

        subj_name = sanitize_text(str(resolved.get("name") or code), max_length=120).strip()
        raw_branch = resolved.get("branch")
        branch_list = raw_branch if isinstance(raw_branch, list) else ([raw_branch] if raw_branch else [])

        sem_val = resolved.get("semester")
        year: Optional[int] = None
        if isinstance(sem_val, int) and 1 <= sem_val <= 8:
            year = max(1, min(4, (sem_val + 1) // 2))
        elif isinstance(sem_val, str) and sem_val.strip().isdigit():
            s_num = int(sem_val.strip())
            if 1 <= s_num <= 8:
                year = max(1, min(4, (s_num + 1) // 2))

        if year is None:
            year, _ = infer_subject_metadata(code)

        cycle_or_branch = _map_vtu_adda_branch(branch_list, code, year)
        scheme = _extract_scheme(resolved.get("scheme"), [str(b) for b in branch_list])

        def _append_item(title_text: str, url_str: str, res_type: str, mod_num: int, attr_url: str) -> None:
            clean_url = sanitize_url(url_str).strip()
            if not clean_url:
                return
            low = clean_url.lower()
            if not ("drive.google.com" in low or "docs.google.com" in low or low.endswith(".pdf")):
                return
            url_hash = compute_source_hash(clean_url)
            if url_hash in seen_hashes:
                return
            seen_hashes.add(url_hash)
            clean_title = sanitize_text(title_text, max_length=150).strip() or f"{code} {res_type.upper()}"
            results.append({
                "subject_code": code,
                "title": clean_title,
                "file_url": clean_url,
                "resource_type": res_type,
                "module_number": mod_num if 0 <= mod_num <= 5 else 0,
                "description": sanitize_text(f"{subj_name} • Fetched from VTU Adda", max_length=260),
                "year": year,
                "cycle_or_branch": cycle_or_branch,
                "scheme": scheme,
                "source_url": attr_url,
            })

        # 1. Modules (Notes / Question Banks / Model Paper Answers)
        modules = resolved.get("modules")
        if isinstance(modules, list):
            for mod in modules:
                if not isinstance(mod, dict):
                    continue
                mod_name = str(mod.get("name") or "").strip()
                mod_num_raw = mod.get("moduleNumber")
                mod_num = int(mod_num_raw) if isinstance(mod_num_raw, int) and 1 <= mod_num_raw <= 5 else _infer_module_number(mod_name)
                mod_type = _infer_resource_type(mod_name)
                notes_list = mod.get("notes") or []
                for label, link_url in _extract_links_from_entry(notes_list):
                    display_title = f"{subj_name} - {mod_name}" + (f" ({label})" if label and label.lower() not in mod_name.lower() else "")
                    _append_item(display_title, link_url, mod_type, mod_num, f"https://vtuadda.com/subject/{code}")

        # 2. PYQs
        for label, link_url in _extract_links_from_entry(resolved.get("pyqs") or []):
            display_title = f"{subj_name} - {label or 'PYQ'}"
            _append_item(display_title, link_url, "pyq", 0, f"https://vtuadda.com/subject/{code}/pyqs")

        # 3. Model Question Papers
        for label, link_url in _extract_links_from_entry(resolved.get("modelQuestionPapers") or []):
            display_title = f"{subj_name} - {label or 'Model Paper'}"
            _append_item(display_title, link_url, "model_paper", 0, f"https://vtuadda.com/subject/{code}")

        # 4. Labs
        for label, link_url in _extract_links_from_entry(resolved.get("labs") or []):
            display_title = f"{subj_name} - {label or 'Lab Manual'}"
            _append_item(display_title, link_url, "lab", 0, f"https://vtuadda.com/subject/{code}")

        # 5. Nested "banks" entries (new VTU Adda homepage RSC schema: { code, name, semester, branch, files: [{name, url}] })
        files_list = resolved.get("files")
        if isinstance(files_list, list):
            for label, link_url in _extract_links_from_entry(files_list):
                f_type = _infer_resource_type(label or "question bank")
                f_mod = _infer_module_number(label)
                display_title = f"{subj_name} - {label or 'Question Bank'}"
                _append_item(display_title, link_url, f_type, f_mod, f"https://vtuadda.com/subject/{code}")

    def _walk_rsc(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("code") and any(k in node for k in ("modules", "pyqs", "modelQuestionPapers", "labs", "files")):
                _collect_subject_node(node)
                return
            for val in node.values():
                _walk_rsc(val)
        elif isinstance(node, list):
            for item in node:
                _walk_rsc(item)

    for raw in entries.values():
        if '"code"' not in raw:
            continue
        if not any(tok in raw for tok in ('"modules"', '"files"', '"pyqs"', '"modelQuestionPapers"', '"labs"')):
            continue
        try:
            obj = json.loads(raw)
        except Exception:
            continue
        _walk_rsc(obj)

    return results


def crawl_vtu_adda(
    pages: Optional[List[str]] = None,
    delay_seconds: float = 1.5,
    timeout: float = 20.0,
) -> List[Dict[str, Any]]:
    """
    Crawls allowed public VTU Adda pages with a respectful 1–2s delay between requests.
    Extracts structured RSC payloads and falls back to anchor parsing if needed.
    """
    target_pages = pages if pages else list(VTU_ADDA_PAGES)
    merged: List[Dict[str, Any]] = []
    seen_hashes: Set[str] = set()

    for idx, page_url in enumerate(target_pages):
        if idx > 0 and delay_seconds > 0:
            time.sleep(delay_seconds)
        req = urllib.request.Request(page_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            html = resp.read().decode("utf-8", errors="ignore")

        extracted = parse_vtu_adda_rsc(html, source_page_url=page_url)
        if not extracted:
            extracted = _parse_html_links(html, page_url, default_scheme="2022", max_items=200)

        for item in extracted:
            h = compute_source_hash(item["file_url"])
            if h not in seen_hashes:
                seen_hashes.add(h)
                merged.append(item)

    return merged


def _parse_html_links(
    html: str,
    page_url: str,
    default_scheme: str = "2022",
    max_items: int = 80,
) -> List[Dict[str, Any]]:
    soup = BeautifulSoup(html or "", "html.parser")
    items: List[Dict[str, Any]] = []
    seen_urls: Set[str] = set()

    for anchor in soup.find_all("a", href=True):
        href = urllib.parse.urljoin(page_url, anchor["href"].strip())
        low_href = href.lower()
        is_resource_link = (
            low_href.endswith(".pdf")
            or "drive.google.com" in low_href
            or "docs.google.com" in low_href
        )
        if not is_resource_link or href in seen_urls:
            continue

        link_text = re.sub(r"\s+", " ", anchor.get_text(" ", strip=True))
        parent_text = re.sub(r"\s+", " ", anchor.parent.get_text(" ", strip=True)) if anchor.parent else ""
        context = f"{link_text} {parent_text}".strip()

        code_match = SUBJECT_CODE_RE.search(context.upper())
        if not code_match:
            continue

        subject_code = code_match.group(1).upper()
        title = sanitize_text(link_text or f"{subject_code} Resource", max_length=140).strip()
        seen_urls.add(href)
        items.append({
            "subject_code": subject_code,
            "title": title,
            "file_url": href,
            "resource_type": _infer_resource_type(context),
            "module_number": _infer_module_number(context),
            "description": sanitize_text(f"Fetched from {urllib.parse.urlsplit(page_url).netloc}", max_length=240),
            "scheme": default_scheme,
            "source_url": page_url,
        })
        if len(items) >= max_items:
            break

    return items


def crawl_resource_page(
    page_url: str,
    default_scheme: str = "2022",
    max_items: int = 80,
    timeout: float = 15.0,
) -> List[Dict[str, Any]]:
    """Crawls a syllabus/resource index page (uses RSC parser for VTU Adda, HTML fallback otherwise)."""
    clean_page_url = sanitize_url(page_url or "").strip()
    if not clean_page_url:
        return []

    req = urllib.request.Request(clean_page_url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        html = resp.read().decode("utf-8", errors="ignore")

    if "vtuadda.com" in clean_page_url.lower():
        parsed = parse_vtu_adda_rsc(html, source_page_url=clean_page_url)
        if parsed:
            return parsed[:max_items] if max_items else parsed

    return _parse_html_links(html, clean_page_url, default_scheme=default_scheme, max_items=max_items)


def crawl_vtu_adda_subject(
    subject_code: str,
    delay_seconds: float = 0.8,
    timeout: float = 20.0,
) -> List[Dict[str, Any]]:
    """
    Fetches resources for a single VTU subject code from public VTU Adda pages.
    Filters the structured RSC index on https://vtuadda.com/ first, then checks
    https://vtuadda.com/subject/<code>/pyqs for any additional PYQ links.
    """
    clean_code = sanitize_text(subject_code or "", max_length=32).strip().upper()
    if not clean_code:
        return []

    matched: List[Dict[str, Any]] = []
    seen_hashes: Set[str] = set()

    def _add_if_match(item: Dict[str, Any], allow_all: bool = False) -> None:
        item_code = (item.get("subject_code") or "").strip().upper()
        if not allow_all and item_code != clean_code and not item_code.startswith(f"{clean_code}-"):
            return
        h = compute_source_hash(item.get("file_url") or "")
        if h not in seen_hashes:
            seen_hashes.add(h)
            matched.append(item)

    # 1. Structured RSC payload from home page (contains notes, question banks, model papers, labs, pyqs)
    try:
        req = urllib.request.Request("https://vtuadda.com/", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            home_html = resp.read().decode("utf-8", errors="ignore")
        for item in parse_vtu_adda_rsc(home_html, source_page_url="https://vtuadda.com/"):
            _add_if_match(item)
    except Exception:
        pass

    # 2. Subject-specific PYQ page for any additional PYQ links
    if delay_seconds > 0:
        time.sleep(delay_seconds)
    pyq_url = f"https://vtuadda.com/subject/{urllib.parse.quote(clean_code)}/pyqs"
    try:
        req = urllib.request.Request(pyq_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            pyq_html = resp.read().decode("utf-8", errors="ignore")
        for item in parse_vtu_adda_rsc(pyq_html, source_page_url=pyq_url):
            _add_if_match(item, allow_all=True)
        for item in _parse_html_links(pyq_html, pyq_url, default_scheme="2022", max_items=40):
            _add_if_match(item)
    except Exception:
        pass

    return matched


def sync_resource_items(
    db: Session,
    items: List[Dict[str, Any]],
    auto_approve: bool = False,
    check_links: bool = True,
    delay_seconds: float = 0.25,
    enforce_circuit_breaker: bool = False,
    checker: Callable[[str], Dict[str, Any]] = check_link_health,
) -> Dict[str, Any]:
    """
    Stages incoming external resources safely:
    1. Circuit breaker: if enabled and scraped count is 0 or drops >50% vs existing EXTERNAL_SYNC
       rows (when >=10 exist), aborts without modifying the database.
    2. Respects DELETED_BY_FACULTY blocklist via source_hash (never re-inserts deleted items).
    3. Verifies URL health before saving (when check_links=True).
    4. Auto-replaces BROKEN links ONLY for non-FACULTY_UPLOAD rows.
    5. Routes brand-new resources into PENDING_REVIEW (or ACTIVE if auto_approve=True).
    """
    if enforce_circuit_breaker:
        existing_sync_count = (
            db.query(StudyResource)
            .filter(StudyResource.source == "EXTERNAL_SYNC")
            .count()
        )
        if len(items) == 0:
            return {
                "aborted": True,
                "reason": "Circuit breaker tripped: scraper returned 0 items.",
                "existing_sync_count": existing_sync_count,
                "scraped_count": 0,
            }
        if existing_sync_count >= 10 and len(items) < (existing_sync_count * 0.5):
            return {
                "aborted": True,
                "reason": (
                    f"Circuit breaker tripped: scraped {len(items)} items, "
                    f"which is >50% below existing EXTERNAL_SYNC count ({existing_sync_count})."
                ),
                "existing_sync_count": existing_sync_count,
                "scraped_count": len(items),
            }

    stats: Dict[str, Any] = {
        "aborted": False,
        "processed": 0,
        "inserted": 0,
        "replaced_broken": 0,
        "skipped_deleted": 0,
        "skipped_existing": 0,
        "skipped_broken": 0,
        "skipped_invalid": 0,
    }

    for idx, raw in enumerate(items):
        stats["processed"] += 1
        clean_subj = sanitize_text(str(raw.get("subject_code") or ""), max_length=32).strip().upper()
        clean_title = sanitize_text(str(raw.get("title") or ""), max_length=160).strip()
        clean_url = sanitize_url(str(raw.get("file_url") or "")).strip()
        clean_desc = sanitize_text(str(raw.get("description") or ""), max_length=400).strip()
        clean_type = str(raw.get("resource_type") or "notes").strip().lower()
        if clean_type not in ALLOWED_RESOURCE_TYPES:
            clean_type = "notes"
        module_num = int(raw.get("module_number") or 0)
        scheme = sanitize_text(str(raw.get("scheme") or "2022"), max_length=16).strip() or "2022"
        source_url = sanitize_url(str(raw.get("source_url") or "")).strip() or None

        if not clean_subj or not clean_title or not clean_url:
            stats["skipped_invalid"] += 1
            continue

        source_hash = compute_source_hash(clean_url)
        existing_by_hash = db.query(StudyResource).filter(StudyResource.source_hash == source_hash).first()
        if existing_by_hash:
            if existing_by_hash.status == "DELETED_BY_FACULTY":
                stats["skipped_deleted"] += 1
            else:
                stats["skipped_existing"] += 1
            continue

        existing_by_url = db.query(StudyResource).filter(
            func.lower(StudyResource.file_url) == clean_url.lower()
        ).first()
        if existing_by_url:
            if existing_by_url.status == "DELETED_BY_FACULTY":
                stats["skipped_deleted"] += 1
            else:
                stats["skipped_existing"] += 1
            continue

        health_info: Dict[str, Any] = {"healthy": True, "status_code": None, "error": None, "checked_at": None}
        if check_links:
            if idx > 0 and delay_seconds > 0:
                time.sleep(delay_seconds)
            health_info = checker(clean_url)
            if not health_info.get("healthy"):
                stats["skipped_broken"] += 1
                continue

        year, cycle_or_branch = infer_subject_metadata(
            clean_subj,
            explicit_year=raw.get("year"),
            explicit_cycle_or_branch=raw.get("cycle_or_branch"),
        )

        # NEVER overwrite FACULTY_UPLOAD rows during automated broken-link replacement
        broken_match = db.query(StudyResource).filter(
            func.upper(StudyResource.subject_code) == clean_subj,
            StudyResource.resource_type == clean_type,
            StudyResource.module_number == module_num,
            StudyResource.scheme == scheme,
            StudyResource.status == "BROKEN",
            StudyResource.source != "FACULTY_UPLOAD",
        ).first()

        if broken_match:
            broken_match.file_url = clean_url
            broken_match.source_hash = source_hash
            broken_match.source = "EXTERNAL_SYNC"
            broken_match.source_url = source_url or broken_match.source_url
            broken_match.status = "ACTIVE" if auto_approve else "PENDING_REVIEW"
            broken_match.is_verified = bool(auto_approve)
            broken_match.last_checked_at = health_info.get("checked_at") or datetime.utcnow()
            broken_match.http_status = health_info.get("status_code")
            broken_match.last_error = None
            stats["replaced_broken"] += 1
            continue

        new_res = StudyResource(
            subject_code=clean_subj,
            module_number=module_num,
            title=clean_title,
            description=clean_desc,
            resource_type=clean_type,
            file_url=clean_url,
            contributor_name="VTU Adda Sync",
            is_faculty=False,
            is_verified=bool(auto_approve),
            upvotes=0,
            year=year,
            cycle_or_branch=cycle_or_branch,
            scheme=scheme,
            source="EXTERNAL_SYNC",
            status="ACTIVE" if auto_approve else "PENDING_REVIEW",
            source_hash=source_hash,
            source_url=source_url,
            last_checked_at=health_info.get("checked_at") if check_links else None,
            http_status=health_info.get("status_code") if check_links else None,
            last_error=None,
        )
        db.add(new_res)
        stats["inserted"] += 1

    db.commit()
    return stats


def _cli() -> None:
    parser = argparse.ArgumentParser(description="VTU WhatNow resource sync & link health checker")
    parser.add_argument("--vtu-adda", action="store_true", help="Crawl live VTU Adda pages (respects robots.txt + 1.5s delay)")
    parser.add_argument("--source-url", default=os.environ.get("RESOURCE_SYNC_URL", ""), help="Optional single external resource page URL")
    parser.add_argument("--scheme", default="2022", help="Default VTU scheme tag (e.g. 2022, 2025)")
    parser.add_argument("--auto-approve", action="store_true", help="Publish synced items directly as ACTIVE")
    parser.add_argument("--no-check-links", action="store_true", help="Skip live HTTP link checks during sync")
    parser.add_argument("--check-existing", action="store_true", help="Run health checks on existing links")
    parser.add_argument("--dry-run", action="store_true", help="Parse and print 5 sample items without touching the database")
    parser.add_argument("--limit", type=int, default=60, help="Max existing resources to health-check")
    args = parser.parse_args()

    items: List[Dict[str, Any]] = []
    if args.vtu_adda:
        items = crawl_vtu_adda(delay_seconds=1.5)
    elif args.source_url:
        items = crawl_resource_page(args.source_url, default_scheme=args.scheme, max_items=0)

    if args.dry_run:
        print(f"DRY_RUN_TOTAL_ITEMS: {len(items)}")
        for sample in items[:5]:
            print(json.dumps({
                "subject_code": sample.get("subject_code"),
                "title": sample.get("title"),
                "year": sample.get("year"),
                "cycle_or_branch": sample.get("cycle_or_branch"),
                "scheme": sample.get("scheme"),
                "resource_type": sample.get("resource_type"),
                "module_number": sample.get("module_number"),
                "file_url": sample.get("file_url"),
                "source_url": sample.get("source_url"),
            }, ensure_ascii=False))
        return

    db = SessionLocal()
    try:
        if args.vtu_adda or args.source_url:
            sync_stats = sync_resource_items(
                db,
                items,
                auto_approve=args.auto_approve,
                check_links=not args.no_check_links,
                enforce_circuit_breaker=True,
            )
            print("SYNC_STATS:", sync_stats)
            if sync_stats.get("aborted"):
                sys.exit(1)

        if args.check_existing:
            health_stats = check_existing_resources_health(db, limit=args.limit)
            print("HEALTH_STATS:", {k: v for k, v in health_stats.items() if k != "details"})
    finally:
        db.close()


if __name__ == "__main__":
    _cli()
