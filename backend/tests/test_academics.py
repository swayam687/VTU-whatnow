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
        # 1. Create a study resource
        res_in = StudyResourceCreate(
            subject_code="21CS51",
            module_number=1,
            title="Agile Methodologies Lecture 1 Notes",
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

        # 2. Fetch resources with filter
        fetched = get_study_resources(subject_code="21CS51", db=self.db)
        self.assertTrue(any(r.id == created.id for r in fetched))

        # 3. Upvote resource
        upvote_res = upvote_study_resource(resource_id=created.id, db=self.db)
        self.assertTrue(upvote_res["success"])
        self.assertGreaterEqual(upvote_res["upvotes"], 2)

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
        sub_in = PushSubscriptionCreate(
            endpoint="https://fcm.googleapis.com/fcm/send/test-endpoint-123",
            p256dh="test_p256dh_key",
            auth="test_auth_secret",
            usn="1RM21CS001",
        )
        res = register_push_subscription(sub_in=sub_in, db=self.db)
        self.assertTrue(res["success"])

        # Idempotency / update test
        res2 = register_push_subscription(sub_in=sub_in, db=self.db)
        self.assertTrue(res2["success"])


if __name__ == "__main__":
    unittest.main()
