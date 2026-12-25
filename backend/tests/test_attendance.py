import sys
import unittest
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request
from fastapi import BackgroundTasks, HTTPException

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app.models import Base, AttendanceCalcLog, Student, AttendanceShareInvite
from app.schemas import (
    AttendanceCalcLogCreate,
    AttendanceShareCreate,
    AttendanceShareCredential,
    AttendanceShareInboxRequest,
)
from app.main import (
    log_attendance_calculation,
    get_admin_attendance_logs,
    delete_admin_attendance_log,
    clear_all_admin_logs,
    suggest_attendance_student,
    verify_attendance_student,
    create_attendance_share_invite,
    get_attendance_share_inbox,
)


def make_mock_request(path: str = "/api/attendance/log") -> Request:
    return Request({
        "type": "http",
        "client": ("127.0.0.1", 12345),
        "headers": [],
        "method": "POST",
        "path": path,
    })


class TestAttendanceCalculatorEndpoints(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_log_and_fetch_attendance_entry(self):
        req = make_mock_request()
        payload = AttendanceCalcLogCreate(
            student_name="Swayam",
            branch="ds",
            input_mode="percentage",
            attended_classes=95,
            total_classes=100,
            current_attendance=95.0,
            target_attendance=75.0,
            action="skip",
            classes_count=26,
        )
        res = log_attendance_calculation(request=req, req=payload, background_tasks=BackgroundTasks(), x_student_token=None, db=self.db)
        self.assertTrue(res["ok"])
        entry_id = res["id"]

        # Duplicate within 10s should debounce cleanly
        dup_res = log_attendance_calculation(request=req, req=payload, background_tasks=BackgroundTasks(), x_student_token=None, db=self.db)
        self.assertTrue(dup_res["ok"])
        self.assertTrue(dup_res.get("deduplicated"))

        admin_view = get_admin_attendance_logs(db=self.db)
        self.assertEqual(admin_view["total_entries"], 1)
        row = admin_view["logs"][0]
        self.assertEqual(row["student_name"], "Swayam")
        self.assertEqual(row["branch"], "DS")
        self.assertEqual(row["current_attendance"], 95.0)
        self.assertEqual(row["target_attendance"], 75.0)
        self.assertEqual(row["action"], "skip")
        self.assertEqual(row["classes_count"], 26)
        self.assertEqual(row["ip_address"], "127.0.0.1")

        del_res = delete_admin_attendance_log(log_id=entry_id, db=self.db)
        self.assertTrue(del_res["ok"])
        self.assertEqual(get_admin_attendance_logs(db=self.db)["total_entries"], 0)

    def test_validation_rejects_out_of_range_attendance(self):
        req = make_mock_request()
        bad_payload = AttendanceCalcLogCreate(
            student_name="Test",
            branch="CSE",
            current_attendance=105.0,
            target_attendance=75.0,
            action="skip",
            classes_count=5,
        )
        with self.assertRaises(HTTPException) as ctx:
            log_attendance_calculation(request=req, req=bad_payload, background_tasks=BackgroundTasks(), x_student_token=None, db=self.db)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_clear_attendance_logs(self):
        req = make_mock_request()
        payload = AttendanceCalcLogCreate(
            student_name="Aarav",
            branch="CSE",
            current_attendance=68.0,
            target_attendance=75.0,
            action="attend",
            classes_count=28,
        )
        log_attendance_calculation(request=req, req=payload, background_tasks=BackgroundTasks(), x_student_token=None, db=self.db)
        self.assertEqual(self.db.query(AttendanceCalcLog).count(), 1)

        clear_res = clear_all_admin_logs(log_type="attendance", db=self.db)
        self.assertTrue(clear_res["ok"])
        self.assertEqual(clear_res["deleted"]["attendance_logs"], 1)
        self.assertEqual(self.db.query(AttendanceCalcLog).count(), 0)

    def test_suggest_attendance_student(self):
        self.db.add_all([
            Student(usn="1RM25DS001", name="Swayam Jain", branch="DS", is_hidden=False),
            Student(usn="1RM25CS002", name="Swayam Sharma", branch="CSE", is_hidden=False),
            Student(usn="1RM25CS003", name="Hidden Student", branch="CSE", is_hidden=True),
        ])
        self.db.commit()

        req = make_mock_request("/api/attendance/suggest-student")
        too_short = suggest_attendance_student(request=req, q="s", db=self.db)
        self.assertEqual(too_short["suggestions"], [])

        res = suggest_attendance_student(request=req, q="sway", db=self.db)
        self.assertEqual(len(res["suggestions"]), 2)
        self.assertEqual(res["suggestions"][0]["name"], "Swayam Jain")
        self.assertEqual(res["suggestions"][0]["branch"], "DS")

        hidden_res = suggest_attendance_student(request=req, q="hidden", db=self.db)
        self.assertEqual(hidden_res["suggestions"], [])

    def test_verify_attendance_student(self):
        self.db.add_all([
            Student(usn="1RM25DS001", name="Swayam Jain", branch="DS", is_hidden=False),
            Student(usn="1RM25CS002", name="Swayam Jain", branch="CSE", is_hidden=False),
            Student(usn="1RM25CS003", name="Hidden Student", branch="CSE", is_hidden=True),
        ])
        self.db.commit()

        req = make_mock_request("/api/attendance/verify-student")
        self.assertFalse(verify_attendance_student(request=req, name="NotARealPerson", branch="", db=self.db)["exists"])
        self.assertFalse(verify_attendance_student(request=req, name="Hidden Student", branch="", db=self.db)["exists"])

        match_ds = verify_attendance_student(request=req, name="swayam jain", branch="DS", db=self.db)
        self.assertTrue(match_ds["exists"])
        self.assertEqual(match_ds["name"], "Swayam Jain")
        self.assertEqual(match_ds["branch"], "DS")

        match_cse = verify_attendance_student(request=req, name="Swayam Jain", branch="CSE", db=self.db)
        self.assertTrue(match_cse["exists"])
        self.assertEqual(match_cse["branch"], "CSE")

    def test_share_invite_and_private_friend_inbox(self):
        req = make_mock_request("/api/attendance/share")
        invite_res = create_attendance_share_invite(
            request=req,
            req=AttendanceShareCreate(
                owner_name="Swayam",
                owner_branch="DS",
                target_attendance=75.0,
                owner_classes_count=26,
                owner_action="skip",
            ),
            x_student_token=None,
            db=self.db,
        )
        self.assertTrue(invite_res["ok"])
        share_code = invite_res["share_code"]
        owner_token = invite_res["owner_token"]

        # Friend uses the share_code
        friend_log = AttendanceCalcLogCreate(
            student_name="Rohan",
            branch="CSE",
            input_mode="percentage",
            attended_classes=88,
            total_classes=100,
            current_attendance=88.0,
            target_attendance=75.0,
            action="skip",
            classes_count=17,
            ref_code=share_code,
        )
        log_res = log_attendance_calculation(
            request=make_mock_request(),
            req=friend_log,
            background_tasks=BackgroundTasks(),
            x_student_token=None,
            db=self.db,
        )
        self.assertTrue(log_res["ok"])

        # Wrong owner_token cannot read friend's result
        wrong_inbox = get_attendance_share_inbox(
            request=make_mock_request("/api/attendance/share/inbox"),
            req=AttendanceShareInboxRequest(
                shares=[AttendanceShareCredential(share_code=share_code, owner_token="wrong_token")]
            ),
            x_student_token=None,
            db=self.db,
        )
        self.assertEqual(wrong_inbox["friends"], [])

        # Valid owner_token sees Rohan's bunk count
        valid_inbox = get_attendance_share_inbox(
            request=make_mock_request("/api/attendance/share/inbox"),
            req=AttendanceShareInboxRequest(
                shares=[AttendanceShareCredential(share_code=share_code, owner_token=owner_token)]
            ),
            x_student_token=None,
            db=self.db,
        )
        self.assertEqual(len(valid_inbox["friends"]), 1)
        self.assertEqual(valid_inbox["friends"][0]["friend_name"], "Rohan")
        self.assertEqual(valid_inbox["friends"][0]["branch"], "CSE")
        self.assertEqual(valid_inbox["friends"][0]["classes_count"], 17)
        self.assertEqual(valid_inbox["friends"][0]["action"], "skip")


if __name__ == "__main__":
    unittest.main()
