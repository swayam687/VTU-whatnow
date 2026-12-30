from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, ForeignKey, DateTime, Boolean, Index, Text, UniqueConstraint
from sqlalchemy.orm import relationship, synonym
from .database import Base
from .services.subject_catalog import get_catalog_subject_name
from .services.vtu_credits import get_course_credit_info, get_vtu_grade

class Student(Base):
    __tablename__ = "students"

    usn = Column(String, primary_key=True, index=True)
    name = Column(String, index=True, default="")
    branch = Column(String, index=True, default="")
    batch = Column(Integer, index=True, nullable=True)
    total_marks = Column(Integer, default=0)
    max_marks = Column(Integer, default=0)
    percentage = Column(Float, default=0.0, index=True)
    cgpa = Column(Float, default=0.0, index=True)
    total_backlogs = Column(Integer, default=0, index=True)
    github_url = Column(String, nullable=True, default="")
    linkedin_url = Column(String, nullable=True, default="")
    builder_url = Column(String, nullable=True, default="")
    # Phase 1: Batchmate Radar & Onboarding
    onboarding_completed = Column(Boolean, default=False, nullable=False)
    github_handle = Column(String, nullable=True)
    sunstone_builder_id = Column(String, nullable=True)
    leetcode_handle = Column(String, nullable=True)
    codeforces_handle = Column(String, nullable=True)
    instagram_handle = Column(String, nullable=True)
    snapchat_handle = Column(String, nullable=True)
    bio_tagline = Column(String, nullable=True)
    github_commits_30d = Column(Integer, default=0, nullable=False)
    leetcode_solved = Column(Integer, default=0, nullable=False)
    codeforces_rating = Column(Integer, default=0, nullable=False)
    radar_synced_at = Column(DateTime, nullable=True)
    # Daily Coding Problem (Batch PotD) streaks
    potd_streak = Column(Integer, default=0, nullable=False)
    potd_last_solved_date = Column(String, nullable=True)  # YYYY-MM-DD in IST
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    # Student Ownership & Authentication
    password_hash = Column(String, nullable=True)  # Nullable = Unclaimed
    is_claimed = Column(Boolean, default=False)
    login_count = Column(Integer, default=0)
    last_login_at = Column(DateTime, nullable=True)
    avatar_pixel_art = Column(String, nullable=True, default="")  # 10x10 custom pixel art matrix
    comparison_credits = Column(Integer, default=2, nullable=False)

    # Profile Insights & Verification Activity
    custom_views_offset = Column(Integer, default=0)
    custom_comparisons_offset = Column(Integer, default=0)
    insights_verified = Column(Boolean, default=False)
    insights_verified_at = Column(DateTime, nullable=True)
    insights_last_ip = Column(String, nullable=True, default="")

    # Student Privacy Controls
    show_my_name = Column(Boolean, default=True)
    show_my_marks = Column(Boolean, default=True)
    show_my_backlogs = Column(Boolean, default=True)  # default on
    allow_comparison = Column(Boolean, default=True)
    is_hidden = Column(Boolean, default=False, index=True)  # Soft hide for data deletion requests / admin control
    hidden = synonym("is_hidden")

    marks = relationship("Mark", back_populates="student", cascade="all, delete-orphan", lazy="selectin", order_by="[Mark.semester, Mark.subject_code]")


class Subject(Base):
    __tablename__ = "subjects"

    code = Column(String, primary_key=True, index=True)
    name = Column(String, default="")

    marks = relationship("Mark", back_populates="subject")


class Mark(Base):
    __tablename__ = "marks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, ForeignKey("students.usn"), index=True)
    subject_code = Column(String, ForeignKey("subjects.code"), index=True)
    semester = Column(String, default="1")
    internal_marks = Column(Integer, default=0)
    external_marks = Column(Integer, default=0)
    total = Column(Integer, default=0)
    max_marks = Column(Integer, default=100)
    status = Column(String, default="P")  # P (Pass), F (Fail), A (Absent), W (Withdrawn)

    student = relationship("Student", back_populates="marks")
    subject = relationship("Subject", back_populates="marks", lazy="joined")

    @property
    def subject_name(self) -> str:
        if self.subject and self.subject.name and self.subject.name.strip().upper() != (self.subject_code or "").strip().upper():
            return self.subject.name
        return get_catalog_subject_name(self.subject_code or "", self.subject.name if self.subject else None)

    @property
    def credits(self) -> int:
        return get_course_credit_info(self.subject_code or "")[0]

    @property
    def is_ncmc(self) -> bool:
        return get_course_credit_info(self.subject_code or "")[1]

    @property
    def grade(self) -> str:
        return get_vtu_grade(self.total or 0, self.status or "P", is_ncmc=self.is_ncmc)[0]

    @property
    def grade_point(self) -> int:
        return get_vtu_grade(self.total or 0, self.status or "P", is_ncmc=self.is_ncmc)[1]


class SemesterLink(Base):
    __tablename__ = "semester_links"

    id = Column(Integer, primary_key=True, autoincrement=True)
    title = Column(String, nullable=False, default="")
    url = Column(String, nullable=False, default="")
    semester = Column(String, default="1")
    is_default = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class LoginLog(Base):
    __tablename__ = "login_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, index=True, nullable=False)
    name = Column(String, default="")
    branch = Column(String, default="")
    login_at = Column(DateTime, default=datetime.utcnow)
    ip_address = Column(String, nullable=True, default="")


class USNDispute(Base):
    __tablename__ = "usn_disputes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, index=True, nullable=False)
    name = Column(String, default="")
    branch = Column(String, default="")
    selfie_base64 = Column(String, nullable=False)  # Base64 string of student selfie
    new_password_hash = Column(String, nullable=False)
    status = Column(String, default="pending")  # pending, approved, rejected
    created_at = Column(DateTime, default=datetime.utcnow)
    reviewed_at = Column(DateTime, nullable=True)
    admin_notes = Column(String, nullable=True, default="")


class ComparisonLog(Base):
    __tablename__ = "comparison_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    viewer_usn = Column(String, index=True, nullable=True)  # Who initiated comparison
    viewer_name = Column(String, default="")
    student1_usn = Column(String, index=True, nullable=False)
    student1_name = Column(String, default="")
    student1_branch = Column(String, default="")
    student2_usn = Column(String, index=True, nullable=False)
    student2_name = Column(String, default="")
    student2_branch = Column(String, default="")
    compared_at = Column(DateTime, default=datetime.utcnow)
    ip_address = Column(String, nullable=True, default="")


class StudentViewLog(Base):
    __tablename__ = "student_view_logs"
    __table_args__ = (
        Index("ix_student_view_logs_usn_viewed_at", "usn", "viewed_at"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, index=True, nullable=False)
    viewer_ip = Column(String, nullable=True)
    viewer_usn = Column(String, nullable=True)
    viewed_at = Column(DateTime, default=datetime.utcnow, index=True)


class MissingUSNReport(Base):
    __tablename__ = "missing_usn_reports"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, index=True, nullable=False)
    name = Column(String, default="")
    branch = Column(String, default="")
    message = Column(String, default="")
    status = Column(String, default="pending")  # "pending", "resolved", "rejected"
    reported_at = Column(DateTime, default=datetime.utcnow)
    ip_address = Column(String, nullable=True, default="")


class RescrapeRequest(Base):
    __tablename__ = "rescrape_requests"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, index=True, nullable=False)
    name = Column(String, default="")
    branch = Column(String, default="")
    request_type = Column(String, nullable=False, default="REVALUATION")  # "REVALUATION", "MISSING_SEMESTER", "RE_EXAM", "CORRECTION"
    target_semester = Column(String, default="1")  # "1", "2", "all"
    subject_codes = Column(String, nullable=True, default="")  # e.g. "21MAT11, 21PHY12"
    custom_url = Column(String, nullable=True, default="")  # Student provided VTU results / reval link
    vtu_link = Column(String, nullable=True, default="")  # Specific reval/makeup results link
    message = Column(String, default="")
    status = Column(String, default="pending")  # "pending", "in_progress", "resolved", "rejected"
    created_at = Column(DateTime, default=datetime.utcnow)
    resolved_at = Column(DateTime, nullable=True)
    admin_notes = Column(String, nullable=True, default="")
    ip_address = Column(String, nullable=True, default="")


class ScrapeTarget(Base):
    """
    Admin-targeted USN range for distributed crowdsourced scraping.
    Students logging into the system will be assigned to solve captchas
    for USNs in this range sequentially.
    """
    __tablename__ = "scrape_targets"

    id = Column(Integer, primary_key=True, autoincrement=True)
    start_usn = Column(String, nullable=False)
    end_usn = Column(String, nullable=False)
    vtu_link = Column(String, nullable=False)
    semester = Column(String, default="1")
    status = Column(String, default="PENDING")  # 'PENDING', 'COMPLETED'
    current_usn_index = Column(String, nullable=True)
    force_update = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    completed_at = Column(DateTime, nullable=True)


class UserCaptchaLog(Base):
    """
    Tracks captchas solved by students during crowdsourced scraping (login gate or comparison gate).
    Prevents abuse and verifies target progression.
    """
    __tablename__ = "user_captcha_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_usn = Column(String, index=True, nullable=False)
    target_usn = Column(String, nullable=False)
    vtu_link = Column(String, nullable=True, default="")
    action = Column(String, default="comparison")  # 'comparison', 'login_gate'
    solved_at = Column(DateTime, default=datetime.utcnow)
    ip_address = Column(String, nullable=True, default="")


class Faculty(Base):
    __tablename__ = "faculty"

    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(String(64), unique=True, index=True, nullable=False)
    faculty_id = Column(String(64), nullable=True, default="")
    password_hash = Column(String, nullable=False)
    name = Column(String, default="")
    department = Column(String, default="")
    created_at = Column(DateTime, default=datetime.utcnow)

    def __init__(self, **kwargs):
        if "faculty_id" not in kwargs and "username" in kwargs:
            kwargs["faculty_id"] = kwargs["username"]
        super().__init__(**kwargs)


class FacultyLoginLog(Base):
    __tablename__ = "faculty_login_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    faculty_username = Column(String, index=True, nullable=False)
    timestamp = Column(DateTime, default=datetime.utcnow)
    ip_address = Column(String, nullable=True, default="")


class FacultyComparisonLog(Base):
    __tablename__ = "faculty_comparison_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    faculty_username = Column(String, index=True, nullable=False)
    usn_a = Column(String, index=True, nullable=False)
    name_a = Column(String, default="")
    usn_b = Column(String, index=True, nullable=False)
    name_b = Column(String, default="")
    timestamp = Column(DateTime, default=datetime.utcnow)


class StudyResource(Base):
    __tablename__ = "study_resources"

    id = Column(Integer, primary_key=True, autoincrement=True)
    subject_code = Column(String, index=True, nullable=False)
    module_number = Column(Integer, default=0)  # 0 = All modules, 1-5 = specific module
    title = Column(String, nullable=False)
    description = Column(Text, default="")
    resource_type = Column(String, default="notes")  # 'notes', 'pyq', 'question_bank', 'syllabus', 'lab'
    file_url = Column(String, nullable=False)
    contributed_by_usn = Column(String, nullable=True)
    contributor_name = Column(String, nullable=True)
    is_faculty = Column(Boolean, default=False)
    upvotes = Column(Integer, default=0)
    is_verified = Column(Boolean, default=False)
    # 4-stage ingestion, health-checking, soft-delete blocklist, and cumulative year/cycle segregation
    year = Column(Integer, default=1, index=True)  # 1, 2, 3, 4
    cycle_or_branch = Column(String, default="ALL", index=True)  # P-CYCLE, C-CYCLE, CSE, DS, ECE, ALL
    scheme = Column(String, default="2022", index=True)
    source = Column(String, default="STUDENT_UPLOAD", index=True)  # FACULTY_UPLOAD, STUDENT_UPLOAD, EXTERNAL_SYNC
    status = Column(String, default="PENDING_REVIEW", index=True)  # ACTIVE, PENDING_REVIEW, DELETED_BY_FACULTY, BROKEN
    source_hash = Column(String, unique=True, index=True, nullable=True)
    source_url = Column(String, nullable=True)
    last_checked_at = Column(DateTime, nullable=True)
    http_status = Column(Integer, nullable=True)
    last_error = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class StudyResourceUpvote(Base):
    __tablename__ = "study_resource_upvotes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    resource_id = Column(Integer, ForeignKey("study_resources.id", ondelete="CASCADE"), index=True, nullable=False)
    voter_key = Column(String, index=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("resource_id", "voter_key", name="uq_study_resource_voter"),
    )


class PresetAvatar(Base):
    __tablename__ = "preset_avatars"

    id = Column(Integer, primary_key=True, autoincrement=True)
    category = Column(String, index=True, nullable=False)
    label = Column(String, default="")
    image_data = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class VtuCircular(Base):
    __tablename__ = "vtu_circulars"

    id = Column(Integer, primary_key=True, autoincrement=True)
    title = Column(String, nullable=False)
    vtu_url = Column(String, nullable=True)
    pdf_url = Column(String, nullable=True)
    published_date = Column(String, nullable=True)
    summary_bullet_1 = Column(Text, nullable=False)
    summary_bullet_2 = Column(Text, nullable=False)
    category = Column(String, default="Circular")  # 'Exams', 'Timetable', 'Revaluation', 'Circular', 'Notification'
    created_at = Column(DateTime, default=datetime.utcnow)


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    endpoint = Column(String, unique=True, index=True, nullable=False)
    p256dh = Column(String, nullable=False)
    auth = Column(String, nullable=False)
    usn = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String, primary_key=True, index=True)
    value = Column(String, nullable=False, default="")
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class AttendanceCalcLog(Base):
    """Stores student attendance skip/target calculations for admin visibility."""
    __tablename__ = "attendance_calc_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    student_usn = Column(String, index=True, nullable=True)
    student_name = Column(String, default="")
    branch = Column(String, default="")
    input_mode = Column(String, default="percentage")  # "percentage" | "classes"
    attended_classes = Column(Integer, nullable=True)
    total_classes = Column(Integer, nullable=True)
    current_attendance = Column(Float, nullable=False)
    target_attendance = Column(Float, nullable=False)
    action = Column(String, default="skip")  # "skip" | "attend" | "maintain"
    classes_count = Column(Integer, nullable=False, default=0)
    ref_code = Column(String, index=True, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    ip_address = Column(String, nullable=True, default="")


class AttendanceShareInvite(Base):
    """Stores private friend-share invite tokens for attendance bunk tracking."""
    __tablename__ = "attendance_share_invites"

    id = Column(Integer, primary_key=True, autoincrement=True)
    share_code = Column(String(24), unique=True, index=True, nullable=False)
    owner_token = Column(String(64), unique=True, index=True, nullable=False)
    owner_usn = Column(String, index=True, nullable=True)
    owner_name = Column(String, default="")
    owner_branch = Column(String, default="")
    target_attendance = Column(Float, nullable=False, default=75.0)
    owner_classes_count = Column(Integer, nullable=False, default=0)
    owner_action = Column(String, default="skip")
    created_at = Column(DateTime, default=datetime.utcnow, index=True)











class EventRsvp(Base):
    __tablename__ = "event_rsvps"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(String, index=True, nullable=False)
    usn = Column(String, index=True, nullable=False)
    status = Column(String, nullable=False, default="GOING")  # GOING | LOOKING_FOR_SQUAD
    role_tag = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class EventSquadInvite(Base):
    __tablename__ = "event_squad_invites"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(String, index=True, nullable=False)
    event_title = Column(String, nullable=False)
    from_usn = Column(String, nullable=False)
    to_usn = Column(String, index=True, nullable=False)
    status = Column(String, nullable=False, default="PENDING")  # PENDING | ACCEPTED | DECLINED
    read_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class LabsVote(Base):
    __tablename__ = "labs_votes"

    id = Column(Integer, primary_key=True, index=True)
    feature_id = Column(String, index=True, nullable=False)
    usn = Column(String, unique=True, index=True, nullable=False)  # Strictly 1 vote per student
    created_at = Column(DateTime, default=datetime.utcnow)


class CampusChatMessage(Base):
    __tablename__ = "campus_chat_messages"

    id = Column(Integer, primary_key=True, index=True)
    room = Column(String, index=True, nullable=False, default="ALL")  # "ALL" or branch code
    display_mode = Column(String, nullable=False, default="NAME")  # NAME | BRANCH | ANON
    sender_label = Column(String, nullable=False)
    author_usn = Column(String, nullable=True)  # ALWAYS NULL when display_mode == "ANON"
    message = Column(String, nullable=False)
    link_url = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class GrindEvent(Base):
    __tablename__ = "grind_events"

    id = Column(Integer, primary_key=True, index=True)
    usn = Column(String, nullable=False)
    student_name = Column(String, nullable=False, default="")
    event_type = Column(String, nullable=False)  # POTD_SOLVED | GITHUB_PUSH | LEETCODE_SOLVED
    message = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class FocusSession(Base):
    __tablename__ = "focus_sessions"

    usn = Column(String, primary_key=True, index=True)
    student_name = Column(String, nullable=False, default="")
    subject_tag = Column(String, nullable=True)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    last_ping_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)


class VtuCaptchaSession(Base):
    """Short-lived (60s) stateless plain-HTTP VTU session persisted for Vercel serverless invocations."""
    __tablename__ = "vtu_captcha_sessions"

    session_id = Column(String, primary_key=True, index=True)
    usn = Column(String, nullable=False, index=True)
    student_usn = Column(String, nullable=False)
    semester = Column(String, nullable=False, default="1")
    portal_url = Column(String, nullable=False)
    submit_url = Column(String, nullable=False)
    cookies_json = Column(String, nullable=False, default="[]")
    hidden_fields_json = Column(String, nullable=False, default="{}")
    usn_field = Column(String, nullable=False, default="lns")
    captcha_field = Column(String, nullable=False, default="captchacode")
    captcha_url = Column(String, nullable=False, default="")
    is_self_scrape = Column(Boolean, default=True, nullable=False)
    target_id = Column(Integer, nullable=True)
    chain_retried = Column(Boolean, default=False, nullable=False)
    fail_count = Column(Integer, default=0, nullable=False)
    mode = Column(String, nullable=False, default="login")  # login | update | compare | analytics
    expires_at = Column(DateTime, nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class ScraperFallbackAlert(Base):
    """Records plain-HTTP VTU failures on Vercel so Admin sees them and can toggle Render Playwright."""
    __tablename__ = "scraper_fallback_alerts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    usn = Column(String, nullable=False, index=True)
    mode = Column(String, nullable=False, default="login")
    portal_url = Column(String, nullable=True)
    error_message = Column(String, nullable=False)
    http_status = Column(Integer, nullable=True)
    resolved = Column(Boolean, default=False, nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
