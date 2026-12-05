import sys
import unittest
from pathlib import Path

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app.database import SessionLocal, engine
from app import models
from app.schemas import StudyResourceCreate, VtuCircularCreate, PushSubscriptionCreate
from app.config import settings
from app.main import (
    get_study_resources,
    create_study_resource,
    upvote_study_resource,
    verify_study_resource,
    delete_study_resource,
    get_vtu_circulars,
    create_vtu_circular,
    register_push_subscription,
)


class TestAcademicsHub(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        models.Base.metadata.create_all(bind=engine)

    def setUp(self):
        self.db = SessionLocal()

    def tearDown(self):
        self.db.close()

    def test_study_resource_lifecycle(self):
        # 1. Student creates a study resource with description (requires faculty review)
        res_in = StudyResourceCreate(
            subject_code="21CS51",
            module_number=1,
            title="Agile Methodologies Lecture 1 Notes",
            description="Covers Scrum, Kanban and Sprint retrospectives with diagrams.",
            resource_type="notes",
            file_url="https://drive.google.com/test-file",
            contributed_by_usn="1RM21CS999",
            contributor_name="Test Student",
            is_faculty=False,
        )
        created = create_study_resource(res_in=res_in, db=self.db)
        self.assertIsNotNone(created.id)
        self.assertEqual(created.subject_code, "21CS51")
        self.assertEqual(created.module_number, 1)
        self.assertEqual(created.description, "Covers Scrum, Kanban and Sprint retrospectives with diagrams.")
        self.assertFalse(created.is_verified)

        # 1b. Student trying to forge is_faculty: True without credentials remains unverified
        forged_in = StudyResourceCreate(
            subject_code="21CS51",
            module_number=1,
            title="Forged Faculty Upload",
            resource_type="notes",
            file_url="https://drive.google.com/forged",
            is_faculty=True,
        )
        forged_res = create_study_resource(res_in=forged_in, db=self.db)
        self.assertFalse(forged_res.is_verified)
        self.assertFalse(forged_res.is_faculty)

        # 2. Public fetch does not show unverified student upload
        public_before = get_study_resources(subject_code="21CS51", db=self.db)
        self.assertFalse(any(r.id == created.id for r in public_before))

        # 3. Faculty / Admin review queue sees it as pending
        pending_fetched = get_study_resources(
            subject_code="21CS51",
            pending_only=True,
            x_admin_key=settings.ADMIN_PASSWORD,
            db=self.db,
        )
        self.assertTrue(any(r.id == created.id for r in pending_fetched))

        # 4. Faculty / Admin reviews and ACCEPTS the resource
        approved = verify_study_resource(resource_id=created.id, x_admin_key=settings.ADMIN_PASSWORD, db=self.db)
        self.assertTrue(approved.is_verified)

        # 5. Public fetch now shows the verified resource
        public_fetched = get_study_resources(subject_code="21CS51", db=self.db)
        self.assertTrue(any(r.id == created.id for r in public_fetched))

        # 6. Upvote resource (1 per user; clicking again removes it)
        upvote_res = upvote_study_resource(resource_id=created.id, x_voter_id="usn:1RM21CS999", db=self.db)
        self.assertTrue(upvote_res["success"])
        self.assertTrue(upvote_res["upvoted"])
        self.assertEqual(upvote_res["upvotes"], 2)

        # Verify has_upvoted is True for that voter, False for another voter
        fetched_voter = get_study_resources(subject_code="21CS51", x_voter_id="usn:1RM21CS999", db=self.db)
        self.assertTrue(next(r for r in fetched_voter if r.id == created.id).has_upvoted)
        fetched_other = get_study_resources(subject_code="21CS51", x_voter_id="usn:1RM21CS000", db=self.db)
        self.assertFalse(next(r for r in fetched_other if r.id == created.id).has_upvoted)

        # Second click by same user removes the upvote
        unvote_res = upvote_study_resource(resource_id=created.id, x_voter_id="usn:1RM21CS999", db=self.db)
        self.assertTrue(unvote_res["success"])
        self.assertFalse(unvote_res["upvoted"])
        self.assertEqual(unvote_res["upvotes"], 1)

        # 7. Admin / Faculty can delete or reject any uploaded resource
        del_res = delete_study_resource(resource_id=created.id, x_admin_key=settings.ADMIN_PASSWORD, db=self.db)
        self.assertTrue(del_res["success"])

        # 8. After delete, it is gone from the platform
        public_after = get_study_resources(subject_code="21CS51", db=self.db)
        self.assertFalse(any(r.id == created.id for r in public_after))

    def test_faculty_direct_publish(self):
        # Faculty upload is automatically verified
        res_in = StudyResourceCreate(
            subject_code="21CS52",
            module_number=0,
            title="Complete Computer Networks Question Bank",
            description="Verified module 1-5 official question bank.",
            resource_type="question_bank",
            file_url="https://drive.google.com/faculty-folder",
            contributor_name="Prof. Sharma (CSE)",
            is_faculty=True,
        )
        created = create_study_resource(res_in=res_in, x_admin_key=settings.ADMIN_PASSWORD, db=self.db)
        self.assertTrue(created.is_verified)
        self.assertTrue(created.is_faculty)

    def test_vtu_circulars_lifecycle(self):
        # 1. Admin creates a circular
        circ_in = VtuCircularCreate(
            title="VTU 2025 Revaluation Notification",
            category="Revaluation",
            summary_bullet_1="Applications close on Friday 5 PM.",
            summary_bullet_2="No penalty extensions permitted.",
        )
        created = create_vtu_circular(
            circ_in=circ_in,
            x_admin_key=settings.ADMIN_PASSWORD,
            db=self.db,
        )
        self.assertIsNotNone(created.id)
        self.assertEqual(created.category, "Revaluation")

        # 2. Fetch circulars by category
        circulars = get_vtu_circulars(category="Revaluation", db=self.db)
        self.assertTrue(any(c.id == created.id for c in circulars))

    def test_push_subscription_registration(self):
        from starlette.requests import Request
        req = Request({"type": "http", "client": ("127.0.0.1", 12345), "headers": [], "method": "POST", "path": "/api/academics/push/subscribe"})
        sub_in = PushSubscriptionCreate(
            endpoint="https://fcm.googleapis.com/fcm/send/test-endpoint-123",
            p256dh="test_p256dh_key",
            auth="test_auth_secret",
            usn="1RM21CS001",
        )
        res = register_push_subscription(sub_in=sub_in, request=req, db=self.db)
        self.assertTrue(res["success"])


if __name__ == "__main__":
    unittest.main()
