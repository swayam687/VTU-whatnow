import sys
import unittest
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from unittest.mock import patch
from app.config import settings
from app.main import (
    create_study_resource,
    delete_study_resource,
    get_study_resources,
    restore_study_resource,
    trigger_resource_sync,
    update_study_resource,
)
from app.models import Base, StudyResource
from app.schemas import StudyResourceCreate, StudyResourceSyncItem, StudyResourceSyncRequest, StudyResourceUpdate
from app.services.resource_health import (
    _inspect_body_for_dead_drive,
    check_existing_resources_health,
    compute_source_hash,
    infer_subject_metadata,
    normalize_resource_url,
)
from app.services.resource_sync import sync_resource_items


class TestResourcePipelineServices(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_url_normalization_and_hashing(self):
        u1 = "https://Drive.Google.com/file/d/abc123/view/?utm_source=chat&usp=sharing"
        u2 = "https://drive.google.com/file/d/abc123/view?usp=sharing"
        self.assertEqual(normalize_resource_url(u1), normalize_resource_url(u2))
        self.assertEqual(compute_source_hash(u1), compute_source_hash(u2))

    def test_infer_subject_metadata(self):
        self.assertEqual(infer_subject_metadata("1BPHYS102"), (1, "P-CYCLE"))
        self.assertEqual(infer_subject_metadata("1BCHES202"), (1, "C-CYCLE"))
        self.assertEqual(infer_subject_metadata("BCS301"), (2, "CSE"))
        self.assertEqual(infer_subject_metadata("BCD402"), (2, "DS"))
        self.assertEqual(infer_subject_metadata("21CS51"), (3, "CSE"))

    def test_google_drive_dead_body_detection(self):
        self.assertIsNotNone(
            _inspect_body_for_dead_drive(b"<html>Sorry, the file you have requested does not exist.</html>")
        )
        self.assertIsNotNone(
            _inspect_body_for_dead_drive(b"<html>You need access to view this file</html>")
        )
        self.assertIsNone(_inspect_body_for_dead_drive(b"<html>Module 1 Notes PDF Preview</html>"))

    def test_sync_respects_deleted_blocklist_and_replaces_broken(self):
        deleted_url = "https://drive.google.com/file/d/deleted1/view"
        self.db.add(
            StudyResource(
                subject_code="BCS301",
                module_number=1,
                title="Old Deleted Note",
                resource_type="notes",
                file_url=deleted_url,
                source="EXTERNAL_SYNC",
                status="DELETED_BY_FACULTY",
                is_verified=False,
                source_hash=compute_source_hash(deleted_url),
                year=2,
                cycle_or_branch="CSE",
                scheme="2022",
            )
        )

        broken_url = "https://drive.google.com/file/d/broken1/view"
        broken_res = StudyResource(
            subject_code="BCS302",
            module_number=2,
            title="Broken Mod 2 Notes",
            resource_type="notes",
            file_url=broken_url,
            source="EXTERNAL_SYNC",
            status="BROKEN",
            is_verified=False,
            source_hash=compute_source_hash(broken_url),
            year=2,
            cycle_or_branch="CSE",
            scheme="2022",
            last_error="HTTP 404",
        )
        self.db.add(broken_res)
        self.db.commit()

        healthy_checker = lambda _u: {"healthy": True, "status_code": 200, "error": None, "checked_at": None}
        stats = sync_resource_items(
            self.db,
            [
                # Should be skipped permanently because DELETED_BY_FACULTY
                {
                    "subject_code": "BCS301",
                    "module_number": 1,
                    "title": "Re-scraped Deleted Note",
                    "resource_type": "notes",
                    "file_url": deleted_url,
                    "scheme": "2022",
                },
                # Should auto-replace the BROKEN BCS302 Mod 2 note
                {
                    "subject_code": "BCS302",
                    "module_number": 2,
                    "title": "Fresh Mod 2 Notes",
                    "resource_type": "notes",
                    "file_url": "https://drive.google.com/file/d/replacement2/view",
                    "scheme": "2022",
                },
                # Should insert as PENDING_REVIEW
                {
                    "subject_code": "1BPHYS102",
                    "module_number": 1,
                    "title": "Physics Module 1",
                    "resource_type": "notes",
                    "file_url": "https://drive.google.com/file/d/brandnew3/view",
                    "scheme": "2025",
                },
            ],
            auto_approve=False,
            check_links=True,
            delay_seconds=0,
            checker=healthy_checker,
        )

        self.assertEqual(stats["skipped_deleted"], 1)
        self.assertEqual(stats["replaced_broken"], 1)
        self.assertEqual(stats["inserted"], 1)

        self.db.refresh(broken_res)
        self.assertEqual(broken_res.file_url, "https://drive.google.com/file/d/replacement2/view")
        self.assertEqual(broken_res.status, "PENDING_REVIEW")
        self.assertIsNone(broken_res.last_error)

        inserted = self.db.query(StudyResource).filter(StudyResource.subject_code == "1BPHYS102").first()
        self.assertIsNotNone(inserted)
        self.assertEqual(inserted.year, 1)
        self.assertEqual(inserted.cycle_or_branch, "P-CYCLE")
        self.assertEqual(inserted.status, "PENDING_REVIEW")
        self.assertFalse(inserted.is_verified)

    def test_health_checker_marks_broken_and_recovers(self):
        res = StudyResource(
            subject_code="BCS303",
            module_number=1,
            title="OS Module 1",
            resource_type="notes",
            file_url="https://example.com/os-mod1.pdf",
            source="FACULTY_UPLOAD",
            status="ACTIVE",
            is_verified=True,
            year=2,
            cycle_or_branch="CSE",
            scheme="2022",
        )
        self.db.add(res)
        self.db.commit()

        # First check fails -> marked BROKEN & hidden from students
        r1 = check_existing_resources_health(
            self.db,
            delay_seconds=0,
            checker=lambda _u: {"healthy": False, "status_code": 404, "error": "HTTP 404", "checked_at": None},
        )
        self.assertEqual(r1["marked_broken"], 1)
        self.db.refresh(res)
        self.assertEqual(res.status, "BROKEN")
        self.assertFalse(res.is_verified)
        self.assertEqual(res.http_status, 404)

        # Second check succeeds -> recovered to ACTIVE
        r2 = check_existing_resources_health(
            self.db,
            delay_seconds=0,
            checker=lambda _u: {"healthy": True, "status_code": 200, "error": None, "checked_at": None},
        )
        self.assertEqual(r2["recovered"], 1)
        self.db.refresh(res)
        self.assertEqual(res.status, "ACTIVE")
        self.assertTrue(res.is_verified)
        self.assertIsNone(res.last_error)

    def test_cumulative_year_cycle_filtering_and_soft_delete_api(self):
        # Seed Year 1 P-CYCLE, Year 1 C-CYCLE, Year 2 CSE, Year 2 ECE
        self.db.add_all([
            StudyResource(
                subject_code="1BPHYS102", module_number=1, title="Physics Notes",
                resource_type="notes", file_url="https://example.com/p1.pdf",
                source="FACULTY_UPLOAD", status="ACTIVE", is_verified=True,
                year=1, cycle_or_branch="P-CYCLE", scheme="2025",
            ),
            StudyResource(
                subject_code="1BCHES202", module_number=1, title="Chemistry Notes",
                resource_type="notes", file_url="https://example.com/c1.pdf",
                source="FACULTY_UPLOAD", status="ACTIVE", is_verified=True,
                year=1, cycle_or_branch="C-CYCLE", scheme="2025",
            ),
            StudyResource(
                subject_code="BCS301", module_number=1, title="DSA Notes",
                resource_type="notes", file_url="https://example.com/dsa.pdf",
                source="FACULTY_UPLOAD", status="ACTIVE", is_verified=True,
                year=2, cycle_or_branch="CSE", scheme="2022",
            ),
            StudyResource(
                subject_code="BEC301", module_number=1, title="Signals Notes",
                resource_type="notes", file_url="https://example.com/ece.pdf",
                source="FACULTY_UPLOAD", status="ACTIVE", is_verified=True,
                year=2, cycle_or_branch="ECE", scheme="2022",
            ),
            StudyResource(
                subject_code="BCS302", module_number=1, title="Broken DDCO",
                resource_type="notes", file_url="https://example.com/dead.pdf",
                source="EXTERNAL_SYNC", status="BROKEN", is_verified=False,
                year=2, cycle_or_branch="CSE", scheme="2022", last_error="HTTP 404",
            ),
        ])
        self.db.commit()

        # 1st Year P-CYCLE student sees only Year 1 P-CYCLE
        y1p = get_study_resources(year=1, cycle="P-CYCLE", db=self.db)
        self.assertEqual([r.subject_code for r in y1p], ["1BPHYS102"])

        # 2nd Year CSE student (cumulative=True) sees Year 1 (both cycles) + Year 2 CSE, never ECE or BROKEN
        y2cse = get_study_resources(year=2, branch="CSE", cumulative=True, db=self.db)
        codes_y2 = {r.subject_code for r in y2cse}
        self.assertEqual(codes_y2, {"1BPHYS102", "1BCHES202", "BCS301"})

        # Faculty replaces broken URL via PATCH -> restores to ACTIVE
        broken = self.db.query(StudyResource).filter(StudyResource.subject_code == "BCS302").first()
        replaced = update_study_resource(
            resource_id=broken.id,
            res_in=StudyResourceUpdate(file_url="https://example.com/ddco-fixed.pdf"),
            x_admin_key=settings.ADMIN_PASSWORD,
            db=self.db,
        )
        self.assertEqual(replaced.status, "ACTIVE")
        self.assertTrue(replaced.is_verified)

        # Faculty deletes an EXTERNAL_SYNC resource -> soft-deletes as DELETED_BY_FACULTY
        del_out = delete_study_resource(
            resource_id=broken.id,
            x_admin_key=settings.ADMIN_PASSWORD,
            db=self.db,
        )
        self.assertTrue(del_out["soft_deleted"])
        self.db.refresh(broken)
        self.assertEqual(broken.status, "DELETED_BY_FACULTY")

        # Re-syncing that exact deleted URL skips it permanently
        sync_out = trigger_resource_sync(
            req=StudyResourceSyncRequest(
                items=[
                    StudyResourceSyncItem(
                        subject_code="BCS302",
                        module_number=1,
                        title="DDCO Re-added",
                        file_url="https://example.com/ddco-fixed.pdf",
                        resource_type="notes",
                        scheme="2022",
                    )
                ],
                check_links=False,
            ),
            x_admin_key=settings.ADMIN_PASSWORD,
            db=self.db,
        )
        self.assertEqual(sync_out["skipped_deleted"], 1)
        self.assertEqual(sync_out["inserted"], 0)

    def test_circuit_breaker_and_faculty_protection(self):
        # Seed 10 EXTERNAL_SYNC rows and 1 BROKEN FACULTY_UPLOAD row
        for i in range(10):
            self.db.add(
                StudyResource(
                    subject_code=f"BCS30{i}",
                    module_number=1,
                    title=f"Synced {i}",
                    resource_type="notes",
                    file_url=f"https://example.com/s{i}.pdf",
                    source="EXTERNAL_SYNC",
                    status="ACTIVE",
                    is_verified=True,
                    source_hash=compute_source_hash(f"https://example.com/s{i}.pdf"),
                    year=2,
                    cycle_or_branch="CSE",
                    scheme="2022",
                )
            )
        fac_broken = StudyResource(
            subject_code="BCS401",
            module_number=1,
            title="Faculty Broken Note",
            resource_type="notes",
            file_url="https://example.com/fac-old.pdf",
            source="FACULTY_UPLOAD",
            status="BROKEN",
            is_verified=False,
            is_faculty=True,
            source_hash=compute_source_hash("https://example.com/fac-old.pdf"),
            year=2,
            cycle_or_branch="CSE",
            scheme="2022",
        )
        self.db.add(fac_broken)
        self.db.commit()

        # 1. Circuit breaker trips on 0 items
        aborted_zero = sync_resource_items(self.db, [], enforce_circuit_breaker=True)
        self.assertTrue(aborted_zero["aborted"])

        # 2. Circuit breaker trips on >50% drop (3 < 10 * 0.5)
        aborted_drop = sync_resource_items(
            self.db,
            [{"subject_code": "BCS401", "title": "New", "file_url": "https://example.com/new.pdf"}],
            check_links=False,
            enforce_circuit_breaker=True,
        )
        self.assertTrue(aborted_drop["aborted"])

        # 3. Auto-replacer NEVER overwrites FACULTY_UPLOAD broken row
        stats = sync_resource_items(
            self.db,
            [
                {
                    "subject_code": "BCS401",
                    "module_number": 1,
                    "title": "External Replacement Attempt",
                    "resource_type": "notes",
                    "file_url": "https://example.com/ext-new.pdf",
                    "scheme": "2022",
                }
            ],
            check_links=False,
            enforce_circuit_breaker=False,
        )
        self.assertEqual(stats["replaced_broken"], 0)
        self.assertEqual(stats["inserted"], 1)
        self.db.refresh(fac_broken)
        self.assertEqual(fac_broken.file_url, "https://example.com/fac-old.pdf")
        self.assertEqual(fac_broken.source, "FACULTY_UPLOAD")

    def test_restore_checks_health_first(self):
        archived = StudyResource(
            subject_code="BCS305",
            module_number=1,
            title="Archived Sync Note",
            resource_type="notes",
            file_url="https://example.com/archived.pdf",
            source="EXTERNAL_SYNC",
            status="DELETED_BY_FACULTY",
            is_verified=False,
            source_hash=compute_source_hash("https://example.com/archived.pdf"),
            year=2,
            cycle_or_branch="CSE",
            scheme="2022",
        )
        self.db.add(archived)
        self.db.commit()

        # Broken URL refuses restore
        with patch("app.main.check_link_health", return_value={"healthy": False, "status_code": 404, "error": "HTTP 404", "checked_at": None}):
            res_bad = restore_study_resource(resource_id=archived.id, x_admin_key=settings.ADMIN_PASSWORD, db=self.db)
        self.assertFalse(res_bad["restored"])
        self.assertTrue(res_bad["broken"])
        self.db.refresh(archived)
        self.assertEqual(archived.status, "DELETED_BY_FACULTY")

        # Healthy URL restores to ACTIVE
        with patch("app.main.check_link_health", return_value={"healthy": True, "status_code": 200, "error": None, "checked_at": None}):
            res_ok = restore_study_resource(resource_id=archived.id, x_admin_key=settings.ADMIN_PASSWORD, db=self.db)
        self.assertTrue(res_ok["restored"])
        self.db.refresh(archived)
        self.assertEqual(archived.status, "ACTIVE")
        self.assertTrue(archived.is_verified)

    def test_trigger_sync_by_subject_code(self):
        fake_items = [
            {
                "subject_code": "BCS301",
                "title": "Data Structures - Module 1",
                "file_url": "https://drive.google.com/file/d/bcs301mod1/view",
                "resource_type": "notes",
                "module_number": 1,
                "year": 2,
                "cycle_or_branch": "CSE",
                "scheme": "2022",
                "source_url": "https://vtuadda.com/subject/BCS301",
            },
            {
                "subject_code": "BCS301",
                "title": "Data Structures - PYQ",
                "file_url": "https://drive.google.com/file/d/bcs301pyq1/view",
                "resource_type": "pyq",
                "module_number": 0,
                "year": 2,
                "cycle_or_branch": "CSE",
                "scheme": "2022",
                "source_url": "https://vtuadda.com/subject/BCS301/pyqs",
            },
        ]
        with patch("app.main.crawl_vtu_adda_subject", return_value=fake_items):
            out = trigger_resource_sync(
                req=StudyResourceSyncRequest(subject_code="bcs301", auto_approve=False, check_links=False),
                x_admin_key=settings.ADMIN_PASSWORD,
                db=self.db,
            )
        self.assertTrue(out["ok"])
        self.assertEqual(out["subject_code"], "BCS301")
        self.assertEqual(out["found"], 2)
        self.assertEqual(out["inserted"], 2)
        rows = self.db.query(StudyResource).filter(StudyResource.subject_code == "BCS301").all()
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(r.source == "EXTERNAL_SYNC" and r.status == "PENDING_REVIEW" for r in rows))


if __name__ == "__main__":
    unittest.main()
