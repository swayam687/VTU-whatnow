import sys
import os
import time
import secrets
import asyncio
import hashlib
from pathlib import Path

if sys.platform == "win32":
    try:
        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
    except Exception:
        pass

# Add backend directory to sys.path so 'app' can be imported anywhere
backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from typing import List, Optional, Dict, Any, Tuple
from datetime import datetime, timezone, timedelta

IST = timezone(timedelta(hours=5, minutes=30))


def to_utc_iso(dt: Optional[datetime]) -> Optional[str]:
    """Ensures datetime is explicitly marked with timezone UTC (+00:00) so client browsers accurately convert to local time."""
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def to_ist_str(dt: Optional[datetime]) -> str:
    """Formats a naive-UTC or aware datetime into human-readable IST."""
    if not dt:
        return "recently"
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")


def get_current_ist_week_bounds(now_ist: Optional[datetime] = None) -> Tuple[int, int, datetime]:
    """Returns (iso_year, iso_week, week_start_naive_utc) aligned to Monday 6:00 PM (18:00) IST."""
    current = now_ist or datetime.now(IST)
    shifted = current - timedelta(hours=18)
    iso_year, iso_week, iso_weekday = shifted.isocalendar()
    week_start_ist = (shifted - timedelta(days=iso_weekday - 1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    ) + timedelta(hours=18)
    week_start_utc = week_start_ist.astimezone(timezone.utc).replace(tzinfo=None)
    return iso_year, iso_week, week_start_utc
import csv
import io
from fastapi import BackgroundTasks, FastAPI, Depends, HTTPException, Query, Header, Request, Response
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from sqlalchemy import text, desc, func, distinct, inspect, case

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

from .security import sanitize_text, sanitize_url, validate_and_sanitize_vtu_url
from .config import settings
from .database import engine, get_db
from .services.vtu_credits import calculate_student_credits_and_gpa
from . import models
from .models import (
    Student,
    Subject,
    Mark,
    SemesterLink,
    LoginLog,
    USNDispute,
    ComparisonLog,
    MissingUSNReport,
    RescrapeRequest,
    ScrapeTarget,
    UserCaptchaLog,
    Faculty,
    FacultyLoginLog,
    FacultyComparisonLog,
    StudentViewLog,
    StudyResource,
    StudyResourceUpvote,
    PresetAvatar,
    AppSetting,
    VtuCircular,
    PushSubscription,
    AttendanceCalcLog,
    AttendanceShareInvite,
    EventRsvp,
    EventSquadInvite,
    LabsVote,
    CampusChatMessage,
    GrindEvent,
    FocusSession,
    VtuCaptchaSession,
    ScraperFallbackAlert,
)

from .schemas import (
    ScrapeRequest,
    CaptchaSubmit,
    AdminVerifyRequest,
    ScrapeStatus,
    StudentOut,
    StudentUpdate,
    BranchStats,
    SubjectBacklogStat,
    BranchBacklogSummary,
    BacklogAnalytics,
    SemesterLinkCreate,
    SemesterLinkOut,
    AuthStatusResponse,
    AuthLoginRequest,
    AuthResponse,
    DisputeCreateRequest,
    DisputeOut,
    DisputeReviewRequest,
    CompareLogCreate,
    StudentSessionVerifyResponse,
    MissingUSNReportCreate,
    AvatarUpdateRequest,
    PresetAvatarCreate,
    PresetAvatarOut,
    AdminSettingsUpdate,
    VtuFallbackToggleRequest,
    RescrapeRequestCreate,
    RescrapeStatusResponse,
    RescrapeActionRequest,
    StudentSemesterAudit,
    SemesterAuditResponse,
    PrivacySettingsUpdate,
    PrivacySettingsOut,
    AdminMarksUpsertRequest,
    OnDemandStartRequest,
    OnDemandStartResponse,
    OnDemandRefreshRequest,
    OnDemandRefreshResponse,
    OnDemandSubmitRequest,
    OnDemandSubmitResponse,
    ScrapeTargetCreate,
    ScrapeTargetOut,
    LoginGateChallengeResponse,
    LoginGateSubmitRequest,
    LoginGateSubmitResponse,
    CompareCaptchaChallengeResponse,
    CompareCaptchaSubmitRequest,
    AdminInsightsOffsetRequest,
    AdminCreditUpdateRequest,
    SessionCancelRequest,
    SecureStatsRequest,
    SecureStatsResponse,
    FacultyLoginRequest,
    FacultyLoginResponse,
    FacultyInfo,
    FacultyAuditsResponse,
    FacultyLoginLogItem,
    FacultyComparisonLogItem,
    StudentPortalOption,
    StudentUpdateStartRequest,
    StudentUpdateStartResponse,
    StudentUpdateSubmitRequest,
    StudentUpdateSubmitResponse,
    StudentUpdateRefreshRequest,
    StudentUpdateRefreshResponse,
    StudyResourceCreate,
    StudyResourceUpdate,
    StudyResourceSyncRequest,
    StudyResourceOut,
    VtuCircularCreate,
    VtuCircularOut,
    PushSubscriptionCreate,
    AttendanceCalcLogCreate,
    AttendanceShareCreate,
    AttendanceShareInboxRequest,
    StudentOnboardingRequest,
    StudentProfilePatchRequest,
    RadarCacheUpdateRequest,
    PotdVerifyRequest,
    FocusHeartbeatRequest,
    AdminFocusSettingsRequest,
    EventRsvpRequest,
    EventSquadInviteRequest,
    LabsVoteRequest,
    LabsRevealRequest,
    CampusChatCreateRequest,
    AdminChatSettingsRequest,
)
from .services.job_manager import job_manager
from .services.resource_health import (
    check_existing_resources_health,
    check_link_health,
    compute_source_hash,
    infer_subject_metadata,
)
from .services.resource_sync import crawl_resource_page, crawl_vtu_adda_subject, sync_resource_items
from .scraper.worker import scraper_worker
from .services.ondemand_scraper import ondemand_scraper
from .auth import (
    hash_password,
    verify_password,
    create_session,
    verify_session_token,
    create_faculty_jwt,
    verify_faculty_jwt,
    extract_token_from_header,
    get_current_faculty,
    get_optional_faculty,
)

from contextlib import asynccontextmanager

def init_db():
    try:
        # 1. Create missing tables registered in metadata
        models.Base.metadata.create_all(bind=engine)

        # 2. Inspect existing columns to prevent executing failing ALTER statements
        try:
            insp = inspect(engine)
            existing_tables = set(insp.get_table_names())
            if "students" in existing_tables:
                existing_cols = {c["name"] for c in insp.get_columns("students")}
                columns_to_ensure = [
                    ("password_hash", "ALTER TABLE students ADD COLUMN password_hash VARCHAR;"),
                    ("is_claimed", "ALTER TABLE students ADD COLUMN is_claimed BOOLEAN DEFAULT FALSE;"),
                    ("login_count", "ALTER TABLE students ADD COLUMN login_count INTEGER DEFAULT 0;"),
                    ("last_login_at", "ALTER TABLE students ADD COLUMN last_login_at TIMESTAMP;"),
                    ("avatar_pixel_art", "ALTER TABLE students ADD COLUMN avatar_pixel_art VARCHAR DEFAULT '';"),
                    ("show_my_name", "ALTER TABLE students ADD COLUMN show_my_name BOOLEAN DEFAULT TRUE;"),
                    ("show_my_marks", "ALTER TABLE students ADD COLUMN show_my_marks BOOLEAN DEFAULT TRUE;"),
                    ("show_my_backlogs", "ALTER TABLE students ADD COLUMN show_my_backlogs BOOLEAN DEFAULT TRUE;"),
                    ("allow_comparison", "ALTER TABLE students ADD COLUMN allow_comparison BOOLEAN DEFAULT TRUE;"),
                    ("is_hidden", "ALTER TABLE students ADD COLUMN is_hidden BOOLEAN DEFAULT FALSE;"),
                    ("comparison_credits", "ALTER TABLE students ADD COLUMN comparison_credits INTEGER DEFAULT 2;"),
                    ("builder_url", "ALTER TABLE students ADD COLUMN builder_url VARCHAR DEFAULT '';"),
                    ("onboarding_completed", "ALTER TABLE students ADD COLUMN onboarding_completed BOOLEAN DEFAULT FALSE;"),
                    ("github_handle", "ALTER TABLE students ADD COLUMN github_handle VARCHAR;"),
                    ("sunstone_builder_id", "ALTER TABLE students ADD COLUMN sunstone_builder_id VARCHAR;"),
                    ("leetcode_handle", "ALTER TABLE students ADD COLUMN leetcode_handle VARCHAR;"),
                    ("codeforces_handle", "ALTER TABLE students ADD COLUMN codeforces_handle VARCHAR;"),
                    ("instagram_handle", "ALTER TABLE students ADD COLUMN instagram_handle VARCHAR;"),
                    ("snapchat_handle", "ALTER TABLE students ADD COLUMN snapchat_handle VARCHAR;"),
                    ("bio_tagline", "ALTER TABLE students ADD COLUMN bio_tagline VARCHAR;"),
                    ("github_commits_30d", "ALTER TABLE students ADD COLUMN github_commits_30d INTEGER DEFAULT 0;"),
                    ("leetcode_solved", "ALTER TABLE students ADD COLUMN leetcode_solved INTEGER DEFAULT 0;"),
                    ("codeforces_rating", "ALTER TABLE students ADD COLUMN codeforces_rating INTEGER DEFAULT 0;"),
                    ("radar_synced_at", "ALTER TABLE students ADD COLUMN radar_synced_at TIMESTAMP;"),
                ]
                for col_name, sql_stmt in columns_to_ensure:
                    if col_name not in existing_cols:
                        try:
                            with engine.begin() as conn:
                                conn.execute(text(sql_stmt))
                            print(f"✅ Added column '{col_name}' to students table.")
                        except Exception as col_err:
                            print(f"⚠️ Could not add column '{col_name}': {col_err}")

            if "rescrape_requests" in existing_tables:
                rescrape_cols = {c["name"] for c in insp.get_columns("rescrape_requests")}
                if "vtu_link" not in rescrape_cols:
                    try:
                        with engine.begin() as conn:
                            conn.execute(text("ALTER TABLE rescrape_requests ADD COLUMN vtu_link VARCHAR DEFAULT '';"))
                        print("✅ Added column 'vtu_link' to rescrape_requests table.")
                    except Exception as col_err:
                        print(f"⚠️ Could not add column 'vtu_link': {col_err}")

            if "attendance_calc_logs" in existing_tables:
                att_cols = {c["name"] for c in insp.get_columns("attendance_calc_logs")}
                if "ref_code" not in att_cols:
                    try:
                        with engine.begin() as conn:
                            conn.execute(text("ALTER TABLE attendance_calc_logs ADD COLUMN ref_code VARCHAR;"))
                        print("✅ Added column 'ref_code' to attendance_calc_logs table.")
                    except Exception as col_err:
                        print(f"⚠️ Could not add column 'ref_code': {col_err}")

            if "scrape_targets" in existing_tables:
                st_cols = {c["name"] for c in insp.get_columns("scrape_targets")}
                if "force_update" not in st_cols:
                    try:
                        with engine.begin() as conn:
                            if engine.dialect.name == "postgresql":
                                conn.execute(text("ALTER TABLE scrape_targets ADD COLUMN force_update BOOLEAN DEFAULT FALSE;"))
                            else:
                                conn.execute(text("ALTER TABLE scrape_targets ADD COLUMN force_update BOOLEAN DEFAULT 0;"))
                        print("✅ Added column 'force_update' to scrape_targets table.")
                    except Exception as col_err:
                        print(f"⚠️ Could not add column 'force_update': {col_err}")

            if "faculty" in existing_tables:
                fac_cols = {c["name"] for c in insp.get_columns("faculty")}
                if "username" not in fac_cols:
                    try:
                        with engine.begin() as conn:
                            conn.execute(text("ALTER TABLE faculty ADD COLUMN username VARCHAR;"))
                            if "faculty_id" in fac_cols:
                                conn.execute(text("UPDATE faculty SET username = faculty_id WHERE username IS NULL OR username = '';"))
                        print("✅ Added column 'username' to faculty table.")
                    except Exception as col_err:
                        print(f"⚠️ Could not add column 'username' to faculty: {col_err}")
                if "password_hash" not in fac_cols:
                    try:
                        with engine.begin() as conn:
                            conn.execute(text("ALTER TABLE faculty ADD COLUMN password_hash VARCHAR DEFAULT '';"))
                        print("✅ Added column 'password_hash' to faculty table.")
                    except Exception as col_err:
                        print(f"⚠️ Could not add column 'password_hash' to faculty: {col_err}")

            if "faculty_comparison_logs" in existing_tables:
                fcomp_cols = {c["name"] for c in insp.get_columns("faculty_comparison_logs")}
                for col in ["name_a", "name_b"]:
                    if col not in fcomp_cols:
                        try:
                            with engine.begin() as conn:
                                conn.execute(text(f"ALTER TABLE faculty_comparison_logs ADD COLUMN {col} VARCHAR DEFAULT '';"))
                            print(f"✅ Added column '{col}' to faculty_comparison_logs table.")
                        except Exception as col_err:
                            print(f"⚠️ Could not add column '{col}' to faculty_comparison_logs: {col_err}")

            if "study_resources" in existing_tables:
                sr_cols = {c["name"] for c in insp.get_columns("study_resources")}
                sr_columns_to_ensure = [
                    ("description", "ALTER TABLE study_resources ADD COLUMN description TEXT DEFAULT '';"),
                    ("year", "ALTER TABLE study_resources ADD COLUMN year INTEGER DEFAULT 1;"),
                    ("cycle_or_branch", "ALTER TABLE study_resources ADD COLUMN cycle_or_branch VARCHAR DEFAULT 'ALL';"),
                    ("scheme", "ALTER TABLE study_resources ADD COLUMN scheme VARCHAR DEFAULT '2022';"),
                    ("source", "ALTER TABLE study_resources ADD COLUMN source VARCHAR DEFAULT 'STUDENT_UPLOAD';"),
                    ("status", "ALTER TABLE study_resources ADD COLUMN status VARCHAR DEFAULT 'PENDING_REVIEW';"),
                    ("source_hash", "ALTER TABLE study_resources ADD COLUMN source_hash VARCHAR;"),
                    ("source_url", "ALTER TABLE study_resources ADD COLUMN source_url VARCHAR;"),
                    ("last_checked_at", "ALTER TABLE study_resources ADD COLUMN last_checked_at TIMESTAMP;"),
                    ("http_status", "ALTER TABLE study_resources ADD COLUMN http_status INTEGER;"),
                    ("last_error", "ALTER TABLE study_resources ADD COLUMN last_error VARCHAR;"),
                ]
                for col_name, sql_stmt in sr_columns_to_ensure:
                    if col_name not in sr_cols:
                        try:
                            with engine.begin() as conn:
                                conn.execute(text(sql_stmt))
                            print(f"✅ Added column '{col_name}' to study_resources table.")
                        except Exception as col_err:
                            print(f"⚠️ Could not add column '{col_name}' to study_resources: {col_err}")
                try:
                    with engine.begin() as conn:
                        if engine.dialect.name == "postgresql":
                            conn.execute(text(
                                "UPDATE study_resources SET status = CASE WHEN is_verified = TRUE THEN 'ACTIVE' ELSE 'PENDING_REVIEW' END "
                                "WHERE status IS NULL OR status = '';"
                            ))
                            conn.execute(text(
                                "UPDATE study_resources SET source = CASE WHEN is_faculty = TRUE THEN 'FACULTY_UPLOAD' ELSE 'STUDENT_UPLOAD' END "
                                "WHERE source IS NULL OR source = '';"
                            ))
                        else:
                            conn.execute(text(
                                "UPDATE study_resources SET status = CASE WHEN is_verified = 1 THEN 'ACTIVE' ELSE 'PENDING_REVIEW' END "
                                "WHERE status IS NULL OR status = '';"
                            ))
                            conn.execute(text(
                                "UPDATE study_resources SET source = CASE WHEN is_faculty = 1 THEN 'FACULTY_UPLOAD' ELSE 'STUDENT_UPLOAD' END "
                                "WHERE source IS NULL OR source = '';"
                            ))
                except Exception as backfill_err:
                    print(f"⚠️ Study resources backfill notice: {backfill_err}")

            if "students" in existing_tables:
                student_cols = {c["name"] for c in insp.get_columns("students")}
                for col_name, col_type in [
                    ("custom_views_offset", "INTEGER DEFAULT 0"),
                    ("custom_comparisons_offset", "INTEGER DEFAULT 0"),
                    ("insights_verified", "BOOLEAN DEFAULT FALSE"),
                    ("insights_verified_at", "TIMESTAMP"),
                    ("insights_last_ip", "VARCHAR DEFAULT ''"),
                    ("builder_url", "VARCHAR DEFAULT ''"),
                ]:
                    if col_name not in student_cols:
                        try:
                            with engine.begin() as conn:
                                conn.execute(text(f"ALTER TABLE students ADD COLUMN {col_name} {col_type};"))
                            print(f"✅ Added column '{col_name}' to students table.")
                        except Exception as col_err:
                            print(f"⚠️ Could not add column '{col_name}' to students: {col_err}")

            # 3. For PostgreSQL (e.g. Supabase on Render), guarantee idempotency with IF NOT EXISTS
            if engine.dialect.name == "postgresql":
                for col_name, col_def in [
                    ("password_hash", "VARCHAR"),
                    ("is_claimed", "BOOLEAN DEFAULT FALSE"),
                    ("login_count", "INTEGER DEFAULT 0"),
                    ("last_login_at", "TIMESTAMP"),
                    ("avatar_pixel_art", "VARCHAR DEFAULT ''"),
                    ("show_my_name", "BOOLEAN DEFAULT TRUE"),
                    ("show_my_marks", "BOOLEAN DEFAULT TRUE"),
                    ("show_my_backlogs", "BOOLEAN DEFAULT TRUE"),
                    ("allow_comparison", "BOOLEAN DEFAULT TRUE"),
                    ("is_hidden", "BOOLEAN DEFAULT FALSE"),
                    ("comparison_credits", "INTEGER DEFAULT 2"),
                    ("custom_views_offset", "INTEGER DEFAULT 0"),
                    ("custom_comparisons_offset", "INTEGER DEFAULT 0"),
                    ("insights_verified", "BOOLEAN DEFAULT FALSE"),
                    ("insights_verified_at", "TIMESTAMP"),
                    ("insights_last_ip", "VARCHAR DEFAULT ''"),
                    ("builder_url", "VARCHAR DEFAULT ''"),
                ]:
                    try:
                        with engine.begin() as conn:
                            conn.execute(text(f"ALTER TABLE students ADD COLUMN IF NOT EXISTS {col_name} {col_def};"))
                    except Exception:
                        pass
                try:
                    with engine.begin() as conn:
                        conn.execute(text("ALTER TABLE rescrape_requests ADD COLUMN IF NOT EXISTS vtu_link VARCHAR DEFAULT '';"))
                        conn.execute(text("ALTER TABLE scrape_targets ADD COLUMN IF NOT EXISTS force_update BOOLEAN DEFAULT FALSE;"))
                except Exception:
                    pass
        except Exception as insp_err:
            print(f"⚠️ Column inspection notice: {insp_err}")

        # 4. Explicitly guarantee auxiliary tables exist in their own dedicated transactions
        # comparison_logs
        try:
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS comparison_logs (
                            id SERIAL PRIMARY KEY,
                            viewer_usn VARCHAR,
                            viewer_name VARCHAR DEFAULT '',
                            student1_usn VARCHAR NOT NULL,
                            student1_name VARCHAR DEFAULT '',
                            student1_branch VARCHAR DEFAULT '',
                            student2_usn VARCHAR NOT NULL,
                            student2_name VARCHAR DEFAULT '',
                            student2_branch VARCHAR DEFAULT '',
                            compared_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address VARCHAR DEFAULT ''
                        );
                    """))
                else:
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS comparison_logs (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            viewer_usn TEXT,
                            viewer_name TEXT DEFAULT '',
                            student1_usn TEXT NOT NULL,
                            student1_name TEXT DEFAULT '',
                            student1_branch TEXT DEFAULT '',
                            student2_usn TEXT NOT NULL,
                            student2_name TEXT DEFAULT '',
                            student2_branch TEXT DEFAULT '',
                            compared_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address TEXT DEFAULT ''
                        );
                    """))
        except Exception as e:
            print(f"⚠️ comparison_logs init notice: {e}")

        # missing_usn_reports
        try:
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS missing_usn_reports (
                            id SERIAL PRIMARY KEY,
                            usn VARCHAR NOT NULL,
                            name VARCHAR DEFAULT '',
                            branch VARCHAR DEFAULT '',
                            message VARCHAR DEFAULT '',
                            status VARCHAR DEFAULT 'pending',
                            reported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address VARCHAR DEFAULT ''
                        );
                    """))
                else:
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS missing_usn_reports (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            usn TEXT NOT NULL,
                            name TEXT DEFAULT '',
                            branch TEXT DEFAULT '',
                            message TEXT DEFAULT '',
                            status TEXT DEFAULT 'pending',
                            reported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address TEXT DEFAULT ''
                        );
                    """))
        except Exception as e:
            print(f"⚠️ missing_usn_reports init notice: {e}")

        # rescrape_requests
        try:
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS rescrape_requests (
                            id SERIAL PRIMARY KEY,
                            usn VARCHAR NOT NULL,
                            name VARCHAR DEFAULT '',
                            branch VARCHAR DEFAULT '',
                            request_type VARCHAR NOT NULL DEFAULT 'REVALUATION',
                            target_semester VARCHAR DEFAULT '1',
                            subject_codes VARCHAR DEFAULT '',
                            custom_url VARCHAR DEFAULT '',
                            message VARCHAR DEFAULT '',
                            status VARCHAR DEFAULT 'pending',
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            resolved_at TIMESTAMP,
                            admin_notes VARCHAR DEFAULT '',
                            ip_address VARCHAR DEFAULT ''
                        );
                    """))
                else:
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS rescrape_requests (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            usn TEXT NOT NULL,
                            name TEXT DEFAULT '',
                            branch TEXT DEFAULT '',
                            request_type TEXT NOT NULL DEFAULT 'REVALUATION',
                            target_semester TEXT DEFAULT '1',
                            subject_codes TEXT DEFAULT '',
                            custom_url TEXT DEFAULT '',
                            message TEXT DEFAULT '',
                            status TEXT DEFAULT 'pending',
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            resolved_at TIMESTAMP,
                            admin_notes TEXT DEFAULT '',
                            ip_address TEXT DEFAULT ''
                        );
                    """))
        except Exception as e:
            print(f"⚠️ rescrape_requests init notice: {e}")

        # user_captcha_logs
        try:
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS user_captcha_logs (
                            id SERIAL PRIMARY KEY,
                            user_usn VARCHAR NOT NULL,
                            target_usn VARCHAR NOT NULL,
                            vtu_link VARCHAR DEFAULT '',
                            action VARCHAR DEFAULT 'comparison',
                            solved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address VARCHAR DEFAULT ''
                        );
                    """))
                else:
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS user_captcha_logs (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            user_usn TEXT NOT NULL,
                            target_usn TEXT NOT NULL,
                            vtu_link TEXT DEFAULT '',
                            action TEXT DEFAULT 'comparison',
                            solved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            ip_address TEXT DEFAULT ''
                        );
                    """))
        except Exception as e:
            print(f"⚠️ user_captcha_logs init notice: {e}")

        # student_view_logs
        try:
            with engine.begin() as conn:
                if engine.dialect.name == "postgresql":
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS student_view_logs (
                            id SERIAL PRIMARY KEY,
                            usn VARCHAR NOT NULL,
                            viewer_ip VARCHAR DEFAULT '',
                            viewer_usn VARCHAR DEFAULT '',
                            viewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                        );
                    """))
                else:
                    conn.execute(text("""
                        CREATE TABLE IF NOT EXISTS student_view_logs (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            usn TEXT NOT NULL,
                            viewer_ip TEXT DEFAULT '',
                            viewer_usn TEXT DEFAULT '',
                            viewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                        );
                    """))
        except Exception as e:
            print(f"⚠️ student_view_logs init notice: {e}")

        # Auto-seed and auto-heal subjects catalog
        try:
            from .services.subject_catalog import VTU_SUBJECT_NAMES
            with Session(bind=engine) as db:
                for code, name in VTU_SUBJECT_NAMES.items():
                    subj = db.query(models.Subject).filter(models.Subject.code == code).first()
                    if not subj:
                        db.add(models.Subject(code=code, name=name))
                    elif not subj.name or subj.name.strip().upper() == code.strip().upper():
                        subj.name = name
                db.commit()
        except Exception as subj_err:
            print(f"⚠️ Subject catalog auto-heal notice: {subj_err}")

        # Auto-seed default faculty account if table empty
        try:
            with Session(bind=engine) as db:
                if db.query(models.Faculty).count() == 0:
                    default_fac = models.Faculty(
                        username="faculty",
                        password_hash=hash_password("faculty123"),
                        name="Prof. Sharma",
                        department="CSE"
                    )
                    db.add(default_fac)
                    db.commit()
                    print("✅ Created default faculty account: 'faculty' (pass: faculty123)")
        except Exception as fac_err:
            print(f"⚠️ faculty seed notice: {fac_err}")

        # Auto-seed default VTU circulars if table empty
        try:
            with Session(bind=engine) as db:
                if db.query(models.VtuCircular).count() == 0:
                    default_circulars = [
                        models.VtuCircular(
                            title="VTU Odd Semester SEE Timetable (Jan/Feb 2025)",
                            published_date="Jan 05, 2025",
                            category="Timetable",
                            vtu_url="https://vtu.ac.in/en/category/examination/",
                            summary_bullet_1="Theory examinations for 3rd, 5th, and 7th semester BE/BTech commence from January 12th.",
                            summary_bullet_2="Practical examinations scheduled between Dec 28 and Jan 08. Check student portal for hall tickets."
                        ),
                        models.VtuCircular(
                            title="Revaluation & Photocopy Submission Window",
                            published_date="Jan 02, 2025",
                            category="Revaluation",
                            vtu_url="https://vtu.ac.in/en/category/examination/",
                            summary_bullet_1="Applications for photocopy and revaluation of Even Semester 2024 results open through college portal.",
                            summary_bullet_2="Strict deadline: Friday 5:00 PM. No penalty extensions will be entertained by the university."
                        ),
                        models.VtuCircular(
                            title="2022 Scheme Model Question Papers & Blueprints",
                            published_date="Dec 28, 2024",
                            category="Exams",
                            vtu_url="https://vtu.ac.in/en/model-question-paper-b-e-b-tech-programme/",
                            summary_bullet_1="VTU publishes official 2022 Scheme question banks and module-wise blueprints for 3rd & 5th semesters.",
                            summary_bullet_2="SEE external paper duration is 3 hours with 5 modules; internal choice provided for each module."
                        ),
                    ]
                    for circ in default_circulars:
                        db.add(circ)
                    db.commit()
                    print("✅ Seeded initial VTU circulars.")
        except Exception as circ_err:
            print(f"⚠️ VTU circulars seed notice: {circ_err}")

        # Auto-seed default Study Resources if table empty
        try:
            with Session(bind=engine) as db:
                if db.query(models.StudyResource).count() == 0:
                    default_resources = [
                        models.StudyResource(
                            subject_code="1BMATCS301",
                            module_number=0,
                            title="Probability, Distributions & Statistics Complete Notes (2025 Scheme)",
                            description="Covers Modular Arithmetic, Curve Fitting, Probability Distributions, Markov Chains & Hypothesis Testing.",
                            resource_type="notes",
                            file_url="https://drive.google.com",
                            contributor_name="Dept Topper Notes",
                            contributed_by_usn="1RM25CS001",
                            is_faculty=False,
                            upvotes=42,
                            is_verified=True
                        ),
                        models.StudyResource(
                            subject_code="1BCS302",
                            module_number=0,
                            title="Object Oriented Programming with Java — Complete Question Bank (2025 Scheme)",
                            description="Solved model papers & module-wise Java programs (OOP, Inheritance, Exceptions, Threads).",
                            resource_type="pyq",
                            file_url="https://drive.google.com",
                            contributor_name="Prof. Sharma (CSE)",
                            contributed_by_usn="faculty",
                            is_faculty=True,
                            upvotes=58,
                            is_verified=True
                        ),
                        models.StudyResource(
                            subject_code="1BCS303",
                            module_number=1,
                            title="Digital Design & Computer Organization Module 1: Boolean Algebra & K-Maps",
                            description="Combinational & sequential circuits, flip-flops, and processor organization notes.",
                            resource_type="notes",
                            file_url="https://drive.google.com",
                            contributor_name="Prof. Sharma (CSE)",
                            contributed_by_usn="faculty",
                            is_faculty=True,
                            upvotes=31,
                            is_verified=True
                        ),
                        models.StudyResource(
                            subject_code="1BCS304",
                            module_number=2,
                            title="Operating Systems Module 2: Process Scheduling, Synchronization & Deadlocks",
                            description="CPU scheduling algorithms, semaphores, deadlocks, and memory paging solved examples.",
                            resource_type="notes",
                            file_url="https://drive.google.com",
                            contributor_name="Akash K (CSE)",
                            contributed_by_usn="1RM25CS012",
                            is_faculty=False,
                            upvotes=24,
                            is_verified=True
                        ),
                        models.StudyResource(
                            subject_code="1BCS305",
                            module_number=0,
                            title="Data Structures & Applications (1BCS305 / 1BCSL306) Formula Sheet & Lab Programs",
                            description="Stacks, Queues, Linked Lists, Trees, Graphs, and Hashing C programs for Sem 3.",
                            resource_type="question_bank",
                            file_url="https://drive.google.com",
                            contributor_name="VTU Central Library Rep",
                            contributed_by_usn=None,
                            is_faculty=True,
                            upvotes=39,
                            is_verified=True
                        ),
                    ]
                    for res in default_resources:
                        db.add(res)
                    db.commit()
                    print("✅ Seeded initial study resources (BE 2025 Scheme Sem 3).")
        except Exception as res_err:
            print(f"⚠️ Study resources seed notice: {res_err}")

        # Ensure performance indices for leaderboard, sorting, and privacy filters
        indices_to_ensure = [
            ("idx_students_percentage", "CREATE INDEX IF NOT EXISTS idx_students_percentage ON students (percentage);"),
            ("idx_students_cgpa", "CREATE INDEX IF NOT EXISTS idx_students_cgpa ON students (cgpa);"),
            ("idx_students_backlogs", "CREATE INDEX IF NOT EXISTS idx_students_backlogs ON students (total_backlogs);"),
            ("idx_students_hidden", "CREATE INDEX IF NOT EXISTS idx_students_hidden ON students (is_hidden);"),
            ("idx_student_view_logs_usn_viewed", "CREATE INDEX IF NOT EXISTS idx_student_view_logs_usn_viewed ON student_view_logs (usn, viewed_at);"),
        ]
        for idx_name, idx_stmt in indices_to_ensure:
            try:
                with engine.begin() as conn:
                    conn.execute(text(idx_stmt))
            except Exception:
                pass

        print("✅ Database schema initialized and verified.")
    except Exception as e:
        print(f"⚠️ Notice: DB connection check ({e}). Web service remains live.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Gate synchronous schema inspection behind RUN_SCHEMA_INIT to eliminate ~90s Render cold starts
    if settings.RUN_SCHEMA_INIT or os.environ.get("RUN_SCHEMA_INIT", "").strip().lower() in ("1", "true", "yes"):
        init_db()

    # Periodic background task to purge abandoned verification sessions every 60s (skip on serverless)
    is_serverless = (
        os.environ.get("VERCEL", "").strip().lower() in ("1", "true", "yes")
        or os.environ.get("PLAYWRIGHT_DISABLED", "").strip().lower() in ("1", "true", "yes")
    )
    cleanup_stop_event = asyncio.Event()
    cleanup_task = None

    if not is_serverless:
        async def _periodic_cleanup():
            while not cleanup_stop_event.is_set():
                try:
                    await asyncio.wait_for(cleanup_stop_event.wait(), timeout=60.0)
                    break
                except asyncio.TimeoutError:
                    try:
                        await ondemand_scraper.cleanup_expired_sessions()
                    except Exception:
                        pass

        cleanup_task = asyncio.create_task(_periodic_cleanup())
    try:
        yield
    finally:
        cleanup_stop_event.set()
        if cleanup_task is not None:
            cleanup_task.cancel()
            try:
                await cleanup_task
            except (asyncio.CancelledError, Exception):
                pass
        try:
            await ondemand_scraper.shutdown()
        except Exception as e:
            print(f"⚠️ Notice during ondemand_scraper shutdown: {e}")
        try:
            engine.dispose()
        except Exception:
            pass

app = FastAPI(title="VTU WhatNow API", version="1.0.0", lifespan=lifespan)

# Rate Limiter setup (SlowAPI)
limiter = Limiter(key_func=get_remote_address)
app.state.limiter = limiter

async def custom_rate_limit_exceeded_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={
            "detail": f"Too many attempts ({exc.detail}). Please wait 1 minute and try again.",
            "error": str(exc.detail),
        },
    )

app.add_exception_handler(RateLimitExceeded, custom_rate_limit_exceeded_handler)

# CORS setup - safely allows localhost, 127.0.0.1, LAN IPs, and Vercel/production domains with credentials
raw_origins = [o.strip() for o in settings.ALLOWED_ORIGINS.split(",") if o.strip()]
explicit_origins = [o for o in raw_origins if o != "*"]
if "https://vtu-whatnow.vercel.app" not in explicit_origins:
    explicit_origins.append("https://vtu-whatnow.vercel.app")

# Secure regex: allows any port on localhost, 127.0.0.1, private LAN IPs, and Vercel preview/production deployments
safe_origin_regex = r"^(https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?|https://.*\.vercel\.app)$"

app.add_middleware(
    CORSMiddleware,
    allow_origins=explicit_origins,
    allow_origin_regex=safe_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

# In-memory single-use verified captcha sessions for secure analytics (expires in 5 minutes)
verified_secure_stats_sessions: Dict[str, Dict[str, Any]] = {}

def _prune_expired_captcha_sessions():
    """Removes unconsumed captcha verification sessions older than 5 minutes to prevent memory leaks."""
    now = time.time()
    expired = [k for k, v in list(verified_secure_stats_sessions.items()) if now - v.get("solved_at", 0) > 300]
    for k in expired:
        verified_secure_stats_sessions.pop(k, None)


@app.api_route("/", methods=["GET", "HEAD"])
async def root():
    return {
        "service": "VTU WhatNow API",
        "status": "online",
        "docs": "/docs",
        "health": "/api/health"
    }


@app.api_route("/api/health", methods=["GET", "HEAD"])
async def health():
    return {"status": "ok", "service": "vtuwhatnow"}


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)


# -------------------------------------------------------------
# Admin Authentication Helper
# -------------------------------------------------------------

def get_client_ip(request: Request) -> str:
    """Returns peer IP from the socket connection; never trusts spoofable X-Forwarded-For left-most values."""
    return request.client.host if request and request.client and request.client.host else "unknown"


def require_admin(x_admin_key: str = Header(default="", alias="X-Admin-Key")):
    if not x_admin_key or not secrets.compare_digest(x_admin_key, settings.ADMIN_PASSWORD):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: Admin authorization required. Please provide a valid admin password."
        )


def is_admin_token(x_admin_key: Any) -> bool:
    """Safely verifies admin authorization token in constant-time to prevent timing attacks."""
    if not isinstance(x_admin_key, str):
        return False
    return bool(x_admin_key and secrets.compare_digest(x_admin_key, settings.ADMIN_PASSWORD))


def is_no_captcha_mode(db: Session) -> bool:
    """Returns True when Admin has enabled No-Captcha Mode (all results finalized)."""
    try:
        row = db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").first()
        return bool(row and row.value == "true")
    except Exception:
        return False


def is_render_playwright_enabled(db: Session) -> bool:
    """Returns True when Admin has flipped VTU CAPTCHA fetching to Render Playwright fallback."""
    try:
        row = db.query(AppSetting).filter(AppSetting.key == "vtu_use_render_playwright").first()
        return bool(row and row.value == "true")
    except Exception:
        return False


@app.get("/api/settings/public")
def get_public_settings(db: Session = Depends(get_db)):
    """Returns public portal mode flags such as no_captcha_mode and Playwright fallback switch."""
    return {
        "ok": True,
        "no_captcha_mode": is_no_captcha_mode(db),
        "vtu_use_render_playwright": is_render_playwright_enabled(db),
    }


@app.get("/api/admin/settings", dependencies=[Depends(require_admin)])
def get_admin_settings(db: Session = Depends(get_db)):
    """Returns current admin portal settings."""
    return {
        "ok": True,
        "no_captcha_mode": is_no_captcha_mode(db),
        "vtu_use_render_playwright": is_render_playwright_enabled(db),
    }


@app.patch("/api/admin/settings", dependencies=[Depends(require_admin)])
def update_admin_settings(req: AdminSettingsUpdate, db: Session = Depends(get_db)):
    """Toggles global portal settings such as No-Captcha Mode or Render Playwright fallback."""
    if req.no_captcha_mode is not None:
        row = db.query(AppSetting).filter(AppSetting.key == "no_captcha_mode").first()
        val_str = "true" if req.no_captcha_mode else "false"
        if row:
            row.value = val_str
            row.updated_at = datetime.utcnow()
        else:
            db.add(AppSetting(key="no_captcha_mode", value=val_str))
        db.commit()

    if req.vtu_use_render_playwright is not None:
        row = db.query(AppSetting).filter(AppSetting.key == "vtu_use_render_playwright").first()
        val_str = "true" if req.vtu_use_render_playwright else "false"
        if row:
            row.value = val_str
            row.updated_at = datetime.utcnow()
        else:
            db.add(AppSetting(key="vtu_use_render_playwright", value=val_str))
        db.commit()

    return {
        "ok": True,
        "no_captcha_mode": is_no_captcha_mode(db),
        "vtu_use_render_playwright": is_render_playwright_enabled(db),
    }


@app.get("/api/admin/vtu-fallback/status", dependencies=[Depends(require_admin)])
def get_vtu_fallback_status(db: Session = Depends(get_db)):
    """Returns Playwright fallback switch state and recent plain-HTTP block alerts."""
    try:
        alerts = (
            db.query(ScraperFallbackAlert)
            .order_by(ScraperFallbackAlert.resolved.asc(), ScraperFallbackAlert.created_at.desc())
            .limit(30)
            .all()
        )
        unresolved_count = (
            db.query(ScraperFallbackAlert)
            .filter(ScraperFallbackAlert.resolved == False)
            .count()
        )
    except Exception:
        alerts = []
        unresolved_count = 0

    return {
        "ok": True,
        "use_render_playwright": is_render_playwright_enabled(db),
        "is_serverless": ondemand_scraper._use_stateless_db(),
        "unresolved_count": unresolved_count,
        "alerts": [
            {
                "id": a.id,
                "usn": a.usn,
                "mode": a.mode,
                "portal_url": a.portal_url,
                "error_message": a.error_message,
                "http_status": a.http_status,
                "resolved": bool(a.resolved),
                "created_at": to_utc_iso(a.created_at),
            }
            for a in alerts
        ],
    }


@app.post("/api/admin/vtu-fallback/toggle", dependencies=[Depends(require_admin)])
def toggle_vtu_fallback(req: VtuFallbackToggleRequest, db: Session = Depends(get_db)):
    """1-click Admin switch between fast Vercel HTTP fetch and Render Playwright fallback."""
    val_str = "true" if req.use_render_playwright else "false"
    row = db.query(AppSetting).filter(AppSetting.key == "vtu_use_render_playwright").first()
    if row:
        row.value = val_str
        row.updated_at = datetime.utcnow()
    else:
        db.add(AppSetting(key="vtu_use_render_playwright", value=val_str))
    db.commit()
    return {"ok": True, "use_render_playwright": req.use_render_playwright}


@app.post("/api/admin/vtu-fallback/alerts/{alert_id}/resolve", dependencies=[Depends(require_admin)])
def resolve_vtu_fallback_alert(alert_id: int, db: Session = Depends(get_db)):
    """Marks a plain-HTTP fallback alert as resolved."""
    alert = db.query(ScraperFallbackAlert).filter(ScraperFallbackAlert.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found.")
    alert.resolved = True
    db.commit()
    return {"ok": True, "id": alert_id}


@app.post("/api/admin/verify")
@limiter.limit("5/minute")
def verify_admin(req: AdminVerifyRequest, request: Request):
    if req.password and secrets.compare_digest(req.password, settings.ADMIN_PASSWORD):
        return {"ok": True, "message": "Authenticated"}
    raise HTTPException(status_code=403, detail="Forbidden: Incorrect admin password.")


# -------------------------------------------------------------
# Student Authentication & USN Ownership Endpoints
# -------------------------------------------------------------

@app.get("/api/auth/status", response_model=AuthStatusResponse)
def get_auth_status(usn: str = Query(..., description="USN to check"), db: Session = Depends(get_db)):
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        return AuthStatusResponse(
            usn=clean_usn,
            exists=False,
            is_claimed=False,
            name="",
            branch="",
        )
    return AuthStatusResponse(
        usn=student.usn,
        exists=True,
        is_claimed=bool(student.is_claimed and student.password_hash),
        name=student.name,
        branch=student.branch,
        is_hidden=bool(student.is_hidden),
    )


def _is_onboarding_complete(s: Student) -> bool:
    """True when mandatory Dev Radar fields (GitHub + LinkedIn) are filled."""
    gh = (getattr(s, "github_handle", None) or "").strip()
    li = (getattr(s, "linkedin_url", None) or "").strip().lower()
    return bool(gh and li and "linkedin.com/in/" in li)


@app.post("/api/auth/login", response_model=LoginGateChallengeResponse)
@app.post("/api/auth/login-or-register", response_model=LoginGateChallengeResponse)
@limiter.limit("15/minute")
async def login_or_register(req: AuthLoginRequest, request: Request, db: Session = Depends(get_db)):
    clean_usn = req.usn.strip().upper()
    password = req.password.strip()

    if not clean_usn or not password:
        raise HTTPException(status_code=400, detail="USN and password are required.")

    if len(password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")

    client_ip = request.client.host if request.client else "unknown"
    student = db.query(Student).filter(func.upper(Student.usn) == clean_usn).first()

    # Step B (Check DB):
    # Case 1: USN is NOT in the database -> Initiate Self-Scrape job
    if not student:
        default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        target_url = (default_link.url if default_link and default_link.url else settings.VTU_URL_SEM1).strip()
        res = await ondemand_scraper.start_session(
            target_usn=clean_usn,
            semester="1",
            target_url=target_url,
            student_usn=clean_usn,
            is_self_scrape=True,
        )

        if res.get("server_busy"):
            return LoginGateChallengeResponse(
                ok=False,
                require_captcha=False,
                server_busy=True,
                retry_after=res.get("retry_after", 60),
                message=res.get("message") or "Service is under load. Server is currently serving 5 users. Please wait 1 minute.",
            )

        if not res or not res.get("ok"):
            raise HTTPException(
                status_code=503,
                detail=res.get("message") or "VTU examination servers are currently busy or slow. Please try again."
            )

        return LoginGateChallengeResponse(
            ok=False,
            require_captcha=True,
            session_id=res["session_id"],
            captcha_base64=res["captcha_base64"],
            message="Please solve this captcha to verify your session and update campus records.",
        )

    if student.is_hidden:
        raise HTTPException(
            status_code=403,
            detail="USN deleted, request admin to add this USN data again and send your selfie to verify that you are the owner of the USN."
        )

    # Privacy & Security (Step 4):
    # Verify password FIRST before triggering any scraping gate
    if student.is_claimed and student.password_hash:
        if not verify_password(password, student.password_hash):
            raise HTTPException(
                status_code=401,
                detail="Incorrect password for this USN. If someone else took your USN, click 'Claim Ownership' to verify with your selfie photo."
            )

    # If USN was unclaimed in DB, lock with new password
    if not student.is_claimed or not student.password_hash:
        student.password_hash = hash_password(password)
        student.is_claimed = True

    # Case 2: User IS in the database & password is verified.
    # If Admin enabled No-Captcha Mode (all results updated), skip crowdsourced captcha gate.
    target_info = None if is_no_captcha_mode(db) else ondemand_scraper.get_next_scrape_target(db)

    # If NO crowdsource target queued by admin, verified students log in immediately!
    if not target_info:
        student.login_count = (student.login_count or 0) + 1
        student.last_login_at = datetime.utcnow()
        log_entry = LoginLog(
            usn=student.usn,
            name=student.name,
            branch=student.branch,
            login_at=datetime.utcnow(),
            ip_address=client_ip,
        )
        db.add(log_entry)
        db.commit()
        token = create_session(student.usn, student.password_hash)
        return LoginGateChallengeResponse(
            ok=True,
            require_captcha=False,
            status="authenticated",
            token=token,
            usn=student.usn,
            name=student.name,
            branch=student.branch,
            login_count=student.login_count,
            onboarding_completed=_is_onboarding_complete(student),
            message="Authentication successful! Welcome back."
        )

    target, target_usn = target_info
    print(f"[LOGIN GATE] Initiating mandatory crowdsourced captcha for student {clean_usn} (target: {target_usn}, portal: {target.vtu_link})")

    target_portal = (target.vtu_link or settings.VTU_URL_SEM1).strip()
    res = await ondemand_scraper.start_session(
        target_usn=target_usn,
        semester=target.semester or "1",
        target_url=target_portal,
        student_usn=clean_usn,
        is_self_scrape=False,
        target_id=target.id,
    )

    if res and res.get("ok"):
        return LoginGateChallengeResponse(
            ok=False,
            require_captcha=True,
            session_id=res["session_id"],
            transport=res.get("transport"),
            captcha_base64=res["captcha_base64"],
            message="Please solve this captcha to verify your session and update campus records.",
        )
    else:
        # Fallback: VTU examination servers did not provide a captcha in time or are busy.
        # Verified students must NEVER be blocked from accessing their account and marks!
        print(f"[LOGIN GATE] Target {target_usn} captcha fetch was unsuccessful. Bypassing gate and logging verified student {clean_usn} in directly.")
        student.login_count = (student.login_count or 0) + 1
        student.last_login_at = datetime.utcnow()
        log_entry = LoginLog(
            usn=student.usn,
            name=student.name,
            branch=student.branch,
            login_at=datetime.utcnow(),
            ip_address=client_ip,
        )
        db.add(log_entry)
        db.commit()
        token = create_session(student.usn, student.password_hash)
        return LoginGateChallengeResponse(
            ok=True,
            require_captcha=False,
            status="authenticated",
            token=token,
            usn=student.usn,
            name=student.name,
            branch=student.branch,
            login_count=student.login_count,
            onboarding_completed=_is_onboarding_complete(student),
            message="Authentication successful! Welcome back."
        )


@app.post("/api/auth/gate/submit", response_model=LoginGateSubmitResponse)
@limiter.limit("5/minute")
async def submit_login_gate_captcha(
    req: LoginGateSubmitRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    clean_usn = req.usn.strip().upper()
    password = req.password.strip()

    if not clean_usn or not password:
        raise HTTPException(status_code=400, detail="USN and password are required.")
    if not req.captcha.strip():
        raise HTTPException(status_code=400, detail="Captcha code is required.")
    if not req.session_id:
        raise HTTPException(status_code=400, detail="session_id is required.")

    client_ip = request.client.host if request.client else "unknown"
    res = await ondemand_scraper.submit_captcha(
        session_id=req.session_id,
        captcha_code=req.captcha.strip(),
        password=password,
        client_ip=client_ip,
    )

    if res.get("bypassed"):
        auth_resp = res.get("auth_response")
        student_row = db.query(Student).filter(Student.usn == clean_usn).first()
        onb_done = _is_onboarding_complete(student_row) if student_row else False
        if isinstance(auth_resp, dict):
            auth_resp["onboarding_completed"] = onb_done
        elif auth_resp is not None and hasattr(auth_resp, "onboarding_completed"):
            auth_resp.onboarding_completed = onb_done
        return LoginGateSubmitResponse(
            ok=True,
            bypassed=True,
            fail_count=res.get("fail_count", 3),
            onboarding_completed=onb_done,
            auth_response=auth_resp,
            message=res.get("message", "VTU servers are currently unresponsive. Logging you in with cached data."),
        )

    if not res.get("ok"):
        return LoginGateSubmitResponse(
            ok=False,
            require_captcha=True,
            session_id=res.get("session_id") or req.session_id,
            new_captcha_base64=res.get("new_captcha_base64"),
            fail_count=res.get("fail_count", 0),
            reason=res.get("reason"),
            message=res.get("message") or "Incorrect captcha code. Please try again.",
        )

    # Audit log crowdsourced captcha completion
    target_usn = res.get("target_usn")
    if target_usn and target_usn.strip().upper() != clean_usn:
        try:
            c_log = UserCaptchaLog(
                user_usn=clean_usn,
                target_usn=target_usn.strip().upper(),
                vtu_link=res.get("portal_url") or "",
                action="login_gate",
                ip_address=client_ip,
            )
            db.add(c_log)
            db.commit()
        except Exception:
            pass

    auth_resp = res.get("auth_response")
    student_row = db.query(Student).filter(Student.usn == clean_usn).first()
    onb_done = _is_onboarding_complete(student_row) if student_row else False
    if isinstance(auth_resp, dict):
        auth_resp["onboarding_completed"] = onb_done
    elif auth_resp is not None and hasattr(auth_resp, "onboarding_completed"):
        auth_resp.onboarding_completed = onb_done

    return LoginGateSubmitResponse(
        ok=True,
        require_captcha=False,
        onboarding_completed=onb_done,
        auth_response=auth_resp,
        message=res.get("message", "Verification successful!"),
    )


# -------------------------------------------------------------
# Faculty Authentication & Elevated Portal Gate
# -------------------------------------------------------------

@app.post("/api/auth/faculty-login", response_model=FacultyLoginResponse)
@limiter.limit("5/minute")
async def faculty_login(
    req: FacultyLoginRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    clean_username = req.username.strip().lower()
    password = req.password.strip()

    if not clean_username or not password:
        raise HTTPException(status_code=400, detail="Faculty username and password are required.")

    faculty = db.query(Faculty).filter(func.lower(Faculty.username) == clean_username).first()
    if not faculty:
        raise HTTPException(status_code=401, detail="Invalid faculty username or password.")

    if not verify_password(password, faculty.password_hash):
        raise HTTPException(status_code=401, detail="Invalid faculty username or password.")

    client_ip = request.client.host if request.client else "unknown"

    def issue_faculty_login_response(message: str) -> FacultyLoginResponse:
        login_log = FacultyLoginLog(
            faculty_username=faculty.username,
            timestamp=datetime.utcnow(),
            ip_address=client_ip,
        )
        db.add(login_log)
        db.commit()

        token = create_faculty_jwt(faculty)
        return FacultyLoginResponse(
            ok=True,
            require_captcha=False,
            token=token,
            status="authenticated",
            faculty=FacultyInfo(
                username=faculty.username,
                name=faculty.name,
                department=faculty.department,
            ),
            message=message,
        )

    # Stage 2: Captcha solution submitted
    if req.session_id and req.captcha_solution and req.captcha_solution.strip():
        res = await ondemand_scraper.submit_captcha(
            session_id=req.session_id,
            captcha_code=req.captcha_solution.strip(),
            password=password,
            client_ip=client_ip,
        )

        if not res.get("ok") and not res.get("bypassed"):
            return FacultyLoginResponse(
                ok=False,
                require_captcha=True,
                session_id=res.get("session_id") or req.session_id,
                captcha_base64=res.get("new_captcha_base64"),
                message=res.get("message") or "Incorrect captcha code. Please try again."
            )

        return issue_faculty_login_response("Faculty security verification verified.")

    # If Admin enabled No-Captcha Mode, allow faculty login directly without VTU captcha
    if is_no_captcha_mode(db):
        return issue_faculty_login_response("Faculty authenticated successfully.")

    # Stage 1: Check credentials and trigger crowdsourced VTU captcha challenge
    target_info = ondemand_scraper.get_next_scrape_target(db)
    if target_info:
        target, target_usn = target_info
        target_portal = (target.vtu_link or settings.VTU_URL_SEM1).strip()
        target_sem = target.semester or "1"
        target_id = target.id
    else:
        unscraped = db.query(Student).filter(~Student.marks.any(), Student.is_hidden == False).first()
        target_usn = unscraped.usn if unscraped else "1RM25CS001"
        target_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        target_portal = (target_link.url if target_link and target_link.url else settings.VTU_URL_SEM1).strip()
        target_sem = "1"
        target_id = None

    res = await ondemand_scraper.start_session(
        target_usn=target_usn,
        semester=target_sem,
        target_url=target_portal,
        student_usn=faculty.username,
        is_self_scrape=False,
        target_id=target_id,
    )

    if res and res.get("ok"):
        return FacultyLoginResponse(
            ok=False,
            require_captcha=True,
            session_id=res["session_id"],
            captcha_base64=res["captcha_base64"],
            message="Faculty security verification: please solve this VTU captcha to verify session.",
        )
    else:
        # Fallback if VTU unreachable
        return issue_faculty_login_response("Faculty authenticated successfully.")



# -------------------------------------------------------------
# On-Demand Student Registration & Live VTU Captcha Extraction
# -------------------------------------------------------------

@app.post("/api/auth/on-demand/start", response_model=OnDemandStartResponse)
async def start_on_demand_registration(req: OnDemandStartRequest, db: Session = Depends(get_db)):
    clean_usn = req.usn.strip().upper()
    if not clean_usn or len(clean_usn) < 5:
        raise HTTPException(status_code=400, detail="Invalid USN format.")

    # Check if student exists in DB
    existing = db.query(Student).filter(Student.usn == clean_usn).first()
    if existing and existing.is_hidden:
        raise HTTPException(
            status_code=403,
            detail="USN deleted, request admin to add this USN data again and send your selfie to verify that you are the owner of the USN."
        )

    if existing and existing.is_claimed and existing.password_hash:
        raise HTTPException(
            status_code=400,
            detail="This USN is already registered. Please sign in directly using your password, or submit a claim if someone else claimed it."
        )

    # Determine target VTU portal link
    target_url = None
    if req.custom_url and req.custom_url.strip():
        target_url = req.custom_url.strip()
    elif req.semester_link_id:
        link = db.query(SemesterLink).filter(SemesterLink.id == req.semester_link_id).first()
        if link and link.url:
            target_url = link.url

    if not target_url:
        default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        if default_link and default_link.url:
            target_url = default_link.url
        else:
            first_link = db.query(SemesterLink).order_by(SemesterLink.id.asc()).first()
            if first_link and first_link.url:
                target_url = first_link.url
            else:
                target_url = settings.VTU_URL_SEM1

    semester = req.semester or "1"
    res = await ondemand_scraper.start_session(clean_usn, semester=semester, target_url=target_url)
    if res.get("server_busy"):
        return OnDemandStartResponse(
            ok=False,
            server_busy=True,
            retry_after=res.get("retry_after", 60),
            usn=clean_usn,
            message=res.get("message") or "Service is under load. Server is currently serving 5 users. Please wait 1 minute.",
        )
    if not res.get("ok"):
        raise HTTPException(status_code=502, detail=res.get("message", "Failed to connect to VTU portal."))

    return OnDemandStartResponse(
        ok=True,
        session_id=res["session_id"],
        captcha_base64=res["captcha_base64"],
        usn=clean_usn,
        message=res.get("message")
    )


@app.post("/api/auth/on-demand/refresh", response_model=OnDemandRefreshResponse)
async def refresh_on_demand_captcha(req: OnDemandRefreshRequest):
    if not req.session_id:
        raise HTTPException(status_code=400, detail="session_id is required.")
    res = await ondemand_scraper.refresh_captcha(req.session_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("message", "Failed to refresh captcha."))
    return OnDemandRefreshResponse(
        ok=True,
        captcha_base64=res.get("captcha_base64"),
        message="New captcha loaded."
    )


@app.post("/api/auth/on-demand/cancel")
async def cancel_on_demand_captcha(req: SessionCancelRequest):
    if req.session_id:
        await ondemand_scraper.cancel_session(req.session_id)
    return {"ok": True, "message": "Verification session cancelled."}


@app.post("/api/auth/on-demand/submit", response_model=OnDemandSubmitResponse)
async def submit_on_demand_captcha(
    req: OnDemandSubmitRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    clean_usn = req.usn.strip().upper()
    password = req.password.strip()

    if not clean_usn or not password:
        raise HTTPException(status_code=400, detail="USN and password are required.")
    if len(password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")
    if not req.captcha or not req.captcha.strip():
        raise HTTPException(status_code=400, detail="Captcha code is required.")
    if not req.session_id:
        raise HTTPException(status_code=400, detail="session_id is required.")

    client_ip = request.client.host if request.client else "unknown"
    res = await ondemand_scraper.submit_captcha(
        session_id=req.session_id,
        captcha_code=req.captcha.strip(),
        password=password,
        client_ip=client_ip
    )

    return OnDemandSubmitResponse(
        ok=bool(res.get("ok")),
        status=res.get("status"),
        token=res.get("token"),
        usn=res.get("usn"),
        name=res.get("name"),
        branch=res.get("branch"),
        login_count=res.get("login_count"),
        total_marks=res.get("total_marks"),
        max_marks=res.get("max_marks"),
        percentage=res.get("percentage"),
        reason=res.get("reason"),
        new_captcha_base64=res.get("new_captcha_base64"),
        message=res.get("message"),
    )


@app.get("/api/auth/verify-session", response_model=StudentSessionVerifyResponse)
def verify_student_session(
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(
            status_code=401,
            detail="Session has expired or USN has been hidden/deleted. Please log in again."
        )
    student = db.query(Student).filter(Student.usn == usn).first()
    if not student or student.is_hidden:
        raise HTTPException(
            status_code=401,
            detail="USN deleted, request admin to add this USN data again and send your selfie to verify that you are the owner of the USN."
        )
    return StudentSessionVerifyResponse(
        valid=True,
        usn=student.usn,
        name=student.name,
        branch=student.branch,
        onboarding_completed=_is_onboarding_complete(student),
        message="Active"
    )


@app.post("/api/student/onboarding", response_model=StudentOut)
@limiter.limit("10/minute")
def complete_student_onboarding(
    req: StudentOnboardingRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """One-time mandatory builder & social onboarding gate (also used for owner edits)."""
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Authentication required.")
    student = db.query(Student).filter(Student.usn == usn).first()
    if not student or student.is_hidden:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    gh = req.github_handle.strip().lstrip("@").strip()
    li = req.linkedin_url.strip()
    builder_id = (req.sunstone_builder_id or "").strip()
    if "builders.sunstone.in/builders/" in builder_id.lower():
        builder_id = builder_id.split("/builders/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")

    if not gh or " " in gh or "/" in gh:
        raise HTTPException(status_code=400, detail="Valid GitHub username is required.")
    if not li or "linkedin.com/in/" not in li.lower():
        raise HTTPException(status_code=400, detail="Valid LinkedIn profile URL (linkedin.com/in/...) is required.")
    if not li.lower().startswith("http"):
        li = f"https://{li}"

    student.github_handle = gh
    student.github_url = f"https://github.com/{gh}"
    student.linkedin_url = sanitize_url(li)
    student.sunstone_builder_id = sanitize_text(builder_id) if builder_id else None
    student.leetcode_handle = (req.leetcode_handle or "").strip().lstrip("@") or None
    student.codeforces_handle = (req.codeforces_handle or "").strip().lstrip("@") or None
    student.instagram_handle = (req.instagram_handle or "").strip().lstrip("@") or None
    student.snapchat_handle = (req.snapchat_handle or "").strip().lstrip("@") or None

    if req.github_commits_30d is not None:
        student.github_commits_30d = req.github_commits_30d
    if req.leetcode_solved is not None:
        student.leetcode_solved = req.leetcode_solved
    if req.codeforces_rating is not None:
        student.codeforces_rating = req.codeforces_rating
    student.radar_synced_at = datetime.utcnow()
    student.onboarding_completed = True

    db.commit()
    db.refresh(student)
    return sanitize_student_record(student, viewer_usn=usn)


@app.patch("/api/student/profile", response_model=StudentOut)
@limiter.limit("12/minute")
def patch_student_profile(
    req: StudentProfilePatchRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """Authenticated update for claimed student's GitHub, LeetCode, LinkedIn, and bio tagline."""
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Authentication required.")
    student = db.query(Student).filter(Student.usn == usn).first()
    if not student or student.is_hidden:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    if req.github_handle is not None:
        gh = req.github_handle.strip().lstrip("@").strip()
        if gh and (" " in gh or "/" in gh):
            raise HTTPException(status_code=400, detail="Invalid GitHub handle.")
        student.github_handle = gh or None
        student.github_url = f"https://github.com/{gh}" if gh else ""
    if req.leetcode_handle is not None:
        student.leetcode_handle = req.leetcode_handle.strip().lstrip("@") or None
    if req.linkedin_url is not None:
        li = req.linkedin_url.strip()
        if li and "linkedin.com/in/" not in li.lower():
            raise HTTPException(status_code=400, detail="LinkedIn URL must contain linkedin.com/in/.")
        if li and not li.lower().startswith("http"):
            li = f"https://{li}"
        student.linkedin_url = sanitize_url(li) if li else ""
    if req.bio_tagline is not None:
        student.bio_tagline = sanitize_text(req.bio_tagline, max_length=120).strip() or None

    db.commit()
    db.refresh(student)
    return sanitize_student_record(student, viewer_usn=usn)


@app.patch("/api/student/radar-cache/{target_usn}")
@limiter.limit("12/minute")
def update_student_radar_cache(
    target_usn: str,
    req: RadarCacheUpdateRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """Owner-authenticated cache update for Dev Radar leaderboard metrics (throttled 6h/USN)."""
    viewer_usn = verify_session_token(x_student_token, db)
    if not viewer_usn:
        raise HTTPException(status_code=401, detail="Authentication required.")

    clean_usn = target_usn.strip().upper()
    if viewer_usn.strip().upper() != clean_usn:
        raise HTTPException(status_code=403, detail="Forbidden: You can only refresh your own radar cache.")

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student or student.is_hidden:
        raise HTTPException(status_code=404, detail="Student not found.")

    now = datetime.utcnow()
    if student.radar_synced_at and (now - student.radar_synced_at) < timedelta(hours=6):
        return {"ok": True, "throttled": True, "radar_synced_at": to_utc_iso(student.radar_synced_at)}

    old_gh = int(student.github_commits_30d or 0)
    old_lc = int(student.leetcode_solved or 0)
    display_name = (student.name or student.usn).split()[0]

    if req.github_commits_30d is not None:
        new_gh = int(req.github_commits_30d)
        if old_gh > 0 and (new_gh - old_gh) > 250:
            raise HTTPException(status_code=400, detail="Unrealistic GitHub commit jump in a single sync window.")
        student.github_commits_30d = new_gh
        if new_gh > old_gh and old_gh > 0:
            delta = new_gh - old_gh
            _log_grind_event(
                db,
                student.usn,
                student.name or student.usn,
                "GITHUB_PUSH",
                f"{display_name} pushed {delta} new commit{'s' if delta != 1 else ''} on GitHub",
            )
    if req.leetcode_solved is not None:
        new_lc = int(req.leetcode_solved)
        if old_lc > 0 and (new_lc - old_lc) > 100:
            raise HTTPException(status_code=400, detail="Unrealistic LeetCode solved jump in a single sync window.")
        student.leetcode_solved = new_lc
        if new_lc > old_lc and old_lc > 0:
            delta = new_lc - old_lc
            _log_grind_event(
                db,
                student.usn,
                student.name or student.usn,
                "LEETCODE_SOLVED",
                f"{display_name} solved {delta} new LeetCode problem{'s' if delta != 1 else ''}",
            )
    if req.codeforces_rating is not None:
        student.codeforces_rating = req.codeforces_rating
    student.radar_synced_at = now
    db.commit()
    return {"ok": True, "throttled": False, "radar_synced_at": to_utc_iso(now)}


@app.post("/api/auth/dispute")
@limiter.limit("5/minute")
def submit_usn_dispute(req: DisputeCreateRequest, request: Request, db: Session = Depends(get_db)):
    clean_usn = req.usn.strip().upper()
    new_password = req.new_password.strip()

    if not clean_usn or not new_password or not req.selfie_base64:
        raise HTTPException(status_code=400, detail="USN, new password, and selfie photo are required.")

    if len(new_password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")

    if len(req.selfie_base64) > 2_000_000:
        raise HTTPException(status_code=400, detail="Selfie photo payload exceeds maximum size limit (2MB).")

    import re
    if not re.match(r"^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$", req.selfie_base64.strip()):
        raise HTTPException(status_code=400, detail="Invalid selfie image format. Only JPEG, PNG, or WebP base64 images are allowed.")

    existing_pending = db.query(USNDispute).filter(
        USNDispute.usn == clean_usn,
        USNDispute.status == "pending"
    ).first()
    if existing_pending:
        raise HTTPException(status_code=400, detail=f"A verification claim for {clean_usn} is already pending admin review.")

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    student_name = student.name if student else "Pending Scrape"
    student_branch = student.branch if student else "ENG"

    dispute = USNDispute(
        usn=clean_usn,
        name=student_name,
        branch=student_branch,
        selfie_base64=req.selfie_base64,
        new_password_hash=hash_password(new_password),
        status="pending",
        created_at=datetime.utcnow(),
    )
    db.add(dispute)
    db.commit()
    db.refresh(dispute)

    return {
        "ok": True,
        "message": f"Verification submitted for {clean_usn}! The admin will review your selfie and approve your ownership."
    }


# -------------------------------------------------------------
# Missing USN Reports & Notice
# -------------------------------------------------------------

@app.post("/api/missing-usn/report")
@limiter.limit("5/minute")
def report_missing_usn(
    req: MissingUSNReportCreate,
    request: Request,
    db: Session = Depends(get_db)
):
    clean_usn = req.usn.strip().upper()
    if not clean_usn or len(clean_usn) < 4:
        raise HTTPException(status_code=400, detail="Please enter a valid USN.")

    client_ip = request.headers.get("x-forwarded-for")
    if client_ip:
        client_ip = client_ip.split(",")[0].strip()
    else:
        client_ip = request.client.host if request.client else "unknown"

    entry = MissingUSNReport(
        usn=clean_usn,
        name=sanitize_text(req.name, max_length=100) if req.name else "",
        branch=sanitize_text(req.branch, max_length=20).upper() if req.branch else "",
        message=sanitize_text(req.message, max_length=1000, allow_multiline=True) if req.message else "Student reported USN not found in database.",
        status="pending",
        reported_at=datetime.utcnow(),
        ip_address=client_ip,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)

    return {
        "ok": True,
        "message": f"Report received for USN {clean_usn}! Admin has been notified to scrape and import your semester results.",
        "id": entry.id
    }


@app.get("/api/admin/missing-usn", dependencies=[Depends(require_admin)])
def get_admin_missing_usn_reports(db: Session = Depends(get_db)):
    reports = db.query(MissingUSNReport).order_by(desc(MissingUSNReport.reported_at)).limit(100).all()
    return [
        {
            "id": r.id,
            "usn": r.usn,
            "name": r.name,
            "branch": r.branch,
            "message": r.message,
            "status": r.status,
            "reported_at": to_utc_iso(r.reported_at),
            "ip_address": r.ip_address,
        }
        for r in reports
    ]


@app.post("/api/admin/missing-usn/{report_id}/resolve", dependencies=[Depends(require_admin)])
def resolve_missing_usn_report(report_id: int, db: Session = Depends(get_db)):
    report = db.query(MissingUSNReport).filter(MissingUSNReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")
    report.status = "resolved"
    db.commit()
    return {"ok": True, "message": f"Report for {report.usn} marked as resolved."}


# -------------------------------------------------------------
# Revaluation, Missing Semester & Re-scrape Requests
# -------------------------------------------------------------

def format_rescrape_out(r: RescrapeRequest) -> dict:
    return {
        "id": r.id,
        "usn": r.usn,
        "name": r.name or r.usn,
        "branch": r.branch or "",
        "request_type": r.request_type,
        "target_semester": r.target_semester,
        "subject_codes": r.subject_codes or "",
        "custom_url": r.custom_url or "",
        "vtu_link": getattr(r, "vtu_link", None) or r.custom_url or "",
        "message": r.message or "",
        "status": r.status,
        "created_at": to_utc_iso(r.created_at),
        "resolved_at": to_utc_iso(r.resolved_at) if r.resolved_at else None,
        "admin_notes": r.admin_notes or "",
        "ip_address": r.ip_address or "",
    }


@app.post("/api/rescrape/request")
@limiter.limit("5/minute")
def create_rescrape_request(
    req: RescrapeRequestCreate,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    clean_usn = req.usn.strip().upper()
    if not clean_usn or len(clean_usn) < 4:
        raise HTTPException(status_code=400, detail="Please enter a valid USN.")

    # 0. Account Holder Verification: Strictly only the logged-in student can request an update for their OWN account
    session_usn = verify_session_token(x_student_token, db)
    if not session_usn or session_usn.strip().upper() != clean_usn:
        raise HTTPException(
            status_code=403,
            detail=f"Access restricted: Only the verified account owner logged in with USN {clean_usn} can submit a re-scrape request for their own marksheet."
        )

    # 1. Anti-Spam Check: Prevent user from spamming; allow only one active pending/in-progress request per USN
    existing_active = db.query(RescrapeRequest).filter(
        RescrapeRequest.usn == clean_usn,
        RescrapeRequest.status.in_(["pending", "in_progress"])
    ).order_by(desc(RescrapeRequest.created_at)).first()

    if existing_active:
        if req.request_type == "DATA_DELETION":
            if existing_active.request_type == "DATA_DELETION":
                sub_date = to_ist_str(existing_active.created_at)
                raise HTTPException(
                    status_code=400,
                    detail=f"A deletion request for USN {clean_usn} is already pending (submitted {sub_date}). The administrator will process it within 24 hours."
                )
            else:
                # Upgrade previous pending update request to DATA_DELETION
                existing_active.request_type = "DATA_DELETION"
                existing_active.status = "pending"
                existing_active.target_semester = "all"
                existing_active.message = sanitize_text(req.message, max_length=1000, allow_multiline=True) if req.message else "Data deletion requested."
                existing_active.created_at = datetime.utcnow()
                db.commit()
                db.refresh(existing_active)
                return {
                    "ok": True,
                    "message": "Deletion request sent to admin. Your data will be deleted in 24 hours.",
                    "id": existing_active.id,
                    "request": format_rescrape_out(existing_active)
                }
        else:
            sub_date = to_ist_str(existing_active.created_at)
            raise HTTPException(
                status_code=400,
                detail=f"A request for USN {clean_usn} is already in the queue (submitted {sub_date}). The admin has been notified and will review your update soon!"
            )

    # 2. Rate limit by client IP (max 5 requests per day)
    client_ip = get_client_ip(request)

    one_day_ago = datetime.utcnow() - timedelta(days=1)
    recent_ip_count = db.query(RescrapeRequest).filter(
        RescrapeRequest.ip_address == client_ip,
        RescrapeRequest.created_at >= one_day_ago
    ).count()

    if recent_ip_count >= 5:
        raise HTTPException(
            status_code=429,
            detail="Rate limit reached for your network: maximum 5 requests per 24 hours. Please wait before submitting again."
        )

    # Lookup student record to autofill name & branch if not provided
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    student_name = sanitize_text(req.name, max_length=100) if req.name else (student.name if student else clean_usn)
    student_branch = sanitize_text(req.branch, max_length=20).upper() if req.branch else (student.branch if student else "")
    clean_msg = sanitize_text(req.message, max_length=1000, allow_multiline=True) if req.message else ""
    clean_codes = sanitize_text(req.subject_codes, max_length=200) if req.subject_codes else ""

    vtu_link_raw = (req.vtu_link or req.custom_url or "").strip()
    vtu_link_val = validate_and_sanitize_vtu_url(vtu_link_raw)

    entry = RescrapeRequest(
        usn=clean_usn,
        name=student_name,
        branch=student_branch,
        request_type=req.request_type,
        target_semester=req.target_semester or "1",
        subject_codes=clean_codes,
        custom_url=vtu_link_val,
        vtu_link=vtu_link_val,
        message=req.message.strip() if req.message else "",
        status="pending",
        created_at=datetime.utcnow(),
        ip_address=client_ip,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)

    resp_msg = (
        "Deletion request sent to admin. Your data will be deleted in 24 hours."
        if req.request_type == "DATA_DELETION"
        else f"Update request sent! Admin has been notified to refresh results for USN {clean_usn}."
    )

    return {
        "ok": True,
        "message": resp_msg,
        "id": entry.id,
        "request": format_rescrape_out(entry)
    }


@app.get("/api/rescrape/status", response_model=RescrapeStatusResponse)
def get_rescrape_status(usn: str = Query(...), db: Session = Depends(get_db)):
    clean_usn = usn.strip().upper()
    pending = db.query(RescrapeRequest).filter(
        RescrapeRequest.usn == clean_usn,
        RescrapeRequest.status.in_(["pending", "in_progress"])
    ).order_by(desc(RescrapeRequest.created_at)).first()

    last = db.query(RescrapeRequest).filter(
        RescrapeRequest.usn == clean_usn
    ).order_by(desc(RescrapeRequest.created_at)).first()

    return {
        "has_pending": bool(pending),
        "pending_request": format_rescrape_out(pending) if pending else None,
        "last_request": format_rescrape_out(last) if last else None
    }


@app.get("/api/admin/rescrape-requests", dependencies=[Depends(require_admin)])
def get_admin_rescrape_requests(
    status: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    query = db.query(RescrapeRequest)
    if status and status != "all":
        query = query.filter(RescrapeRequest.status == status)
    requests = query.order_by(desc(RescrapeRequest.created_at)).limit(150).all()
    return [format_rescrape_out(r) for r in requests]


@app.post("/api/admin/rescrape-requests/{request_id}/action", dependencies=[Depends(require_admin)])
def handle_admin_rescrape_action(
    request_id: int,
    req: RescrapeActionRequest,
    db: Session = Depends(get_db)
):
    item = db.query(RescrapeRequest).filter(RescrapeRequest.id == request_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Request not found.")

    if req.action == "resolve":
        item.status = "resolved"
        item.resolved_at = datetime.utcnow()
        if req.admin_notes:
            item.admin_notes = req.admin_notes
        db.commit()
        return {"ok": True, "message": f"Request for {item.usn} marked as resolved."}

    elif req.action == "reject":
        item.status = "rejected"
        item.resolved_at = datetime.utcnow()
        if req.admin_notes:
            item.admin_notes = req.admin_notes
        db.commit()
        return {"ok": True, "message": f"Request for {item.usn} marked as rejected."}

    elif req.action == "scrape_now":
        if scraper_worker.is_active():
            raise HTTPException(status_code=400, detail="Scraper is currently running another job. Please wait for it to complete.")

        if item.target_semester == "both":
            # If student already has Sem 1 in DB, scrape Sem 2; otherwise scrape Sem 1
            has_sem1 = db.query(Mark).filter(Mark.usn == item.usn, Mark.semester == "1").first() is not None
            target_sem = "2" if has_sem1 else "1"
        elif item.target_semester in ("1", "2"):
            target_sem = item.target_semester
        else:
            target_sem = "1"
        custom_url = (item.vtu_link or item.custom_url or "").strip() or None

        started = scraper_worker.start(
            start_usn=item.usn,
            end_usn=item.usn,
            semester=target_sem,
            custom_url=custom_url
        )
        if not started:
            raise HTTPException(status_code=400, detail="Could not initiate scraper worker.")

        item.status = "in_progress"
        db.commit()
        return {
            "ok": True,
            "message": f"Launched scraper for {item.usn} (Sem {target_sem})! Monitor progress in the Scraper tab."
        }

    elif req.action == "queue_crowdsource":
        target_url = (item.vtu_link or item.custom_url or "").strip()
        if not target_url:
            default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
            target_url = default_link.url if default_link else settings.VTU_URL_SEM1

        target_sem = item.target_semester if item.target_semester in ("1", "2") else "1"

        new_target = ScrapeTarget(
            start_usn=item.usn.strip().upper(),
            end_usn=item.usn.strip().upper(),
            vtu_link=target_url,
            semester=target_sem,
            status="PENDING",
            current_usn_index=item.usn.strip().upper(),
            force_update=True,
        )
        db.add(new_target)
        item.status = "in_progress"
        item.admin_notes = req.admin_notes or f"Queued for crowdsourced verification (force_update=True) on {target_url}"
        db.commit()
        return {
            "ok": True,
            "message": f"USN {item.usn} queued in Crowdsourced Gate with Force Update enabled! Next logging-in student will solve this captcha."
        }

    elif req.action == "hide_student":
        student = db.query(Student).filter(Student.usn == item.usn).first()
        if student:
            student.is_hidden = True
        item.status = "resolved"
        item.resolved_at = datetime.utcnow()
        item.admin_notes = req.admin_notes or "Profile hidden from public view per data deletion request."
        db.commit()
        return {"ok": True, "message": f"Student {item.usn} profile has been hidden from public views and active sessions revoked."}

    elif req.action == "unhide_student":
        student = db.query(Student).filter(Student.usn == item.usn).first()
        if student:
            student.is_hidden = False
        db.commit()
        return {"ok": True, "message": f"Student {item.usn} profile is now visible in public views."}

    else:
        raise HTTPException(status_code=400, detail=f"Unknown action: {req.action}")


@app.patch("/api/admin/students/{usn}/visibility", dependencies=[Depends(require_admin)])
def toggle_student_visibility(
    usn: str,
    hidden: bool = Query(..., description="Whether to hide the student profile from public views"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    student.is_hidden = hidden
    db.commit()
    return {
        "ok": True,
        "usn": clean_usn,
        "is_hidden": student.is_hidden,
        "message": f"Student {clean_usn} is now {'hidden from' if hidden else 'restored/visible in'} public views."
    }


@app.get("/api/admin/semester-audit", response_model=SemesterAuditResponse, dependencies=[Depends(require_admin)])
def get_admin_semester_audit(db: Session = Depends(get_db)):
    students = db.query(Student).order_by(Student.usn).all()
    audit_list = []
    complete_both = 0
    missing_sem2 = 0
    missing_sem1 = 0
    no_marks = 0

    for s in students:
        sems = {m.semester for m in s.marks}
        has_sem1 = "1" in sems
        has_sem2 = "2" in sems

        unique_sems = sorted(list(sems))
        missing = []
        if not has_sem1:
            missing.append("1")
        if not has_sem2:
            missing.append("2")

        if has_sem1 and has_sem2:
            complete_both += 1
        elif has_sem1 and not has_sem2:
            missing_sem2 += 1
        elif has_sem2 and not has_sem1:
            missing_sem1 += 1
        else:
            no_marks += 1

        sem1_bl = sum(1 for m in s.marks if m.semester == "1" and m.status in ("F", "A"))
        sem2_bl = sum(1 for m in s.marks if m.semester == "2" and m.status in ("F", "A"))

        audit_list.append(StudentSemesterAudit(
            usn=s.usn,
            name=s.name or s.usn,
            branch=s.branch,
            batch=s.batch,
            has_sem1=has_sem1,
            has_sem2=has_sem2,
            semesters_present=unique_sems,
            missing_semesters=missing,
            total_marks=s.total_marks,
            max_marks=s.max_marks,
            percentage=s.percentage,
            total_backlogs=s.total_backlogs,
            sem1_backlogs=sem1_bl,
            sem2_backlogs=sem2_bl,
        ))

    return SemesterAuditResponse(
        total_students=len(students),
        complete_both_sems=complete_both,
        missing_sem2=missing_sem2,
        missing_sem1=missing_sem1,
        no_marks=no_marks,
        students=audit_list
    )


def is_failed_status(status: Optional[str]) -> bool:
    if not status:
        return False
    st = status.strip().upper()
    return st in ("F", "A", "AB", "W", "NE", "FAIL", "ABSENT")


def is_passed_status(status: Optional[str]) -> bool:
    if not status:
        return False
    st = status.strip().upper()
    return st in ("P", "PASS")


def get_effective_student_marks(marks_list: List[Mark]) -> Dict[str, Mark]:
    """
    Deduplicates student marks across multiple semesters / re-attempts by distinct subject code.
    Precedence:
    1. A passed attempt ('P') supersedes any failed attempt ('F', 'A', etc.).
    2. Higher marks take precedence between attempts of equal pass/fail status.
    """
    effective: Dict[str, Mark] = {}
    for m in marks_list:
        code = (m.subject_code or "").strip().upper()
        if not code:
            continue
        st = (m.status or "").strip().upper()
        if code not in effective:
            effective[code] = m
        else:
            existing = effective[code]
            ext_st = (existing.status or "").strip().upper()
            if is_passed_status(st) and not is_passed_status(ext_st):
                effective[code] = m
            elif is_passed_status(st) and is_passed_status(ext_st) and (m.total or 0) > (existing.total or 0):
                effective[code] = m
            elif not is_passed_status(st) and not is_passed_status(ext_st) and (m.total or 0) > (existing.total or 0):
                effective[code] = m
    return effective


@app.post("/api/admin/recalculate-cumulative-totals", dependencies=[Depends(require_admin)])
def recalculate_cumulative_totals(
    usn: Optional[str] = Query(None, description="Optional single USN to recalculate, or omit for all students"),
    db: Session = Depends(get_db)
):
    """
    Recalculates cumulative degree totals, percentages, CGPA, and backlogs from scratch
    using the distinct-subject deduplication algorithm across all available semesters in the database.
    Fixes legacy records where multi-semester max_marks were frozen at 800/900.
    """
    query = db.query(Student)
    if usn:
        query = query.filter(Student.usn == usn.strip().upper())
    students = query.all()

    updated_count = 0
    for student in students:
        all_marks = db.query(Mark).filter(Mark.usn == student.usn).all()
        if not all_marks:
            continue

        effective_subjects = get_effective_student_marks(all_marks)
        final_marks = list(effective_subjects.values())
        student.total_marks = sum(m.total or 0 for m in final_marks)
        student.max_marks = sum(m.max_marks or 0 for m in final_marks)
        student.total_backlogs = sum(1 for m in final_marks if is_failed_status(m.status))
        student.percentage = round((student.total_marks / student.max_marks * 100), 2) if student.max_marks > 0 else 0.0
        gpa_info = calculate_student_credits_and_gpa(all_marks)
        student.cgpa = gpa_info.get("cgpa", 0.0)
        updated_count += 1

    db.commit()
    return {
        "ok": True,
        "message": f"Successfully recalculated cumulative totals for {updated_count} students.",
        "updated_count": updated_count
    }



@app.get("/api/admin/disputes", response_model=List[DisputeOut], dependencies=[Depends(require_admin)])
def get_admin_disputes(db: Session = Depends(get_db)):
    return db.query(USNDispute).order_by(desc(USNDispute.created_at)).limit(100).all()


@app.post("/api/admin/disputes/{dispute_id}/review", dependencies=[Depends(require_admin)])
def review_dispute(dispute_id: int, req: DisputeReviewRequest, db: Session = Depends(get_db)):
    dispute = db.query(USNDispute).filter(USNDispute.id == dispute_id).first()
    if not dispute:
        raise HTTPException(status_code=404, detail="Dispute record not found.")

    if req.action == "approve":
        student = db.query(Student).filter(Student.usn == dispute.usn).first()
        if student:
            student.password_hash = dispute.new_password_hash
            student.is_claimed = True
            student.is_hidden = False  # Restores/unhides the USN data for the verified owner!
        dispute.status = "approved"
        dispute.reviewed_at = datetime.utcnow()
        dispute.admin_notes = req.admin_notes or "Approved by admin after selfie verification."
        db.commit()
        return {
            "ok": True,
            "message": f"Ownership of {dispute.usn} transferred to real student! Previous imposter session was immediately kicked out."
        }
    elif req.action == "reject":
        dispute.status = "rejected"
        dispute.reviewed_at = datetime.utcnow()
        dispute.admin_notes = req.admin_notes or "Rejected by admin."
        db.commit()
        return {"ok": True, "message": f"Claim for {dispute.usn} was rejected."}
    else:
        raise HTTPException(status_code=400, detail="Invalid action. Use 'approve' or 'reject'.")


def _prune_stale_audit_logs(db: Session, max_days: int = 2):
    """Automatically removes audit and tracking logs older than 2 days to maintain privacy and prevent unbounded DB growth."""
    try:
        cutoff = datetime.utcnow() - timedelta(days=max_days)
        db.query(LoginLog).filter(LoginLog.login_at < cutoff).delete(synchronize_session=False)
        db.query(ComparisonLog).filter(ComparisonLog.compared_at < cutoff).delete(synchronize_session=False)
        db.query(UserCaptchaLog).filter(UserCaptchaLog.solved_at < cutoff).delete(synchronize_session=False)
        db.query(FacultyLoginLog).filter(FacultyLoginLog.timestamp < cutoff).delete(synchronize_session=False)
        db.query(FacultyComparisonLog).filter(FacultyComparisonLog.timestamp < cutoff).delete(synchronize_session=False)
        attendance_cutoff = datetime.utcnow() - timedelta(days=max(max_days, 7))
        db.query(AttendanceCalcLog).filter(AttendanceCalcLog.created_at < attendance_cutoff).delete(synchronize_session=False)
        db.commit()
    except Exception as e:
        print(f"⚠️ Notice during stale audit logs cleanup: {e}")


@app.get("/api/admin/login-logs", dependencies=[Depends(require_admin)])
def get_admin_login_logs(db: Session = Depends(get_db)):
    logs = db.query(LoginLog).order_by(desc(LoginLog.login_at)).limit(150).all()
    total_logins = db.query(LoginLog).count()

    unique_count = db.query(func.count(distinct(LoginLog.usn))).scalar() or 0

    frequency = (
        db.query(
            LoginLog.usn,
            LoginLog.name,
            LoginLog.branch,
            func.count(LoginLog.id).label("count"),
            func.max(LoginLog.login_at).label("last_login")
        )
        .group_by(LoginLog.usn, LoginLog.name, LoginLog.branch)
        .order_by(desc("count"))
        .limit(50)
        .all()
    )

    freq_list = [
        {
            "usn": row[0],
            "name": row[1],
            "branch": row[2],
            "login_count": row[3],
            "last_login": to_utc_iso(row[4]),
        }
        for row in frequency
    ]

    return {
        "total_logins": total_logins,
        "unique_students": unique_count,
        "frequency": freq_list,
        "recent_logs": [
            {
                "id": l.id,
                "usn": l.usn,
                "name": l.name,
                "branch": l.branch,
                "login_at": to_utc_iso(l.login_at),
                "ip_address": l.ip_address,
            }
            for l in logs
        ]
    }


# -------------------------------------------------------------
# Scraper Endpoints
# -------------------------------------------------------------

@app.post("/api/scrape/start", dependencies=[Depends(require_admin)])
async def start_scraping(req: ScrapeRequest, db: Session = Depends(get_db)):
    if ondemand_scraper._use_stateless_db():
        raise HTTPException(
            status_code=400,
            detail="Admin batch scraper runs on Render backup server (not serverless Vercel).",
        )
    if scraper_worker.is_active():
        raise HTTPException(status_code=400, detail="A scraping job is already running.")
    
    clean_start = req.start_usn.strip().upper()
    clean_end = req.end_usn.strip().upper() if req.end_usn else clean_start

    target_custom_url = req.custom_url
    target_sem = req.semester

    if req.semester_link_id:
        link = db.query(SemesterLink).filter(SemesterLink.id == req.semester_link_id).first()
        if link:
            target_custom_url = link.url
            if link.semester:
                target_sem = link.semester

    started = scraper_worker.start(
        start_usn=clean_start,
        end_usn=clean_end,
        semester=target_sem,
        custom_url=target_custom_url
    )
    if not started:
        raise HTTPException(status_code=400, detail="Failed to start scraping job.")
    return {
        "message": "Scraping started.",
        "start_usn": clean_start,
        "end_usn": clean_end,
        "portal_url": target_custom_url or "default"
    }


@app.post("/api/scrape/stop", dependencies=[Depends(require_admin)])
async def stop_scraping():
    scraper_worker.stop()
    return {"message": "Scraping stopped."}


@app.post("/api/scrape/pause", dependencies=[Depends(require_admin)])
async def pause_scraping():
    if not job_manager.is_running:
        raise HTTPException(status_code=400, detail="No scraping job is currently running.")
    job_manager.pause()
    return {"ok": True, "is_paused": job_manager.is_paused, "status": job_manager.status}


@app.post("/api/scrape/resume", dependencies=[Depends(require_admin)])
async def resume_scraping():
    if not job_manager.is_running:
        raise HTTPException(status_code=400, detail="No scraping job is currently running.")
    job_manager.resume()
    return {"ok": True, "is_paused": job_manager.is_paused, "status": job_manager.status}


# -------------------------------------------------------------
# Semester Links CRUD Endpoints
# -------------------------------------------------------------

@app.get("/api/semester-links", response_model=List[SemesterLinkOut])
def get_semester_links(db: Session = Depends(get_db)):
    try:
        links = db.query(SemesterLink).order_by(SemesterLink.id.asc()).all()
        if not links:
            # Auto-seed default semester links if table is empty
            default_1 = SemesterLink(
                title="Semester 1 & 2 (2022 Scheme - Jan/Feb 2026)",
                url=settings.VTU_URL_SEM1,
                semester="1",
                is_default=True
            )
            default_2 = SemesterLink(
                title="Semester 2 (2022 Scheme - June/July 2026)",
                url=settings.VTU_URL_SEM2,
                semester="2",
                is_default=False
            )
            default_3 = SemesterLink(
                title="UG Summer / Makeup Exam 2026 (SME26cbcs)",
                url=settings.VTU_URL_MAKEUP,
                semester="2",
                is_default=False
            )
            db.add(default_1)
            db.add(default_2)
            db.add(default_3)
            db.commit()
            links = [default_1, default_2, default_3]
        return links
    except Exception as e:
        print(f"Error fetching semester links: {e}")
        return []


@app.get("/api/student/available-portals", response_model=List[StudentPortalOption])
def get_student_available_portals(db: Session = Depends(get_db)):
    """Returns available examination portals with headings and semester tags, keeping raw URLs hidden."""
    links = get_semester_links(db)
    return [
        StudentPortalOption(
            id=link.id,
            title=link.title,
            semester=link.semester or "1",
            is_default=bool(link.is_default),
        )
        for link in links
    ]


@app.post("/api/student/update-record/start", response_model=StudentUpdateStartResponse)
async def start_student_record_update(
    req: StudentUpdateStartRequest,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    if not current_usn:
        raise HTTPException(status_code=401, detail="Authentication required to update your record.")

    action_type = req.action_type or "UPDATE_RECORD"
    heading = ""

    if action_type == "UPDATE_RECORD":
        link = None
        if req.semester_link_id:
            link = db.query(SemesterLink).filter(SemesterLink.id == req.semester_link_id).first()
        if not link:
            link = db.query(SemesterLink).order_by(SemesterLink.is_default.desc(), SemesterLink.id.asc()).first()
        if not link:
            raise HTTPException(status_code=404, detail="No examination portal links have been configured by the administrator.")

        target_url = (link.url if link.url else settings.VTU_URL_SEM1).strip()
        target_sem = link.semester.strip() if link.semester else "1"
        heading = link.title

        res = await ondemand_scraper.start_session(
            target_usn=current_usn,
            semester=target_sem,
            target_url=target_url,
            is_self_scrape=True,
            mode="update",
        )
    else:
        # action_type == "DELETE_REQUEST"
        heading = "Profile Deletion Request"

        # Check crowdsourced target queue in admin
        target_info = ondemand_scraper.get_next_scrape_target(db)
        if target_info:
            target, target_usn = target_info
            target_portal = (target.vtu_link or settings.VTU_URL_SEM1).strip()
            res = await ondemand_scraper.start_session(
                target_usn=target_usn,
                semester=target.semester or "1",
                target_url=target_portal,
                student_usn=current_usn,
                is_self_scrape=False,
                target_id=target.id,
            )
        else:
            # Fallback to current USN or default portal for captcha
            res = await ondemand_scraper.start_session(
                target_usn=current_usn,
                semester="1",
                target_url=settings.VTU_URL_SEM1,
                student_usn=current_usn,
                is_self_scrape=True,
            )

    if res.get("server_busy"):
        return StudentUpdateStartResponse(
            ok=False,
            server_busy=True,
            retry_after=res.get("retry_after", 60),
            heading=heading,
            message=res.get("message") or "Service is under load. Server is currently serving 5 users. Please wait 1 minute.",
        )
    if not res.get("ok"):
        raise HTTPException(status_code=502, detail=res.get("message", "Unable to connect to verification portal. Please try again."))

    return StudentUpdateStartResponse(
        ok=True,
        session_id=res["session_id"],
        captcha_base64=res["captcha_base64"],
        heading=heading,
        message=res.get("message")
    )


@app.post("/api/student/update-record/refresh", response_model=StudentUpdateRefreshResponse)
async def refresh_student_record_update_captcha(req: StudentUpdateRefreshRequest):
    if not req.session_id:
        raise HTTPException(status_code=400, detail="session_id is required.")
    res = await ondemand_scraper.refresh_captcha(req.session_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("message", "Failed to refresh verification code."))
    return StudentUpdateRefreshResponse(
        ok=True,
        captcha_base64=res.get("captcha_base64"),
        message="New verification code loaded."
    )


@app.post("/api/student/update-record/cancel")
async def cancel_student_record_update(req: SessionCancelRequest):
    if req.session_id:
        await ondemand_scraper.cancel_session(req.session_id)
    return {"ok": True, "message": "Verification session cancelled."}


@app.post("/api/student/update-record/submit", response_model=StudentUpdateSubmitResponse)
async def submit_student_record_update_captcha(
    req: StudentUpdateSubmitRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    if not current_usn:
        raise HTTPException(status_code=401, detail="Authentication required to update your record.")

    if not req.session_id or not req.captcha or not req.captcha.strip():
        raise HTTPException(status_code=400, detail="Session ID and verification code are required.")

    client_ip = request.client.host if request.client else "unknown"
    action_type = req.action_type or "UPDATE_RECORD"

    res = await ondemand_scraper.submit_update_captcha(
        session_id=req.session_id,
        captcha_code=req.captcha.strip(),
        client_ip=client_ip
    )

    if not res.get("ok"):
        return StudentUpdateSubmitResponse(
            ok=False,
            message=res.get("message", "Incorrect verification code. Please try again."),
            reason=res.get("reason"),
            new_captcha_base64=res.get("new_captcha_base64")
        )

    # Captcha verified!
    student = db.query(Student).filter(Student.usn == current_usn).first()
    student_name = student.name if student else current_usn
    student_branch = student.branch if student else ""

    if action_type == "DELETE_REQUEST":
        existing = db.query(RescrapeRequest).filter(
            RescrapeRequest.usn == current_usn,
            RescrapeRequest.status.in_(["pending", "in_progress"])
        ).first()

        del_msg = (req.description or "Student requested profile removal and data deletion from public portal.").strip()
        if existing:
            existing.request_type = "DATA_DELETION"
            existing.message = sanitize_text(del_msg, max_length=1000, allow_multiline=True)
            existing.created_at = datetime.utcnow()
            db.commit()
        else:
            ticket = RescrapeRequest(
                usn=current_usn,
                name=student_name,
                branch=student_branch,
                request_type="DATA_DELETION",
                target_semester="all",
                message=sanitize_text(del_msg, max_length=1000, allow_multiline=True),
                status="pending",
                created_at=datetime.utcnow(),
                ip_address=client_ip,
            )
            db.add(ticket)
            db.commit()

        return StudentUpdateSubmitResponse(
            ok=True,
            message="deletion request sent to the admin ur profile will be removed from the portal."
        )

    else:
        return StudentUpdateSubmitResponse(
            ok=True,
            message="Admin updated ur record refresh the website to see the updated results."
        )



@app.post("/api/semester-links", response_model=SemesterLinkOut, dependencies=[Depends(require_admin)])
def create_semester_link(data: SemesterLinkCreate, db: Session = Depends(get_db)):
    clean_title = sanitize_text(data.title, max_length=150)
    clean_url = validate_and_sanitize_vtu_url(data.url)
    if not clean_title or not clean_url:
        raise HTTPException(status_code=400, detail="Title and valid VTU results URL are required.")
    
    # VTU form entry is always index.php
    if "resultpage.php" in clean_url:
        clean_url = clean_url.replace("resultpage.php", "index.php")

    new_link = SemesterLink(
        title=clean_title,
        url=clean_url,
        semester=data.semester.strip() or "1",
        is_default=data.is_default,
    )
    db.add(new_link)
    db.commit()
    db.refresh(new_link)
    return new_link


@app.delete("/api/semester-links/{link_id}", dependencies=[Depends(require_admin)])
def delete_semester_link(link_id: int, db: Session = Depends(get_db)):
    link = db.query(SemesterLink).filter(SemesterLink.id == link_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Semester link not found.")
    title = link.title
    db.delete(link)
    db.commit()
    return {"message": f"Semester link '{title}' deleted successfully."}


# -------------------------------------------------------------
# Crowdsourced Distributed Scrape Targets (Admin Only)
# -------------------------------------------------------------

@app.get("/api/admin/scrape-targets", response_model=List[ScrapeTargetOut], dependencies=[Depends(require_admin)])
def list_scrape_targets(db: Session = Depends(get_db)):
    return db.query(ScrapeTarget).order_by(ScrapeTarget.id.desc()).all()


@app.post("/api/admin/scrape-targets", response_model=ScrapeTargetOut, dependencies=[Depends(require_admin)])
def create_scrape_target(req: ScrapeTargetCreate, db: Session = Depends(get_db)):
    clean_start = req.start_usn.strip().upper()
    clean_end = req.end_usn.strip().upper()
    if not clean_start or not clean_end:
        raise HTTPException(status_code=400, detail="Start and End USN are required.")

    target_url = req.vtu_link
    target_sem = req.semester or "1"
    if req.semester_link_id:
        link = db.query(SemesterLink).filter(SemesterLink.id == req.semester_link_id).first()
        if link:
            if link.url:
                target_url = link.url
            if link.semester:
                target_sem = link.semester
    if not target_url:
        default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        target_url = default_link.url if default_link else settings.VTU_URL_SEM1
        if default_link and default_link.semester:
            target_sem = default_link.semester

    target_url = validate_and_sanitize_vtu_url(target_url)

    new_target = ScrapeTarget(
        start_usn=clean_start,
        end_usn=clean_end,
        vtu_link=target_url,
        semester=target_sem,
        status="PENDING",
        current_usn_index=clean_start,
        force_update=bool(req.force_update),
    )
    db.add(new_target)
    db.commit()
    db.refresh(new_target)
    return new_target


@app.delete("/api/admin/scrape-targets/{target_id}", dependencies=[Depends(require_admin)])
def delete_scrape_target(target_id: int, db: Session = Depends(get_db)):
    target = db.query(ScrapeTarget).filter(ScrapeTarget.id == target_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Scrape target queue not found.")
    db.delete(target)
    db.commit()
    return {"ok": True, "message": "Scrape target removed."}


# -------------------------------------------------------------
# System & Playwright Diagnostics
# -------------------------------------------------------------

@app.get("/api/system/browser-status")
def get_browser_status():
    """Checks whether Playwright Chromium is present and usable."""
    import os
    home = Path.home()
    possible_paths = [
        os.environ.get("PLAYWRIGHT_BROWSERS_PATH"),
        str(home / ".cache" / "ms-playwright"),
        "/opt/render/project/src/.cache/ms-playwright",
        str(home / "AppData" / "Local" / "ms-playwright"),
    ]
    detected_paths = [p for p in possible_paths if p and Path(p).exists()]
    return {
        "status": "ready" if detected_paths else "not_found",
        "detected_paths": detected_paths,
        "platform": sys.platform,
    }


@app.post("/api/system/install-browser", dependencies=[Depends(require_admin)])
def install_browser():
    """Triggers self-healing browser installation in the background."""
    import subprocess
    try:
        res = subprocess.run(
            [sys.executable, "-m", "playwright", "install", "chromium"],
            capture_output=True,
            text=True,
            timeout=120
        )
        if res.returncode == 0:
            return {"ok": True, "message": "Playwright Chromium verified and ready."}
        else:
            return {"ok": False, "message": res.stderr or "Installation failed"}
    except Exception as e:
        return {"ok": False, "message": str(e)}



@app.get("/api/scrape/status", response_model=ScrapeStatus)
async def get_scrape_status():
    return ScrapeStatus(
        is_running=job_manager.is_running,
        is_paused=job_manager.is_paused,
        status=job_manager.status,
        message=job_manager.status_message,
        current_usn=job_manager.current_usn,
        start_usn=job_manager.start_usn,
        end_usn=job_manager.end_usn,
        processed_count=job_manager.processed_count,
        total_count=job_manager.total_count,
        captcha_base64=job_manager.captcha_base64,
        logs=job_manager.logs,
        attempts=job_manager.attempts,
        live_sessions=ondemand_scraper.get_live_stats(),
    )


@app.post("/api/scrape/captcha", dependencies=[Depends(require_admin)])
async def submit_captcha(req: CaptchaSubmit):
    if job_manager.status != "waiting_captcha":
        raise HTTPException(status_code=400, detail="Scraper is not currently waiting for a captcha.")
    job_manager.provide_captcha(req.text)
    return {"message": "Captcha submitted."}


# -------------------------------------------------------------
# Student & Branch Query Endpoints
# -------------------------------------------------------------

def sanitize_student_record(
    s: Student,
    viewer_usn: Optional[str] = None,
    is_admin: bool = False,
    is_faculty: bool = False,
):
    """
    Applies student privacy preferences:
    - If is_faculty is True: completely bypass PrivacySettings. Faculty see marks
      (including all backlogs) and the true has_pending_subjects string.
    - If show_my_backlogs is True (default, or viewer is verified account owner/admin/faculty):
      * total_backlogs = s.total_backlogs
      * has_pending_subjects = "Yes" if s.total_backlogs > 0 else "No"
      * marks = s.marks (includes failed subjects with 'F')
    - If show_my_backlogs is False (opted out) and viewer is neither owner nor admin nor faculty:
      * total_backlogs = 0
      * has_pending_subjects = None
      * marks = [m for m in s.marks if m.status == "P"]
    """
    is_owner = bool(viewer_usn and viewer_usn.strip().upper() == s.usn.strip().upper())
    is_backlogs_enabled = s.show_my_backlogs if s.show_my_backlogs is not None else True
    should_show_backlogs = bool(is_backlogs_enabled or is_owner or is_admin or is_faculty)

    if should_show_backlogs:
        pending_str = "Yes" if s.total_backlogs > 0 else "No"
        public_backlogs = s.total_backlogs
        public_marks = list(s.marks or [])
    else:
        pending_str = None
        public_backlogs = 0
        public_marks = [m for m in (s.marks or []) if m.status == "P"]

    def _get_sem_order(m):
        try:
            val = getattr(m, "semester", "1")
            return int(str(val).strip()) if val is not None else 99
        except (ValueError, TypeError):
            return 99

    public_marks.sort(key=lambda m: (_get_sem_order(m), (getattr(m, "subject_code", "") or "").strip().upper()))

    gpa_info = calculate_student_credits_and_gpa(s.marks or []) if s.marks else {
        "cgpa": s.cgpa or 0.0,
        "sgpa": 0.0,
        "credits_earned": 0,
        "total_credits": 0,
    }

    raw_cgpa = gpa_info.get("cgpa", 0.0)
    final_cgpa = float(raw_cgpa) if (raw_cgpa and raw_cgpa > 0) else float(s.cgpa or 0.0)
    raw_sgpa = gpa_info.get("sgpa", 0.0)
    final_sgpa = float(raw_sgpa) if isinstance(raw_sgpa, (int, float)) else 0.0

    return {
        "usn": s.usn,
        "name": s.name or s.usn,
        "branch": s.branch,
        "batch": s.batch,
        "total_marks": s.total_marks,
        "max_marks": s.max_marks,
        "percentage": s.percentage,
        "cgpa": final_cgpa,
        "sgpa": final_sgpa,
        "credits_earned": int(gpa_info.get("credits_earned") or 0),
        "total_credits": int(gpa_info.get("total_credits") or 0),
        "total_backlogs": public_backlogs,
        "github_url": s.github_url or "",
        "linkedin_url": s.linkedin_url or "",
        "builder_url": s.builder_url or "",
        "onboarding_completed": _is_onboarding_complete(s),
        "github_handle": getattr(s, "github_handle", None),
        "sunstone_builder_id": getattr(s, "sunstone_builder_id", None),
        "leetcode_handle": getattr(s, "leetcode_handle", None),
        "codeforces_handle": getattr(s, "codeforces_handle", None),
        "instagram_handle": getattr(s, "instagram_handle", None),
        "snapchat_handle": getattr(s, "snapchat_handle", None),
        "bio_tagline": getattr(s, "bio_tagline", None),
        "github_commits_30d": int(getattr(s, "github_commits_30d", 0) or 0),
        "leetcode_solved": int(getattr(s, "leetcode_solved", 0) or 0),
        "codeforces_rating": int(getattr(s, "codeforces_rating", 0) or 0),
        "radar_synced_at": getattr(s, "radar_synced_at", None),
        "potd_streak": int(getattr(s, "potd_streak", 0) or 0),
        "potd_solved_today": getattr(s, "potd_last_solved_date", None) == _ist_today_str(),
        "avatar_pixel_art": s.avatar_pixel_art or "",
        "show_my_backlogs": is_backlogs_enabled,
        "has_pending_subjects": pending_str,
        "is_my_profile": is_owner,
        "is_hidden": bool(s.is_hidden) if s.is_hidden is not None else False,
        "comparison_credits": (s.comparison_credits if s.comparison_credits is not None else 2) if (is_admin or is_owner) else 2,
        "marks": public_marks,
    }


def serialize_student(
    s: Student,
    viewer_usn: Optional[str] = None,
    is_admin: bool = False,
    is_faculty: bool = False,
):
    """Bypasses privacy checks if is_faculty is True."""
    return sanitize_student_record(
        s, viewer_usn=viewer_usn, is_admin=is_admin, is_faculty=is_faculty
    )



@app.get("/api/students", response_model=List[StudentOut])
def get_students(
    branch: Optional[str] = Query(None, description="Filter by branch code, e.g. CSE, DS, ALL"),
    search: Optional[str] = Query("", description="Search by name or USN"),
    sort: Optional[str] = Query("percentage", description="Sort by: percentage, total_marks, usn, backlogs"),
    limit: Optional[int] = Query(None, ge=1, le=5000, description="Optional limit. If omitted, returns all students"),
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    response: Response = None,
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)

    # Check faculty authentication
    fac_token = extract_token_from_header(authorization, x_faculty_token)
    current_faculty = verify_faculty_jwt(fac_token, db) if fac_token else None
    is_faculty = bool(current_faculty)

    is_authenticated = bool(current_usn or is_admin or is_faculty)

    # If client supplied a student token that is no longer valid (e.g. ownership dispute approved)
    if x_student_token and not is_authenticated and response:
        response.headers["X-Token-Revoked"] = "true"
        response.headers["X-Is-Authenticated"] = "false"

    query = db.query(Student)

    # Visibility Rule: Hidden students are excluded from public views.
    # Faculty / Admin dashboards see ALL students (including hidden ones).
    if not is_admin and not is_faculty:
        query = query.filter((Student.is_hidden == False) | (Student.is_hidden == None))

    clean_branch = branch.strip().upper() if branch and isinstance(branch, str) else None
    if clean_branch and clean_branch != "ALL":
        query = query.filter(Student.branch == clean_branch)

    clean_search = search.strip() if search and isinstance(search, str) else ""

    # User rule:
    # Public visitors can only view Top 3 per branch and Top 5 campus-wide (even when searching).
    # To view all students and personal rankings, student authentication is required.
    if not is_authenticated:
        if response:
            response.headers["X-Is-Authenticated"] = "false"
        preview_query = query.order_by(*_merit_order_clauses())
        raw_list = preview_query.limit(3 if (clean_branch and clean_branch != "ALL") else 5).all()
        if clean_search:
            term_lower = clean_search.lower()
            raw_list = [
                s for s in raw_list
                if term_lower in (s.name or "").lower() or term_lower in (s.usn or "").lower()
            ]
        return [sanitize_student_record(s, None) for s in raw_list]

    if clean_search:
        term = f"%{clean_search}%"
        query = query.filter((Student.name.ilike(term)) | (Student.usn.ilike(term)))

    sort_key = sort.strip().lower() if sort and isinstance(sort, str) else "percentage"
    if sort_key == "usn":
        query = query.order_by(Student.usn.asc())
    elif sort_key == "backlogs":
        query = query.order_by(Student.total_backlogs.asc(), Student.percentage.desc(), Student.total_marks.desc(), Student.usn.asc())
    elif sort_key == "recent":
        query = query.order_by(Student.updated_at.desc(), Student.usn.asc())
    else:
        # Standard VTU academic merit ranking: candidates with 0 active backlogs rank first,
        # ordered deterministically by percentage, total marks, CGPA, and USN.
        query = query.order_by(*_merit_order_clauses())

    if response:
        response.headers["X-Is-Authenticated"] = "true"
    if limit is not None and isinstance(limit, int) and limit > 0:
        query = query.limit(limit)
    students = query.all()
    return [sanitize_student_record(s, current_usn, is_admin=is_admin, is_faculty=is_faculty) for s in students]


# -------------------------------------------------------------
# Freemium Comparison Gate & Crowdsourced Captcha Endpoints
# -------------------------------------------------------------

@app.get("/api/compare/{usn_a}/{usn_b}")
def compare_students(
    usn_a: str,
    usn_b: str,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    db: Session = Depends(get_db)
):
    clean_a = usn_a.strip().upper()
    clean_b = usn_b.strip().upper()
    st1 = db.query(Student).filter(Student.usn == clean_a).first()
    st2 = db.query(Student).filter(Student.usn == clean_b).first()

    if not st1 or not st2:
        raise HTTPException(status_code=404, detail="One or both students not found.")

    # Check if request comes from an authenticated faculty member
    faculty = get_optional_faculty(authorization, x_faculty_token, db)
    if faculty:
        comp_log = FacultyComparisonLog(
            faculty_username=faculty.username,
            usn_a=clean_a,
            name_a=st1.name or "",
            usn_b=clean_b,
            name_b=st2.name or "",
            timestamp=datetime.utcnow()
        )
        db.add(comp_log)
        db.commit()

        return {
            "ok": True,
            "student1": serialize_student(st1, is_faculty=True),
            "student2": serialize_student(st2, is_faculty=True),
            "credits_remaining": 9999,
            "is_faculty": True,
        }

    current_usn = verify_session_token(x_student_token, db)
    if not current_usn:
        raise HTTPException(
            status_code=401,
            detail="Authentication required to compare student profiles."
        )

    user_student = db.query(Student).filter(Student.usn == current_usn).first()
    if not user_student or user_student.is_hidden:
        raise HTTPException(status_code=401, detail="Session expired or invalid.")

    # Privacy Protection: Check if either profile is hidden or disabled direct comparisons
    is_owner_1 = (clean_a == current_usn)
    is_owner_2 = (clean_b == current_usn)
    if (st1.is_hidden and not is_owner_1) or (st2.is_hidden and not is_owner_2):
        raise HTTPException(status_code=403, detail="One or both student profiles are hidden by privacy request.")

    allow_comp_1 = st1.allow_comparison if st1.allow_comparison is not None else True
    allow_comp_2 = st2.allow_comparison if st2.allow_comparison is not None else True
    if (not allow_comp_1 and not is_owner_1) or (not allow_comp_2 and not is_owner_2):
        raise HTTPException(status_code=403, detail="One or both students have opted out of direct comparisons.")

    if is_no_captcha_mode(db):
        return {
            "ok": True,
            "student1": sanitize_student_record(st1, current_usn),
            "student2": sanitize_student_record(st2, current_usn),
            "credits_remaining": 999,
            "unlimited_mode": True,
        }

    # Atomic credit deduction: prevents check-then-write race condition across multiple tabs
    rows_affected = db.query(Student).filter(
        Student.usn == current_usn,
        Student.comparison_credits > 0
    ).update(
        {Student.comparison_credits: Student.comparison_credits - 1},
        synchronize_session="fetch"
    )
    db.commit()

    if rows_affected == 0:
        raise HTTPException(
            status_code=403,
            detail="CAPTCHA_REQUIRED"
        )

    db.refresh(user_student)

    return {
        "ok": True,
        "student1": sanitize_student_record(st1, current_usn),
        "student2": sanitize_student_record(st2, current_usn),
        "credits_remaining": user_student.comparison_credits,
    }



@app.post("/api/compare/solve-captcha", response_model=CompareCaptchaChallengeResponse)
@limiter.limit("10/minute")
async def solve_compare_captcha(
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    if not current_usn:
        raise HTTPException(status_code=401, detail="Authentication required.")

    target_info = ondemand_scraper.get_next_scrape_target(db)
    if not target_info:
        # Check if any student in database is missing marks
        unscraped = db.query(Student).filter(
            ~Student.marks.any(),
            Student.is_hidden == False
        ).first()

        default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        target_url = (default_link.url if default_link and default_link.url else settings.VTU_URL_SEM1).strip()
        target_sem = (default_link.semester if default_link and default_link.semester else "1").strip()

        if unscraped:
            target_usn = unscraped.usn
            portal_url = target_url
            target_id = None
            target_semester = target_sem
        else:
            # No pending admin queue and no unscraped students.
            # Grant 2 comparison credits directly so user can proceed!
            user_student = db.query(Student).filter(Student.usn == current_usn).first()
            if user_student:
                user_student.comparison_credits = (user_student.comparison_credits or 0) + 2
                db.commit()
            return CompareCaptchaChallengeResponse(
                ok=False,
                session_id="",
                captcha_base64="",
                message="No verification challenge required at this time."
            )
    else:
        target, target_usn = target_info
        portal_url = (target.vtu_link or settings.VTU_URL_SEM1).strip()
        target_id = target.id
        target_semester = target.semester or "1"

    res = await ondemand_scraper.start_session(
        target_usn=target_usn,
        semester=target_semester,
        target_url=portal_url,
        student_usn=current_usn,
        is_self_scrape=False,
        target_id=target_id,
    )

    if not res or not res.get("ok"):
        raise HTTPException(
            status_code=503,
            detail="VTU examination servers are currently busy or slow. Please try again."
        )

    return CompareCaptchaChallengeResponse(
        ok=True,
        session_id=res["session_id"],
        captcha_base64=res["captcha_base64"],
        message="To prevent automated abuse and keep comparisons running smoothly, please solve this captcha to continue."
    )


@app.post("/api/compare/submit-captcha")
@limiter.limit("10/minute")
async def submit_compare_captcha(
    req: CompareCaptchaSubmitRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    if not current_usn:
        raise HTTPException(status_code=401, detail="Authentication required.")

    if not req.captcha.strip():
        raise HTTPException(status_code=400, detail="Please enter the captcha code.")

    client_ip = request.headers.get("x-forwarded-for")
    if client_ip:
        client_ip = client_ip.split(",")[0].strip()
    else:
        client_ip = request.client.host if request.client else "unknown"

    res = await ondemand_scraper.submit_captcha(
        session_id=req.session_id,
        captcha_code=req.captcha.strip(),
        password="",
        client_ip=client_ip
    )

    if res.get("ok"):
        _prune_expired_captcha_sessions()
        verified_secure_stats_sessions[req.session_id] = {
            "solved_at": time.time(),
            "consumed": False,
            "user_usn": current_usn or "ANONYMOUS"
        }
        user_student = db.query(Student).filter(Student.usn == current_usn).first()
        if user_student:
            # Grant +2 comparison credits
            user_student.comparison_credits = (user_student.comparison_credits or 0) + 2

            # Log to UserCaptchaLog to track and prevent abuse
            captcha_log = UserCaptchaLog(
                user_usn=current_usn,
                target_usn=res.get("target_usn") or "TARGET_USN",
                vtu_link=res.get("portal_url") or "",
                action="comparison",
                ip_address=client_ip,
            )
            db.add(captcha_log)
            db.commit()

        return {
            "ok": True,
            "message": "Verification complete! You have unlocked your comparison.",
            "comparison_credits": user_student.comparison_credits if user_student else 2,
        }
    else:
        return res


@app.post("/api/compare/cancel-captcha")
async def cancel_compare_captcha(req: SessionCancelRequest):
    if req.session_id:
        await ondemand_scraper.cancel_session(req.session_id)
    return {"ok": True, "message": "Verification session cancelled."}


# -------------------------------------------------------------
# Secure Stats & Crowdsourced Captcha Verification Gate
# -------------------------------------------------------------

@app.post("/api/analytics/request-captcha", response_model=CompareCaptchaChallengeResponse)
@limiter.limit("20/minute")
async def request_analytics_captcha(
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db) or "STUDENT_VIEWER"

    target_info = ondemand_scraper.get_next_scrape_target(db)
    if not target_info:
        unscraped = db.query(Student).filter(
            ~Student.marks.any(),
            Student.is_hidden == False
        ).first()

        default_link = db.query(SemesterLink).filter(SemesterLink.is_default == True).first()
        target_url = (default_link.url if default_link and default_link.url else settings.VTU_URL_SEM1).strip()
        target_sem = (default_link.semester if default_link and default_link.semester else "1").strip()

        if unscraped:
            target_usn = unscraped.usn
            portal_url = target_url
            target_id = None
            target_semester = target_sem
        else:
            sample_student = db.query(Student).first()
            target_usn = sample_student.usn if sample_student else "1RM25CD001"
            portal_url = target_url
            target_id = None
            target_semester = target_sem
    else:
        target, target_usn = target_info
        portal_url = (target.vtu_link or settings.VTU_URL_SEM1).strip()
        target_id = target.id
        target_semester = target.semester or "1"

    res = await ondemand_scraper.start_session(
        target_usn=target_usn,
        semester=target_semester,
        target_url=portal_url,
        student_usn=current_usn,
        is_self_scrape=False,
        target_id=target_id,
    )

    if not res or not res.get("ok"):
        raise HTTPException(
            status_code=503,
            detail="VTU examination servers are currently busy or slow. Please try again."
        )

    return CompareCaptchaChallengeResponse(
        ok=True,
        session_id=res["session_id"],
        captcha_base64=res["captcha_base64"],
        message="Please solve this captcha to verify your identity and view sensitive academic records."
    )


@app.post("/api/analytics/submit-captcha")
@limiter.limit("20/minute")
async def submit_analytics_captcha(
    req: CompareCaptchaSubmitRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)

    if not req.captcha.strip():
        raise HTTPException(status_code=400, detail="Please enter the captcha code.")

    client_ip = request.headers.get("x-forwarded-for")
    if client_ip:
        client_ip = client_ip.split(",")[0].strip()
    else:
        client_ip = request.client.host if request.client else "unknown"

    res = await ondemand_scraper.submit_captcha(
        session_id=req.session_id,
        captcha_code=req.captcha.strip(),
        password="",
        client_ip=client_ip
    )

    if res.get("ok"):
        _prune_expired_captcha_sessions()
        verified_secure_stats_sessions[req.session_id] = {
            "solved_at": time.time(),
            "consumed": False,
            "user_usn": current_usn or "ANONYMOUS"
        }
        if current_usn:
            user_student = db.query(Student).filter(Student.usn == current_usn).first()
            if user_student:
                user_student.comparison_credits = (user_student.comparison_credits or 0) + 1
                db.commit()

        # Mark student's profile insights as verified with exact date, time, and IP
        target_usn_to_mark = (req.usn or current_usn or res.get("target_usn") or "").strip().upper()
        if target_usn_to_mark:
            target_st = db.query(Student).filter(Student.usn == target_usn_to_mark).first()
            if target_st:
                target_st.insights_verified = True
                target_st.insights_verified_at = datetime.utcnow()
                target_st.insights_last_ip = client_ip
                db.commit()

            # Record in user_captcha_logs for admin auditing
            try:
                c_log = UserCaptchaLog(
                    user_usn=target_usn_to_mark,
                    target_usn=res.get("target_usn") or "TARGET_USN",
                    vtu_link=res.get("portal_url") or "",
                    action="insights_verification",
                    ip_address=client_ip,
                )
                db.add(c_log)
                db.commit()
            except Exception:
                pass

        return {
            "ok": True,
            "session_id": req.session_id,
            "message": "Verification complete! You can now view sensitive academic records."
        }
    else:
        return res


@app.post("/api/analytics/secure-stats", response_model=SecureStatsResponse)
@limiter.limit("30/minute")
def get_secure_stats(
    req: SecureStatsRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    clean_usn = (req.usn or "").strip().upper()
    if not clean_usn:
        raise HTTPException(status_code=400, detail="USN is required.")

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student {clean_usn} not found.")

    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    fac_token = extract_token_from_header(authorization, x_faculty_token)
    current_faculty = verify_faculty_jwt(fac_token, db) if fac_token else None
    is_faculty = bool(current_faculty)

    is_privileged = bool(is_admin or is_faculty)
    bypass_captcha = bool(is_privileged or is_no_captcha_mode(db))

    # Captcha Session Verification:
    # Must solve captcha on every single view unless viewer is privileged or No-Captcha Mode is active.
    if not bypass_captcha:
        sess_id = (req.session_id or "").strip()
        if not sess_id or sess_id not in verified_secure_stats_sessions:
            raise HTTPException(
                status_code=403,
                detail="CAPTCHA_REQUIRED",
                headers={"X-Captcha-Required": "true"}
            )
        
        sess_record = verified_secure_stats_sessions.pop(sess_id)
        if sess_record.get("consumed") or (time.time() - sess_record.get("solved_at", 0) > 300):
            raise HTTPException(
                status_code=403,
                detail="CAPTCHA_REQUIRED",
                headers={"X-Captcha-Required": "true"}
            )

    # Privacy Protection Gate:
    # If student has marked their marks/results private or is_hidden,
    # their detailed SGPA and CGPA remain strictly hidden unless viewer is owner or faculty/admin.
    is_owner = bool(current_usn and current_usn.strip().upper() == clean_usn)
    is_hidden_marks = bool(student.is_hidden or student.show_my_marks is False)

    if is_hidden_marks and not (is_privileged or is_owner):
        return SecureStatsResponse(
            ok=True,
            usn=clean_usn,
            credits=None,
            total_credits=None,
            sgpa=None,
            cgpa=None,
            is_hidden=True,
            message="This student has chosen to keep their detailed academic grades private."
        )

    # Calculate credit-weighted stats using VTU 2025 scheme (excluding NCMC non-credit courses)
    from .services.vtu_credits import calculate_student_credits_and_gpa
    gpa_info = calculate_student_credits_and_gpa(student.marks or [])

    return SecureStatsResponse(
        ok=True,
        usn=clean_usn,
        credits=gpa_info["credits_earned"],
        total_credits=gpa_info["total_credits"],
        sgpa=gpa_info["sgpa"],
        cgpa=gpa_info["cgpa"],
        is_hidden=False
    )



@app.patch("/api/admin/students/{usn}/credits", dependencies=[Depends(require_admin)])
def update_student_comparison_credits(
    usn: str,
    req: AdminCreditUpdateRequest,
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student {clean_usn} not found.")

    if req.set is not None:
        student.comparison_credits = max(0, req.set)
    elif req.amount is not None:
        student.comparison_credits = max(0, (student.comparison_credits or 0) + req.amount)
    else:
        raise HTTPException(status_code=400, detail="Must provide 'amount' or 'set' in request body.")

    db.commit()
    db.refresh(student)
    return {
        "ok": True,
        "usn": student.usn,
        "comparison_credits": student.comparison_credits,
        "message": f"Updated comparison credits for {student.usn} to {student.comparison_credits}"
    }


# -------------------------------------------------------------
# Comparison Logging & Audit Endpoints (Admin Only Visibility)
# -------------------------------------------------------------

@app.post("/api/compare/log")
def log_student_comparison(
    req: CompareLogCreate,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    # Require verified student token; never trust unauthenticated viewer_usn from the request body
    viewer_usn = verify_session_token(x_student_token, db)
    if not viewer_usn or not viewer_usn.strip():
        return {"ok": False, "message": "Only logged-in user comparisons are recorded"}

    clean_viewer_usn = viewer_usn.strip().upper()
    viewer_name = (req.viewer_name or "").strip()
    viewer_student = db.query(Student).filter(Student.usn == clean_viewer_usn).first()
    if viewer_student and (not viewer_name or viewer_name == clean_viewer_usn):
        viewer_name = viewer_student.name

    # Client IP from verified socket connection
    client_ip = get_client_ip(request)

    # Fill student 1 and student 2 details if omitted
    s1_usn = req.student1_usn.strip().upper()
    s1_name = (req.student1_name or "").strip()
    s1_branch = (req.student1_branch or "").strip()
    st1 = db.query(Student).filter(Student.usn == s1_usn).first()
    if st1:
        s1_name = s1_name or st1.name
        s1_branch = s1_branch or st1.branch

    s2_usn = req.student2_usn.strip().upper()
    if s1_usn == s2_usn:
        return {"ok": False, "message": "Self-comparison is not recorded"}

    s2_name = (req.student2_name or "").strip()
    s2_branch = (req.student2_branch or "").strip()
    st2 = db.query(Student).filter(Student.usn == s2_usn).first()
    if st2:
        s2_name = s2_name or st2.name
        s2_branch = s2_branch or st2.branch

    # Deduplicate: Check if the exact same comparison was already recorded within the last 15 seconds
    recent_threshold = datetime.utcnow() - timedelta(seconds=15)
    existing_duplicate = db.query(ComparisonLog).filter(
        ComparisonLog.viewer_usn == clean_viewer_usn,
        ComparisonLog.compared_at >= recent_threshold,
        (
            ((ComparisonLog.student1_usn == s1_usn) & (ComparisonLog.student2_usn == s2_usn)) |
            ((ComparisonLog.student1_usn == s2_usn) & (ComparisonLog.student2_usn == s1_usn))
        )
    ).first()

    if existing_duplicate:
        return {"ok": True, "message": "Duplicate comparison event debounced"}

    entry = ComparisonLog(
        viewer_usn=clean_viewer_usn,
        viewer_name=viewer_name,
        student1_usn=s1_usn,
        student1_name=s1_name,
        student1_branch=s1_branch,
        student2_usn=s2_usn,
        student2_name=s2_name,
        student2_branch=s2_branch,
        compared_at=datetime.utcnow(),
        ip_address=client_ip,
    )
    db.add(entry)
    db.commit()
    return {"ok": True, "message": "Comparison event recorded"}


@app.get("/api/admin/compare-logs", dependencies=[Depends(require_admin)])
def get_admin_compare_logs(db: Session = Depends(get_db)):
    base_query = db.query(ComparisonLog).filter(
        ComparisonLog.viewer_usn.isnot(None),
        ComparisonLog.viewer_usn != ""
    )

    # Clean up any historical duplicate rows in comparison_logs (created within 10s of each other)
    try:
        all_logs = base_query.order_by(desc(ComparisonLog.compared_at)).all()
        seen_keys = set()
        ids_to_delete = []
        for c in all_logs:
            time_sec = int(c.compared_at.timestamp()) if c.compared_at else 0
            time_bucket = time_sec // 10
            pair = tuple(sorted([c.student1_usn or "", c.student2_usn or ""]))
            key = (c.viewer_usn, pair, time_bucket)
            if key in seen_keys:
                ids_to_delete.append(c.id)
            else:
                seen_keys.add(key)
        if ids_to_delete:
            db.query(ComparisonLog).filter(ComparisonLog.id.in_(ids_to_delete)).delete(synchronize_session=False)
            db.commit()
    except Exception as cleanup_err:
        db.rollback()
        print(f"⚠️ Comparison logs cleanup notice: {cleanup_err}")

    total_comparisons = base_query.count()
    recent = base_query.order_by(desc(ComparisonLog.compared_at)).limit(100).all()

    # Top compared against students
    top_targets = (
        db.query(
            ComparisonLog.student2_usn,
            ComparisonLog.student2_name,
            ComparisonLog.student2_branch,
            func.count(ComparisonLog.id).label("count")
        )
        .filter(ComparisonLog.viewer_usn.isnot(None), ComparisonLog.viewer_usn != "")
        .group_by(ComparisonLog.student2_usn, ComparisonLog.student2_name, ComparisonLog.student2_branch)
        .order_by(desc("count"))
        .limit(15)
        .all()
    )

    # Active viewers (which logged-in students are comparing most)
    active_viewers = (
        db.query(
            ComparisonLog.viewer_usn,
            ComparisonLog.viewer_name,
            func.count(ComparisonLog.id).label("count")
        )
        .filter(ComparisonLog.viewer_usn.isnot(None), ComparisonLog.viewer_usn != "")
        .group_by(ComparisonLog.viewer_usn, ComparisonLog.viewer_name)
        .order_by(desc("count"))
        .limit(15)
        .all()
    )

    return {
        "total_comparisons": total_comparisons,
        "recent_logs": [
            {
                "id": c.id,
                "viewer_usn": c.viewer_usn,
                "viewer_name": c.viewer_name,
                "student1_usn": c.student1_usn,
                "student1_name": c.student1_name,
                "student1_branch": c.student1_branch,
                "student2_usn": c.student2_usn,
                "student2_name": c.student2_name,
                "student2_branch": c.student2_branch,
                "compared_at": to_utc_iso(c.compared_at),
                "ip_address": c.ip_address,
            }
            for c in recent
        ],
        "top_targets": [
            {
                "usn": row[0],
                "name": row[1],
                "branch": row[2],
                "count": row[3],
            }
            for row in top_targets
        ],
        "active_viewers": [
            {
                "usn": row[0],
                "name": row[1],
                "count": row[2],
            }
            for row in active_viewers
        ],
    }


@app.delete("/api/admin/compare-logs/{log_id}", dependencies=[Depends(require_admin)])
def delete_admin_compare_log(log_id: int, db: Session = Depends(get_db)):
    log = db.query(ComparisonLog).filter(ComparisonLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Comparison log not found.")
    db.delete(log)
    db.commit()
    return {"ok": True, "message": f"Comparison log #{log_id} deleted"}


@app.delete("/api/admin/login-logs/{log_id}", dependencies=[Depends(require_admin)])
def delete_admin_login_log(log_id: int, db: Session = Depends(get_db)):
    log = db.query(LoginLog).filter(LoginLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Login log not found.")
    db.delete(log)
    db.commit()
    return {"ok": True, "message": f"Login log #{log_id} deleted"}


@app.post("/api/admin/clear-logs", dependencies=[Depends(require_admin)])
def clear_all_admin_logs(
    log_type: str = Query("all", description="Type of logs to clear: 'all', 'login', 'compare', or 'attendance'"),
    db: Session = Depends(get_db)
):
    """Allows admin to purge logs on demand."""
    deleted_counts = {}
    if log_type in ("all", "login"):
        c1 = db.query(LoginLog).delete(synchronize_session=False)
        c2 = db.query(FacultyLoginLog).delete(synchronize_session=False)
        deleted_counts["login_logs"] = c1 + c2
    if log_type in ("all", "compare"):
        c3 = db.query(ComparisonLog).delete(synchronize_session=False)
        c4 = db.query(FacultyComparisonLog).delete(synchronize_session=False)
        deleted_counts["comparison_logs"] = c3 + c4
    if log_type in ("all", "attendance"):
        c5 = db.query(AttendanceCalcLog).delete(synchronize_session=False)
        deleted_counts["attendance_logs"] = c5
    db.commit()
    return {"ok": True, "message": "Logs cleared successfully", "deleted": deleted_counts}


@app.get("/api/attendance/suggest-student")
@limiter.limit("60/minute")
def suggest_attendance_student(
    request: Request,
    q: str = Query("", min_length=0, max_length=60, description="Partial student name"),
    db: Session = Depends(get_db),
):
    """Returns minimal matching student name & branch suggestions for attendance calculator autocomplete."""
    clean_q = sanitize_text(q or "", max_length=60).strip()
    if len(clean_q) < 2:
        return {"suggestions": []}

    like_term = f"%{clean_q}%"
    prefix_term = f"{clean_q}%"

    matches = (
        db.query(Student.name, Student.branch)
        .filter(
            (Student.is_hidden == False) | (Student.is_hidden == None),
            (Student.name.ilike(like_term)) | (Student.usn.ilike(like_term)),
        )
        .order_by(
            case((Student.name.ilike(prefix_term), 0), else_=1),
            Student.name.asc(),
        )
        .limit(6)
        .all()
    )

    seen = set()
    suggestions = []
    for name, branch in matches:
        clean_name = (name or "").strip()
        clean_branch = (branch or "").strip().upper()
        key = (clean_name.lower(), clean_branch)
        if clean_name and key not in seen:
            seen.add(key)
            suggestions.append({"name": clean_name, "branch": clean_branch or "OTHER"})

    return {"suggestions": suggestions}


@app.get("/api/attendance/verify-student")
@limiter.limit("60/minute")
def verify_attendance_student(
    request: Request,
    name: str = Query("", min_length=0, max_length=80, description="Student name to verify"),
    branch: str = Query("", min_length=0, max_length=24, description="Optional branch hint"),
    db: Session = Depends(get_db),
):
    """Checks whether the entered name matches a real student in the database (without exposing marks or USN)."""
    clean_name = sanitize_text(name or "", max_length=80).strip()
    if len(clean_name) < 2:
        return {"exists": False}

    clean_branch = sanitize_text(branch or "", max_length=24).strip().upper()
    query = db.query(Student.name, Student.branch).filter(
        (Student.is_hidden == False) | (Student.is_hidden == None),
        func.lower(func.trim(Student.name)) == clean_name.lower(),
    )
    matches = query.all()
    if not matches:
        return {"exists": False}

    chosen_name, chosen_branch = matches[0]
    if clean_branch:
        for m_name, m_branch in matches:
            if (m_branch or "").strip().upper() == clean_branch:
                chosen_name, chosen_branch = m_name, m_branch
                break

    return {
        "exists": True,
        "name": (chosen_name or clean_name).strip(),
        "branch": (chosen_branch or "OTHER").strip().upper(),
    }


@app.post("/api/attendance/log")
@limiter.limit("45/minute")
def log_attendance_calculation(
    request: Request,
    req: AttendanceCalcLogCreate,
    background_tasks: BackgroundTasks,
    x_student_token: Optional[str] = Header(None),
    db: Session = Depends(get_db),
):
    """Records an attendance skip/target calculation event for admin tracking."""
    if not (0.0 <= req.current_attendance <= 100.0):
        raise HTTPException(status_code=400, detail="Current attendance must be between 0 and 100.")
    if not (1.0 <= req.target_attendance <= 99.0):
        raise HTTPException(status_code=400, detail="Target attendance must be between 1 and 99.")
    if req.classes_count < 0 or req.classes_count > 5000:
        raise HTTPException(status_code=400, detail="Invalid classes count.")

    action = (req.action or "skip").strip().lower()
    if action not in ("skip", "attend", "maintain"):
        action = "skip"

    input_mode = (req.input_mode or "percentage").strip().lower()
    if input_mode not in ("percentage", "classes"):
        input_mode = "percentage"

    resolved_usn = None
    resolved_name = sanitize_text(req.student_name or "", max_length=80)
    resolved_branch = sanitize_text(req.branch or "", max_length=24).upper()

    if x_student_token:
        token_usn = verify_session_token(x_student_token, db)
        if token_usn:
            resolved_usn = token_usn
            st = db.query(Student).filter(Student.usn == token_usn).first()
            if st:
                if not resolved_name:
                    resolved_name = st.name or token_usn
                if not resolved_branch:
                    resolved_branch = (st.branch or "").upper()

    if not resolved_name:
        resolved_name = "Guest"
    if not resolved_branch:
        resolved_branch = "-"

    curr_pct = round(float(req.current_attendance), 2)
    target_pct = round(float(req.target_attendance), 2)

    valid_ref_code = None
    clean_ref = sanitize_text(req.ref_code or "", max_length=24).strip()
    if clean_ref:
        invite = db.query(AttendanceShareInvite).filter(
            AttendanceShareInvite.share_code == clean_ref
        ).first()
        if invite:
            if not (resolved_usn and invite.owner_usn and resolved_usn == invite.owner_usn):
                valid_ref_code = invite.share_code

    recent_cutoff = datetime.utcnow() - timedelta(seconds=10)
    duplicate = db.query(AttendanceCalcLog).filter(
        AttendanceCalcLog.student_name == resolved_name,
        AttendanceCalcLog.branch == resolved_branch,
        AttendanceCalcLog.current_attendance == curr_pct,
        AttendanceCalcLog.target_attendance == target_pct,
        AttendanceCalcLog.action == action,
        AttendanceCalcLog.classes_count == int(req.classes_count),
        AttendanceCalcLog.ref_code == valid_ref_code,
        AttendanceCalcLog.created_at >= recent_cutoff,
    ).first()
    if duplicate:
        return {"ok": True, "id": duplicate.id, "deduplicated": True}

    client_ip = get_remote_address(request)
    entry = AttendanceCalcLog(
        student_usn=resolved_usn,
        student_name=resolved_name,
        branch=resolved_branch,
        input_mode=input_mode,
        attended_classes=req.attended_classes,
        total_classes=req.total_classes,
        current_attendance=curr_pct,
        target_attendance=target_pct,
        action=action,
        classes_count=int(req.classes_count),
        ref_code=valid_ref_code,
        created_at=datetime.utcnow(),
        ip_address=client_ip,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    if valid_ref_code:
        invite_row = db.query(AttendanceShareInvite).filter(AttendanceShareInvite.share_code == valid_ref_code).first()
        owner_usn = invite_row.owner_usn if invite_row else None
        if owner_usn:
            def _notify_bunk_invite(target_usn: str, friend_name: str, count: int, act: str):
                from .database import SessionLocal
                from .services.web_push import send_web_push_to_usn
                bg_db = SessionLocal()
                try:
                    verb = "can skip" if act == "skip" else "needs"
                    send_web_push_to_usn(
                        bg_db,
                        target_usn,
                        title="Friend Bunk Check In!",
                        body=f"{friend_name or 'A friend'} opened your link — {verb} {count} class(es).",
                        url="/",
                    )
                finally:
                    bg_db.close()
            if background_tasks is not None:
                background_tasks.add_task(_notify_bunk_invite, owner_usn, clean_name, int(req.classes_count), action)
    return {"ok": True, "id": entry.id}


@app.post("/api/attendance/share")
@limiter.limit("20/minute")
def create_attendance_share_invite(
    request: Request,
    req: AttendanceShareCreate,
    x_student_token: Optional[str] = Header(None),
    db: Session = Depends(get_db),
):
    """Creates a secret-owned share link so friends' results report back privately to the sender."""
    resolved_usn = None
    resolved_name = sanitize_text(req.owner_name or "", max_length=80)
    resolved_branch = sanitize_text(req.owner_branch or "", max_length=24).upper()

    if x_student_token:
        token_usn = verify_session_token(x_student_token, db)
        if token_usn:
            resolved_usn = token_usn
            st = db.query(Student).filter(Student.usn == token_usn).first()
            if st:
                if not resolved_name:
                    resolved_name = st.name or token_usn
                if not resolved_branch:
                    resolved_branch = (st.branch or "").upper()

    share_code = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:8]
    while db.query(AttendanceShareInvite).filter(AttendanceShareInvite.share_code == share_code).first():
        share_code = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:8]

    owner_token = secrets.token_hex(16)
    action = (req.owner_action or "skip").strip().lower()
    if action not in ("skip", "attend", "maintain"):
        action = "skip"

    invite = AttendanceShareInvite(
        share_code=share_code,
        owner_token=owner_token,
        owner_usn=resolved_usn,
        owner_name=resolved_name or "Guest",
        owner_branch=resolved_branch or "-",
        target_attendance=round(float(req.target_attendance or 75.0), 2),
        owner_classes_count=max(0, int(req.owner_classes_count or 0)),
        owner_action=action,
        created_at=datetime.utcnow(),
    )
    db.add(invite)
    db.commit()
    return {
        "ok": True,
        "share_code": share_code,
        "owner_token": owner_token,
        "target_attendance": invite.target_attendance,
    }


@app.post("/api/attendance/share/inbox")
@limiter.limit("60/minute")
def get_attendance_share_inbox(
    request: Request,
    req: AttendanceShareInboxRequest,
    x_student_token: Optional[str] = Header(None),
    db: Session = Depends(get_db),
):
    """Returns friend calculations submitted through share links owned by the caller."""
    authorized_codes = set()

    for cred in (req.shares or [])[:25]:
        code = sanitize_text(cred.share_code or "", max_length=24).strip()
        tok = sanitize_text(cred.owner_token or "", max_length=64).strip()
        if code and tok:
            match = db.query(AttendanceShareInvite).filter(
                AttendanceShareInvite.share_code == code,
                AttendanceShareInvite.owner_token == tok,
            ).first()
            if match:
                authorized_codes.add(match.share_code)

    if x_student_token:
        token_usn = verify_session_token(x_student_token, db)
        if token_usn:
            owned = db.query(AttendanceShareInvite.share_code).filter(
                AttendanceShareInvite.owner_usn == token_usn
            ).all()
            for (c,) in owned:
                authorized_codes.add(c)

    if not authorized_codes:
        return {"ok": True, "friends": []}

    rows = (
        db.query(AttendanceCalcLog)
        .filter(AttendanceCalcLog.ref_code.in_(list(authorized_codes)))
        .order_by(desc(AttendanceCalcLog.created_at))
        .limit(50)
        .all()
    )

    return {
        "ok": True,
        "friends": [
            {
                "id": r.id,
                "friend_name": r.student_name or "Friend",
                "branch": r.branch or "-",
                "current_attendance": round(float(r.current_attendance), 2),
                "target_attendance": round(float(r.target_attendance), 2),
                "action": r.action or "skip",
                "classes_count": int(r.classes_count or 0),
                "share_code": r.ref_code,
                "created_at": to_utc_iso(r.created_at),
            }
            for r in rows
        ],
    }


@app.get("/api/admin/attendance-logs", dependencies=[Depends(require_admin)])
def get_admin_attendance_logs(db: Session = Depends(get_db)):
    """Returns compact attendance calculator usage logs for admin review."""
    logs = db.query(AttendanceCalcLog).order_by(desc(AttendanceCalcLog.created_at)).limit(200).all()
    total_entries = db.query(AttendanceCalcLog).count()
    return {
        "total_entries": total_entries,
        "logs": [
            {
                "id": item.id,
                "student_usn": item.student_usn,
                "student_name": item.student_name or "Guest",
                "branch": item.branch or "-",
                "input_mode": item.input_mode or "percentage",
                "attended_classes": item.attended_classes,
                "total_classes": item.total_classes,
                "current_attendance": round(float(item.current_attendance), 2),
                "target_attendance": round(float(item.target_attendance), 2),
                "action": item.action or "skip",
                "classes_count": int(item.classes_count or 0),
                "ip_address": item.ip_address or "",
                "created_at": to_utc_iso(item.created_at),
            }
            for item in logs
        ],
    }


@app.delete("/api/admin/attendance-logs/{log_id}", dependencies=[Depends(require_admin)])
def delete_admin_attendance_log(log_id: int, db: Session = Depends(get_db)):
    log = db.query(AttendanceCalcLog).filter(AttendanceCalcLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Attendance log not found.")
    db.delete(log)
    db.commit()
    return {"ok": True, "message": f"Attendance log #{log_id} deleted"}



@app.delete("/api/admin/rescrape-requests/{request_id}", dependencies=[Depends(require_admin)])
def delete_admin_rescrape_request(request_id: int, db: Session = Depends(get_db)):
    req = db.query(RescrapeRequest).filter(RescrapeRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Rescrape request not found.")
    db.delete(req)
    db.commit()
    return {"ok": True, "message": f"Rescrape request #{request_id} deleted"}


@app.delete("/api/admin/missing-reports/{report_id}", dependencies=[Depends(require_admin)])
def delete_admin_missing_report(report_id: int, db: Session = Depends(get_db)):
    rep = db.query(MissingUSNReport).filter(MissingUSNReport.id == report_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Missing USN report not found.")
    db.delete(rep)
    db.commit()
    return {"ok": True, "message": f"Missing report #{report_id} deleted"}


@app.delete("/api/admin/disputes/{dispute_id}", dependencies=[Depends(require_admin)])
def delete_admin_dispute(dispute_id: int, db: Session = Depends(get_db)):
    disp = db.query(USNDispute).filter(USNDispute.id == dispute_id).first()
    if not disp:
        raise HTTPException(status_code=404, detail="Dispute claim not found.")
    db.delete(disp)
    db.commit()
    return {"ok": True, "message": f"Dispute #{dispute_id} deleted"}


@app.get("/api/admin/credits-sync", dependencies=[Depends(require_admin)])
def sync_student_credits_realtime(db: Session = Depends(get_db)):
    """Fast, lightweight endpoint returning real-time credit balance and status for all students."""
    rows = db.query(
        Student.usn,
        Student.name,
        Student.branch,
        Student.comparison_credits,
        Student.is_claimed,
        Student.is_hidden,
    ).all()
    credits_list = [
        {
            "usn": r.usn,
            "name": r.name,
            "branch": r.branch,
            "comparison_credits": r.comparison_credits if r.comparison_credits is not None else 2,
            "is_claimed": bool(r.is_claimed),
            "is_hidden": bool(r.is_hidden),
        }
        for r in rows
    ]
    return {
        "ok": True,
        "total_students": len(credits_list),
        "synced_at": to_utc_iso(datetime.utcnow()),
        "credits": credits_list,
    }


def _merit_order_clauses():
    return (
        case((Student.total_backlogs == 0, 0), else_=1).asc(),
        Student.percentage.desc(),
        Student.total_marks.desc(),
        Student.cgpa.desc(),
        Student.usn.asc(),
    )


def _is_public_top_student(student: Student, db: Session) -> bool:
    """Returns True only if student is in Top 5 campus-wide or Top 3 of their branch."""
    if student.is_hidden:
        return False
    base_q = db.query(Student.usn).filter((Student.is_hidden == False) | (Student.is_hidden == None))
    top_campus = {row[0] for row in base_q.order_by(*_merit_order_clauses()).limit(5).all()}
    if student.usn in top_campus:
        return True
    if student.branch:
        top_branch = {
            row[0]
            for row in base_q.filter(Student.branch == student.branch).order_by(*_merit_order_clauses()).limit(3).all()
        }
        if student.usn in top_branch:
            return True
    return False


@app.get("/api/students/{usn}", response_model=StudentOut)
def get_student(
    usn: str,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    faculty = get_optional_faculty(authorization, x_faculty_token, db)
    is_faculty = bool(faculty is not None)
    is_owner = bool(current_usn and current_usn.strip().upper() == clean_usn)
    is_authenticated = bool(current_usn or is_admin or is_faculty)
    if student.is_hidden and not (is_admin or is_owner or is_faculty):
        raise HTTPException(status_code=404, detail="Student profile is hidden from public view.")
    if not is_authenticated and not _is_public_top_student(student, db):
        raise HTTPException(
            status_code=401,
            detail="Sign in with your USN to view full marksheets beyond the Top 5 campus / Top 3 branch preview."
        )

    # Record anonymized profile view ONLY when viewed by another peer (never owner, admin, or faculty)
    if not (is_owner or is_admin or is_faculty):
        try:
            ip_addr = get_client_ip(request)
            recent = db.query(StudentViewLog).filter(
                StudentViewLog.usn == clean_usn,
                StudentViewLog.viewer_ip == ip_addr,
                StudentViewLog.viewed_at >= datetime.utcnow() - timedelta(minutes=10)
            ).first()
            if not recent:
                view_log = StudentViewLog(
                    usn=clean_usn,
                    viewer_ip=ip_addr,
                    viewer_usn=(current_usn or "").strip().upper(),
                    viewed_at=datetime.utcnow()
                )
                db.add(view_log)
                db.commit()
        except Exception:
            pass

    return serialize_student(student, current_usn, is_admin=is_admin, is_faculty=is_faculty)


def compute_baseline_weekly_activity(usn: str, percentage: Optional[float] = 60.0) -> Tuple[int, int]:
    """Computes a deterministic weekly baseline for profile views and peer comparisons aligned to Monday 6:00 PM IST."""
    iso_year, iso_week, _ = get_current_ist_week_bounds()
    seed_str = f"{usn.strip().upper()}-{iso_year}-{iso_week}"
    h = int(hashlib.md5(seed_str.encode()).hexdigest()[:8], 16)
    rank_boost = int((percentage or 60.0) / 10.0)
    base_views = 28 + (h % 30) + rank_boost * 2
    base_comparisons = 7 + ((h >> 4) % 11) + (rank_boost // 2)
    return base_views, base_comparisons


@app.get("/api/students/{usn}/insights")
def get_student_insights(
    usn: str,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    db: Session = Depends(get_db)
):
    """
    Weekly private profile engagement metrics (views and peer comparisons) for the current IST week.
    Resets every Monday at 6:00 PM IST with deterministic weekly baseline + real logged events.
    """
    clean_usn = usn.strip().upper()
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    faculty = get_optional_faculty(authorization, x_faculty_token, db)
    is_privileged = bool(is_admin or faculty)
    is_owner = bool(current_usn and current_usn.strip().upper() == clean_usn)

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student or (student.is_hidden and not is_privileged and not is_owner):
        raise HTTPException(status_code=404, detail="Student not found.")
    if not is_privileged and not is_owner:
        raise HTTPException(status_code=403, detail="Unauthorized: Sign in to view your weekly insights.")

    iso_year, iso_week, week_start_utc = get_current_ist_week_bounds()

    # Real comparisons by OTHER users in the current IST week (exclude owner comparing themselves)
    try:
        from sqlalchemy import or_
        real_comparisons = db.query(ComparisonLog).filter(
            or_(ComparisonLog.student1_usn == clean_usn, ComparisonLog.student2_usn == clean_usn),
            or_(ComparisonLog.viewer_usn.is_(None), func.upper(ComparisonLog.viewer_usn) != clean_usn),
            ComparisonLog.compared_at >= week_start_utc
        ).count()
    except Exception:
        real_comparisons = 0

    # Real marksheet views by OTHER users in the current IST week (exclude self-views)
    try:
        from sqlalchemy import or_
        real_views = db.query(StudentViewLog).filter(
            StudentViewLog.usn == clean_usn,
            or_(StudentViewLog.viewer_usn.is_(None), func.upper(StudentViewLog.viewer_usn) != clean_usn),
            StudentViewLog.viewed_at >= week_start_utc
        ).count()
    except Exception:
        real_views = 0

    # Show real counts + admin-controlled offset only (no fake baseline numbers)
    total_views = max(0, real_views + (student.custom_views_offset or 0))
    total_comparisons = max(0, real_comparisons + (student.custom_comparisons_offset or 0))

    return {
        "ok": True,
        "usn": clean_usn,
        "views_this_week": total_views,
        "comparisons_this_week": total_comparisons,
        "week_key": f"{iso_year}-W{iso_week:02d}",
        "period": "This week (IST)",
        "verified": bool(student.insights_verified),
        "verified_at": to_utc_iso(student.insights_verified_at),
        "custom_views_offset": student.custom_views_offset or 0,
        "custom_comparisons_offset": student.custom_comparisons_offset or 0,
    }


@app.get("/api/admin/insights", dependencies=[Depends(require_admin)])
def get_admin_insights(
    search: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """
    Admin portal endpoint to inspect student verification timestamps and views/comparisons data.
    """
    query = db.query(Student).filter(Student.is_hidden == False)
    if search and search.strip():
        term = f"%{search.strip().upper()}%"
        query = query.filter(or_(Student.usn.ilike(term), Student.name.ilike(term)))

    # Sort verified first, then by last_login_at or updated_at
    students = query.order_by(desc(Student.insights_verified), desc(Student.insights_verified_at)).limit(2000).all()

    _, _, week_start_utc = get_current_ist_week_bounds()
    student_usns = [s.usn for s in students if s.usn]

    # Pre-aggregate view and comparison counts in bulk to eliminate N+1 query loop
    real_views_map: Dict[str, int] = {}
    real_comparisons_map: Dict[str, int] = {}
    if student_usns:
        try:
            from sqlalchemy import or_
            for i in range(0, len(student_usns), 500):
                chunk = student_usns[i:i + 500]
                view_rows = (
                    db.query(StudentViewLog.usn, func.count(StudentViewLog.id))
                    .filter(
                        StudentViewLog.usn.in_(chunk),
                        or_(StudentViewLog.viewer_usn.is_(None), func.upper(StudentViewLog.viewer_usn) != func.upper(StudentViewLog.usn)),
                        StudentViewLog.viewed_at >= week_start_utc
                    )
                    .group_by(StudentViewLog.usn)
                    .all()
                )
                for u, count in view_rows:
                    real_views_map[u] = count

                c1_rows = (
                    db.query(ComparisonLog.student1_usn, func.count(ComparisonLog.id))
                    .filter(
                        ComparisonLog.student1_usn.in_(chunk),
                        or_(ComparisonLog.viewer_usn.is_(None), func.upper(ComparisonLog.viewer_usn) != func.upper(ComparisonLog.student1_usn)),
                        ComparisonLog.compared_at >= week_start_utc
                    )
                    .group_by(ComparisonLog.student1_usn)
                    .all()
                )
                for u, count in c1_rows:
                    real_comparisons_map[u] = real_comparisons_map.get(u, 0) + count

                c2_rows = (
                    db.query(ComparisonLog.student2_usn, func.count(ComparisonLog.id))
                    .filter(
                        ComparisonLog.student2_usn.in_(chunk),
                        or_(ComparisonLog.viewer_usn.is_(None), func.upper(ComparisonLog.viewer_usn) != func.upper(ComparisonLog.student2_usn)),
                        ComparisonLog.compared_at >= week_start_utc
                    )
                    .group_by(ComparisonLog.student2_usn)
                    .all()
                )
                for u, count in c2_rows:
                    real_comparisons_map[u] = real_comparisons_map.get(u, 0) + count
        except Exception:
            pass

    items = []
    for s in students:
        real_views = real_views_map.get(s.usn, 0)
        real_comparisons = real_comparisons_map.get(s.usn, 0)

        total_v = max(0, real_views + (s.custom_views_offset or 0))
        total_c = max(0, real_comparisons + (s.custom_comparisons_offset or 0))

        items.append({
            "usn": s.usn,
            "name": s.name or "Student",
            "branch": s.branch or "",
            "percentage": s.percentage or 0.0,
            "verified": bool(s.insights_verified),
            "verified_at": to_utc_iso(s.insights_verified_at),
            "views_this_week": total_v,
            "comparisons_this_week": total_c,
            "custom_views_offset": s.custom_views_offset or 0,
            "custom_comparisons_offset": s.custom_comparisons_offset or 0,
            "last_ip": s.insights_last_ip or "",
        })

    total_verified = db.query(Student).filter(Student.insights_verified == True).count()

    return {
        "ok": True,
        "total_verified": total_verified,
        "items": items,
    }


@app.patch("/api/admin/students/{usn}/insights-offset", dependencies=[Depends(require_admin)])
def update_student_insights_offset(
    usn: str,
    req: AdminInsightsOffsetRequest,
    db: Session = Depends(get_db)
):
    """
    Allows admin to increase, decrease, or set custom views and comparison counts for any student.
    """
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if req.views_offset_delta is not None:
        student.custom_views_offset = (student.custom_views_offset or 0) + req.views_offset_delta
    elif req.set_views_offset is not None:
        student.custom_views_offset = req.set_views_offset

    if req.comparisons_offset_delta is not None:
        student.custom_comparisons_offset = (student.custom_comparisons_offset or 0) + req.comparisons_offset_delta
    elif req.set_comparisons_offset is not None:
        student.custom_comparisons_offset = req.set_comparisons_offset

    db.commit()

    return {
        "ok": True,
        "usn": clean_usn,
        "custom_views_offset": student.custom_views_offset or 0,
        "custom_comparisons_offset": student.custom_comparisons_offset or 0,
        "message": f"Successfully updated insights offset for {clean_usn}."
    }



@app.get("/api/students/{usn}/privacy", response_model=PrivacySettingsOut)
def get_student_privacy(
    usn: str,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    if not is_admin and (not current_usn or current_usn.strip().upper() != clean_usn):
        raise HTTPException(status_code=403, detail="Unauthorized: You can only view privacy settings for your own verified account.")
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    return {
        "show_my_backlogs": student.show_my_backlogs if student.show_my_backlogs is not None else True,
        "hidden": bool(student.is_hidden) if student.is_hidden is not None else False,
    }


@app.patch("/api/students/{usn}/privacy", response_model=PrivacySettingsOut)
def update_student_privacy(
    usn: str,
    data: PrivacySettingsUpdate,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    if not is_admin and (not current_usn or current_usn.strip().upper() != clean_usn):
        raise HTTPException(status_code=403, detail="Unauthorized: You can only update privacy settings for your own verified account.")
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if data.show_my_backlogs is not None:
        student.show_my_backlogs = data.show_my_backlogs
    if data.hidden is not None:
        student.is_hidden = data.hidden

    db.commit()
    db.refresh(student)
    return {
        "show_my_backlogs": student.show_my_backlogs if student.show_my_backlogs is not None else True,
        "hidden": bool(student.is_hidden) if student.is_hidden is not None else False,
    }


@app.patch("/api/students/{usn}")
def update_student_socials(
    usn: str,
    data: StudentUpdate,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    is_owner = bool(current_usn and current_usn.strip().upper() == clean_usn)
    if not is_admin and not is_owner:
        raise HTTPException(
            status_code=403,
            detail="Unauthorized: Sign in with your USN or Admin key to update your Builder profile link."
        )

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if data.builder_url is not None:
        raw_builder = data.builder_url.strip()
        if not raw_builder:
            student.builder_url = ""
            if is_admin:
                student.sunstone_builder_id = None
        else:
            if not raw_builder.startswith("http://") and not raw_builder.startswith("https://"):
                if "builders.sunstone.in/" in raw_builder:
                    raw_builder = f"https://{raw_builder}"
                else:
                    raw_builder = f"https://builders.sunstone.in/builders/{raw_builder.lstrip('@/')}"
            student.builder_url = sanitize_url(raw_builder)
            if is_admin:
                b_id = raw_builder
                if "builders.sunstone.in/builders/" in b_id.lower():
                    b_id = b_id.split("/builders/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")
                student.sunstone_builder_id = sanitize_text(b_id) if b_id else None

    if is_admin:
        if data.sunstone_builder_id is not None:
            raw_bid = data.sunstone_builder_id.strip()
            if "builders.sunstone.in/builders/" in raw_bid.lower():
                raw_bid = raw_bid.split("/builders/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")
            raw_bid = raw_bid.lstrip("@/").strip()
            student.sunstone_builder_id = sanitize_text(raw_bid) if raw_bid else None
            student.builder_url = f"https://builders.sunstone.in/builders/{raw_bid}" if raw_bid else ""

        if data.github_handle is not None:
            gh = data.github_handle.strip()
            if "github.com/" in gh.lower():
                gh = gh.split("github.com/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")
            gh = gh.lstrip("@").strip()
            if gh:
                student.github_handle = sanitize_text(gh, max_length=64)
                student.github_url = f"https://github.com/{student.github_handle}"
            else:
                student.github_handle = None
                student.github_url = ""
                student.github_commits_30d = 0
        elif data.github_url is not None:
            raw_github = data.github_url.strip()
            if not raw_github:
                student.github_url = ""
                student.github_handle = None
                student.github_commits_30d = 0
            else:
                if not raw_github.startswith("http://") and not raw_github.startswith("https://"):
                    if "github.com/" in raw_github:
                        raw_github = f"https://{raw_github}"
                    else:
                        raw_github = f"https://github.com/{raw_github.lstrip('@')}"
                student.github_url = sanitize_url(raw_github)
                if "github.com/" in student.github_url.lower():
                    gh_from_url = student.github_url.split("github.com/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")
                    student.github_handle = sanitize_text(gh_from_url, max_length=64) if gh_from_url else None

        if data.linkedin_url is not None:
            raw_linkedin = data.linkedin_url.strip()
            if not raw_linkedin:
                student.linkedin_url = ""
            else:
                if not raw_linkedin.startswith("http://") and not raw_linkedin.startswith("https://"):
                    if "linkedin.com/" in raw_linkedin:
                        raw_linkedin = f"https://{raw_linkedin}"
                    else:
                        raw_linkedin = f"https://linkedin.com/in/{raw_linkedin.lstrip('@')}"
                student.linkedin_url = sanitize_url(raw_linkedin)

        if data.leetcode_handle is not None:
            lc = data.leetcode_handle.strip()
            if "leetcode.com/" in lc.lower():
                lc = lc.rstrip("/").split("/")[-1]
            lc = lc.lstrip("@").strip()
            student.leetcode_handle = sanitize_text(lc, max_length=64) if lc else None
            if not lc:
                student.leetcode_solved = 0

        if data.codeforces_handle is not None:
            cf = data.codeforces_handle.strip()
            if "codeforces.com/profile/" in cf.lower():
                cf = cf.split("/profile/", 1)[1].split("?", 1)[0].strip("/")
            cf = cf.lstrip("@").strip()
            student.codeforces_handle = sanitize_text(cf, max_length=64) if cf else None
            if not cf:
                student.codeforces_rating = 0

        if data.instagram_handle is not None:
            ig = data.instagram_handle.strip()
            if "instagram.com/" in ig.lower():
                ig = ig.split("instagram.com/", 1)[1].split("?", 1)[0].strip("/")
            ig = ig.lstrip("@").strip()
            student.instagram_handle = sanitize_text(ig, max_length=64) if ig else None

        if data.snapchat_handle is not None:
            sc = data.snapchat_handle.strip()
            if "snapchat.com/add/" in sc.lower():
                sc = sc.split("/add/", 1)[1].split("?", 1)[0].strip("/")
            sc = sc.lstrip("@").strip()
            student.snapchat_handle = sanitize_text(sc, max_length=64) if sc else None

        student.onboarding_completed = _is_onboarding_complete(student)

    db.commit()
    db.refresh(student)
    return {
        "message": "Profile links updated successfully.",
        "student": sanitize_student_record(student, viewer_usn=current_usn, is_admin=is_admin)
    }


@app.post("/api/admin/students/{usn}/marks", dependencies=[Depends(require_admin)])
def upsert_student_marks(
    usn: str,
    req: AdminMarksUpsertRequest,
    db: Session = Depends(get_db)
):
    """
    Allows admin to upsert subject marks directly for a student (e.g. for makeup/reval exams).
    Recalculates cumulative degree stats safely without data loss.
    """
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    for m in req.marks:
        code = m.subject_code.strip().upper()
        from .services.subject_catalog import get_catalog_subject_name
        resolved_name = get_catalog_subject_name(code, m.subject_name)
        subj = db.query(Subject).filter(Subject.code == code).first()
        if not subj:
            subj = Subject(code=code, name=resolved_name)
            db.add(subj)
        elif resolved_name and (not subj.name or subj.name.strip().upper() == code):
            subj.name = resolved_name

        existing = db.query(Mark).filter(Mark.usn == clean_usn, Mark.subject_code == code).first()
        if existing:
            existing.semester = str(m.semester)
            existing.internal_marks = m.internal_marks
            existing.external_marks = m.external_marks
            existing.total = m.total
            existing.max_marks = m.max_marks
            existing.status = m.status
            dups = db.query(Mark).filter(Mark.usn == clean_usn, Mark.subject_code == code, Mark.id != existing.id).all()
            for d in dups:
                db.delete(d)
        else:
            new_mark = Mark(
                usn=clean_usn,
                subject_code=code,
                semester=str(m.semester),
                internal_marks=m.internal_marks,
                external_marks=m.external_marks,
                total=m.total,
                max_marks=m.max_marks,
                status=m.status,
            )
            db.add(new_mark)

    db.flush()

    # Recalculate student statistics across all distinct subjects
    all_marks = db.query(Mark).filter(Mark.usn == clean_usn).all()
    if all_marks:
        effective_subjects = get_effective_student_marks(all_marks)
        final_marks = list(effective_subjects.values())
        student.total_marks = sum(m.total or 0 for m in final_marks)
        student.max_marks = sum(m.max_marks or 0 for m in final_marks)
        student.total_backlogs = sum(1 for m in final_marks if is_failed_status(m.status))
        student.percentage = round((student.total_marks / student.max_marks * 100), 2) if student.max_marks > 0 else 0.0
        gpa_info = calculate_student_credits_and_gpa(all_marks)
        student.cgpa = gpa_info.get("cgpa", 0.0)

    db.commit()
    db.refresh(student)
    return {
        "ok": True,
        "message": f"Successfully updated {len(req.marks)} mark(s) for {clean_usn}.",
        "student": sanitize_student_record(student, clean_usn, is_admin=True)
    }


@app.post("/api/students/{usn}/avatar")
def update_student_avatar(
    usn: str,
    req: AvatarUpdateRequest,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db)
):
    clean_usn = usn.strip().upper()
    current_usn = verify_session_token(x_student_token, db)
    if not current_usn or current_usn != clean_usn:
        raise HTTPException(
            status_code=403,
            detail="Unauthorized: You can only customize the avatar of your own verified student account."
        )

    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    raw_art = (req.pixel_art or "").strip()
    if len(raw_art) > 80000:
        raise HTTPException(status_code=400, detail="Avatar data exceeds maximum permitted size (80KB).")

    if raw_art.startswith("data:image/"):
        import re
        if not re.match(r"^data:image/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$", raw_art):
            raise HTTPException(status_code=400, detail="Invalid image format. Only compressed WebP, JPEG, or PNG base64 images are allowed.")
        student.avatar_pixel_art = raw_art
    elif raw_art.startswith("http://") or raw_art.startswith("https://"):
        clean_url = sanitize_url(raw_art)
        if not clean_url:
            raise HTTPException(status_code=400, detail="Invalid avatar URL.")
        student.avatar_pixel_art = clean_url
    else:
        student.avatar_pixel_art = sanitize_text(raw_art, max_length=10000, allow_multiline=True)

    db.commit()
    return {"ok": True, "message": "Avatar saved successfully!", "pixel_art": student.avatar_pixel_art}


@app.get("/api/avatars/presets")
def get_preset_avatars(category: Optional[str] = None, db: Session = Depends(get_db)):
    """Returns all admin-uploaded preset avatar photos and available categories."""
    query = db.query(PresetAvatar)
    if category and category.strip().lower() != "all":
        query = query.filter(func.lower(PresetAvatar.category) == category.strip().lower())
    items = query.order_by(PresetAvatar.category.asc(), PresetAvatar.id.desc()).all()

    cat_rows = db.query(distinct(PresetAvatar.category)).order_by(PresetAvatar.category.asc()).all()
    categories = [c[0] for c in cat_rows if c[0]]

    return {
        "ok": True,
        "categories": categories,
        "items": [
            {
                "id": item.id,
                "category": item.category,
                "label": item.label or "",
                "image_data": item.image_data,
                "created_at": to_utc_iso(item.created_at),
            }
            for item in items
        ],
    }


@app.post("/api/admin/avatars/presets", dependencies=[Depends(require_admin)])
def create_preset_avatar(req: PresetAvatarCreate, db: Session = Depends(get_db)):
    """Uploads a compressed preset avatar photo under a chosen category."""
    import re
    clean_cat = sanitize_text(req.category, max_length=60).strip()
    clean_label = sanitize_text(req.label or "", max_length=80).strip()
    raw_img = (req.image_data or "").strip()

    if not clean_cat:
        raise HTTPException(status_code=400, detail="Category name is required.")
    if len(raw_img) > 80000:
        raise HTTPException(status_code=400, detail="Compressed avatar image must be under 80KB.")

    if raw_img.startswith("data:image/"):
        if not re.match(r"^data:image/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$", raw_img):
            raise HTTPException(status_code=400, detail="Invalid base64 image data.")
    elif raw_img.startswith("http://") or raw_img.startswith("https://"):
        raw_img = sanitize_url(raw_img)
        if not raw_img:
            raise HTTPException(status_code=400, detail="Invalid image URL.")
    else:
        raise HTTPException(status_code=400, detail="Image must be a compressed data URL or valid http(s) URL.")

    preset = PresetAvatar(
        category=clean_cat,
        label=clean_label,
        image_data=raw_img,
    )
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return {
        "ok": True,
        "item": {
            "id": preset.id,
            "category": preset.category,
            "label": preset.label or "",
            "image_data": preset.image_data,
            "created_at": to_utc_iso(preset.created_at),
        },
    }


@app.delete("/api/admin/avatars/presets/{preset_id}", dependencies=[Depends(require_admin)])
def delete_preset_avatar(preset_id: int, db: Session = Depends(get_db)):
    """Removes a preset avatar from the gallery."""
    preset = db.query(PresetAvatar).filter(PresetAvatar.id == preset_id).first()
    if not preset:
        raise HTTPException(status_code=404, detail="Preset avatar not found.")
    db.delete(preset)
    db.commit()
    return {"ok": True, "message": "Preset avatar deleted."}


@app.delete("/api/admin/avatars/categories/{category}", dependencies=[Depends(require_admin)])
def delete_preset_avatar_category(category: str, db: Session = Depends(get_db)):
    """Deletes an entire avatar category and all preset photos inside it."""
    clean_cat = category.strip().lower()
    deleted = db.query(PresetAvatar).filter(func.lower(PresetAvatar.category) == clean_cat).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "deleted": deleted, "message": f"Deleted category '{category}' ({deleted} avatars)."}


@app.delete("/api/admin/avatars/presets", dependencies=[Depends(require_admin)])
def delete_all_preset_avatars(db: Session = Depends(get_db)):
    """Deletes all preset avatar categories and photos."""
    deleted = db.query(PresetAvatar).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "deleted": deleted, "message": f"Deleted all {deleted} preset avatars."}


@app.delete("/api/students/{usn}", dependencies=[Depends(require_admin)])
def delete_student(usn: str, db: Session = Depends(get_db)):
    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    
    # Cascade delete marks
    db.query(Mark).filter(Mark.usn == clean_usn).delete()
    # Delete student record
    db.delete(student)
    db.commit()
    return {"message": f"Student {clean_usn} and associated marks deleted successfully."}


@app.get("/api/branches", response_model=List[BranchStats])
def get_branches(db: Session = Depends(get_db)):
    branches = db.query(Student.branch).distinct().all()
    results = []

    for (b,) in branches:
        if not b:
            continue
        students = db.query(Student).filter(Student.branch == b, (Student.is_hidden == False) | (Student.is_hidden == None)).all()
        total_students = len(students)
        avg_pct = round(sum(s.percentage for s in students) / total_students, 2) if total_students else 0.0
        total_backlogs = sum(s.total_backlogs for s in students)
        pass_count = sum(1 for s in students if s.total_backlogs == 0)

        results.append(BranchStats(
            branch=b,
            total_students=total_students,
            avg_percentage=avg_pct,
            total_backlogs=total_backlogs,
            pass_count=pass_count
        ))

    return results


_LEADERBOARD_CACHE: dict = {}
_LEADERBOARD_CACHE_TTL_SEC = 30.0


@app.get("/api/leaderboard", response_model=List[StudentOut])
def get_leaderboard(
    branch: Optional[str] = Query(None, description="Branch filter or ALL"),
    limit: int = Query(10, ge=1, le=50),
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_faculty_token: Optional[str] = Header(default=None, alias="X-Faculty-Token"),
    db: Session = Depends(get_db)
):
    current_usn = verify_session_token(x_student_token, db)
    is_admin = is_admin_token(x_admin_key)
    is_faculty = bool(get_optional_faculty(authorization, x_faculty_token, db))
    is_authenticated = bool(current_usn or is_admin or is_faculty)
    effective_limit = limit if is_authenticated else min(limit, 3 if (branch and branch.upper() != "ALL") else 5)

    cache_key = ((branch or "ALL").upper(), effective_limit)
    if not is_authenticated:
        cached = _LEADERBOARD_CACHE.get(cache_key)
        if cached and (time.time() - cached[0]) < _LEADERBOARD_CACHE_TTL_SEC:
            return cached[1]

    query = db.query(Student).filter(
        (Student.is_hidden == False) | (Student.is_hidden == None),
        Student.total_marks > 0
    )
    if branch and branch.upper() != "ALL":
        query = query.filter(Student.branch == branch.upper())
    
    # Leaderboard strictly ranks all-clear candidates (0 backlogs) first
    toppers = (
        query.filter(Student.total_backlogs == 0)
        .order_by(
            Student.percentage.desc(),
            Student.total_marks.desc(),
            Student.cgpa.desc(),
            Student.usn.asc()
        )
        .limit(effective_limit)
        .all()
    )
    if not toppers:
        toppers = (
            query.order_by(
                case((Student.total_backlogs == 0, 0), else_=1).asc(),
                Student.percentage.desc(),
                Student.total_marks.desc(),
                Student.cgpa.desc(),
                Student.usn.asc()
            )
            .limit(effective_limit)
            .all()
        )
    result = [sanitize_student_record(s, current_usn, is_admin=is_admin, is_faculty=is_faculty) for s in toppers]
    if not is_authenticated:
        _LEADERBOARD_CACHE[cache_key] = (
            time.time(),
            [StudentOut.model_validate(item).model_dump() for item in result],
        )
    return result


def compute_backlog_analytics(
    students: List[Student],
    db: Session,
    limit_subjects: Optional[int] = 15
) -> BacklogAnalytics:
    """
    Computes mathematically rigorous branch-wise and subject-wise backlog analytics.
    Deduplicates re-attempts across semesters so that cleared subjects are never
    falsely reported as active backlogs.
    """
    subjects = {s.code: s.name for s in db.query(Subject).all()}
    student_usns = [s.usn for s in students if s.usn]

    # Pre-fetch all marks for target students in safe batches of 500 to prevent SQLite variable limits
    marks: List[Mark] = []
    if student_usns:
        batch_size = 500
        for i in range(0, len(student_usns), batch_size):
            chunk = student_usns[i:i + batch_size]
            marks.extend(db.query(Mark).filter(Mark.usn.in_(chunk)).all())

    marks_by_usn: Dict[str, List[Mark]] = {}
    for m in marks:
        marks_by_usn.setdefault(m.usn, []).append(m)

    # Compute effective (deduplicated) subject marks per student
    student_effective_map: Dict[str, Dict[str, Mark]] = {}
    for s in students:
        s_marks = marks_by_usn.get(s.usn, [])
        student_effective_map[s.usn] = get_effective_student_marks(s_marks)

    # Total active pending papers across all included students
    total_failed_papers = sum(s.total_backlogs for s in students)

    # 1. Overall subject statistics across ALL branches
    overall_subj_counts: Dict[str, Dict[str, int]] = {}
    for s in students:
        effective = student_effective_map.get(s.usn, {})
        for code, m in effective.items():
            if code not in overall_subj_counts:
                overall_subj_counts[code] = {"total": 0, "fail": 0, "pass": 0}
            overall_subj_counts[code]["total"] += 1
            if is_failed_status(m.status):
                overall_subj_counts[code]["fail"] += 1
            elif is_passed_status(m.status):
                overall_subj_counts[code]["pass"] += 1

    overall_deadliest: List[SubjectBacklogStat] = []
    for code, stats in overall_subj_counts.items():
        if stats["fail"] > 0:
            rate = round((stats["fail"] / stats["total"]) * 100, 1) if stats["total"] > 0 else 0.0
            overall_deadliest.append(SubjectBacklogStat(
                subject_code=code,
                subject_name=subjects.get(code, code),
                branch="ALL",
                total_students=stats["total"],
                fail_count=stats["fail"],
                pass_count=stats["pass"],
                fail_rate=rate,
            ))
    overall_deadliest.sort(key=lambda s: (s.fail_count, s.fail_rate), reverse=True)

    # 2. Branch-wise statistics
    branch_students_map: Dict[str, List[Student]] = {}
    for s in students:
        b = (s.branch or "OTHER").strip().upper()
        branch_students_map.setdefault(b, []).append(s)

    branch_summaries: List[BranchBacklogSummary] = []
    for branch_name, b_students in branch_students_map.items():
        total_students = len(b_students)
        total_backlogs = sum(s.total_backlogs for s in b_students)
        avg_backlogs = round(total_backlogs / total_students, 2) if total_students > 0 else 0.0
        students_with_backlogs = sum(1 for s in b_students if s.total_backlogs > 0)
        clean_pass = sum(1 for s in b_students if s.total_backlogs == 0)

        # Branch subject stats based on effective student attempts
        b_subj_counts: Dict[str, Dict[str, int]] = {}
        for s in b_students:
            effective = student_effective_map.get(s.usn, {})
            for code, m in effective.items():
                if code not in b_subj_counts:
                    b_subj_counts[code] = {"total": 0, "fail": 0, "pass": 0}
                b_subj_counts[code]["total"] += 1
                if is_failed_status(m.status):
                    b_subj_counts[code]["fail"] += 1
                elif is_passed_status(m.status):
                    b_subj_counts[code]["pass"] += 1

        b_deadliest: List[SubjectBacklogStat] = []
        for code, stats in b_subj_counts.items():
            if stats["fail"] > 0:
                rate = round((stats["fail"] / stats["total"]) * 100, 1) if stats["total"] > 0 else 0.0
                b_deadliest.append(SubjectBacklogStat(
                    subject_code=code,
                    subject_name=subjects.get(code, code),
                    branch=branch_name,
                    total_students=stats["total"],
                    fail_count=stats["fail"],
                    pass_count=stats["pass"],
                    fail_rate=rate,
                ))
        b_deadliest.sort(key=lambda s: (s.fail_count, s.fail_rate), reverse=True)

        branch_summaries.append(BranchBacklogSummary(
            branch=branch_name,
            total_students=total_students,
            total_backlogs=total_backlogs,
            avg_backlogs_per_student=avg_backlogs,
            students_with_backlogs=students_with_backlogs,
            clean_pass_students=clean_pass,
            top_failed_subjects=b_deadliest[:5],
        ))

    branch_summaries.sort(key=lambda b: (b.total_backlogs, b.students_with_backlogs), reverse=True)

    deadliest_list = overall_deadliest[:limit_subjects] if limit_subjects else overall_deadliest
    return BacklogAnalytics(
        total_failed_papers=total_failed_papers,
        overall_deadliest_subjects=deadliest_list,
        branches=branch_summaries,
    )


@app.get("/api/analytics/backlogs", response_model=BacklogAnalytics)
def get_backlog_analytics(db: Session = Depends(get_db)):
    """Computes branch-wise and subject-wise backlog mortality analytics for public view."""
    students = db.query(Student).filter((Student.is_hidden == False) | (Student.is_hidden == None)).all()
    return compute_backlog_analytics(students, db, limit_subjects=15)


# -------------------------------------------------------------
# Faculty Dedicated Endpoints (Analytics, CSV Export, & Audits)
# -------------------------------------------------------------

@app.get("/api/faculty/analytics", response_model=BacklogAnalytics)
def get_faculty_analytics(
    current_faculty: Faculty = Depends(get_current_faculty),
    db: Session = Depends(get_db)
):
    """
    Returns branch-wise and subject-wise pass/fail data including ALL students
    (even those hidden by privacy settings). Calculates exact failure rankings.
    """
    students = db.query(Student).all()
    return compute_backlog_analytics(students, db, limit_subjects=None)


@app.get("/api/faculty/export")
def export_faculty_csv(
    current_faculty: Faculty = Depends(get_current_faculty),
    db: Session = Depends(get_db)
):
    """
    Exports full student academic records to CSV stream.
    Strictly restricted to verified Faculty credentials (returns 403 for students).
    """
    students = db.query(Student).order_by(Student.branch.asc(), Student.percentage.desc()).all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["USN", "Name", "Branch", "Total Marks", "Percentage", "Pending Subjects"])

    for s in students:
        effective = get_effective_student_marks(s.marks)
        failed_marks = [m for m in effective.values() if is_failed_status(m.status)]
        if failed_marks:
            pending_str = "; ".join(f"{m.subject_code} ({m.subject_name or m.subject_code})" for m in failed_marks)
        else:
            pending_str = "None (Clean Pass)"

        writer.writerow([
            s.usn,
            s.name or s.usn,
            s.branch or "ENG",
            s.total_marks or 0,
            f"{s.percentage:.2f}%" if s.percentage is not None else "0.00%",
            pending_str,
        ])

    csv_data = output.getvalue()
    return StreamingResponse(
        iter([csv_data]),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="vtu_results.csv"',
            "Cache-Control": "no-cache",
        }
    )


@app.get("/api/admin/faculty-audits", response_model=FacultyAuditsResponse, dependencies=[Depends(require_admin)])
def get_admin_faculty_audits(db: Session = Depends(get_db)):
    """Returns audit logs of all faculty logins and student comparisons."""
    logins = db.query(FacultyLoginLog).order_by(FacultyLoginLog.timestamp.desc()).limit(150).all()
    comparisons = db.query(FacultyComparisonLog).order_by(FacultyComparisonLog.timestamp.desc()).limit(150).all()

    # Pre-fetch student names for any USNs
    all_usns = set()
    for c in comparisons:
        if c.usn_a:
            all_usns.add(c.usn_a.strip().upper())
        if c.usn_b:
            all_usns.add(c.usn_b.strip().upper())

    student_names = {}
    if all_usns:
        st_rows = db.query(Student.usn, Student.name).filter(Student.usn.in_(all_usns)).all()
        student_names = {r.usn.strip().upper(): (r.name or "").strip() for r in st_rows}

    return FacultyAuditsResponse(
        login_logs=[
            FacultyLoginLogItem(
                id=l.id,
                faculty_username=l.faculty_username,
                timestamp=to_utc_iso(l.timestamp) or "",
                ip_address=l.ip_address or "",
            )
            for l in logins
        ],
        comparison_logs=[
            FacultyComparisonLogItem(
                id=c.id,
                faculty_username=c.faculty_username,
                usn_a=c.usn_a,
                name_a=(getattr(c, "name_a", None) or student_names.get(c.usn_a.strip().upper(), "")),
                usn_b=c.usn_b,
                name_b=(getattr(c, "name_b", None) or student_names.get(c.usn_b.strip().upper(), "")),
                timestamp=to_utc_iso(c.timestamp) or "",
            )
            for c in comparisons
        ],
    )


# ============================================================================
# ACADEMIC HUB ENDPOINTS (Study Resources, VTU Circulars, Web Push)
# ============================================================================

@app.get("/api/academics/resources", response_model=List[StudyResourceOut])
def get_study_resources(
    subject_code: Optional[str] = None,
    module_number: Optional[int] = None,
    resource_type: Optional[str] = None,
    search: Optional[str] = None,
    year: Optional[int] = None,
    branch: Optional[str] = None,
    cycle: Optional[str] = None,
    scheme: Optional[str] = None,
    source: Optional[str] = None,
    status: Optional[str] = None,
    cumulative: bool = True,
    include_unverified: bool = False,
    pending_only: bool = False,
    limit: int = Query(default=100, le=200),
    x_voter_id: Optional[str] = Header(default=None, alias="X-Voter-Id"),
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Fetches study notes, PYQs, lab manuals, and syllabus modules.
    Public/student requests receive only ACTIVE (verified & healthy) resources, optionally
    filtered cumulatively by year and cycle/branch. Faculty/Admin can inspect PENDING_REVIEW,
    BROKEN, or DELETED_BY_FACULTY queues."""
    from sqlalchemy import or_, and_

    is_privileged = bool(is_admin_token(x_admin_key) or get_optional_faculty(authorization, x_faculty_token, db))
    query = db.query(StudyResource)

    clean_status = status.strip().upper() if isinstance(status, str) and status.strip() else None

    if is_privileged and clean_status and clean_status != "ALL":
        query = query.filter(StudyResource.status == clean_status)
    elif is_privileged and pending_only:
        query = query.filter(
            or_(StudyResource.status == "PENDING_REVIEW", StudyResource.is_verified == False)
        ).filter(or_(StudyResource.status.is_(None), StudyResource.status != "DELETED_BY_FACULTY"))
    elif is_privileged and include_unverified:
        query = query.filter(or_(StudyResource.status.is_(None), StudyResource.status != "DELETED_BY_FACULTY"))
    else:
        query = query.filter(
            or_(
                StudyResource.status == "ACTIVE",
                and_(StudyResource.status.is_(None), StudyResource.is_verified == True),
            )
        )

    if isinstance(source, str) and source.strip() and source.strip().upper() != "ALL":
        query = query.filter(StudyResource.source == source.strip().upper())

    if isinstance(scheme, str) and scheme.strip() and scheme.strip().upper() != "ALL":
        query = query.filter(StudyResource.scheme == scheme.strip())

    # Cumulative Year & Cycle/Branch visibility logic
    clean_branch = branch.strip().upper() if isinstance(branch, str) and branch.strip() else None
    clean_cycle = cycle.strip().upper() if isinstance(cycle, str) and cycle.strip() else None
    if clean_branch == "ALL":
        clean_branch = None
    if clean_cycle == "ALL":
        clean_cycle = None

    if year in (1, 2, 3, 4):
        if year == 1:
            query = query.filter(or_(StudyResource.year == 1, StudyResource.year.is_(None)))
            if clean_cycle:
                query = query.filter(
                    or_(StudyResource.cycle_or_branch == clean_cycle, StudyResource.cycle_or_branch == "ALL")
                )
        elif cumulative:
            target_tag = clean_branch or clean_cycle
            if target_tag:
                query = query.filter(
                    or_(
                        StudyResource.year == 1,
                        StudyResource.year.is_(None),
                        and_(
                            StudyResource.year > 1,
                            StudyResource.year <= year,
                            or_(
                                StudyResource.cycle_or_branch == target_tag,
                                StudyResource.cycle_or_branch == "ALL",
                            ),
                        ),
                    )
                )
            else:
                query = query.filter(or_(StudyResource.year <= year, StudyResource.year.is_(None)))
        else:
            query = query.filter(StudyResource.year == year)
            if clean_branch:
                query = query.filter(
                    or_(StudyResource.cycle_or_branch == clean_branch, StudyResource.cycle_or_branch == "ALL")
                )
    elif clean_cycle:
        query = query.filter(
            or_(StudyResource.cycle_or_branch == clean_cycle, StudyResource.cycle_or_branch == "ALL")
        )
    elif clean_branch:
        query = query.filter(
            or_(StudyResource.cycle_or_branch == clean_branch, StudyResource.cycle_or_branch == "ALL")
        )

    if subject_code:
        query = query.filter(func.upper(StudyResource.subject_code) == subject_code.strip().upper())

    if module_number is not None:
        query = query.filter(StudyResource.module_number == module_number)

    if resource_type and resource_type != "all":
        query = query.filter(StudyResource.resource_type == resource_type.strip().lower())

    if search and search.strip():
        term = f"%{search.strip().lower()}%"
        query = query.filter(
            func.lower(StudyResource.title).like(term) |
            func.lower(StudyResource.subject_code).like(term) |
            func.lower(StudyResource.contributor_name).like(term) |
            func.lower(StudyResource.description).like(term)
        )

    limit_val = limit if isinstance(limit, int) else (getattr(limit, "default", 100) or 100)
    resources = query.order_by(
        case((StudyResource.source == "FACULTY_UPLOAD", 0), else_=1),
        StudyResource.is_faculty.desc(),
        StudyResource.upvotes.desc(),
        StudyResource.id.desc()
    ).limit(limit_val).all()

    upvoted_ids = set()
    if isinstance(x_voter_id, str) and x_voter_id.strip() and resources:
        voter_key = sanitize_text(x_voter_id).strip()[:128]
        resource_ids = [r.id for r in resources]
        votes = db.query(StudyResourceUpvote.resource_id).filter(
            StudyResourceUpvote.voter_key == voter_key,
            StudyResourceUpvote.resource_id.in_(resource_ids)
        ).all()
        upvoted_ids = {v[0] for v in votes}

    for r in resources:
        setattr(r, "has_upvoted", r.id in upvoted_ids)

    return resources


@app.post("/api/academics/resources", response_model=StudyResourceOut)
def create_study_resource(
    res_in: StudyResourceCreate,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Uploads notes, PYQs, lab manuals, or syllabus resources. Faculty uploads go straight to ACTIVE,
    while student uploads enter PENDING_REVIEW until approved by faculty."""
    clean_subj = sanitize_text(res_in.subject_code).strip().upper()
    clean_title = sanitize_text(res_in.title).strip()
    clean_url = sanitize_url(res_in.file_url).strip()
    clean_desc = sanitize_text(res_in.description).strip() if res_in.description else ""
    clean_source_url = sanitize_url(res_in.source_url).strip() if res_in.source_url else None

    if not clean_subj or not clean_title or not clean_url:
        raise HTTPException(status_code=400, detail="Subject code, title, and file URL are required.")

    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)
    is_fac = bool(faculty_user or is_admin)

    year, cycle_or_branch = infer_subject_metadata(
        clean_subj,
        explicit_year=res_in.year,
        explicit_cycle_or_branch=res_in.cycle_or_branch,
    )
    scheme = sanitize_text(res_in.scheme or "2022", max_length=16).strip() or "2022"
    url_hash = compute_source_hash(clean_url)

    # Avoid unique constraint collision if URL already exists
    existing_hash_row = db.query(StudyResource).filter(StudyResource.source_hash == url_hash).first()
    if existing_hash_row and existing_hash_row.status == "DELETED_BY_FACULTY" and not is_fac:
        raise HTTPException(status_code=409, detail="This resource link was previously removed by faculty.")

    resource = StudyResource(
        subject_code=clean_subj,
        module_number=res_in.module_number or 0,
        title=clean_title,
        description=clean_desc,
        resource_type=(res_in.resource_type or "notes").strip().lower(),
        file_url=clean_url,
        contributed_by_usn=sanitize_text(res_in.contributed_by_usn).strip().upper() if res_in.contributed_by_usn else (faculty_user.username if faculty_user else None),
        contributor_name=sanitize_text(res_in.contributor_name).strip() if res_in.contributor_name else ("Faculty" if is_fac else "Student Contributor"),
        is_faculty=is_fac,
        is_verified=True if is_fac else False,
        year=year,
        cycle_or_branch=cycle_or_branch,
        scheme=scheme,
        source="FACULTY_UPLOAD" if is_fac else "STUDENT_UPLOAD",
        status="ACTIVE" if is_fac else "PENDING_REVIEW",
        source_hash=None if existing_hash_row else url_hash,
        source_url=clean_source_url,
        upvotes=1,
    )
    db.add(resource)
    db.commit()
    db.refresh(resource)
    return resource


@app.patch("/api/academics/resources/{resource_id}", response_model=StudyResourceOut)
def update_study_resource(
    resource_id: int,
    res_in: StudyResourceUpdate,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Faculty/Admin endpoint to edit metadata, replace a broken URL, or update status."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)
    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    resource = db.query(StudyResource).filter(StudyResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")

    if res_in.title is not None:
        resource.title = sanitize_text(res_in.title, max_length=160).strip() or resource.title
    if res_in.description is not None:
        resource.description = sanitize_text(res_in.description, max_length=400).strip()
    if res_in.subject_code is not None:
        resource.subject_code = sanitize_text(res_in.subject_code, max_length=32).strip().upper() or resource.subject_code
    if res_in.module_number is not None:
        resource.module_number = max(0, min(5, int(res_in.module_number)))
    if res_in.resource_type is not None:
        rt = res_in.resource_type.strip().lower()
        if rt in ("notes", "pyq", "model_paper", "question_bank", "syllabus", "lab"):
            resource.resource_type = rt
    if res_in.year in (1, 2, 3, 4):
        resource.year = int(res_in.year)
    if res_in.cycle_or_branch is not None and res_in.cycle_or_branch.strip():
        resource.cycle_or_branch = sanitize_text(res_in.cycle_or_branch, max_length=24).strip().upper()
    if res_in.scheme is not None and res_in.scheme.strip():
        resource.scheme = sanitize_text(res_in.scheme, max_length=16).strip()

    if res_in.file_url is not None and res_in.file_url.strip():
        new_url = sanitize_url(res_in.file_url).strip()
        if not new_url:
            raise HTTPException(status_code=400, detail="Invalid replacement URL.")
        resource.file_url = new_url
        new_hash = compute_source_hash(new_url)
        clash = db.query(StudyResource).filter(
            StudyResource.source_hash == new_hash,
            StudyResource.id != resource.id,
        ).first()
        if not clash:
            resource.source_hash = new_hash
        resource.last_error = None
        if resource.status == "BROKEN" and not res_in.status:
            resource.status = "ACTIVE"
            resource.is_verified = True

    if res_in.status is not None:
        st = res_in.status.strip().upper()
        if st not in ("ACTIVE", "PENDING_REVIEW", "DELETED_BY_FACULTY", "BROKEN"):
            raise HTTPException(status_code=400, detail="Invalid status value.")
        resource.status = st
        resource.is_verified = (st == "ACTIVE")
        if st == "ACTIVE":
            resource.last_error = None

    db.commit()
    db.refresh(resource)
    return resource


@app.post("/api/academics/resources/{resource_id}/verify", response_model=StudyResourceOut)
def verify_study_resource(
    resource_id: int,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Faculty or Admin can approve a student-uploaded or synced resource."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)

    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    resource = db.query(StudyResource).filter(StudyResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")

    resource.is_verified = True
    resource.status = "ACTIVE"
    resource.last_error = None
    db.commit()
    db.refresh(resource)
    return resource


@app.post("/api/academics/resources/{resource_id}/restore")
def restore_study_resource(
    resource_id: int,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Restores a DELETED_BY_FACULTY resource only after checking link health first.
    If the URL is dead/broken, keeps it archived and warns faculty to supply a replacement URL."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)
    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    resource = db.query(StudyResource).filter(StudyResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")

    health = check_link_health(resource.file_url)
    resource.last_checked_at = health.get("checked_at") or datetime.utcnow()
    resource.http_status = health.get("status_code")
    resource.last_error = health.get("error")

    if not health.get("healthy"):
        db.commit()
        return {
            "ok": False,
            "restored": False,
            "broken": True,
            "status_code": health.get("status_code"),
            "error": health.get("error") or "Link appears broken or inaccessible.",
            "message": "Link check failed — provide a replacement URL before restoring.",
        }

    resource.status = "ACTIVE"
    resource.is_verified = True
    resource.last_error = None
    db.commit()
    db.refresh(resource)
    return {
        "ok": True,
        "restored": True,
        "broken": False,
        "message": "Link verified healthy and restored to ACTIVE.",
        "resource": StudyResourceOut.model_validate(resource).model_dump(mode="json"),
    }


@app.delete("/api/academics/resources/{resource_id}")
def delete_study_resource(
    resource_id: int,
    soft_delete: Optional[bool] = None,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Faculty or Admin removes a resource.
    EXTERNAL_SYNC resources (or soft_delete=True) are soft-deleted as DELETED_BY_FACULTY so future
    automated syncs permanently skip them instead of re-inserting them."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)

    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    resource = db.query(StudyResource).filter(StudyResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")

    use_soft_delete = (soft_delete is True) or (
        soft_delete is None and resource.source == "EXTERNAL_SYNC"
    )
    if use_soft_delete:
        resource.status = "DELETED_BY_FACULTY"
        resource.is_verified = False
        if not resource.source_hash and resource.file_url:
            resource.source_hash = compute_source_hash(resource.file_url)
        db.commit()
        return {"success": True, "soft_deleted": True, "status": "DELETED_BY_FACULTY", "message": "Resource removed and blocklisted from future syncs."}

    db.query(StudyResourceUpvote).filter(StudyResourceUpvote.resource_id == resource_id).delete()
    db.delete(resource)
    db.commit()
    return {"success": True, "soft_deleted": False, "message": "Resource removed successfully."}


@app.post("/api/academics/resources/health-check")
def run_resource_health_check(
    limit: int = Query(default=40, ge=1, le=200),
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Faculty/Admin trigger to validate existing resource URLs (including Google Drive body checks)."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)
    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    result = check_existing_resources_health(db, limit=limit)
    return {"ok": True, **result}


@app.post("/api/academics/resources/sync")
def trigger_resource_sync(
    req: StudyResourceSyncRequest,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    x_faculty_token: Optional[str] = Header(default="", alias="X-Faculty-Token"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db)
):
    """Faculty/Admin endpoint to ingest synced resource items directly, by subject code from VTU Adda,
    or by crawling a source index page."""
    is_admin = is_admin_token(x_admin_key)
    faculty_user = get_optional_faculty(authorization, x_faculty_token, db)
    if not is_admin and not faculty_user:
        raise HTTPException(status_code=403, detail="Forbidden: Faculty or Admin authorization required.")

    clean_subject_code = sanitize_text(req.subject_code or "", max_length=32).strip().upper()
    items_to_sync = [item.model_dump() for item in (req.items or [])]

    if not items_to_sync and clean_subject_code:
        try:
            items_to_sync = crawl_vtu_adda_subject(clean_subject_code)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to fetch resources for {clean_subject_code}: {exc}")
    elif not items_to_sync and req.source_page_url:
        try:
            items_to_sync = crawl_resource_page(
                req.source_page_url,
                default_scheme=req.scheme or "2022",
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to crawl source page: {exc}")

    if not items_to_sync:
        return {
            "ok": True,
            "subject_code": clean_subject_code or None,
            "found": 0,
            "processed": 0,
            "inserted": 0,
            "replaced_broken": 0,
            "skipped_deleted": 0,
            "skipped_existing": 0,
            "skipped_broken": 0,
        }

    stats = sync_resource_items(
        db,
        items_to_sync,
        auto_approve=req.auto_approve,
        check_links=req.check_links,
    )
    return {"ok": True, "subject_code": clean_subject_code or None, "found": len(items_to_sync), **stats}


@app.post("/api/academics/resources/{resource_id}/upvote")
def upvote_study_resource(
    resource_id: int,
    request: Request = None,
    x_voter_id: Optional[str] = Header(default=None, alias="X-Voter-Id"),
    db: Session = Depends(get_db)
):
    """Toggles a user's upvote on a study resource (1 upvote per user; clicking again removes it)."""
    resource = db.query(StudyResource).filter(StudyResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")

    if isinstance(x_voter_id, str) and x_voter_id.strip():
        voter_key = sanitize_text(x_voter_id).strip()[:128]
    elif request is not None and getattr(request, "client", None) and request.client.host:
        voter_key = f"ip:{request.client.host}"
    else:
        voter_key = "anonymous"

    existing_vote = db.query(StudyResourceUpvote).filter(
        StudyResourceUpvote.resource_id == resource_id,
        StudyResourceUpvote.voter_key == voter_key
    ).first()

    if existing_vote:
        db.delete(existing_vote)
        resource.upvotes = max(0, (resource.upvotes or 0) - 1)
        upvoted = False
    else:
        db.add(StudyResourceUpvote(resource_id=resource_id, voter_key=voter_key))
        resource.upvotes = (resource.upvotes or 0) + 1
        upvoted = True

    db.commit()
    db.refresh(resource)
    return {"success": True, "upvotes": resource.upvotes, "upvoted": upvoted}


@app.get("/api/academics/circulars", response_model=List[VtuCircularOut])
def get_vtu_circulars(
    category: Optional[str] = None,
    limit: int = Query(default=50, le=100),
    db: Session = Depends(get_db)
):
    """Fetches official VTU circulars and deadline alerts with 2-bullet point plain English summaries."""
    query = db.query(VtuCircular)
    if category and category.lower() != "all":
        query = query.filter(func.lower(VtuCircular.category) == category.strip().lower())

    limit_val = limit if isinstance(limit, int) else (getattr(limit, "default", 50) or 50)
    circulars = query.order_by(VtuCircular.id.desc()).limit(limit_val).all()
    return circulars


@app.post("/api/academics/circulars", response_model=VtuCircularOut)
def create_vtu_circular(
    circ_in: VtuCircularCreate,
    x_admin_key: Optional[str] = Header(default="", alias="X-Admin-Key"),
    db: Session = Depends(get_db)
):
    """Admin endpoint to publish or broadcast new VTU circulars."""
    if not is_admin_token(x_admin_key):
        raise HTTPException(status_code=403, detail="Admin authorization required to publish circulars.")

    clean_title = sanitize_text(circ_in.title).strip()
    clean_b1 = sanitize_text(circ_in.summary_bullet_1).strip()
    clean_b2 = sanitize_text(circ_in.summary_bullet_2).strip()

    if not clean_title or not clean_b1 or not clean_b2:
        raise HTTPException(status_code=400, detail="Title and both 2 summary bullets are required.")

    circular = VtuCircular(
        title=clean_title,
        vtu_url=sanitize_url(circ_in.vtu_url) if circ_in.vtu_url else "https://vtu.ac.in",
        pdf_url=sanitize_url(circ_in.pdf_url) if circ_in.pdf_url else None,
        published_date=circ_in.published_date or datetime.utcnow().strftime("%b %d, %Y"),
        summary_bullet_1=clean_b1,
        summary_bullet_2=clean_b2,
        category=circ_in.category or "Circular"
    )
    db.add(circular)
    db.commit()
    db.refresh(circular)
    from .services.web_push import send_web_push_broadcast
    send_web_push_broadcast(
        db,
        title=f"VTU {circular.category} Alert",
        body=circular.title,
        url=circular.pdf_url or circular.vtu_url or "/",
    )
    return circular


@app.post("/api/academics/circulars/sync", dependencies=[Depends(require_admin)])
def trigger_circular_sync(
    limit: int = Query(default=8, ge=1, le=20),
    db: Session = Depends(get_db),
):
    """Fetches latest official VTU circulars and attached PDFs into `vtu_circulars`."""
    from .services.circular_sync import sync_vtu_circulars
    return {"ok": True, **sync_vtu_circulars(db, limit_per_feed=limit)}


@app.api_route("/api/cron/pulse", methods=["GET", "POST"])
def cron_pulse(
    x_admin_key: str = Header(default="", alias="X-Admin-Key"),
    db: Session = Depends(get_db),
):
    """Secured endpoint for free cron-job.org triggers: DB keep-alive + VTU circular sync."""
    cron_secret = os.environ.get("CRON_SECRET", "").strip()
    valid_cron = bool(cron_secret and x_admin_key and secrets.compare_digest(x_admin_key, cron_secret))
    if not (valid_cron or is_admin_token(x_admin_key)):
        raise HTTPException(status_code=403, detail="Forbidden: Valid X-Admin-Key or CRON_SECRET required.")

    db.execute(text("SELECT 1"))
    from .services.circular_sync import sync_vtu_circulars
    sync_res = sync_vtu_circulars(db, limit_per_feed=6)
    return {"ok": True, "db": "alive", **sync_res}


@app.get("/api/academics/push/public-key")
def get_push_public_key():
    """Returns the configured VAPID public key for browser pushManager.subscribe."""
    return {"public_key": (settings.VAPID_PUBLIC_KEY or "").strip()}


@app.post("/api/academics/push/subscribe")
@limiter.limit("10/minute")
def register_push_subscription(
    sub_in: PushSubscriptionCreate,
    request: Request,
    db: Session = Depends(get_db)
):
    """Registers browser Web Push subscription for urgent VTU timetable and deadline alerts."""
    clean_endpoint = sub_in.endpoint.strip()
    if not clean_endpoint or not clean_endpoint.startswith("https://"):
        raise HTTPException(status_code=400, detail="A valid https:// push endpoint is required.")

    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == clean_endpoint).first()
    if existing:
        existing.p256dh = sub_in.p256dh.strip()
        existing.auth = sub_in.auth.strip()
        if sub_in.usn:
            existing.usn = sub_in.usn.strip().upper()
    else:
        new_sub = PushSubscription(
            endpoint=clean_endpoint,
            p256dh=sub_in.p256dh.strip(),
            auth=sub_in.auth.strip(),
            usn=sub_in.usn.strip().upper() if sub_in.usn else None
        )
        db.add(new_sub)

    db.commit()
    return {"success": True, "message": "Web Push subscription registered successfully."}




# ------------------------------------------------------------------------------
# BENGALURU EVENTS & SQUAD FINDER ENDPOINTS
# ------------------------------------------------------------------------------

@app.get("/api/events/rsvps")
def get_event_rsvps(db: Session = Depends(get_db)):
    """Returns grouped RSVP counts, batchmates going, and squad-seekers per event_id."""
    rows = db.query(EventRsvp).order_by(desc(EventRsvp.created_at)).all()
    if not rows:
        return {"events": {}}
    usns = {r.usn for r in rows}
    students = {
        s.usn: s for s in db.query(Student).filter(Student.usn.in_(usns)).all()
    }
    grouped: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        bucket = grouped.setdefault(
            r.event_id,
            {"going_count": 0, "squad_count": 0, "going": [], "looking_for_squad": []},
        )
        stu = students.get(r.usn)
        person = {
            "usn": r.usn,
            "name": stu.name if stu and stu.name else r.usn,
            "branch": stu.branch if stu else "",
            "avatar_pixel_art": (stu.avatar_pixel_art or "") if stu else "",
            "status": r.status,
            "role_tag": r.role_tag or "",
        }
        if r.status == "LOOKING_FOR_SQUAD":
            bucket["squad_count"] += 1
            bucket["looking_for_squad"].append(person)
        else:
            bucket["going_count"] += 1
            bucket["going"].append(person)
    return {"events": grouped}


@app.post("/api/events/rsvp")
@limiter.limit("30/minute")
def toggle_event_rsvp(
    req: EventRsvpRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to RSVP.")

    event_id = sanitize_text(req.event_id, max_length=160).strip()
    status = (req.status or "GOING").strip().upper()
    role_tag = sanitize_text(req.role_tag or "", max_length=40).strip() or None

    existing = (
        db.query(EventRsvp)
        .filter(EventRsvp.event_id == event_id, EventRsvp.usn == usn)
        .first()
    )
    if status == "NONE" or (existing and existing.status == status and not role_tag):
        if existing:
            db.delete(existing)
            db.commit()
        return {"ok": True, "event_id": event_id, "status": None}

    if status not in ("GOING", "LOOKING_FOR_SQUAD"):
        status = "GOING"

    if existing:
        existing.status = status
        existing.role_tag = role_tag
    else:
        db.add(EventRsvp(event_id=event_id, usn=usn, status=status, role_tag=role_tag))
    db.commit()
    return {"ok": True, "event_id": event_id, "status": status, "role_tag": role_tag}


@app.post("/api/events/invite")
@limiter.limit("20/minute")
def create_event_squad_invite(
    req: EventSquadInviteRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    from_usn = verify_session_token(x_student_token, db)
    if not from_usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to invite batchmates.")

    to_usn = req.to_usn.strip().upper()
    if to_usn == from_usn:
        raise HTTPException(status_code=400, detail="You cannot invite yourself.")
    target = db.query(Student).filter(Student.usn == to_usn).first()
    if not target:
        raise HTTPException(status_code=404, detail="Target USN not found.")

    inv = EventSquadInvite(
        event_id=sanitize_text(req.event_id, max_length=160).strip(),
        event_title=sanitize_text(req.event_title, max_length=240).strip(),
        from_usn=from_usn,
        to_usn=to_usn,
        status="PENDING",
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)

    sender = db.query(Student).filter(Student.usn == from_usn).first()
    sender_name = sender.name if sender and sender.name else from_usn

    def _push_squad_invite(target_id: str, s_name: str, ev_title: str):
        from .database import SessionLocal
        from .services.web_push import send_web_push_to_usn
        bg_db = SessionLocal()
        try:
            send_web_push_to_usn(
                bg_db,
                target_id,
                title="Event Squad Invite",
                body=f"{s_name} invited you to team up for {ev_title}.",
                url="/",
            )
        finally:
            bg_db.close()

    background_tasks.add_task(_push_squad_invite, to_usn, sender_name, inv.event_title)
    return {"ok": True, "id": inv.id, "status": inv.status}


@app.get("/api/events/invites")
def get_event_squad_invites(
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Authentication required.")

    rows = (
        db.query(EventSquadInvite)
        .filter((EventSquadInvite.to_usn == usn) | (EventSquadInvite.from_usn == usn))
        .order_by(desc(EventSquadInvite.created_at))
        .limit(50)
        .all()
    )
    return {
        "invites": [
            {
                "id": r.id,
                "event_id": r.event_id,
                "event_title": r.event_title,
                "from_usn": r.from_usn,
                "to_usn": r.to_usn,
                "status": r.status,
                "created_at": to_utc_iso(r.created_at),
            }
            for r in rows
        ]
    }


# ------------------------------------------------------------------------------
# LABS FEATURE VOTING (1 VOTE PER STUDENT, ANONYMOUS TO USERS, FULL ADMIN VIEW)
# ------------------------------------------------------------------------------

LABS_ALLOWED_FEATURES = {
    "semester-wrapped",
    "ai-roast",
    "senior-mentor",
    "confession-wall",
    "find-my-twin",
}


def _get_labs_winner_state(db: Session):
    row = db.query(AppSetting).filter(AppSetting.key == "labs_winner_revealed").first()
    revealed = bool(row and row.value == "true")
    votes = db.query(LabsVote).all()
    counts: Dict[str, int] = {fid: 0 for fid in LABS_ALLOWED_FEATURES}
    for v in votes:
        counts[v.feature_id] = counts.get(v.feature_id, 0) + 1
    winner_id = None
    if votes:
        winner_id = max(counts.items(), key=lambda kv: kv[1])[0]
    return revealed, counts, winner_id, len(votes), votes


@app.get("/api/labs/status")
def get_labs_status(
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """Public anonymous status. Never exposes voter names/USNs."""
    revealed, counts, winner_id, total_votes, _ = _get_labs_winner_state(db)
    usn = verify_session_token(x_student_token, db)
    my_vote = None
    if usn:
        mine = db.query(LabsVote).filter(LabsVote.usn == usn).first()
        my_vote = mine.feature_id if mine else None
    return {
        "my_vote": my_vote,
        "winner_revealed": revealed,
        "winner_feature_id": winner_id if revealed else None,
        "counts": counts if revealed else None,
        "total_votes": total_votes,
    }


@app.post("/api/labs/vote")
@limiter.limit("10/minute")
def cast_labs_vote(
    req: LabsVoteRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to vote.")
    fid = req.feature_id.strip()
    if fid not in LABS_ALLOWED_FEATURES:
        raise HTTPException(status_code=400, detail="Unknown feature option.")
    existing = db.query(LabsVote).filter(LabsVote.usn == usn).first()
    if existing:
        raise HTTPException(status_code=409, detail="You have already voted. Only 1 vote per student is allowed.")
    db.add(LabsVote(feature_id=fid, usn=usn))
    db.commit()
    return {"ok": True, "my_vote": fid}


@app.get("/api/admin/labs/results", dependencies=[Depends(require_admin)])
def get_admin_labs_results(db: Session = Depends(get_db)):
    revealed, counts, winner_id, total_votes, votes = _get_labs_winner_state(db)
    usns = {v.usn for v in votes}
    students = {s.usn: s for s in db.query(Student).filter(Student.usn.in_(usns)).all()} if usns else {}
    return {
        "winner_revealed": revealed,
        "winner_feature_id": winner_id,
        "total_votes": total_votes,
        "counts": counts,
        "voters": [
            {
                "usn": v.usn,
                "name": students[v.usn].name if v.usn in students and students[v.usn].name else v.usn,
                "branch": students[v.usn].branch if v.usn in students else "",
                "feature_id": v.feature_id,
                "created_at": to_utc_iso(v.created_at),
            }
            for v in sorted(votes, key=lambda x: x.created_at or datetime.min, reverse=True)
        ],
    }


@app.post("/api/admin/labs/reveal", dependencies=[Depends(require_admin)])
def set_admin_labs_reveal(req: LabsRevealRequest, db: Session = Depends(get_db)):
    row = db.query(AppSetting).filter(AppSetting.key == "labs_winner_revealed").first()
    val = "true" if req.revealed else "false"
    if row:
        row.value = val
    else:
        db.add(AppSetting(key="labs_winner_revealed", value=val))
    db.commit()
    return {"ok": True, "winner_revealed": req.revealed}


# ------------------------------------------------------------------------------
# UNIFIED INBOX (EVENT / CARD GAME / BUNK INVITES) + LIVE CAMPUS CHAT
# ------------------------------------------------------------------------------

def _is_chat_enabled(db: Session) -> bool:
    row = db.query(AppSetting).filter(AppSetting.key == "campus_chat_enabled").first()
    if not row:
        return True
    return row.value != "false"


@app.get("/api/inbox")
def get_student_inbox(
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """Unified inbox for received/sent event, card-game, and bunk invites with read receipts."""
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to view your inbox.")

    event_rows = (
        db.query(EventSquadInvite)
        .filter((EventSquadInvite.to_usn == usn) | (EventSquadInvite.from_usn == usn))
        .order_by(desc(EventSquadInvite.created_at))
        .limit(40)
        .all()
    )
    peer_usns = {r.from_usn for r in event_rows} | {r.to_usn for r in event_rows}
    peers = {s.usn: s for s in db.query(Student).filter(Student.usn.in_(peer_usns)).all()} if peer_usns else {}

    items = []
    unread_count = 0
    for r in event_rows:
        is_sent = r.from_usn == usn
        peer = peers.get(r.to_usn if is_sent else r.from_usn)
        is_card = r.event_id == "cardverse-public"
        if not is_sent and r.read_at is None:
            unread_count += 1
        items.append(
            {
                "id": f"ev-{r.id}",
                "kind": "card_game" if is_card else "event",
                "direction": "sent" if is_sent else "received",
                "title": r.event_title,
                "from_usn": r.to_usn if is_sent else r.from_usn,
                "from_name": peer.name if peer and peer.name else (r.to_usn if is_sent else r.from_usn),
                "from_branch": peer.branch if peer else "",
                "link_url": "https://cardverse-v2.onrender.com" if is_card else None,
                "read_at": to_utc_iso(r.read_at),
                "created_at": to_utc_iso(r.created_at),
            }
        )

    # Also include friend bunk-check responses linked to this student's share codes
    owned_codes = [
        c for (c,) in db.query(AttendanceShareInvite.share_code).filter(AttendanceShareInvite.owner_usn == usn).all()
    ]
    if owned_codes:
        bunk_rows = (
            db.query(AttendanceCalcLog)
            .filter(AttendanceCalcLog.ref_code.in_(owned_codes))
            .order_by(desc(AttendanceCalcLog.created_at))
            .limit(20)
            .all()
        )
        for b in bunk_rows:
            verb = "can skip" if b.action == "skip" else "needs"
            items.append(
                {
                    "id": f"bk-{b.id}",
                    "kind": "bunk",
                    "direction": "received",
                    "title": f"{b.student_name or 'A friend'} {verb} {b.classes_count} class(es) ({b.current_attendance:.0f}% → {b.target_attendance:.0f}%)",
                    "from_usn": "",
                    "from_name": b.student_name or "Friend",
                    "from_branch": b.branch or "",
                    "link_url": None,
                    "read_at": None,
                    "created_at": to_utc_iso(b.created_at),
                }
            )

    items.sort(key=lambda x: x["created_at"] or "", reverse=True)
    return {"items": items[:50], "unread_count": unread_count}


@app.post("/api/inbox/mark-read")
def mark_inbox_read(
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    """Marks all received invites as read so the sender sees a Seen read receipt."""
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Authentication required.")
    now = datetime.utcnow()
    updated = (
        db.query(EventSquadInvite)
        .filter(EventSquadInvite.to_usn == usn, EventSquadInvite.read_at.is_(None))
        .update({"read_at": now}, synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "marked": updated}


@app.get("/api/chat/messages")
def get_chat_messages(
    room: str = Query(default="ALL", max_length=20),
    limit: int = Query(default=60, ge=1, le=120),
    db: Session = Depends(get_db),
):
    """Returns recent messages for a chat room. NEVER exposes author_usn."""
    clean_room = (room or "ALL").strip().upper()
    enabled = _is_chat_enabled(db)
    rows = (
        db.query(CampusChatMessage)
        .filter(CampusChatMessage.room == clean_room)
        .order_by(desc(CampusChatMessage.created_at))
        .limit(limit)
        .all()
    )
    rows.reverse()
    return {
        "enabled": enabled,
        "room": clean_room,
        "messages": [
            {
                "id": m.id,
                "room": m.room,
                "display_mode": m.display_mode,
                "sender_label": m.sender_label,
                "message": m.message,
                "link_url": m.link_url,
                "created_at": to_utc_iso(m.created_at),
            }
            for m in rows
        ],
    }


@app.post("/api/chat/messages")
@limiter.limit("20/minute")
def post_chat_message(
    req: CampusChatCreateRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    if not _is_chat_enabled(db):
        raise HTTPException(status_code=403, detail="Campus chat is currently turned off by the admin.")

    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to send messages.")

    student = db.query(Student).filter(Student.usn == usn).first()
    branch = (student.branch if student and student.branch else "OTHER").strip().upper()
    name = (student.name if student and student.name else usn).strip()

    room = (req.room or "ALL").strip().upper()
    if room != "ALL":
        room = branch  # Branch chat strictly scopes to sender's own branch

    mode = (req.display_mode or "NAME").strip().upper()
    if mode not in ("NAME", "BRANCH", "ANON"):
        mode = "NAME"

    if mode == "ANON":
        sender_label = "Anonymous"
        stored_usn = None  # NEVER stored — even admin cannot identify anonymous senders
    elif mode == "BRANCH":
        sender_label = f"{branch} Student"
        stored_usn = usn
    else:
        sender_label = f"{name} ({branch})"
        stored_usn = usn

    msg_text = sanitize_text(req.message, max_length=400).strip()
    if not msg_text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    safe_link = sanitize_url(req.link_url) if req.link_url else None
    row = CampusChatMessage(
        room=room,
        display_mode=mode,
        sender_label=sender_label,
        author_usn=stored_usn,
        message=msg_text,
        link_url=safe_link,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "ok": True,
        "message": {
            "id": row.id,
            "room": row.room,
            "display_mode": row.display_mode,
            "sender_label": row.sender_label,
            "message": row.message,
            "link_url": row.link_url,
            "created_at": to_utc_iso(row.created_at),
        },
    }


@app.get("/api/admin/chat/settings", dependencies=[Depends(require_admin)])
def get_admin_chat_settings(db: Session = Depends(get_db)):
    count = db.query(CampusChatMessage).count()
    return {"enabled": _is_chat_enabled(db), "total_messages": count}


@app.patch("/api/admin/chat/settings", dependencies=[Depends(require_admin)])
def update_admin_chat_settings(req: AdminChatSettingsRequest, db: Session = Depends(get_db)):
    row = db.query(AppSetting).filter(AppSetting.key == "campus_chat_enabled").first()
    val = "true" if req.enabled else "false"
    if row:
        row.value = val
    else:
        db.add(AppSetting(key="campus_chat_enabled", value=val))
    db.commit()
    return {"ok": True, "enabled": req.enabled}


@app.delete("/api/admin/chat/messages", dependencies=[Depends(require_admin)])
def clear_admin_chat_messages(
    room: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(CampusChatMessage)
    if room and room.strip().upper() != "ALL_ROOMS":
        q = q.filter(CampusChatMessage.room == room.strip().upper())
    deleted = q.delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "deleted": deleted}


@app.delete("/api/admin/chat/messages/{msg_id}", dependencies=[Depends(require_admin)])
def delete_admin_chat_message(msg_id: int, db: Session = Depends(get_db)):
    row = db.query(CampusChatMessage).filter(CampusChatMessage.id == msg_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Message not found.")
    db.delete(row)
    db.commit()
    return {"ok": True, "deleted_id": msg_id}


# =====================================================================
# DAILY CODING PROBLEM (BATCH POTD) + LIVE "WHO'S GRINDING" TICKER
# =====================================================================

_IST_OFFSET = timedelta(hours=5, minutes=30)


def _ist_today_str() -> str:
    return (datetime.utcnow() + _IST_OFFSET).strftime("%Y-%m-%d")


def _log_grind_event(db: Session, usn: str, student_name: str, event_type: str, message: str) -> None:
    prune_cutoff = datetime.utcnow() - timedelta(days=7)
    db.query(GrindEvent).filter(GrindEvent.created_at < prune_cutoff).delete(synchronize_session=False)
    db.add(
        GrindEvent(
            usn=usn.strip().upper(),
            student_name=(student_name or usn).strip(),
            event_type=event_type,
            message=message[:180],
            created_at=datetime.utcnow(),
        )
    )


@app.post("/api/potd/verify")
@limiter.limit("12/minute")
def verify_potd_solve(
    req: PotdVerifyRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to verify today's PotD.")

    student = db.query(Student).filter(Student.usn == usn.strip().upper()).first()
    if not student or student.is_hidden:
        raise HTTPException(status_code=404, detail="Student not found.")

    # Always trust server IST date — never client-supplied date_ist (prevents streak spoofing)
    target_date = _ist_today_str()

    last_date = (student.potd_last_solved_date or "").strip()
    current_streak = int(student.potd_streak or 0)

    if last_date == target_date:
        return {"ok": True, "potd_streak": current_streak, "potd_solved_today": True, "already_verified": True}

    yesterday_str = (datetime.strptime(target_date, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
    new_streak = current_streak + 1 if last_date == yesterday_str else 1

    student.potd_streak = new_streak
    student.potd_last_solved_date = target_date

    first_name = (student.name or student.usn).split()[0]
    _log_grind_event(
        db,
        student.usn,
        student.name or student.usn,
        "POTD_SOLVED",
        f"{first_name} solved today's PotD 🔥 {new_streak}d",
    )
    db.commit()
    return {"ok": True, "potd_streak": new_streak, "potd_solved_today": True, "already_verified": False}


@app.get("/api/radar/ticker")
@limiter.limit("60/minute")
def get_grind_ticker(request: Request, db: Session = Depends(get_db)):
    cutoff = datetime.utcnow() - timedelta(hours=48)
    rows = (
        db.query(GrindEvent)
        .filter(GrindEvent.created_at >= cutoff)
        .order_by(GrindEvent.created_at.desc())
        .limit(15)
        .all()
    )
    return {
        "ok": True,
        "events": [
            {
                "id": r.id,
                "usn": r.usn,
                "student_name": r.student_name,
                "event_type": r.event_type,
                "message": r.message,
                "created_at": to_utc_iso(r.created_at),
            }
            for r in rows
        ],
    }


# =====================================================================
# "STUDY WITH ME" LIVE POMODORO FOCUS ROOM
# =====================================================================


@app.post("/api/focus/heartbeat")
@limiter.limit("30/minute")
def focus_heartbeat(
    req: FocusHeartbeatRequest,
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        raise HTTPException(status_code=401, detail="Sign in with your USN to join Focus Mode.")

    clean_usn = usn.strip().upper()
    student = db.query(Student).filter(Student.usn == clean_usn).first()
    if not student or student.is_hidden:
        raise HTTPException(status_code=404, detail="Student not found.")

    now = datetime.utcnow()
    tag = (req.subject_tag or "General").strip()[:40]
    row = db.query(FocusSession).filter(FocusSession.usn == clean_usn).first()
    if row:
        row.last_ping_at = now
        row.subject_tag = tag
        row.student_name = student.name or clean_usn
    else:
        db.add(
            FocusSession(
                usn=clean_usn,
                student_name=student.name or clean_usn,
                subject_tag=tag,
                started_at=now,
                last_ping_at=now,
            )
        )
    db.commit()
    return {"ok": True, "last_ping_at": to_utc_iso(now)}


@app.post("/api/focus/leave")
@limiter.limit("30/minute")
def focus_leave(
    request: Request,
    x_student_token: Optional[str] = Header(default=None, alias="X-Student-Token"),
    db: Session = Depends(get_db),
):
    usn = verify_session_token(x_student_token, db)
    if not usn:
        return {"ok": True, "removed": False}

    clean_usn = usn.strip().upper()
    deleted = db.query(FocusSession).filter(FocusSession.usn == clean_usn).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "removed": bool(deleted)}


def _get_focus_ambient_override(db: Session) -> Optional[int]:
    row = db.query(AppSetting).filter(AppSetting.key == "focus_ambient_override").first()
    if not row or row.value is None or str(row.value).strip().lower() in ("", "auto", "none"):
        return None
    try:
        return max(0, min(50, int(str(row.value).strip())))
    except (ValueError, TypeError):
        return None


@app.get("/api/focus/active")
@limiter.limit("60/minute")
def get_active_focus_sessions(request: Request, db: Session = Depends(get_db)):
    cutoff = datetime.utcnow() - timedelta(minutes=4)
    rows = (
        db.query(FocusSession)
        .filter(FocusSession.last_ping_at >= cutoff)
        .order_by(FocusSession.last_ping_at.desc())
        .limit(40)
        .all()
    )
    return {
        "ok": True,
        "real_count": len(rows),
        "ambient_override": _get_focus_ambient_override(db),
        "users": [
            {
                "usn": r.usn,
                "student_name": r.student_name,
                "subject_tag": r.subject_tag or "General",
                "started_at": to_utc_iso(r.started_at),
                "last_ping_at": to_utc_iso(r.last_ping_at),
            }
            for r in rows
        ],
    }


@app.get("/api/admin/focus/settings", dependencies=[Depends(require_admin)])
def get_admin_focus_settings(db: Session = Depends(get_db)):
    cutoff = datetime.utcnow() - timedelta(minutes=4)
    rows = (
        db.query(FocusSession)
        .filter(FocusSession.last_ping_at >= cutoff)
        .order_by(FocusSession.last_ping_at.desc())
        .limit(40)
        .all()
    )
    return {
        "ambient_override": _get_focus_ambient_override(db),
        "real_count": len(rows),
        "users": [
            {
                "usn": r.usn,
                "student_name": r.student_name,
                "subject_tag": r.subject_tag or "General",
                "started_at": to_utc_iso(r.started_at),
                "last_ping_at": to_utc_iso(r.last_ping_at),
            }
            for r in rows
        ],
    }


@app.patch("/api/admin/focus/settings", dependencies=[Depends(require_admin)])
def update_admin_focus_settings(req: AdminFocusSettingsRequest, db: Session = Depends(get_db)):
    row = db.query(AppSetting).filter(AppSetting.key == "focus_ambient_override").first()
    val = "auto" if req.ambient_override is None else str(max(0, min(50, int(req.ambient_override))))
    if row:
        row.value = val
    else:
        db.add(AppSetting(key="focus_ambient_override", value=val))
    db.commit()
    return {"ok": True, "ambient_override": req.ambient_override}
