from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field

class MarkBase(BaseModel):
    subject_code: str
    subject_name: str
    internal_marks: int
    external_marks: int
    total: int
    max_marks: int = 100
    status: str
    semester: str
    credits: int = 0
    grade: str = "P"
    grade_point: int = 0
    is_ncmc: bool = False

class AdminMarkItem(BaseModel):
    subject_code: str
    subject_name: Optional[str] = ""
    semester: str = "1"
    internal_marks: int = 0
    external_marks: int = 0
    total: int = 0
    max_marks: int = 100
    status: str = "P"

class AdminMarksUpsertRequest(BaseModel):
    marks: List[AdminMarkItem]

class MarkOut(MarkBase):
    id: int
    class Config:
        from_attributes = True

class StudentBase(BaseModel):
    usn: str
    name: str
    branch: str
    batch: Optional[int] = None
    total_marks: int = 0
    max_marks: int = 0
    percentage: float = 0.0
    cgpa: float = 0.0
    sgpa: float = 0.0
    credits_earned: int = 0
    total_credits: int = 0
    total_backlogs: int = 0
    github_url: Optional[str] = ""
    linkedin_url: Optional[str] = ""
    builder_url: Optional[str] = ""
    onboarding_completed: bool = False
    github_handle: Optional[str] = None
    sunstone_builder_id: Optional[str] = None
    leetcode_handle: Optional[str] = None
    codeforces_handle: Optional[str] = None
    instagram_handle: Optional[str] = None
    snapchat_handle: Optional[str] = None
    bio_tagline: Optional[str] = None
    github_commits_30d: int = 0
    leetcode_solved: int = 0
    codeforces_rating: int = 0
    radar_synced_at: Optional[datetime] = None
    potd_streak: int = 0
    potd_solved_today: bool = False
    avatar_pixel_art: Optional[str] = ""
    show_my_backlogs: bool = True
    has_pending_subjects: Optional[str] = None
    is_my_profile: bool = False
    is_hidden: bool = False
    comparison_credits: int = 2

class PrivacySettingsUpdate(BaseModel):
    show_my_backlogs: Optional[bool] = None
    hidden: Optional[bool] = None

class PrivacySettingsOut(BaseModel):
    show_my_backlogs: bool = True
    hidden: bool = False

class AvatarUpdateRequest(BaseModel):
    pixel_art: str

class StudentOut(StudentBase):
    marks: List[MarkOut] = []
    class Config:
        from_attributes = True

class StudentUpdate(BaseModel):
    github_url: Optional[str] = None
    github_handle: Optional[str] = None
    linkedin_url: Optional[str] = None
    builder_url: Optional[str] = None
    sunstone_builder_id: Optional[str] = None
    leetcode_handle: Optional[str] = None
    codeforces_handle: Optional[str] = None
    instagram_handle: Optional[str] = None
    snapchat_handle: Optional[str] = None

class BranchStats(BaseModel):
    branch: str
    total_students: int
    avg_percentage: float
    total_backlogs: int
    pass_count: int

class SubjectBacklogStat(BaseModel):
    subject_code: str
    subject_name: str
    branch: Optional[str] = "ALL"
    total_students: int
    fail_count: int
    pass_count: int
    fail_rate: float

class BranchBacklogSummary(BaseModel):
    branch: str
    total_students: int
    total_backlogs: int
    avg_backlogs_per_student: float
    students_with_backlogs: int
    clean_pass_students: int
    top_failed_subjects: List[SubjectBacklogStat] = []

class BacklogAnalytics(BaseModel):
    total_failed_papers: int
    overall_deadliest_subjects: List[SubjectBacklogStat]
    branches: List[BranchBacklogSummary]

class SemesterLinkBase(BaseModel):
    title: str
    url: str
    semester: str = "1"
    is_default: bool = False

class SemesterLinkCreate(SemesterLinkBase):
    pass

class SemesterLinkOut(SemesterLinkBase):
    id: int
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True

class ScrapeRequest(BaseModel):
    start_usn: str
    end_usn: str
    semester: str = "1"
    custom_url: Optional[str] = None
    semester_link_id: Optional[int] = None

class CaptchaSubmit(BaseModel):
    text: str

class AdminVerifyRequest(BaseModel):
    password: str

class ScrapeStatus(BaseModel):
    is_running: bool
    is_paused: bool = False
    status: str
    message: str
    current_usn: Optional[str] = None
    start_usn: Optional[str] = None
    end_usn: Optional[str] = None
    processed_count: int = 0
    total_count: int = 0
    captcha_base64: Optional[str] = None
    logs: List[str] = []
    attempts: List[dict] = []
    live_sessions: Optional[dict] = None

# ---------------- Student Authentication & USN Ownership ----------------
class AuthStatusResponse(BaseModel):
    usn: str
    exists: bool
    is_claimed: bool
    name: Optional[str] = ""
    branch: Optional[str] = ""
    is_hidden: Optional[bool] = False

class AuthLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    usn: str
    password: str

class DisputeCreateRequest(BaseModel):
    usn: str
    new_password: str
    selfie_base64: str

class DisputeOut(BaseModel):
    id: int
    usn: str
    name: str
    branch: str
    selfie_base64: str
    status: str
    created_at: Optional[datetime] = None
    reviewed_at: Optional[datetime] = None
    admin_notes: Optional[str] = ""

    class Config:
        from_attributes = True

class DisputeReviewRequest(BaseModel):
    action: str  # "approve" or "reject"
    admin_notes: Optional[str] = ""

# ---------------- On-Demand Live Registration & Captcha ----------------
class OnDemandStartRequest(BaseModel):
    usn: str
    semester: Optional[str] = "1"
    semester_link_id: Optional[int] = None
    custom_url: Optional[str] = None

class OnDemandStartResponse(BaseModel):
    ok: bool
    server_busy: bool = False
    retry_after: int = 0
    session_id: Optional[str] = None
    transport: Optional[str] = None
    captcha_base64: Optional[str] = None
    usn: str
    message: Optional[str] = None

class OnDemandRefreshRequest(BaseModel):
    session_id: str

class OnDemandRefreshResponse(BaseModel):
    ok: bool
    captcha_base64: Optional[str] = None
    message: Optional[str] = None

class OnDemandSubmitRequest(BaseModel):
    session_id: str
    captcha: str
    usn: str
    password: str

class OnDemandSubmitResponse(BaseModel):
    ok: bool
    status: Optional[str] = None
    token: Optional[str] = None
    usn: Optional[str] = None
    name: Optional[str] = None
    branch: Optional[str] = None
    login_count: Optional[int] = None
    total_marks: Optional[int] = None
    max_marks: Optional[int] = None
    percentage: Optional[float] = None
    reason: Optional[str] = None
    new_captcha_base64: Optional[str] = None
    message: Optional[str] = None

# ---------------- Crowdsourced Distributed Scraping Login Gate ----------------
class ScrapeTargetCreate(BaseModel):
    start_usn: str
    end_usn: str
    vtu_link: Optional[str] = None
    semester: str = "1"
    semester_link_id: Optional[int] = None
    force_update: Optional[bool] = False

class ScrapeTargetOut(BaseModel):
    id: int
    start_usn: str
    end_usn: str
    vtu_link: str
    semester: str
    status: str
    current_usn_index: Optional[str] = None
    force_update: bool = False
    created_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    class Config:
        from_attributes = True

class AuthResponse(BaseModel):
    ok: bool = True
    status: str = "authenticated"
    token: str = ""
    usn: str
    name: str = ""
    branch: str = ""
    login_count: int = 1
    onboarding_completed: bool = False

class LoginGateChallengeResponse(BaseModel):
    ok: bool
    require_captcha: bool = False
    server_busy: bool = False
    retry_after: int = 0
    session_id: Optional[str] = None
    transport: Optional[str] = None
    captcha_base64: Optional[str] = None
    message: Optional[str] = None
    auth_response: Optional[AuthResponse] = None
    status: Optional[str] = None
    token: Optional[str] = None
    usn: Optional[str] = None
    name: Optional[str] = None
    branch: Optional[str] = None
    login_count: Optional[int] = None
    onboarding_completed: bool = False

class LoginGateSubmitRequest(BaseModel):
    session_id: str
    captcha: str
    usn: str
    password: str

class LoginGateSubmitResponse(BaseModel):
    ok: bool
    require_captcha: bool = False
    bypassed: bool = False
    session_id: Optional[str] = None
    new_captcha_base64: Optional[str] = None
    fail_count: int = 0
    reason: Optional[str] = None
    message: Optional[str] = None
    auth_response: Optional[AuthResponse] = None
    status: Optional[str] = None
    token: Optional[str] = None
    usn: Optional[str] = None
    name: Optional[str] = None
    branch: Optional[str] = None
    login_count: Optional[int] = None
    onboarding_completed: bool = False

class LoginLogOut(BaseModel):
    id: int
    usn: str
    name: str
    branch: str
    login_at: Optional[datetime] = None
    ip_address: Optional[str] = ""

    class Config:
        from_attributes = True

class StudentDirectoryResponse(BaseModel):
    is_authenticated: bool
    total_students: int
    students: List[StudentOut]
    my_usn: Optional[str] = None
    my_rank_overall: Optional[int] = None
    my_rank_branch: Optional[int] = None

class CompareLogCreate(BaseModel):
    viewer_usn: Optional[str] = None
    viewer_name: Optional[str] = ""
    student1_usn: str
    student1_name: Optional[str] = ""
    student1_branch: Optional[str] = ""
    student2_usn: str
    student2_name: Optional[str] = ""
    student2_branch: Optional[str] = ""

class CompareLogOut(BaseModel):
    id: int
    viewer_usn: Optional[str] = None
    viewer_name: Optional[str] = ""
    student1_usn: str
    student1_name: str
    student1_branch: str
    student2_usn: str
    student2_name: str
    student2_branch: str
    compared_at: Optional[datetime] = None
    ip_address: Optional[str] = ""

    class Config:
        from_attributes = True

class StudentSessionVerifyResponse(BaseModel):
    valid: bool
    usn: Optional[str] = None
    name: Optional[str] = None
    branch: Optional[str] = None
    onboarding_completed: bool = False
    message: Optional[str] = ""

class StudentOnboardingRequest(BaseModel):
    github_handle: str
    linkedin_url: str
    sunstone_builder_id: Optional[str] = None
    leetcode_handle: Optional[str] = None
    codeforces_handle: Optional[str] = None
    instagram_handle: Optional[str] = None
    snapchat_handle: Optional[str] = None
    bio_tagline: Optional[str] = None
    github_commits_30d: Optional[int] = Field(default=0, ge=0, le=5000)
    leetcode_solved: Optional[int] = Field(default=0, ge=0, le=10000)
    codeforces_rating: Optional[int] = Field(default=0, ge=0, le=5000)

class StudentProfilePatchRequest(BaseModel):
    github_handle: Optional[str] = None
    leetcode_handle: Optional[str] = None
    linkedin_url: Optional[str] = None
    bio_tagline: Optional[str] = None

class RadarCacheUpdateRequest(BaseModel):
    github_commits_30d: Optional[int] = Field(default=None, ge=0, le=5000)
    leetcode_solved: Optional[int] = Field(default=None, ge=0, le=10000)
    codeforces_rating: Optional[int] = Field(default=None, ge=0, le=5000)


class PotdVerifyRequest(BaseModel):
    title_slug: str = Field(..., min_length=1, max_length=200)
    date_ist: Optional[str] = Field(default=None, max_length=16)


class FocusHeartbeatRequest(BaseModel):
    subject_tag: Optional[str] = Field(default="General", max_length=40)


class AdminFocusSettingsRequest(BaseModel):
    ambient_override: Optional[int] = Field(default=None, ge=0, le=50)

class EventRsvpRequest(BaseModel):
    event_id: str = Field(..., min_length=1, max_length=160)
    status: str = Field(default="GOING")  # GOING | LOOKING_FOR_SQUAD | NONE
    role_tag: Optional[str] = Field(default=None, max_length=40)

class EventSquadInviteRequest(BaseModel):
    event_id: str = Field(..., min_length=1, max_length=160)
    event_title: str = Field(..., min_length=1, max_length=240)
    to_usn: str = Field(..., min_length=4, max_length=20)

class MissingUSNReportCreate(BaseModel):
    usn: str
    name: Optional[str] = ""
    branch: Optional[str] = ""
    message: Optional[str] = ""

class MissingUSNReportOut(BaseModel):
    id: int
    usn: str
    name: str
    branch: str
    message: str
    status: str
    reported_at: Optional[str] = None
    ip_address: Optional[str] = ""

    class Config:
        from_attributes = True


class RescrapeRequestCreate(BaseModel):
    usn: str
    name: Optional[str] = ""
    branch: Optional[str] = ""
    request_type: str = "REVALUATION"  # "REVALUATION", "MISSING_SEMESTER", "RE_EXAM", "DATA_DELETION"
    target_semester: Optional[str] = "1"  # "1", "2", "all"
    subject_codes: Optional[str] = ""
    custom_url: Optional[str] = ""
    vtu_link: Optional[str] = None
    message: Optional[str] = ""


class RescrapeRequestOut(BaseModel):
    id: int
    usn: str
    name: str
    branch: str
    request_type: str
    target_semester: str
    subject_codes: Optional[str] = ""
    custom_url: Optional[str] = ""
    vtu_link: Optional[str] = ""
    message: str
    status: str
    created_at: Optional[str] = None
    resolved_at: Optional[str] = None
    admin_notes: Optional[str] = ""
    ip_address: Optional[str] = ""

    class Config:
        from_attributes = True


class RescrapeStatusResponse(BaseModel):
    has_pending: bool
    pending_request: Optional[RescrapeRequestOut] = None
    last_request: Optional[RescrapeRequestOut] = None


class RescrapeActionRequest(BaseModel):
    action: str  # "resolve", "reject", "scrape_now", "hide_student", "unhide_student"
    admin_notes: Optional[str] = ""


class StudentSemesterAudit(BaseModel):
    usn: str
    name: str
    branch: str
    batch: Optional[int] = None
    has_sem1: bool
    has_sem2: bool
    semesters_present: List[str]
    missing_semesters: List[str]
    total_marks: int
    max_marks: int
    percentage: float
    total_backlogs: int
    sem1_backlogs: int
    sem2_backlogs: int


class SemesterAuditResponse(BaseModel):
    total_students: int
    complete_both_sems: int
    missing_sem2: int
    missing_sem1: int
    no_marks: int
    students: List[StudentSemesterAudit]


class SecureStatsRequest(BaseModel):
    usn: str
    session_id: Optional[str] = None


class SecureStatsResponse(BaseModel):
    ok: bool = True
    usn: str
    credits: Optional[int] = None
    total_credits: Optional[int] = None
    sgpa: Optional[float] = None
    cgpa: Optional[float] = None
    is_hidden: bool = False
    message: Optional[str] = None


class CompareCaptchaChallengeResponse(BaseModel):
    ok: bool = True
    session_id: str
    captcha_base64: str
    message: str = "To prevent automated abuse and keep comparisons running smoothly, please solve this captcha to continue."


class CompareCaptchaSubmitRequest(BaseModel):
    session_id: str
    captcha: str
    usn: Optional[str] = None


class AdminInsightsOffsetRequest(BaseModel):
    views_offset_delta: Optional[int] = None
    comparisons_offset_delta: Optional[int] = None
    set_views_offset: Optional[int] = None
    set_comparisons_offset: Optional[int] = None


class AdminCreditUpdateRequest(BaseModel):
    amount: Optional[int] = Field(default=None, ge=-10000, le=10000)
    set: Optional[int] = Field(default=None, ge=0, le=10000)


class SessionCancelRequest(BaseModel):
    session_id: str


class FacultyLoginRequest(BaseModel):
    username: str
    password: str
    captcha_solution: Optional[str] = None
    session_id: Optional[str] = None


class FacultyInfo(BaseModel):
    username: str
    name: str
    department: str


class FacultyLoginResponse(BaseModel):
    ok: bool
    require_captcha: bool = False
    session_id: Optional[str] = None
    transport: Optional[str] = None
    captcha_base64: Optional[str] = None
    status: Optional[str] = None
    token: Optional[str] = None
    faculty: Optional[FacultyInfo] = None
    message: Optional[str] = None


class FacultyLoginLogItem(BaseModel):
    id: int
    faculty_username: str
    timestamp: str
    ip_address: Optional[str] = ""


class FacultyComparisonLogItem(BaseModel):
    id: int
    faculty_username: str
    usn_a: str
    name_a: Optional[str] = ""
    usn_b: str
    name_b: Optional[str] = ""
    timestamp: str


class FacultyAuditsResponse(BaseModel):
    login_logs: List[FacultyLoginLogItem]
    comparison_logs: List[FacultyComparisonLogItem]


class StudentPortalOption(BaseModel):
    id: int
    title: str
    semester: str
    is_default: bool = False


class StudentUpdateStartRequest(BaseModel):
    semester_link_id: Optional[int] = None
    action_type: str = "UPDATE_RECORD"  # "UPDATE_RECORD", "DELETE_REQUEST", "ISSUE_REPORT"
    description: Optional[str] = None


class StudentUpdateStartResponse(BaseModel):
    ok: bool
    server_busy: bool = False
    retry_after: int = 0
    session_id: Optional[str] = None
    transport: Optional[str] = None
    captcha_base64: Optional[str] = None
    heading: Optional[str] = ""
    message: Optional[str] = None


class StudentUpdateSubmitRequest(BaseModel):
    session_id: str
    captcha: str
    action_type: Optional[str] = "UPDATE_RECORD"
    description: Optional[str] = None
    semester_link_id: Optional[int] = None


class StudentUpdateSubmitResponse(BaseModel):
    ok: bool
    message: str
    reason: Optional[str] = None
    new_captcha_base64: Optional[str] = None


class StudentUpdateRefreshRequest(BaseModel):
    session_id: str


class StudentUpdateRefreshResponse(BaseModel):
    ok: bool
    captcha_base64: Optional[str] = None
    message: Optional[str] = None


class StudyResourceCreate(BaseModel):
    subject_code: str
    module_number: Optional[int] = 0
    title: str
    description: Optional[str] = ""
    resource_type: Optional[str] = "notes"
    file_url: str
    contributed_by_usn: Optional[str] = None
    contributor_name: Optional[str] = None
    is_faculty: Optional[bool] = False
    year: Optional[int] = None
    cycle_or_branch: Optional[str] = None
    scheme: Optional[str] = None
    source_url: Optional[str] = None


class StudyResourceUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    subject_code: Optional[str] = None
    module_number: Optional[int] = None
    resource_type: Optional[str] = None
    file_url: Optional[str] = None
    year: Optional[int] = None
    cycle_or_branch: Optional[str] = None
    scheme: Optional[str] = None
    status: Optional[str] = None


class StudyResourceSyncItem(BaseModel):
    subject_code: str
    title: str
    file_url: str
    resource_type: Optional[str] = "notes"
    module_number: Optional[int] = 0
    description: Optional[str] = ""
    year: Optional[int] = None
    cycle_or_branch: Optional[str] = None
    scheme: Optional[str] = "2022"
    source_url: Optional[str] = None


class StudyResourceSyncRequest(BaseModel):
    items: Optional[List[StudyResourceSyncItem]] = None
    subject_code: Optional[str] = None
    source_page_url: Optional[str] = None
    auto_approve: bool = False
    check_links: bool = True
    scheme: Optional[str] = "2022"


class StudyResourceOut(BaseModel):
    id: int
    subject_code: str
    module_number: int
    title: str
    description: Optional[str] = ""
    resource_type: str
    file_url: str
    contributed_by_usn: Optional[str] = None
    contributor_name: Optional[str] = None
    is_faculty: bool
    upvotes: int
    has_upvoted: bool = False
    is_verified: bool
    year: Optional[int] = 1
    cycle_or_branch: Optional[str] = "ALL"
    scheme: Optional[str] = "2022"
    source: Optional[str] = "STUDENT_UPLOAD"
    status: Optional[str] = "PENDING_REVIEW"
    source_url: Optional[str] = None
    last_checked_at: Optional[datetime] = None
    http_status: Optional[int] = None
    last_error: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class VtuCircularCreate(BaseModel):
    title: str
    vtu_url: Optional[str] = None
    pdf_url: Optional[str] = None
    published_date: Optional[str] = None
    summary_bullet_1: str
    summary_bullet_2: str
    category: Optional[str] = "Circular"


class VtuCircularOut(BaseModel):
    id: int
    title: str
    vtu_url: Optional[str] = None
    pdf_url: Optional[str] = None
    published_date: Optional[str] = None
    summary_bullet_1: str
    summary_bullet_2: str
    category: str
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class PushSubscriptionCreate(BaseModel):
    endpoint: str
    p256dh: str
    auth: str
    usn: Optional[str] = None


class PresetAvatarCreate(BaseModel):
    category: str
    label: Optional[str] = ""
    image_data: str


class PresetAvatarOut(BaseModel):
    id: int
    category: str
    label: Optional[str] = ""
    image_data: str
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class AdminSettingsUpdate(BaseModel):
    no_captcha_mode: Optional[bool] = None
    vtu_use_render_playwright: Optional[bool] = None


class VtuFallbackToggleRequest(BaseModel):
    use_render_playwright: bool


class AttendanceCalcLogCreate(BaseModel):
    student_name: Optional[str] = ""
    branch: Optional[str] = ""
    input_mode: str = "percentage"
    attended_classes: Optional[int] = None
    total_classes: Optional[int] = None
    current_attendance: float
    target_attendance: float
    action: str = "skip"
    classes_count: int = 0
    ref_code: Optional[str] = None


class AttendanceShareCreate(BaseModel):
    owner_name: Optional[str] = ""
    owner_branch: Optional[str] = ""
    target_attendance: float = 75.0
    owner_classes_count: int = 0
    owner_action: str = "skip"


class AttendanceShareCredential(BaseModel):
    share_code: str
    owner_token: str


class AttendanceShareInboxRequest(BaseModel):
    shares: List[AttendanceShareCredential] = []


class AttendanceCalcLogOut(BaseModel):
    id: int
    student_usn: Optional[str] = None
    student_name: str
    branch: str
    input_mode: str
    attended_classes: Optional[int] = None
    total_classes: Optional[int] = None
    current_attendance: float
    target_attendance: float
    action: str
    classes_count: int
    created_at: Optional[str] = None

    class Config:
        from_attributes = True











class LabsVoteRequest(BaseModel):
    feature_id: str = Field(..., min_length=1, max_length=64)

class LabsRevealRequest(BaseModel):
    revealed: bool


class CampusChatCreateRequest(BaseModel):
    room: str = Field(default="ALL", max_length=20)
    display_mode: str = Field(default="NAME")  # NAME | BRANCH | ANON
    message: str = Field(..., min_length=1, max_length=400)
    link_url: Optional[str] = Field(default=None, max_length=300)

class AdminChatSettingsRequest(BaseModel):
    enabled: bool
