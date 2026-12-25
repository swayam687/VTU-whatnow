"""Minimal Web Push broadcaster using pywebpush + VAPID keys from env."""

import json
from typing import Dict

from sqlalchemy.orm import Session

from ..config import settings
from ..models import PushSubscription


def send_web_push_broadcast(db: Session, title: str, body: str, url: str = "/") -> Dict[str, int]:
    """Sends a push notification to all saved subscriptions; prunes 404/410 dead ones."""
    private_key = (getattr(settings, "VAPID_PRIVATE_KEY", "") or "").strip()
    if not private_key:
        return {"sent": 0, "failed": 0, "pruned": 0, "skipped": 1}

    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        return {"sent": 0, "failed": 0, "pruned": 0, "skipped": 1}

    claims_email = (getattr(settings, "VAPID_CLAIMS_EMAIL", "") or "mailto:admin@vtuwhatnow.app").strip()
    if not claims_email.startswith("mailto:"):
        claims_email = f"mailto:{claims_email}"

    payload = json.dumps({"title": title[:120], "body": body[:240], "url": url})
    subs = db.query(PushSubscription).all()
    sent = failed = pruned = 0

    for sub in subs:
        try:
            webpush(
                subscription_info={
                    "endpoint": sub.endpoint,
                    "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                },
                data=payload,
                vapid_private_key=private_key,
                vapid_claims={"sub": claims_email},
            )
            sent += 1
        except WebPushException as exc:
            status = getattr(getattr(exc, "response", None), "status_code", None)
            if status in (404, 410):
                db.delete(sub)
                pruned += 1
            else:
                failed += 1
        except Exception:
            failed += 1

    if pruned:
        db.commit()
    return {"sent": sent, "failed": failed, "pruned": pruned, "skipped": 0}


def send_web_push_to_usn(db: Session, usn: str, title: str, body: str, url: str = "/") -> Dict[str, int]:
    """Sends a targeted push alert to one student's active subscriptions (prunes 404/410)."""
    private_key = (getattr(settings, "VAPID_PRIVATE_KEY", "") or "").strip()
    if not private_key or not usn:
        return {"sent": 0, "failed": 0, "pruned": 0, "skipped": 1}

    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        return {"sent": 0, "failed": 0, "pruned": 0, "skipped": 1}

    claims_email = (getattr(settings, "VAPID_CLAIMS_EMAIL", "") or "mailto:admin@vtuwhatnow.app").strip()
    if not claims_email.startswith("mailto:"):
        claims_email = f"mailto:{claims_email}"

    payload = json.dumps({"title": title[:120], "body": body[:240], "url": url})
    subs = db.query(PushSubscription).filter(PushSubscription.usn == usn.strip().upper()).all()
    sent = failed = pruned = 0
    for sub in subs:
        try:
            webpush(
                subscription_info={
                    "endpoint": sub.endpoint,
                    "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                },
                data=payload,
                vapid_private_key=private_key,
                vapid_claims={"sub": claims_email},
            )
            sent += 1
        except WebPushException as exc:
            status = getattr(getattr(exc, "response", None), "status_code", None)
            if status in (404, 410):
                db.delete(sub)
                pruned += 1
            else:
                failed += 1
        except Exception:
            failed += 1

    if pruned:
        db.commit()
    return {"sent": sent, "failed": failed, "pruned": pruned, "skipped": 0}
