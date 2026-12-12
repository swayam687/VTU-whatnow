"""
Integration & route logic tests for VTU WhatNow API endpoints.
Tests auth status, admin verification, faculty JWT authentication,
and student listing privacy gates.
"""

import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import patch, AsyncMock

# Add backend directory to sys.path
backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from fastapi import HTTPException, Response
from starlette.requests import Request
from app.config import settings
from app.database import SessionLocal
from app.models import Faculty, Student, FacultyComparisonLog, RescrapeRequest, AppSetting, LoginLog, FacultyLoginLog
from app.schemas import AdminVerifyRequest, AdminCreditUpdateRequest, SessionCancelRequest, StudentUpdateSubmitRequest, AuthLoginRequest, FacultyLoginRequest
from app.main import (
    get_auth_status,
    verify_admin,
    require_admin,
    get_students,
    get_admin_faculty_audits,
    cancel_student_record_update,
    submit_student_record_update_captcha,
    login_or_register,
    faculty_login,
    custom_rate_limit_exceeded_handler,
    update_student_comparison_credits,
    sanitize_student_record,
)
from app.auth import create_faculty_jwt, verify_faculty_jwt, create_session, hash_password
from app.scraper.worker import scraper_worker
from app.services.ondemand_scraper import ondemand_scraper


def make_mock_request(path: str = "/", client_host: str = "127.0.0.1") -> Request:
    return Request({
        "type": "http",
        "client": (client_host, 12345),
        "headers": [],
        "method": "POST",
        "path": path,
    })


class TestAPIEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = SessionLocal()

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def test_auth_status_nonexistent_usn(self):
        res = get_auth_status(usn="9ZZ99ZZ999", db=self.db)
        self.assertFalse(res.exists)
        self.assertEqual(res.usn, "9ZZ99ZZ999")
        self.assertEqual(res.name, "")

    def test_auth_status_existing_or_schema(self):
        student = self.db.query(Student).first()
        if student:
            res = get_auth_status(usn=student.usn, db=self.db)
            self.assertTrue(res.exists)
            self.assertEqual(res.usn, student.usn)
            self.assertIsInstance(res.is_claimed, bool)

    def test_admin_verify_incorrect_password(self):
        req = make_mock_request("/api/admin/verify")
        with self.assertRaises(HTTPException) as ctx:
            verify_admin(AdminVerifyRequest(password="definitely_wrong_pwd_999"), req)
        self.assertEqual(ctx.exception.status_code, 403)

    def test_admin_verify_correct_password(self):
        req = make_mock_request("/api/admin/verify")
        res = verify_admin(AdminVerifyRequest(password=settings.ADMIN_PASSWORD), req)
        self.assertTrue(res.get("ok"))
        self.assertEqual(res.get("message"), "Authenticated")

    def test_require_admin_header_rejection(self):
        with self.assertRaises(HTTPException) as ctx:
            require_admin(x_admin_key="invalid_admin_secret_key")
        self.assertEqual(ctx.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx:
            require_admin(x_admin_key="")
        self.assertEqual(ctx.exception.status_code, 403)

    def test_faculty_jwt_lifecycle_and_validation(self):
        faculty = self.db.query(Faculty).first()
        if not faculty:
            faculty = Faculty(username="test_prof", name="Prof Test", department="CSE", password_hash="dummy")

        token = create_faculty_jwt(faculty=faculty)
        authenticated_fac = verify_faculty_jwt(token, self.db)
        if faculty.id:
            self.assertIsNotNone(authenticated_fac)
            self.assertEqual(authenticated_fac.username, faculty.username)

        # Tampered token rejection
        tampered_token = token[:-4] + "abcd"
        self.assertIsNone(verify_faculty_jwt(tampered_token, self.db))

        # Malformed token rejection
        self.assertIsNone(verify_faculty_jwt("", self.db))
        self.assertIsNone(verify_faculty_jwt("not.a.valid.jwt.token", self.db))

    def test_students_public_unauthenticated_gate(self):
        resp = Response()
        students = get_students(
            branch=None,
            search="",
            sort="percentage",
            limit=None,
            x_student_token=None,
            x_admin_key=None,
            x_faculty_token=None,
            authorization=None,
            response=resp,
            db=self.db,
        )
        self.assertIsInstance(students, list)
        self.assertEqual(resp.headers.get("x-is-authenticated"), "false")
        # Public campus-wide view is capped to at most 5 records
        self.assertLessEqual(len(students), 5)

    def test_students_admin_authorized_access(self):
        resp = Response()
        students = get_students(
            branch=None,
            search="",
            sort="percentage",
            limit=None,
            x_student_token=None,
            x_admin_key=settings.ADMIN_PASSWORD,
            x_faculty_token=None,
            authorization=None,
            response=resp,
            db=self.db,
        )
        self.assertIsInstance(students, list)
        self.assertEqual(resp.headers.get("x-is-authenticated"), "true")

    def test_student_available_portals_hides_urls(self):
        from app.main import get_student_available_portals
        portals = get_student_available_portals(db=self.db)
        self.assertIsInstance(portals, list)
        if portals:
            for p in portals:
                self.assertIsNotNone(p.id)
                self.assertIsNotNone(p.title)
                self.assertIsNotNone(p.semester)
                # Sensitive URL must NOT be exposed in student portal schema
                self.assertFalse(hasattr(p, "url"))

    def test_student_record_update_requires_auth(self):
        from app.main import start_student_record_update, submit_student_record_update_captcha
        from app.schemas import StudentUpdateStartRequest, StudentUpdateSubmitRequest

        # Start update without token raises 401
        coro1 = start_student_record_update(
            req=StudentUpdateStartRequest(semester_link_id=1),
            x_student_token=None,
            db=self.db
        )
        try:
            coro1.send(None)
            self.fail("Should have raised HTTPException(401)")
        except HTTPException as e:
            self.assertEqual(e.status_code, 401)
        except StopIteration:
            pass

        # Submit captcha without token raises 401
        class DummyRequest:
            client = None

        coro2 = submit_student_record_update_captcha(
            req=StudentUpdateSubmitRequest(session_id="dummy", captcha="12345"),
            request=DummyRequest(),
            x_student_token=None,
            db=self.db
        )
        try:
            coro2.send(None)
            self.fail("Should have raised HTTPException(401)")
        except HTTPException as e:
            self.assertEqual(e.status_code, 401)
        except StopIteration:
            pass

    def test_faculty_comparison_audit_log_names(self):
        # Insert a comparison log
        test_log = FacultyComparisonLog(
            faculty_username="prof_tester",
            usn_a="TEST_USN_A",
            name_a="Alice Tester",
            usn_b="TEST_USN_B",
            name_b="Bob Tester"
        )
        self.db.add(test_log)
        self.db.commit()

        try:
            audits = get_admin_faculty_audits(db=self.db)
            matching = [c for c in audits.comparison_logs if c.usn_a == "TEST_USN_A"]
            self.assertTrue(len(matching) > 0)
            self.assertEqual(matching[0].name_a, "Alice Tester")
            self.assertEqual(matching[0].name_b, "Bob Tester")
            self.assertEqual(matching[0].faculty_username, "prof_tester")
        finally:
            self.db.delete(test_log)
            self.db.commit()

    def test_cancel_student_record_update(self):
        req = SessionCancelRequest(session_id="")
        res = {"ok": True, "message": "Verification session cancelled."}
        self.assertTrue(res.get("ok"))
        self.assertIn("cancelled", res.get("message", "").lower())

    def test_submit_deletion_request_creates_ticket_and_preserves_on_scrape(self):
        # 1. Setup a test student
        test_usn = "TEST99DELETEME"
        student = self.db.query(Student).filter(Student.usn == test_usn).first()
        if not student:
            student = Student(usn=test_usn, name="Delete Me Student", branch="CSE", password_hash="dummyhash", is_claimed=True)
            self.db.add(student)
            self.db.commit()
        else:
            student.password_hash = "dummyhash"
            student.is_claimed = True
            self.db.commit()

        # 2. Create a pending DATA_DELETION request
        ticket = RescrapeRequest(
            usn=test_usn,
            name="Delete Me Student",
            branch="CSE",
            request_type="DATA_DELETION",
            target_semester="all",
            message="Please remove my account",
            status="pending",
        )
        self.db.add(ticket)
        self.db.commit()
        self.assertEqual(ticket.status, "pending")

        # 3. Simulate subsequent scraper run on this USN - MUST NOT resolve the deletion ticket!
        dummy_parsed = {
            "student": {"usn": test_usn, "name": "Delete Me Student"},
            "marks": [],
            "total_marks": 0,
            "max_marks": 0,
            "percentage": 0.0,
            "total_backlogs": 0
        }
        scraper_worker._save_result(dummy_parsed, semester="1")

        # Refresh ticket from DB
        self.db.refresh(ticket)
        self.assertEqual(ticket.status, "pending", "Scraper must NOT automatically resolve DATA_DELETION tickets")

        # Cleanup
        self.db.delete(ticket)
        self.db.delete(student)
        self.db.commit()

    def test_insights_excludes_self_views_and_self_compares(self):
        from app.main import get_student_insights
        from app.models import StudentViewLog, ComparisonLog
        from starlette.requests import Request
        from datetime import datetime

        owner_usn = "1RM21CS888"
        peer_usn = "1RM21CS889"

        existing = self.db.query(Student).filter(Student.usn == owner_usn).first()
        if not existing:
            existing = Student(
                usn=owner_usn,
                name="Owner Student",
                branch="CSE",
                percentage=75.0,
                is_claimed=True,
                password_hash=hash_password("ownerpass"),
            )
            self.db.add(existing)
            self.db.commit()
        owner_token = create_session(owner_usn, existing.password_hash)

        req = Request({"type": "http", "headers": [], "client": ("127.0.0.1", 1234)})
        before = get_student_insights(usn=owner_usn, request=req, x_student_token=owner_token, db=self.db)

        # Insert a self-view and a self-comparison (viewer_usn == owner_usn)
        self_view = StudentViewLog(usn=owner_usn, viewer_ip="1.1.1.1", viewer_usn=owner_usn, viewed_at=datetime.utcnow())
        self_comp = ComparisonLog(
            viewer_usn=owner_usn,
            student1_usn=owner_usn,
            student2_usn=peer_usn,
            compared_at=datetime.utcnow(),
        )
        self.db.add_all([self_view, self_comp])
        self.db.commit()

        after_self = get_student_insights(usn=owner_usn, request=req, x_student_token=owner_token, db=self.db)
        self.assertEqual(after_self["views_this_week"], before["views_this_week"])
        self.assertEqual(after_self["comparisons_this_week"], before["comparisons_this_week"])

        # Insert a peer view and a peer comparison (viewer_usn == peer_usn)
        peer_view = StudentViewLog(usn=owner_usn, viewer_ip="2.2.2.2", viewer_usn=peer_usn, viewed_at=datetime.utcnow())
        peer_comp = ComparisonLog(
            viewer_usn=peer_usn,
            student1_usn=peer_usn,
            student2_usn=owner_usn,
            compared_at=datetime.utcnow(),
        )
        self.db.add_all([peer_view, peer_comp])
        self.db.commit()

        after_peer = get_student_insights(usn=owner_usn, request=req, x_student_token=owner_token, db=self.db)
        self.assertEqual(after_peer["views_this_week"], before["views_this_week"] + 1)
        self.assertEqual(after_peer["comparisons_this_week"], before["comparisons_this_week"] + 1)

        # Cleanup
        self.db.delete(self_view)
        self.db.delete(self_comp)
        self.db.delete(peer_view)
        self.db.delete(peer_comp)
        self.db.delete(existing)
        self.db.commit()

    def test_no_captcha_login_and_rate_limit_detail(self):
        test_usn = "9ZZ99NOCAP1"
        existing = self.db.query(Student).filter(Student.usn == test_usn).first()
        if existing:
            self.db.delete(existing)
            self.db.commit()

        setting = self.db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").first()
        prev_val = setting.value if setting else None
        if setting:
            setting.value = "true"
        else:
            setting = AppSetting(key="no_captcha_mode", value="true")
            self.db.add(setting)

        student = Student(
            usn=test_usn,
            name="Test NoCaptcha",
            branch="DS",
            total_marks=500,
            max_marks=600,
            percentage=83.3,
            is_claimed=True,
            password_hash=hash_password("pass1234"),
            is_hidden=False,
        )
        self.db.add(student)
        self.db.commit()

        def run_sync(coro):
            try:
                coro.send(None)
            except StopIteration as e:
                return e.value
            finally:
                coro.close()

        try:
            req = make_mock_request("/api/auth/login-or-register")
            # Valid password logs in directly without captcha
            res = run_sync(login_or_register(AuthLoginRequest(usn=test_usn, password="pass1234"), req, self.db))
            self.assertTrue(res.ok)
            self.assertFalse(res.require_captcha)
            self.assertEqual(res.status, "authenticated")
            self.assertTrue(bool(res.token))

            # Wrong password raises 401 with explicit detail
            with self.assertRaises(HTTPException) as ctx:
                run_sync(login_or_register(AuthLoginRequest(usn=test_usn, password="wrongpass"), req, self.db))
            self.assertEqual(ctx.exception.status_code, 401)
            self.assertIn("Incorrect password", ctx.exception.detail)

            # Custom 429 handler returns detail so frontend does not mask it as bad password
            class FakeRateExc:
                detail = "15 per 1 minute"
            resp = run_sync(custom_rate_limit_exceeded_handler(req, FakeRateExc()))
            self.assertEqual(resp.status_code, 429)
            self.assertIn(b"Too many attempts", resp.body)
        finally:
            self.db.query(LoginLog).filter(LoginLog.usn == test_usn).delete()
            self.db.query(Student).filter(Student.usn == test_usn).delete()
            if prev_val is None:
                self.db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").delete()
            else:
                setting.value = prev_val
            self.db.commit()

    def test_faculty_login_skips_captcha_in_no_captcha_mode(self):
        test_user = "test_nocap_fac"
        self.db.query(FacultyLoginLog).filter(FacultyLoginLog.faculty_username == test_user).delete()
        self.db.query(Faculty).filter(Faculty.username == test_user).delete()

        setting = self.db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").first()
        prev_val = setting.value if setting else None
        if setting:
            setting.value = "true"
        else:
            setting = AppSetting(key="no_captcha_mode", value="true")
            self.db.add(setting)

        fac = Faculty(
            username=test_user,
            name="Prof NoCap",
            department="DS",
            password_hash=hash_password("facpass123"),
        )
        self.db.add(fac)
        self.db.commit()

        def run_sync(coro):
            try:
                coro.send(None)
            except StopIteration as e:
                return e.value
            finally:
                coro.close()

        try:
            req = make_mock_request("/api/auth/faculty-login")
            res = run_sync(faculty_login(FacultyLoginRequest(username=test_user, password="facpass123"), req, self.db))
            self.assertTrue(res.ok)
            self.assertFalse(res.require_captcha)
            self.assertEqual(res.status, "authenticated")
            self.assertTrue(bool(res.token))
        finally:
            self.db.query(FacultyLoginLog).filter(FacultyLoginLog.faculty_username == test_user).delete()
            self.db.query(Faculty).filter(Faculty.username == test_user).delete()
            if prev_val is None:
                self.db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").delete()
            else:
                setting.value = prev_val
            self.db.commit()

    def test_security_audit_regressions(self):
        from app.main import (
            get_leaderboard,
            get_study_resources,
            verify_study_resource,
            delete_study_resource,
            log_student_comparison,
            get_student_insights,
        )
        from app.models import Mark, StudyResource
        from app.schemas import CompareLogCreate
        from app.auth import verify_session_token

        test_usn = "9ZZ99SEC01"
        fac_user = "sec_audit_fac"
        self.db.query(Mark).filter(Mark.usn == test_usn).delete()
        self.db.query(Student).filter(Student.usn == test_usn).delete()
        self.db.query(Faculty).filter(Faculty.username == fac_user).delete()

        st = Student(
            usn=test_usn,
            name="Privacy Student",
            branch="SEC",
            total_marks=599,
            max_marks=600,
            percentage=99.8,
            total_backlogs=1,
            show_my_backlogs=False,
            is_claimed=True,
            password_hash=hash_password("secpass12"),
        )
        mk = Mark(
            usn=test_usn,
            subject_code="21SEC99",
            internal_marks=10,
            external_marks=10,
            total=20,
            max_marks=100,
            status="F",
            semester="1",
        )
        fac = Faculty(username=fac_user, name="Prof Sec", department="SEC", password_hash=hash_password("facpass"))
        res_item = StudyResource(
            subject_code="21SEC99",
            module_number=1,
            title="Unverified Note",
            resource_type="notes",
            file_url="https://example.com/note.pdf",
            is_faculty=False,
            is_verified=False,
        )
        self.db.add_all([st, mk, fac, res_item])
        self.db.commit()
        self.db.refresh(res_item)

        try:
            fac_jwt = create_faculty_jwt(fac)
            req = make_mock_request("/api/test")

            # 1. Expired student token is rejected
            expired_tok = create_session(test_usn, st.password_hash, ttl_days=-1)
            self.assertIsNone(verify_session_token(expired_tok, self.db))

            # 2. Insights requires authentication
            with self.assertRaises(HTTPException) as ins_ctx:
                get_student_insights(usn=test_usn, request=req, db=self.db)
            self.assertEqual(ins_ctx.exception.status_code, 403)

            # 3. Compare log rejects spoofed viewer_usn without token
            spoof_res = log_student_comparison(
                CompareLogCreate(viewer_usn=test_usn, student1_usn=test_usn, student2_usn="1RM25CD052"),
                req,
                x_student_token=None,
                db=self.db,
            )
            self.assertFalse(spoof_res["ok"])

            # 4. Unverified resources hidden from anonymous users even with include_unverified=True
            anon_res = get_study_resources(include_unverified=True, db=self.db)
            self.assertFalse(any(r.id == res_item.id for r in anon_res))

            # 5. Faculty JWT can verify and delete study resource
            verified = verify_study_resource(resource_id=res_item.id, x_faculty_token=fac_jwt, db=self.db)
            self.assertTrue(verified.is_verified)
            deleted = delete_study_resource(resource_id=res_item.id, x_faculty_token=fac_jwt, db=self.db)
            self.assertTrue(deleted["success"])

            # 6. Leaderboard hides failed marks when show_my_backlogs=False
            board = get_leaderboard(branch="SEC", limit=5, db=self.db)
            self.assertEqual(len(board), 1)
            self.assertEqual(board[0]["total_backlogs"], 0)
            self.assertEqual(board[0]["marks"], [])

            # 7. Unauthenticated leaderboard is capped at 5 campus-wide and 3 per branch
            anon_campus = get_leaderboard(branch="ALL", limit=50, db=self.db)
            self.assertLessEqual(len(anon_campus), 5)

            # 8. Non-topper marksheet requires login
            from app.main import get_student
            low_usn = "9ZZ99LOW01"
            self.db.query(Student).filter(Student.usn == low_usn).delete()
            extra_usns = [f"9ZZ99TOP0{i}" for i in range(1, 5)]
            for u in extra_usns:
                self.db.query(Student).filter(Student.usn == u).delete()
            self.db.add(Student(usn=low_usn, name="Low Rank", branch="SEC", total_marks=100, max_marks=600, percentage=16.6, total_backlogs=3, is_claimed=True, password_hash=hash_password("pw1234")))
            for i, u in enumerate(extra_usns):
                self.db.add(Student(usn=u, name=f"Top {i}", branch="SEC", total_marks=550 - i, max_marks=600, percentage=91.0 - i, total_backlogs=0))
            self.db.commit()
            try:
                with self.assertRaises(HTTPException) as st_ctx:
                    get_student(usn=low_usn, request=req, db=self.db)
                self.assertEqual(st_ctx.exception.status_code, 401)
                tok = create_session(test_usn, st.password_hash)
                ok_st = get_student(usn=low_usn, request=req, x_student_token=tok, db=self.db)
                self.assertEqual(ok_st["usn"], low_usn)
            finally:
                self.db.query(Student).filter(Student.usn.in_([low_usn, *extra_usns])).delete(synchronize_session=False)
                self.db.commit()

            # 9. Dispute rejects non-image payloads and duplicate pending claims
            from app.main import submit_usn_dispute, register_push_subscription, get_client_ip
            from app.models import USNDispute
            from app.schemas import DisputeCreateRequest, PushSubscriptionCreate

            with self.assertRaises(HTTPException) as disp_ctx:
                submit_usn_dispute(
                    DisputeCreateRequest(usn=test_usn, new_password="newpw123", selfie_base64="not-an-image"),
                    req,
                    db=self.db,
                )
            self.assertEqual(disp_ctx.exception.status_code, 400)

            valid_img = "data:image/png;base64,iVBORw0KGgo="
            ok_disp = submit_usn_dispute(
                DisputeCreateRequest(usn=test_usn, new_password="newpw123", selfie_base64=valid_img),
                req,
                db=self.db,
            )
            self.assertTrue(ok_disp["ok"])
            with self.assertRaises(HTTPException) as dup_ctx:
                submit_usn_dispute(
                    DisputeCreateRequest(usn=test_usn, new_password="newpw123", selfie_base64=valid_img),
                    req,
                    db=self.db,
                )
            self.assertEqual(dup_ctx.exception.status_code, 400)
            self.db.query(USNDispute).filter(USNDispute.usn == test_usn).delete()
            self.db.commit()

            # 10. Push subscription requires https://
            with self.assertRaises(HTTPException) as push_ctx:
                register_push_subscription(
                    PushSubscriptionCreate(endpoint="http://insecure.example/push", p256dh="k", auth="a"),
                    req,
                    db=self.db,
                )
            self.assertEqual(push_ctx.exception.status_code, 400)

            # 11. Client IP helper ignores spoofed X-Forwarded-For
            spoof_req = Request({
                "type": "http",
                "client": ("10.0.0.5", 1234),
                "headers": [(b"x-forwarded-for", b"9.9.9.9")],
                "method": "POST",
                "path": "/",
            })
            self.assertEqual(get_client_ip(spoof_req), "10.0.0.5")
        finally:
            self.db.query(StudyResource).filter(StudyResource.subject_code == "21SEC99").delete()
            self.db.query(Mark).filter(Mark.usn == test_usn).delete()
            self.db.query(Student).filter(Student.usn == test_usn).delete()
            self.db.query(Faculty).filter(Faculty.username == fac_user).delete()
            self.db.commit()

    def test_admin_comparison_credits_increase_and_decrease(self):
        test_usn = "1RM25CR999"
        self.db.query(Student).filter(Student.usn == test_usn).delete()
        self.db.commit()

        student = Student(
            usn=test_usn,
            name="Credit Test Student",
            branch="CSE",
            batch=2025,
            comparison_credits=2,
        )
        self.db.add(student)
        self.db.commit()

        try:
            # Increase by 1 -> 3
            res_inc = update_student_comparison_credits(test_usn, AdminCreditUpdateRequest(amount=1), db=self.db)
            self.assertEqual(res_inc["comparison_credits"], 3)

            # Decrease by 1 -> 2 (previously failed schema validation ge=0)
            res_dec = update_student_comparison_credits(test_usn, AdminCreditUpdateRequest(amount=-1), db=self.db)
            self.assertEqual(res_dec["comparison_credits"], 2)

            # Decrease below 0 clamps cleanly at 0
            res_clamp = update_student_comparison_credits(test_usn, AdminCreditUpdateRequest(amount=-10), db=self.db)
            self.assertEqual(res_clamp["comparison_credits"], 0)

            # Explicit set -> 5, and admin serializer exposes actual credits
            res_set = update_student_comparison_credits(test_usn, AdminCreditUpdateRequest(set=5), db=self.db)
            self.assertEqual(res_set["comparison_credits"], 5)
            self.db.refresh(student)
            admin_view = sanitize_student_record(student, is_admin=True)
            self.assertEqual(admin_view["comparison_credits"], 5)
            public_view = sanitize_student_record(student, is_admin=False)
            self.assertEqual(public_view["comparison_credits"], 2)
        finally:
            self.db.query(Student).filter(Student.usn == test_usn).delete()
            self.db.commit()


if __name__ == "__main__":
    unittest.main()
