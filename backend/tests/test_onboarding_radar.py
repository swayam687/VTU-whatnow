import unittest
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from backend.app.auth import create_session, hash_password
from backend.app.database import Base
from backend.app.main import complete_student_onboarding, update_student_radar_cache
from backend.app.models import Student
from backend.app.schemas import RadarCacheUpdateRequest, StudentOnboardingRequest


def _dummy_request() -> Request:
    return Request({"type": "http", "method": "POST", "path": "/", "headers": []})


class TestOnboardingAndRadar(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
        Base.metadata.create_all(bind=self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()

        pw_hash = hash_password("secret123")
        self.s1 = Student(usn="1RM25DS001", name="Alice", branch="DS", is_claimed=True, password_hash=pw_hash)
        self.s2 = Student(usn="1RM25DS002", name="Bob", branch="DS", is_claimed=True, password_hash=pw_hash)
        self.db.add_all([self.s1, self.s2])
        self.db.commit()
        self.t1 = create_session(self.s1.usn, pw_hash)
        self.t2 = create_session(self.s2.usn, pw_hash)

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_onboarding_success_and_mirrors_github_url(self):
        req = StudentOnboardingRequest(
            github_handle="@torvalds",
            linkedin_url="https://linkedin.com/in/alice-dev",
            sunstone_builder_id="SS-101",
            leetcode_handle="alice_lc",
            github_commits_30d=42,
            leetcode_solved=120,
            codeforces_rating=1350,
        )
        res = complete_student_onboarding(req, _dummy_request(), x_student_token=self.t1, db=self.db)
        self.assertTrue(res["onboarding_completed"])
        self.assertEqual(res["github_handle"], "torvalds")
        self.assertEqual(res["github_url"], "https://github.com/torvalds")
        self.assertEqual(res["github_commits_30d"], 42)

    def test_onboarding_rejects_bad_linkedin_url(self):
        req = StudentOnboardingRequest(
            github_handle="torvalds",
            linkedin_url="https://example.com/not-linkedin",
            sunstone_builder_id="SS-101",
        )
        with self.assertRaises(HTTPException) as ctx:
            complete_student_onboarding(req, _dummy_request(), x_student_token=self.t1, db=self.db)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_radar_cache_requires_owner_token_and_throttles(self):
        body = RadarCacheUpdateRequest(github_commits_30d=99)

        with self.assertRaises(HTTPException) as ctx_unauth:
            update_student_radar_cache("1RM25DS001", body, _dummy_request(), x_student_token=None, db=self.db)
        self.assertEqual(ctx_unauth.exception.status_code, 401)

        with self.assertRaises(HTTPException) as ctx_other:
            update_student_radar_cache("1RM25DS001", body, _dummy_request(), x_student_token=self.t2, db=self.db)
        self.assertEqual(ctx_other.exception.status_code, 403)

        first = update_student_radar_cache("1RM25DS001", body, _dummy_request(), x_student_token=self.t1, db=self.db)
        self.assertFalse(first["throttled"])

        second = update_student_radar_cache("1RM25DS001", body, _dummy_request(), x_student_token=self.t1, db=self.db)
        self.assertTrue(second["throttled"])

        # After >6h it allows updating again
        self.s1.radar_synced_at = datetime.utcnow() - timedelta(hours=7)
        self.db.commit()
        third = update_student_radar_cache("1RM25DS001", body, _dummy_request(), x_student_token=self.t1, db=self.db)
        self.assertFalse(third["throttled"])


if __name__ == "__main__":
    unittest.main()
