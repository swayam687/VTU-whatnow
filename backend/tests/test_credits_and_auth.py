"""
Unit tests for VTU WhatNow credit calculations, grading, authentication, and session security.
Uses standard Python unittest (zero extra dependencies).
"""

import sys
import unittest
from pathlib import Path

# Add backend directory to path
backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from app.services.vtu_credits import (
    get_course_credit_info,
    get_vtu_grade,
    calculate_student_credits_and_gpa,
)
from app.auth import (
    hash_password,
    verify_password,
    compute_pw_sig,
    create_session,
)


class MockMark:
    def __init__(self, subject_code: str, semester: str, total: int, status: str = "P"):
        self.subject_code = subject_code
        self.semester = semester
        self.total = total
        self.status = status


class TestVTUCredits(unittest.TestCase):
    def test_credit_lookup_and_ncmc(self):
        # 4-credit maths course
        credits, is_ncmc, _ = get_course_credit_info("1BMAT101")
        self.assertEqual(credits, 4)
        self.assertFalse(is_ncmc)

        # 4-credit standard applied maths
        credits, is_ncmc, _ = get_course_credit_info("BMATE101")
        self.assertEqual(credits, 4)
        self.assertFalse(is_ncmc)

        # Non-Credit Mandatory Course (1BICO107 - Constitution & Ethics)
        credits, is_ncmc, _ = get_course_credit_info("1BICO107")
        self.assertEqual(credits, 0)
        self.assertTrue(is_ncmc)

    def test_vtu_grade_boundaries(self):
        # Grade O (90-100) -> 10 points
        grade, point = get_vtu_grade(95, "P")
        self.assertEqual(grade, "O")
        self.assertEqual(point, 10)

        # Grade A+ (80-89) -> 9 points
        grade, point = get_vtu_grade(85, "P")
        self.assertEqual(grade, "A+")
        self.assertEqual(point, 9)

        # Grade P (40-49) -> 4 points
        grade, point = get_vtu_grade(45, "P")
        self.assertEqual(grade, "P")
        self.assertEqual(point, 4)

        # Fail (<40) -> 0 points
        grade, point = get_vtu_grade(35, "P")
        self.assertEqual(grade, "F")
        self.assertEqual(point, 0)

        # Status 'F' regardless of marks -> Fail
        grade, point = get_vtu_grade(55, "F")
        self.assertEqual(grade, "F")
        self.assertEqual(point, 0)

        # NCMC passed course -> PP
        grade, point = get_vtu_grade(75, "P", is_ncmc=True)
        self.assertEqual(grade, "PP")
        self.assertEqual(point, 0)

    def test_sgpa_cgpa_calculation(self):
        # 1st semester with two 4-credit courses (90 marks = 10 pts, 80 marks = 9 pts)
        # plus one NCMC course (1BICO107, 70 marks)
        marks = [
            MockMark("1BMAT101", "1", 90, "P"),  # 4 credits * 10 = 40 pts
            MockMark("1BPHY102", "1", 80, "P"),  # 4 credits * 9 = 36 pts
            MockMark("1BICO107", "1", 70, "P"),  # 0 credits (NCMC) = 0 pts
        ]
        result = calculate_student_credits_and_gpa(marks)
        # Total academic credits = 4 + 4 = 8
        self.assertEqual(result["total_credits"], 8)
        self.assertEqual(result["credits_earned"], 8)
        # Expected SGPA = (40 + 36) / 8 = 76 / 8 = 9.5
        self.assertAlmostEqual(result["sgpa"], 9.5, places=2)
        self.assertAlmostEqual(result["semesters"]["1"]["sgpa"], 9.5, places=2)
        self.assertAlmostEqual(result["cgpa"], 9.5, places=2)


class TestAuthenticationSecurity(unittest.TestCase):
    def test_password_hashing_and_verification(self):
        password = "secret_password_123"
        stored_hash = hash_password(password)
        self.assertTrue(stored_hash.startswith("sha256") or "$" in stored_hash)
        self.assertTrue(verify_password(password, stored_hash))
        self.assertFalse(verify_password("wrong_password", stored_hash))

    def test_session_signature_revocation(self):
        usn = "1RM25CS001"
        pw_hash_v1 = hash_password("first_password")
        token = create_session(usn, pw_hash_v1)

        # Session token contains USN, expiry timestamp, and signature tied to pw_hash_v1
        parts = token.split(":")
        self.assertEqual(len(parts), 4)
        self.assertEqual(parts[0], usn)
        exp_ts = int(parts[1])
        sig = parts[2]
        self.assertEqual(sig, compute_pw_sig(usn, pw_hash_v1, exp_ts))

        # When password changes to pw_hash_v2, old token signature no longer matches
        pw_hash_v2 = hash_password("new_disputed_password")
        sig_v2 = compute_pw_sig(usn, pw_hash_v2, exp_ts)
        self.assertNotEqual(sig, sig_v2)


class TestAbsentAndScraperRobustness(unittest.TestCase):
    def test_absent_and_not_eligible_tokens(self):
        from app.scraper.parser import parse_vtu_html
        html = """
        <table>
        <tr><td>Student Name</td><td>: TEST STUDENT</td></tr>
        <tr><td>University Seat Number</td><td>: 1RM23IS017</td></tr>
        </table>
        <table>
        <tr><td>Subject Code</td><td>Subject Name</td><td>Int</td><td>Ext</td><td>Tot</td><td>Result</td></tr>
        <tr><td>21CS51</td><td>Operating Systems</td><td>40</td><td>0</td><td>40</td><td>AB</td></tr>
        <tr><td>21CS52</td><td>Computer Networks</td><td>42</td><td>35</td><td>77</td><td>P</td></tr>
        <tr><td>21CS53</td><td>Database Systems</td><td>20</td><td>0</td><td>20</td><td>NE</td></tr>
        </table>
        """
        res = parse_vtu_html(html)
        marks_by_code = {m["subject_code"]: m for m in res["marks"]}
        # AB must be parsed as "A" (Absent), never defaulted to "P" (Pass)
        self.assertEqual(marks_by_code["21CS51"]["status"], "A")
        self.assertEqual(marks_by_code["21CS52"]["status"], "P")
        # NE (Not Eligible) must be parsed as "F" (Fail)
        self.assertEqual(marks_by_code["21CS53"]["status"], "F")

    def test_scrape_target_skips_absent_usn_and_completes(self):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from app.models import Base, ScrapeTarget, Mark, UserCaptchaLog
        from app.services.ondemand_scraper import OnDemandScraperManager

        engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(engine)
        Session = sessionmaker(bind=engine)
        db = Session()

        target = ScrapeTarget(
            start_usn="1RM23IS016",
            end_usn="1RM23IS018",
            vtu_link="https://results.vtu.ac.in",
            semester="5",
            status="PENDING",
            current_usn_index="1RM23IS016",
        )
        db.add(target)
        # IS016 has marks
        db.add(Mark(usn="1RM23IS016", subject_code="21CS51", semester="5", total=60, status="P"))
        # IS017 was logged as vtu_not_available (absent / no result)
        db.add(UserCaptchaLog(user_usn="1RM23IS001", target_usn="1RM23IS017", vtu_link="https://results.vtu.ac.in", action="vtu_not_available"))
        db.commit()

        mgr = OnDemandScraperManager()
        res = mgr.get_next_scrape_target(db)
        self.assertIsNotNone(res)
        self.assertEqual(res[1], "1RM23IS018")

        # Now mark IS018 as complete too
        db.add(Mark(usn="1RM23IS018", subject_code="21CS51", semester="5", total=70, status="P"))
        db.commit()

        next_res = mgr.get_next_scrape_target(db)
        self.assertIsNone(next_res)
        db.refresh(target)
        self.assertEqual(target.status, "COMPLETED")
        db.close()
        Base.metadata.drop_all(engine)
        engine.dispose()

    def test_session_chain_retried_flag(self):
        from unittest.mock import MagicMock
        from app.services.ondemand_scraper import OnDemandSession
        sess = OnDemandSession(
            session_id="test",
            usn="1RM25IS017",
            semester="1",
            context=MagicMock(),
            page=MagicMock(),
            target_url="https://vtu",
            student_usn="1RM25IS001",
            chain_retried=True,
        )
        self.assertTrue(sess.chain_retried)

        sess_default = OnDemandSession(
            session_id="test2",
            usn="1RM25IS017",
            semester="1",
            context=MagicMock(),
            page=MagicMock(),
            target_url="https://vtu",
            student_usn="1RM25IS001",
        )
        self.assertFalse(sess_default.chain_retried)


if __name__ == "__main__":
    unittest.main()
