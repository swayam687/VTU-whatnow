"""Lightweight VTU circular fetcher (stdlib + BeautifulSoup, zero extra deps).

Crawls VTU's WordPress examination & administration feeds, extracts matching
circular PDFs (uploads/YYYY/MM/*.pdf), deduplicates by URL/title, and inserts
new rows into `vtu_circulars`.
"""

import argparse
import re
import ssl
import time
import urllib.request
from datetime import datetime
from typing import Dict, List, Optional
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models import VtuCircular

VTU_FEEDS = (
    "https://vtu.ac.in/en/category/examination/",
    "https://vtu.ac.in/en/category/administration/",
)
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; VTUWhatNow/1.0)"}


def _fetch_html(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def _classify_category(title: str) -> str:
    t = title.lower()
    if any(k in t for k in ("fee", "fees", "payment", "challan")):
        return "Fees"
    if any(k in t for k in ("reval", "photocopy", "challenge")):
        return "Revaluation"
    if any(k in t for k in ("time table", "timetable", "reschedul", "schedule")):
        return "Timetable"
    if any(k in t for k in ("exam", "see ", "marks", "ncmc")):
        return "Exams"
    return "Circular"


def _extract_year_month(url: str) -> Optional[str]:
    m = re.search(r"/en/(\d{4})/(\d{2})/", url)
    return f"{m.group(1)}/{m.group(2)}" if m else None


def _extract_pdf_url(post_url: str) -> Optional[str]:
    """Finds the circular's own PDF (preferring matching uploads/YYYY/MM/ path)."""
    html = _fetch_html(post_url)
    soup = BeautifulSoup(html, "html.parser")
    ym = _extract_year_month(post_url)
    pdfs = [
        urljoin(post_url, a["href"].strip())
        for a in soup.find_all("a", href=True)
        if ".pdf" in a["href"].lower()
    ]
    if ym:
        for p in pdfs:
            if f"uploads/{ym}/" in p:
                return p
    # Fallback: last /wp-content/uploads/ PDF if not a generic affiliation doc
    for p in reversed(pdfs):
        if "/wp-content/uploads/" in p and "affiliation" not in p.lower():
            return p
    return None


def fetch_latest_circulars(limit_per_feed: int = 8, delay_sec: float = 0.8) -> List[Dict[str, Optional[str]]]:
    items: List[Dict[str, Optional[str]]] = []
    seen_urls = set()

    for feed_url in VTU_FEEDS:
        html = _fetch_html(feed_url)
        soup = BeautifulSoup(html, "html.parser")
        count = 0
        for a in soup.select("h2 a, h3 a, .entry-title a"):
            if count >= limit_per_feed:
                break
            title = a.get_text(" ", strip=True)
            href = (a.get("href") or "").strip()
            if not title or not href or href in seen_urls or "/en/20" not in href:
                continue
            seen_urls.add(href)
            count += 1

            ym = _extract_year_month(href)
            pub_date = datetime.strptime(ym, "%Y/%m").strftime("%b %Y") if ym else datetime.utcnow().strftime("%b %d, %Y")
            pdf_url = None
            try:
                if delay_sec > 0:
                    time.sleep(delay_sec)
                pdf_url = _extract_pdf_url(href)
            except Exception:
                pass

            category = _classify_category(title)
            items.append(
                {
                    "title": title[:250],
                    "vtu_url": href,
                    "pdf_url": pdf_url,
                    "published_date": pub_date,
                    "category": category,
                    "summary_bullet_1": f"Official VTU {category.lower()} update published on {pub_date}.",
                    "summary_bullet_2": (
                        "Open the attached official PDF circular for full instructions and deadlines."
                        if pdf_url
                        else "Open the official VTU circular link for full details and updates."
                    ),
                }
            )
    return items


def sync_vtu_circulars(db: Session, limit_per_feed: int = 8) -> Dict[str, int]:
    fetched = fetch_latest_circulars(limit_per_feed=limit_per_feed)
    existing_urls = {r[0] for r in db.query(VtuCircular.vtu_url).all() if r[0]}
    existing_titles = {r[0].strip().lower() for r in db.query(VtuCircular.title).all() if r[0]}

    added = 0
    latest_added = None
    for item in fetched:
        if item["vtu_url"] in existing_urls or (item["title"] or "").strip().lower() in existing_titles:
            continue
        db.add(VtuCircular(**item))
        existing_urls.add(item["vtu_url"])
        existing_titles.add((item["title"] or "").strip().lower())
        if latest_added is None:
            latest_added = item
        added += 1

    if added:
        db.commit()
        if latest_added:
            from .web_push import send_web_push_broadcast
            send_web_push_broadcast(
                db,
                title=f"VTU {latest_added['category']} Alert",
                body=latest_added["title"] or "New official VTU circular posted.",
                url=latest_added.get("pdf_url") or latest_added.get("vtu_url") or "/",
            )
    return {"fetched": len(fetched), "added": added}


def main():
    parser = argparse.ArgumentParser(description="Sync latest VTU circulars (with PDFs).")
    parser.add_argument("--limit", type=int, default=8, help="Max circulars per feed")
    args = parser.parse_args()
    db = SessionLocal()
    try:
        res = sync_vtu_circulars(db, limit_per_feed=args.limit)
        print(f"VTU circular sync complete: fetched={res['fetched']} added={res['added']}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
