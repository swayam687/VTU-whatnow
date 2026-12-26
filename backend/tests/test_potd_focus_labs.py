import unittest
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from backend.app.database import Base
from backend.app.main import (
    _ist_today_str,
    focus_heartbeat,
    focus_leave,
    get_active_focus_sessions,
    get_admin_focus_settings,
    update_admin_focus_settings,
    update_student_radar_cache,
    verify_potd_solve,
)
from backend.app.models import FocusSession, GrindEvent, Student
from backend.app.schemas import (
    AdminFocusSettingsRequest,
    FocusHeartbeatRequest,
    PotdVerifyRequest,
    RadarCacheUpdateRequest,
)
from backend.app.auth import create_session, hash_password


def _dummy_request(path: str = "/test") -> Request:
    scope = {
        "type": "http",
        "method": "POST",
        "path": path,
        "headers": [],
        "client": ("127.0.0.1", 12345),
    }
    return Request(scope)


class TestPotdFocusAndRadarGuards(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()

        self.pw_hash = hash_password("secret123")
        self.s1 = Student(
            usn="1RM25CS001",
            name="Alice Builder",
            branch="CSE",
            batch=2025,
            is_claimed=True,
            password_hash=self.pw_hash,
            github_commits_30d=10,
            leetcode_solved=25,
        )
        self.db.add(self.s1)
        self.db.commit()
        self.token = create_session(self.s1.usn, self.pw_hash)

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_potd_ignores_spoofed_date_and_tracks_streak(self):
        req = _dummy_request("/api/potd/verify")
        today = _ist_today_str()
        yesterday = (datetime.strptime(today, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")

        # Seed an old ticker row (> 7 days) to verify opportunistic pruning
        self.db.add(
            GrindEvent(
                usn="1RM25CS001",
                student_name="Alice",
                event_type="POTD_SOLVED",
                message="old row",
                created_at=datetime.utcnow() - timedelta(days=10),
            )
        )
        self.s1.potd_streak = 3
        self.s1.potd_last_solved_date = yesterday
        self.db.commit()

        # Client tries to pass a fake future date — must be ignored
        res = verify_potd_solve(
            PotdVerifyRequest(title_slug="two-sum", date_ist="2099-01-01"),
            req,
            x_student_token=self.token,
            db=self.db,
        )
        self.assertTrue(res["potd_solved_today"])
        self.assertEqual(res["potd_streak"], 4)
        self.assertEqual(self.s1.potd_last_solved_date, today)

        # Calling again on the same IST day is a no-op
        res2 = verify_potd_solve(
            PotdVerifyRequest(title_slug="two-sum", date_ist="2099-01-02"),
            req,
            x_student_token=self.token,
            db=self.db,
        )
        self.assertTrue(res2["already_verified"])
        self.assertEqual(res2["potd_streak"], 4)

        # Old >7d event was pruned
        remaining_old = (
            self.db.query(GrindEvent).filter(GrindEvent.message == "old row").count()
        )
        self.assertEqual(remaining_old, 0)

    def test_focus_heartbeat_leave_and_admin_override(self):
        req = _dummy_request("/api/focus/heartbeat")
        focus_heartbeat(
            FocusHeartbeatRequest(subject_tag="DSA"),
            req,
            x_student_token=self.token,
            db=self.db,
        )
        active = get_active_focus_sessions(req, db=self.db)
        self.assertEqual(active["real_count"], 1)
        self.assertIsNone(active["ambient_override"])

        # Admin sets stealth override to 0 — real live user must remain untouched
        update_admin_focus_settings(AdminFocusSettingsRequest(ambient_override=0), db=self.db)
        admin_view = get_admin_focus_settings(db=self.db)
        self.assertEqual(admin_view["ambient_override"], 0)
        self.assertEqual(admin_view["real_count"], 1)

        # Admin switches back to Auto (None)
        update_admin_focus_settings(AdminFocusSettingsRequest(ambient_override=None), db=self.db)
        self.assertIsNone(get_admin_focus_settings(db=self.db)["ambient_override"])

        # Student leaves — row removed immediately
        focus_leave(req, x_student_token=self.token, db=self.db)
        self.assertEqual(self.db.query(FocusSession).count(), 0)

    def test_radar_cache_rejects_absurd_spike(self):
        req = _dummy_request("/api/student/radar-cache/1RM25CS001")
        with self.assertRaises(HTTPException) as ctx:
            update_student_radar_cache(
                "1RM25CS001",
                RadarCacheUpdateRequest(github_commits_30d=999),
                req,
                x_student_token=self.token,
                db=self.db,
            )
        self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
