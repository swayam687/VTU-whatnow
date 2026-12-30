import { getActiveBatchOrDefault, getBatchApiUrl } from "./batches";
import {
  getCaptchaApiBase,
  getRenderApiBase,
  setRenderFallbackForced,
} from "./apiRouter";

export { getCaptchaApiBase, getRenderApiBase, getUploadApiBase, isUsingVercelCoreApi } from "./apiRouter";

export function getApiBase(): string {
  return getBatchApiUrl(getActiveBatchOrDefault());
}

// Proxies API_BASE dynamically so mobile and LAN devices resolve window.location.hostname at runtime
const API_BASE: string = {
  toString: () => getApiBase(),
  valueOf: () => getApiBase(),
  [Symbol.toPrimitive]: () => getApiBase(),
} as unknown as string;

export interface Mark {
  id: number;
  subject_code: string;
  subject_name: string;
  internal_marks: number;
  external_marks: number;
  total: number;
  max_marks: number;
  status: "P" | "F" | "A" | "W" | string;
  semester: string;
  credits?: number;
  grade?: string;
  grade_point?: number;
  is_ncmc?: boolean;
}

export interface Student {
  usn: string;
  name: string;
  branch: string;
  batch?: number;
  total_marks: number;
  max_marks: number;
  percentage: number;
  cgpa: number;
  sgpa?: number;
  credits_earned?: number;
  total_credits?: number;
  total_backlogs: number;
  github_url?: string;
  linkedin_url?: string;
  builder_url?: string;
  onboarding_completed?: boolean;
  github_handle?: string | null;
  sunstone_builder_id?: string | null;
  leetcode_handle?: string | null;
  codeforces_handle?: string | null;
  instagram_handle?: string | null;
  snapchat_handle?: string | null;
  bio_tagline?: string | null;
  github_commits_30d?: number;
  leetcode_solved?: number;
  codeforces_rating?: number;
  radar_synced_at?: string | null;
  potd_streak?: number;
  potd_solved_today?: boolean;
  avatar_pixel_art?: string;
  show_my_backlogs?: boolean;
  has_pending_subjects?: string | null;
  is_my_profile?: boolean;
  is_hidden?: boolean;
  comparison_credits?: number;
  marks?: Mark[];
}

export interface BranchStat {
  branch: string;
  total_students: number;
  avg_percentage: number;
  total_backlogs: number;
  pass_count: number;
}

export interface ScrapeAttempt {
  usn: string;
  status: "saved" | "retry" | "not_found" | "error" | string;
  detail: string;
  timestamp: string;
}

export interface LiveSessionStats {
  http_active: number;
  http_max: number;
  playwright_active: number;
  playwright_max: number;
  reserved_usns: number;
  http_enabled: boolean;
}

export interface ScrapeStatus {
  is_running: boolean;
  is_paused?: boolean;
  status: string;
  message: string;
  current_usn?: string;
  start_usn?: string;
  end_usn?: string;
  processed_count: number;
  total_count: number;
  captcha_base64?: string;
  logs: string[];
  attempts?: ScrapeAttempt[];
  live_sessions?: LiveSessionStats | null;
}

export interface AuthStatus {
  usn: string;
  exists: boolean;
  is_claimed: boolean;
  name?: string;
  branch?: string;
  is_hidden?: boolean;
}

export interface AuthSession {
  ok: boolean;
  status: "registered" | "authenticated";
  token: string;
  usn: string;
  name: string;
  branch: string;
  login_count: number;
  onboarding_completed?: boolean;
}

/**
 * Detects whether the app is currently running as an installed PWA (Home Screen / Standalone App).
 */
export function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const isStandaloneDisplay = window.matchMedia("(display-mode: standalone)").matches;
    const isIOSStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    const isAndroidApp = typeof document !== "undefined" && document.referrer.includes("android-app://");
    const isPwaUrl = typeof window !== "undefined" && window.location.search.includes("mode=pwa");
    const isPwaInstalledFlag = localStorage.getItem("vtu_pwa_installed") === "true";

    if (isStandaloneDisplay || isIOSStandalone || isAndroidApp || isPwaUrl) {
      localStorage.setItem("vtu_pwa_standalone_active", "true");
      return true;
    }

    return isPwaInstalledFlag && isStandaloneDisplay;
  } catch {
    return false;
  }
}

export function getStoredStudentToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const batch = getActiveBatchOrDefault();
    // 1. Check in-tab session storage (active during the session in both browser & app)
    const sessionToken = sessionStorage.getItem(`vtu_student_token_${batch}`);
    if (sessionToken) return sessionToken;

    // 2. Installed App (PWA) Mode: Permanent persistence (no need to log in again & again)
    if (isStandaloneApp()) {
      const installedToken = localStorage.getItem(`vtu_installed_student_token_${batch}`);
      if (installedToken) {
        sessionStorage.setItem(`vtu_student_token_${batch}`, installedToken);
        return installedToken;
      }
    }

    // Normal browser tab: logged out on exit/close
    return null;
  } catch {
    return null;
  }
}

export function getStoredStudentSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const batch = getActiveBatchOrDefault();
    // 1. Check in-tab session storage
    const raw = sessionStorage.getItem(`vtu_student_session_${batch}`);
    if (raw) {
      return JSON.parse(raw) as AuthSession;
    }

    // 2. Installed App (PWA) Mode: Permanent persistence (no need to log in again & again)
    if (isStandaloneApp()) {
      const installedRaw = localStorage.getItem(`vtu_installed_student_session_${batch}`);
      if (installedRaw) {
        sessionStorage.setItem(`vtu_student_session_${batch}`, installedRaw);
        return JSON.parse(installedRaw) as AuthSession;
      }
    }

    // Normal browser tab: logged out on exit/close
    return null;
  } catch {
    return null;
  }
}

export function setStoredStudentSession(session: AuthSession) {
  if (typeof window === "undefined") return;
  try {
    const batch = getActiveBatchOrDefault();
    // 1. Store active token and session in sessionStorage (cleared on browser/tab exit)
    sessionStorage.setItem(`vtu_student_token_${batch}`, session.token);
    sessionStorage.setItem(`vtu_student_session_${batch}`, JSON.stringify(session));
    sessionStorage.setItem(`vtu_student_usn_${batch}`, session.usn);

    // 2. Save full USN in localStorage so next time they open the web or app, it pre-fills automatically
    localStorage.setItem(`last_usn_${batch}`, session.usn);

    // 3. Store permanent credentials for the installed app (PWA) so installed app users stay logged in
    localStorage.setItem(`vtu_installed_student_token_${batch}`, session.token);
    localStorage.setItem(`vtu_installed_student_session_${batch}`, JSON.stringify(session));
    localStorage.setItem(`vtu_installed_student_usn_${batch}`, session.usn);

    // Clean up any old legacy keys
    localStorage.removeItem("vtu_student_token");
    localStorage.removeItem("vtu_student_session");
    localStorage.removeItem("vtu_student_usn");
    localStorage.removeItem("vtu_my_usn");
  } catch {
    // ignore
  }
}

export function clearStoredStudentSession() {
  if (typeof window === "undefined") return;
  try {
    const batch = getActiveBatchOrDefault();
    sessionStorage.removeItem(`vtu_student_token_${batch}`);
    sessionStorage.removeItem(`vtu_student_session_${batch}`);
    sessionStorage.removeItem(`vtu_student_usn_${batch}`);
    localStorage.removeItem(`vtu_installed_student_token_${batch}`);
    localStorage.removeItem(`vtu_installed_student_session_${batch}`);
    localStorage.removeItem(`vtu_installed_student_usn_${batch}`);
    localStorage.removeItem("vtu_student_token");
    localStorage.removeItem("vtu_student_session");
    localStorage.removeItem("vtu_student_usn");
    localStorage.removeItem("vtu_my_usn");
    // Note: last_usn is retained in localStorage for smart pre-filling on next visit
  } catch {
    // ignore
  }
}

export interface DisputeRecord {
  id: number;
  usn: string;
  name: string;
  branch: string;
  selfie_base64: string;
  status: "pending" | "approved" | "rejected";
  created_at?: string;
  reviewed_at?: string;
  admin_notes?: string;
}

export interface MissingUSNReportRecord {
  id: number;
  usn: string;
  name: string;
  branch: string;
  message: string;
  status: "pending" | "resolved";
  reported_at?: string;
  ip_address?: string;
}

export interface LoginLogEntry {
  id: number;
  usn: string;
  name: string;
  branch: string;
  login_at: string;
  ip_address?: string;
}

export interface LoginFrequencyEntry {
  usn: string;
  name: string;
  branch: string;
  login_count: number;
  last_login?: string;
}

export interface LoginLogsData {
  total_logins: number;
  unique_students: number;
  frequency: LoginFrequencyEntry[];
  recent_logs: LoginLogEntry[];
}

export async function checkBackendHealth(timeoutMs = 8000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}/api/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchStudents(params?: {
  branch?: string;
  search?: string;
  sort?: string;
  limit?: number;
  token?: string;
  adminKey?: string;
  facultyToken?: string;
}): Promise<Student[]> {
  try {
    const query = new URLSearchParams();
    if (params?.branch && params.branch !== "ALL") query.set("branch", params.branch);
    if (params?.search) query.set("search", params.search);
    if (params?.sort) query.set("sort", params.sort);
    if (params?.limit !== undefined && params.limit > 0) query.set("limit", params.limit.toString());

    const headers: Record<string, string> = {};
    if (params?.adminKey) {
      headers["X-Admin-Key"] = params.adminKey;
    }
    const token = params?.token || getStoredStudentToken();
    if (token) {
      headers["X-Student-Token"] = token;
    }
    if (params?.facultyToken) {
      headers["X-Faculty-Token"] = params.facultyToken;
      headers["Authorization"] = `Bearer ${params.facultyToken}`;
    }

    const res = await fetch(`${API_BASE}/api/students?${query.toString()}`, {
      headers,
      cache: "no-store",
    });

    if (res.headers.get("X-Token-Revoked") === "true") {
      if (typeof window !== "undefined") {
        clearStoredStudentSession();
      }
    }

    if (!res.ok) return [];
    return await res.json();
  } catch (err) {
    console.warn("Could not connect to backend server at " + API_BASE);
    return [];
  }
}

export async function fetchStudent(usn: string, token?: string, facultyToken?: string): Promise<Student> {
  const headers: Record<string, string> = {};
  const effectiveToken = token || getStoredStudentToken();
  if (effectiveToken) {
    headers["X-Student-Token"] = effectiveToken;
  }
  if (facultyToken) {
    headers["X-Faculty-Token"] = facultyToken;
  }
  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}`, {
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(
      res.status === 401
        ? errData.detail || "401: Sign in required"
        : errData.detail || "Student not found"
    );
  }
  return res.json();
}

export interface PrivacySettings {
  show_my_backlogs: boolean;
  hidden?: boolean;
}

export async function fetchStudentPrivacy(usn: string, token?: string): Promise<PrivacySettings> {
  const headers: Record<string, string> = {};
  const effectiveToken = token || getStoredStudentToken();
  if (effectiveToken) headers["X-Student-Token"] = effectiveToken;

  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}/privacy`, {
    headers,
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to fetch privacy settings");
  return res.json();
}

export async function updateStudentPrivacy(
  usn: string,
  settings: Partial<PrivacySettings>,
  token?: string
): Promise<PrivacySettings> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const effectiveToken = token || getStoredStudentToken();
  if (effectiveToken) headers["X-Student-Token"] = effectiveToken;

  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}/privacy`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error("Failed to update privacy settings");
  return res.json();
}

export async function updateStudentSocials(
  usn: string,
  data: {
    builder_url?: string;
    sunstone_builder_id?: string;
    github_url?: string;
    github_handle?: string;
    linkedin_url?: string;
    leetcode_handle?: string;
    codeforces_handle?: string;
    instagram_handle?: string;
    snapchat_handle?: string;
  },
  adminKey?: string
): Promise<{ message: string; student?: Student }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;
  const studentToken = getStoredStudentToken();
  if (studentToken) headers["X-Student-Token"] = studentToken;

  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(data),
  });
  const resData = await res.json();
  if (!res.ok) throw new Error(resData.detail || "Failed to update profile");
  return resData;
}

export async function updateStudentAvatar(
  usn: string,
  pixelArt: string,
  token?: string
): Promise<{ ok: boolean; message: string; pixel_art: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const effectiveToken = token || getStoredStudentToken() || "";
  if (effectiveToken) {
    headers["X-Student-Token"] = effectiveToken;
  }
  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}/avatar`, {
    method: "POST",
    headers,
    body: JSON.stringify({ pixel_art: pixelArt }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to update avatar pixel art");
  return data;
}

export async function deleteStudent(usn: string, adminKey?: string): Promise<{ message: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to delete student");
  return data;
}

export async function fetchBranches(): Promise<BranchStat[]> {
  try {
    const res = await fetch(`${API_BASE}/api/branches`, { cache: "no-store" });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function fetchLeaderboard(params?: {
  branch?: string;
  limit?: number;
}): Promise<Student[]> {
  try {
    const query = new URLSearchParams();
    if (params?.branch && params.branch !== "ALL") query.set("branch", params.branch);
    if (params?.limit) query.set("limit", String(params.limit));

    const res = await fetch(`${API_BASE}/api/leaderboard?${query.toString()}`, { cache: "no-store" });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/admin/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function startScraper(
  payload: {
    start_usn: string;
    end_usn: string;
    semester: string;
    custom_url?: string;
    semester_link_id?: number;
  },
  adminKey?: string
): Promise<{ message: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${getRenderApiBase()}/api/scrape/start`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to start scraper");
  return data;
}

export async function stopScraper(adminKey?: string): Promise<{ message: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${getRenderApiBase()}/api/scrape/stop`, {
    method: "POST",
    headers,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to stop scraper");
  return data;
}

export async function pauseScraper(adminKey?: string): Promise<{ ok: boolean; is_paused: boolean; status: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;
  const res = await fetch(`${getRenderApiBase()}/api/scrape/pause`, { method: "POST", headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "Failed to pause scraper");
  return data;
}

export async function resumeScraper(adminKey?: string): Promise<{ ok: boolean; is_paused: boolean; status: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;
  const res = await fetch(`${getRenderApiBase()}/api/scrape/resume`, { method: "POST", headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "Failed to resume scraper");
  return data;
}

export async function fetchScrapeStatus(): Promise<ScrapeStatus> {
  const res = await fetch(`${getRenderApiBase()}/api/scrape/status`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to get status");
  return res.json();
}

export async function submitScraperCaptcha(text: string, adminKey?: string): Promise<{ message: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${getRenderApiBase()}/api/scrape/captcha`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to submit captcha");
  return data;
}

export interface SubjectBacklogStat {
  subject_code: string;
  subject_name: string;
  branch?: string;
  total_students: number;
  fail_count: number;
  pass_count: number;
  fail_rate: number;
}

export interface BranchBacklogSummary {
  branch: string;
  total_students: number;
  total_backlogs: number;
  avg_backlogs_per_student: number;
  students_with_backlogs: number;
  clean_pass_students: number;
  top_failed_subjects: SubjectBacklogStat[];
}

export interface BacklogAnalytics {
  total_failed_papers: number;
  overall_deadliest_subjects: SubjectBacklogStat[];
  branches: BranchBacklogSummary[];
}

export async function fetchBacklogAnalytics(): Promise<BacklogAnalytics> {
  const res = await fetch(`${API_BASE}/api/analytics/backlogs`, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load backlog analytics");
  return res.json();
}

// -------------------------------------------------------------
// Semester Links Management
// -------------------------------------------------------------

export interface SemesterLink {
  id: number;
  title: string;
  url: string;
  semester: string;
  is_default: boolean;
  created_at?: string;
}

export async function fetchSemesterLinks(): Promise<SemesterLink[]> {
  try {
    const res = await fetch(`${API_BASE}/api/semester-links`, { cache: "no-store" });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function createSemesterLink(
  payload: { title: string; url: string; semester: string; is_default?: boolean },
  adminKey?: string
): Promise<SemesterLink> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${API_BASE}/api/semester-links`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to create semester link");
  return data;
}

export async function deleteSemesterLink(id: number, adminKey?: string): Promise<{ message: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${API_BASE}/api/semester-links/${id}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to delete semester link");
  return data;
}

// -------------------------------------------------------------
// System Diagnostics
// -------------------------------------------------------------

export interface BrowserStatus {
  status: "ready" | "not_found";
  detected_paths: string[];
  platform: string;
}

export async function fetchBrowserStatus(): Promise<BrowserStatus> {
  try {
    const res = await fetch(`${API_BASE}/api/system/browser-status`, { cache: "no-store" });
    if (!res.ok) return { status: "not_found", detected_paths: [], platform: "" };
    return await res.json();
  } catch {
    return { status: "not_found", detected_paths: [], platform: "" };
  }
}

export async function installBrowser(adminKey?: string): Promise<{ ok: boolean; message: string }> {
  const headers: Record<string, string> = {};
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${API_BASE}/api/system/install-browser`, {
    method: "POST",
    headers,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || data.message || "Failed to trigger browser verification");
  return data;
}

// -------------------------------------------------------------
// Student Auth & Dispute Management
// -------------------------------------------------------------

export async function fetchAuthStatus(usn: string): Promise<AuthStatus> {
  const res = await fetch(`${API_BASE}/api/auth/status?usn=${encodeURIComponent(usn.trim().toUpperCase())}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to check USN status");
  return res.json();
}

export interface LoginGateResponse {
  ok: boolean;
  require_captcha: boolean;
  server_busy?: boolean;
  retry_after?: number;
  session_id?: string;
  captcha_base64?: string;
  message?: string;
  auth_response?: AuthSession;
}

export async function loginOrRegisterStudent(usn: string, password: string): Promise<LoginGateResponse> {
  const res = await fetch(`${getCaptchaApiBase()}/api/auth/login-or-register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usn: usn.trim().toUpperCase(), password: password.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (data.server_busy) {
    return data;
  }
  if (!res.ok) {
    throw new Error(data.detail || data.message || data.error || "Authentication failed. Check your password.");
  }
  return data;
}

export async function submitUsnDispute(
  usn: string,
  newPassword: string,
  selfieBase64: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/auth/dispute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      usn: usn.trim().toUpperCase(),
      new_password: newPassword.trim(),
      selfie_base64: selfieBase64,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Failed to submit ownership dispute.");
  }
  return data;
}

export async function fetchAdminDisputes(adminKey: string, status?: string): Promise<DisputeRecord[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await fetch(`${API_BASE}/api/admin/disputes${query}`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load USN disputes");
  return res.json();
}

export async function reviewAdminDispute(
  disputeId: number,
  action: "approve" | "reject",
  adminNotes?: string,
  adminKey?: string
): Promise<{ ok: boolean; message: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminKey) headers["X-Admin-Key"] = adminKey;

  const res = await fetch(`${API_BASE}/api/admin/disputes/${disputeId}/review`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action, admin_notes: adminNotes || "" }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to process dispute action");
  return data;
}

export async function fetchAdminLoginLogs(adminKey: string): Promise<LoginLogsData> {
  const res = await fetch(`${API_BASE}/api/admin/login-logs`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load login audit logs");
  return res.json();
}

// -------------------------------------------------------------
// Comparison Tracking & Admin Audit (Admin Only Visibility)
// -------------------------------------------------------------

export interface ComparisonLogEntry {
  id: number;
  viewer_usn?: string;
  viewer_name?: string;
  student1_usn: string;
  student1_name: string;
  student1_branch: string;
  student2_usn: string;
  student2_name: string;
  student2_branch: string;
  compared_at?: string;
  ip_address?: string;
}

export interface ComparisonLogsData {
  total_comparisons: number;
  recent_logs: ComparisonLogEntry[];
  top_targets: { usn: string; name: string; branch: string; count: number }[];
  active_viewers: { usn: string; name: string; count: number }[];
}

export async function logStudentComparison(payload: {
  viewer_usn?: string;
  viewer_name?: string;
  student1_usn: string;
  student1_name?: string;
  student1_branch?: string;
  student2_usn: string;
  student2_name?: string;
  student2_branch?: string;
}): Promise<void> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const token = getStoredStudentToken();
    if (token) headers["X-Student-Token"] = token;

    await fetch(`${API_BASE}/api/compare/log`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking telemetry
  }
}

export async function fetchAdminComparisonLogs(adminKey: string): Promise<ComparisonLogsData> {
  const res = await fetch(`${API_BASE}/api/admin/compare-logs`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load comparison logs");
  return res.json();
}

export async function verifyStudentSession(token?: string): Promise<{
  valid: boolean;
  usn?: string;
  name?: string;
  branch?: string;
  onboarding_completed?: boolean;
  revoked?: boolean;
  networkError?: boolean;
}> {
  const activeToken = token || getStoredStudentToken();
  if (!activeToken) return { valid: false };

  try {
    const res = await fetch(`${API_BASE}/api/auth/verify-session`, {
      headers: { "X-Student-Token": activeToken },
      cache: "no-store",
    });
    if (!res.ok) {
      if (res.status === 401) {
        if (typeof window !== "undefined") {
          clearStoredStudentSession();
        }
        return { valid: false, revoked: true };
      }
      return { valid: false };
    }
    return await res.json();
  } catch {
    // CRUCIAL: On mobile devices, phone sleep, background tab switching, or backend cold start,
    // fetch throws TypeError (Failed to fetch). Do NOT treat this as session revocation!
    return { valid: true, networkError: true };
  }
}

export async function reportMissingUsn(payload: {
  usn: string;
  name?: string;
  branch?: string;
  message?: string;
}): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/missing-usn/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to submit missing USN report");
  }
  return res.json();
}

export async function fetchAdminMissingUsnReports(adminKey: string): Promise<MissingUSNReportRecord[]> {
  const res = await fetch(`${API_BASE}/api/admin/missing-usn`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load missing USN reports");
  return res.json();
}

export async function resolveAdminMissingUsnReport(id: number, adminKey: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/admin/missing-usn/${id}/resolve`, {
    method: "POST",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) throw new Error("Failed to resolve missing USN report");
}

export interface RescrapeRequestRecord {
  id: number;
  usn: string;
  name: string;
  branch: string;
  request_type: "REVALUATION" | "MISSING_SEMESTER" | "RE_EXAM" | "DATA_DELETION" | string;
  target_semester: string;
  subject_codes?: string;
  custom_url?: string;
  vtu_link?: string;
  message?: string;
  status: "pending" | "in_progress" | "resolved" | "rejected" | string;
  created_at?: string;
  resolved_at?: string;
  admin_notes?: string;
  ip_address?: string;
}

export interface RescrapeStatusData {
  has_pending: boolean;
  pending_request?: RescrapeRequestRecord | null;
  last_request?: RescrapeRequestRecord | null;
}

export interface StudentSemesterAudit {
  usn: string;
  name: string;
  branch: string;
  batch?: number;
  has_sem1: boolean;
  has_sem2: boolean;
  semesters_present: string[];
  missing_semesters: string[];
  total_marks: number;
  max_marks: number;
  percentage: number;
  total_backlogs: number;
  sem1_backlogs: number;
  sem2_backlogs: number;
}

export interface SemesterAuditData {
  total_students: number;
  complete_both_sems: number;
  missing_sem2: number;
  missing_sem1: number;
  no_marks: number;
  students: StudentSemesterAudit[];
}

export async function submitRescrapeRequest(
  payload: {
    usn: string;
    name?: string;
    branch?: string;
    request_type: string;
    target_semester?: string;
    subject_codes?: string;
    custom_url?: string;
    vtu_link?: string;
    message?: string;
  },
  token?: string
): Promise<{ ok: boolean; message: string; id: number; request: RescrapeRequestRecord }> {
  const activeToken = token || getStoredStudentToken() || "";

  const baseUrl = getApiBase();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/rescrape/request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(activeToken ? { "X-Student-Token": activeToken } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // If connection failed (e.g. localhost vs 127.0.0.1 loopback difference on Windows), try alternate loopback
    const altUrl = baseUrl.includes("localhost")
      ? baseUrl.replace("localhost", "127.0.0.1")
      : baseUrl.includes("127.0.0.1")
      ? baseUrl.replace("127.0.0.1", "localhost")
      : null;

    if (altUrl) {
      try {
        res = await fetch(`${altUrl}/api/rescrape/request`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(activeToken ? { "X-Student-Token": activeToken } : {}),
          },
          body: JSON.stringify(payload),
        });
      } catch {
        throw new Error("Unable to connect to the server. Please check your backend connection and try again.");
      }
    } else {
      throw new Error("Unable to connect to the server. Please check your backend connection and try again.");
    }
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to submit request");
  }
  return res.json();
}

export async function fetchRescrapeStatus(usn: string): Promise<RescrapeStatusData> {
  const res = await fetch(`${API_BASE}/api/rescrape/status?usn=${encodeURIComponent(usn.trim().toUpperCase())}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    return { has_pending: false, pending_request: null, last_request: null };
  }
  return res.json();
}

export async function fetchAdminRescrapeRequests(
  adminKey: string,
  status?: string
): Promise<RescrapeRequestRecord[]> {
  const url = new URL(`${API_BASE}/api/admin/rescrape-requests`);
  if (status && status !== "all") {
    url.searchParams.set("status", status);
  }
  const res = await fetch(url.toString(), {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load rescrape requests");
  return res.json();
}

export async function actionAdminRescrapeRequest(
  requestId: number,
  action: "resolve" | "reject" | "scrape_now" | "hide_student" | "unhide_student" | "queue_crowdsource",
  adminNotes: string | undefined,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/rescrape-requests/${requestId}/action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify({ action, admin_notes: adminNotes || "" }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || `Failed to perform action ${action}`);
  }
  return res.json();
}

export async function fetchAdminSemesterAudit(adminKey: string): Promise<SemesterAuditData> {
  const res = await fetch(`${API_BASE}/api/admin/semester-audit`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load semester coverage audit");
  return res.json();
}

export async function recalculateCumulativeTotals(
  adminKey: string,
  usn?: string
): Promise<{ ok: boolean; message: string; updated_count: number }> {
  const url = new URL(`${API_BASE}/api/admin/recalculate-cumulative-totals`);
  if (usn) url.searchParams.set("usn", usn.trim().toUpperCase());
  const res = await fetch(url.toString(), {
    method: "POST",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to recalculate cumulative totals");
  }
  return res.json();
}

export async function toggleAdminStudentVisibility(
  usn: string,
  hidden: boolean,
  adminKey: string
): Promise<{ ok: boolean; usn: string; is_hidden: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/students/${encodeURIComponent(usn.trim().toUpperCase())}/visibility?hidden=${hidden}`, {
    method: "PATCH",
    headers: {
      "X-Admin-Key": adminKey,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to update student visibility");
  }
  return res.json();
}

// -------------------------------------------------------------
// On-Demand Student Registration & Live VTU Captcha Extraction
// -------------------------------------------------------------

export interface OnDemandStartResponse {
  ok: boolean;
  server_busy?: boolean;
  retry_after?: number;
  session_id?: string;
  captcha_base64?: string;
  usn: string;
  message?: string;
}

export interface OnDemandRefreshResponse {
  ok: boolean;
  captcha_base64?: string;
  message?: string;
}

export interface OnDemandSubmitResponse {
  ok: boolean;
  status?: "registered" | "authenticated";
  token?: string;
  usn?: string;
  name?: string;
  branch?: string;
  login_count?: number;
  total_marks?: number;
  max_marks?: number;
  percentage?: number;
  reason?: "invalid_captcha" | "not_found" | "not_published" | "session_expired" | "parsing_failed" | "error" | string;
  new_captcha_base64?: string;
  message?: string;
}

export async function startOnDemandRegistration(
  usn: string,
  semester: string = "1",
  semesterLinkId?: number
): Promise<OnDemandStartResponse> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/auth/on-demand/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      usn: usn.trim().toUpperCase(),
      semester,
      semester_link_id: semesterLinkId,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (data.server_busy) {
    return data;
  }
  if (!res.ok) {
    throw new Error(data.detail || data.message || "Failed to connect to VTU portal");
  }
  return data;
}

export async function refreshOnDemandCaptcha(sessionId: string): Promise<OnDemandRefreshResponse> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/auth/on-demand/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to refresh captcha");
  }
  return res.json();
}

export async function submitOnDemandCaptcha(
  sessionId: string,
  captcha: string,
  usn: string,
  password: string
): Promise<OnDemandSubmitResponse> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/auth/on-demand/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      captcha: captcha.trim(),
      usn: usn.trim().toUpperCase(),
      password: password.trim(),
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to submit captcha");
  }
  return res.json();
}

// -------------------------------------------------------------
// Crowdsourced Distributed Scraping Login Gate
// -------------------------------------------------------------

export interface LoginGateSubmitResponse {
  ok: boolean;
  require_captcha: boolean;
  bypassed?: boolean;
  session_id?: string;
  new_captcha_base64?: string;
  fail_count?: number;
  reason?: string;
  message?: string;
  auth_response?: AuthSession;
}

export async function submitLoginGateCaptcha(
  sessionId: string,
  captcha: string,
  usn: string,
  password: string
): Promise<LoginGateSubmitResponse> {
  const res = await fetch(`${getCaptchaApiBase()}/api/auth/gate/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      captcha: captcha.trim(),
      usn: usn.trim().toUpperCase(),
      password: password.trim(),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Failed to submit verification captcha.");
  }
  return data;
}

export interface ScrapeTarget {
  id: number;
  start_usn: string;
  end_usn: string;
  vtu_link: string;
  semester: string;
  status: "PENDING" | "COMPLETED" | string;
  current_usn_index?: string;
  force_update?: boolean;
  created_at?: string;
  completed_at?: string;
}

export async function fetchScrapeTargets(adminKey: string): Promise<ScrapeTarget[]> {
  const res = await fetch(`${API_BASE}/api/admin/scrape-targets`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load scrape targets queue");
  return res.json();
}

export async function createScrapeTarget(
  payload: {
    start_usn: string;
    end_usn: string;
    vtu_link?: string;
    semester?: string;
    semester_link_id?: number;
    force_update?: boolean;
  },
  adminKey: string
): Promise<ScrapeTarget> {
  const res = await fetch(`${API_BASE}/api/admin/scrape-targets`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to create scrape target queue");
  }
  return res.json();
}

export async function deleteScrapeTarget(
  targetId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/scrape-targets/${targetId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete scrape target");
  }
  return res.json();
}

export async function deleteCompareLog(
  logId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/compare-logs/${logId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete comparison log");
  }
  return res.json();
}

export async function deleteLoginLog(
  logId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/login-logs/${logId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete login log");
  }
  return res.json();
}

export async function clearAllAdminLogs(
  logType: "all" | "login" | "compare" | "attendance" = "all",
  adminKey: string
): Promise<{ ok: boolean; message: string; deleted?: Record<string, number> }> {
  const res = await fetch(`${API_BASE}/api/admin/clear-logs?log_type=${logType}`, {
    method: "POST",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to clear logs");
  }
  return res.json();
}


export async function deleteRescrapeRequest(
  requestId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/rescrape-requests/${requestId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete rescrape request");
  }
  return res.json();
}

export async function deleteMissingReport(
  reportId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/missing-reports/${reportId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete missing USN report");
  }
  return res.json();
}

export async function deleteDisputeRecord(
  disputeId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/disputes/${disputeId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete dispute record");
  }
  return res.json();
}

export interface CreditSyncStudent {
  usn: string;
  name: string;
  branch: string;
  comparison_credits: number;
  is_claimed: boolean;
  is_hidden: boolean;
}

export interface CreditSyncResponse {
  ok: boolean;
  total_students: number;
  synced_at: string;
  credits: CreditSyncStudent[];
}

export async function fetchLiveCreditsSync(adminKey: string): Promise<CreditSyncResponse> {
  const res = await fetch(`${API_BASE}/api/admin/credits-sync`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to sync student credits in real-time");
  }
  return res.json();
}

// -------------------------------------------------------------
// Comparison Gate & Captcha API Methods
// -------------------------------------------------------------

export async function compareStudents(
  usn_a: string,
  usn_b: string
): Promise<{ ok: boolean; student1: Student; student2: Student; credits_remaining?: number; is_faculty?: boolean }> {
  const headers: Record<string, string> = {};
  const facultyToken = getStoredFacultyToken();
  if (facultyToken) {
    headers["Authorization"] = `Bearer ${facultyToken}`;
    headers["X-Faculty-Token"] = facultyToken;
  }
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${API_BASE}/api/compare/${encodeURIComponent(usn_a)}/${encodeURIComponent(usn_b)}`, {
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && (data.detail === "CAPTCHA_REQUIRED" || data.detail?.code === "CAPTCHA_REQUIRED")) {
      const err = new Error("CAPTCHA_REQUIRED");
      err.name = "CAPTCHA_REQUIRED";
      throw err;
    }
    throw new Error(data.detail || "Failed to perform comparison");
  }

  return res.json();
}

export async function solveCompareCaptcha(): Promise<{
  ok: boolean;
  session_id: string;
  captcha_base64: string;
  message: string;
}> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${getCaptchaApiBase()}/api/compare/solve-captcha`, {
    method: "POST",
    headers,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to initialize verification captcha");
  }

  return res.json();
}

export async function submitCompareCaptcha(
  sessionId: string,
  captchaCode: string
): Promise<{ ok: boolean; message: string; comparison_credits?: number; reason?: string; new_captcha_base64?: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${getCaptchaApiBase()}/api/compare/submit-captcha`, {
    method: "POST",
    headers,
    body: JSON.stringify({ session_id: sessionId, captcha: captchaCode }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Verification failed");
  }

  return data;
}

export async function cancelCompareCaptcha(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await fetch(`${getCaptchaApiBase()}/api/compare/cancel-captcha`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
      keepalive: true,
    });
  } catch {}
}

export interface SecureStatsData {
  ok: boolean;
  usn: string;
  credits?: number;
  total_credits?: number;
  sgpa?: number;
  cgpa?: number;
  is_hidden?: boolean;
  message?: string;
}

export async function getSecureStats(usn: string, sessionId?: string): Promise<SecureStatsData> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;
  const facultyToken = getStoredFacultyToken();
  if (facultyToken) headers["X-Faculty-Token"] = facultyToken;

  const res = await fetch(`${API_BASE}/api/analytics/secure-stats`, {
    method: "POST",
    headers,
    body: JSON.stringify({ usn, session_id: sessionId }),
  });

  if (res.status === 403) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.detail || "CAPTCHA_REQUIRED");
    err.name = "CAPTCHA_REQUIRED";
    throw err;
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to load academic metrics");
  }

  return res.json();
}

export async function requestAnalyticsCaptcha(targetUsn?: string): Promise<{
  ok: boolean;
  session_id: string;
  captcha_base64: string;
  message: string;
}> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${getCaptchaApiBase()}/api/analytics/request-captcha`, {
    method: "POST",
    headers,
    body: JSON.stringify({ target_usn: targetUsn }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to initialize verification challenge");
  }

  return res.json();
}

export async function submitAnalyticsCaptcha(
  sessionId: string,
  captchaCode: string,
  targetUsn?: string
): Promise<{ ok: boolean; session_id: string; message: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${getCaptchaApiBase()}/api/analytics/submit-captcha`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: sessionId,
      captcha: captchaCode,
      usn: targetUsn ? targetUsn.trim().toUpperCase() : undefined,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.detail || data.message || "Verification failed. Please retry.");
  }

  return data;
}

export interface StudentInsights {
  ok: boolean;
  usn: string;
  views_this_week: number;
  comparisons_this_week: number;
  week_key?: string;
  period: string;
  verified?: boolean;
  verified_at?: string | null;
  custom_views_offset?: number;
  custom_comparisons_offset?: number;
}

export async function fetchStudentInsights(usn: string): Promise<StudentInsights> {
  const headers: Record<string, string> = {};
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${API_BASE}/api/students/${encodeURIComponent(usn)}/insights`, {
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to load profile insights");
  }
  return res.json();
}

export interface AdminInsightsItem {
  usn: string;
  name: string;
  branch: string;
  percentage: number;
  verified: boolean;
  verified_at: string | null;
  views_this_week: number;
  comparisons_this_week: number;
  custom_views_offset: number;
  custom_comparisons_offset: number;
  last_ip: string;
}

export interface AdminInsightsResponse {
  ok: boolean;
  total_verified: number;
  items: AdminInsightsItem[];
}

export async function fetchAdminInsights(
  adminKey: string,
  search?: string
): Promise<AdminInsightsResponse> {
  const params = search && search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
  const res = await fetch(`${API_BASE}/api/admin/insights${params}`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to load admin insights");
  }
  return res.json();
}

export async function updateAdminInsightsOffset(
  adminKey: string,
  usn: string,
  payload: {
    views_offset_delta?: number;
    comparisons_offset_delta?: number;
    set_views_offset?: number;
    set_comparisons_offset?: number;
  }
): Promise<{ ok: boolean; usn: string; custom_views_offset: number; custom_comparisons_offset: number; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/students/${encodeURIComponent(usn)}/insights-offset`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to update insights offset");
  }
  return res.json();
}

export async function cancelOnDemandCaptcha(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await fetch(`${API_BASE}/api/auth/on-demand/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
      keepalive: true,
    });
  } catch {}
}

export async function updateStudentCredits(
  usn: string,
  payload: { amount?: number; set?: number },
  adminKey: string
): Promise<{ ok: boolean; usn: string; comparison_credits: number; message: string }> {
  const res = await fetch(`${API_BASE}/api/admin/students/${encodeURIComponent(usn)}/credits`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to update student comparison credits");
  }

  return res.json();
}

// -------------------------------------------------------------
// Faculty Authentication & Portal APIs
// -------------------------------------------------------------

export interface FacultySession {
  token: string;
  username: string;
  name: string;
  department: string;
}

export interface FacultyLoginResponse {
  ok: boolean;
  require_captcha?: boolean;
  session_id?: string;
  captcha_base64?: string;
  status?: string;
  token?: string;
  faculty?: {
    username: string;
    name: string;
    department: string;
  };
  message?: string;
}

export interface FacultyLoginLogItem {
  id: number;
  faculty_username: string;
  timestamp: string;
  ip_address?: string;
}

export interface FacultyComparisonLogItem {
  id: number;
  faculty_username: string;
  usn_a: string;
  name_a?: string;
  usn_b: string;
  name_b?: string;
  timestamp: string;
}

export interface FacultyAuditsData {
  login_logs: FacultyLoginLogItem[];
  comparison_logs: FacultyComparisonLogItem[];
}

export function getStoredFacultySession(): FacultySession | null {
  if (typeof window === "undefined") return null;
  try {
    const batch = getActiveBatchOrDefault();
    const raw = sessionStorage.getItem(`vtu_faculty_session_${batch}`);
    if (raw) return JSON.parse(raw) as FacultySession;
    return null;
  } catch {
    return null;
  }
}

export function getStoredFacultyToken(): string | null {
  const session = getStoredFacultySession();
  return session ? session.token : null;
}

export function setStoredFacultySession(session: FacultySession): void {
  if (typeof window === "undefined") return;
  try {
    const batch = getActiveBatchOrDefault();
    sessionStorage.setItem(`vtu_faculty_session_${batch}`, JSON.stringify(session));
    localStorage.removeItem("vtu_faculty_session");
  } catch {
    // ignore
  }
}

export function clearStoredFacultySession(): void {
  if (typeof window === "undefined") return;
  try {
    const batch = getActiveBatchOrDefault();
    sessionStorage.removeItem(`vtu_faculty_session_${batch}`);
    sessionStorage.removeItem("vtu_faculty_session");
    localStorage.removeItem("vtu_faculty_session");
  } catch {
    // ignore
  }
}

export async function loginFaculty(
  username: string,
  password: string,
  sessionId?: string,
  captchaSolution?: string
): Promise<FacultyLoginResponse> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/auth/faculty-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: username.trim(),
      password: password.trim(),
      session_id: sessionId,
      captcha_solution: captchaSolution ? captchaSolution.trim() : undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Faculty authentication failed. Please check your credentials.");
  }
  return data;
}

export async function fetchFacultyAnalytics(facultyToken?: string): Promise<BacklogAnalytics> {
  const baseUrl = getApiBase();
  const token = facultyToken || getStoredFacultyToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
    headers["X-Faculty-Token"] = token;
  }
  const res = await fetch(`${baseUrl}/api/faculty/analytics`, {
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to load faculty analytics. Faculty authorization required.");
  }
  return res.json();
}

export async function downloadFacultyCsv(facultyToken?: string): Promise<void> {
  const baseUrl = getApiBase();
  const token = facultyToken || getStoredFacultyToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
    headers["X-Faculty-Token"] = token;
  }
  const res = await fetch(`${baseUrl}/api/faculty/export`, {
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to download CSV export. Forbidden.");
  }
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "vtu_results.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

export async function fetchAdminFacultyAudits(adminKey: string): Promise<FacultyAuditsData> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/faculty-audits`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to fetch faculty audits.");
  }
  return res.json();
}

export interface StudentPortalOption {
  id: number;
  title: string;
  semester: string;
  is_default: boolean;
}

export interface StudentUpdateStartResult {
  ok: boolean;
  server_busy?: boolean;
  retry_after?: number;
  session_id?: string;
  captcha_base64?: string;
  heading?: string;
  message?: string;
}

export interface StudentUpdateSubmitResult {
  ok: boolean;
  message: string;
  reason?: string;
  new_captcha_base64?: string;
}

export async function fetchAvailablePortals(): Promise<StudentPortalOption[]> {
  const baseUrl = getApiBase();
  try {
    const res = await fetch(`${baseUrl}/api/student/available-portals`, {
      cache: "no-store",
    });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export interface StudentUpdateStartParams {
  semesterLinkId?: number | null;
  actionType?: "UPDATE_RECORD" | "DELETE_REQUEST" | "ISSUE_REPORT";
  description?: string;
}

export async function startStudentUpdate(
  params: number | StudentUpdateStartParams,
  token?: string
): Promise<StudentUpdateStartResult> {
  const baseUrl = getCaptchaApiBase();
  const effectiveToken = token || getStoredStudentToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (effectiveToken) {
    headers["X-Student-Token"] = effectiveToken;
  }

  const payload =
    typeof params === "number"
      ? { semester_link_id: params, action_type: "UPDATE_RECORD" }
      : {
          semester_link_id: params.semesterLinkId ?? null,
          action_type: params.actionType || "UPDATE_RECORD",
          description: params.description || null,
        };

  const res = await fetch(`${baseUrl}/api/student/update-record/start`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (data.server_busy) {
    return data;
  }
  if (!res.ok) {
    throw new Error(data.detail || data.message || "Unable to connect to verification portal.");
  }
  return data;
}

export async function refreshStudentUpdateCaptcha(
  sessionId: string
): Promise<{ ok: boolean; captcha_base64?: string; message?: string }> {
  const baseUrl = getCaptchaApiBase();
  const res = await fetch(`${baseUrl}/api/student/update-record/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId }),
  });
  return await res.json();
}

export async function cancelStudentUpdateSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  const baseUrl = getCaptchaApiBase();
  try {
    await fetch(`${baseUrl}/api/student/update-record/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
      keepalive: true,
    });
  } catch {
    // ignore
  }
}

export async function submitStudentUpdateCaptcha(
  sessionId: string,
  captcha: string,
  token?: string,
  actionType: "UPDATE_RECORD" | "DELETE_REQUEST" | "ISSUE_REPORT" = "UPDATE_RECORD",
  description?: string
): Promise<StudentUpdateSubmitResult> {
  const baseUrl = getCaptchaApiBase();
  const effectiveToken = token || getStoredStudentToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (effectiveToken) {
    headers["X-Student-Token"] = effectiveToken;
  }
  const res = await fetch(`${baseUrl}/api/student/update-record/submit`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: sessionId,
      captcha,
      action_type: actionType,
      description,
    }),
  });
  return await res.json();
}

// ============================================================================
// ACADEMIC HUB API HELPERS
// ============================================================================

export interface StudyResource {
  id: number;
  subject_code: string;
  module_number: number;
  title: string;
  description?: string;
  resource_type: "notes" | "pyq" | "question_bank" | "syllabus" | "lab" | string;
  file_url: string;
  contributed_by_usn?: string | null;
  contributor_name?: string | null;
  is_faculty: boolean;
  upvotes: number;
  has_upvoted?: boolean;
  is_verified: boolean;
  year?: number;
  cycle_or_branch?: string;
  scheme?: string;
  source?: "FACULTY_UPLOAD" | "STUDENT_UPLOAD" | "EXTERNAL_SYNC" | string;
  status?: "ACTIVE" | "PENDING_REVIEW" | "DELETED_BY_FACULTY" | "BROKEN" | string;
  source_url?: string | null;
  last_checked_at?: string | null;
  http_status?: number | null;
  last_error?: string | null;
  created_at?: string;
}

export interface StudyResourceInput {
  subject_code: string;
  module_number?: number;
  title: string;
  description?: string;
  resource_type?: string;
  file_url: string;
  contributed_by_usn?: string;
  contributor_name?: string;
  is_faculty?: boolean;
  year?: number;
  cycle_or_branch?: string;
  scheme?: string;
  source_url?: string;
}

export interface StudyResourceUpdateInput {
  title?: string;
  description?: string;
  subject_code?: string;
  module_number?: number;
  resource_type?: string;
  file_url?: string;
  year?: number;
  cycle_or_branch?: string;
  scheme?: string;
  status?: string;
}

export interface VtuCircular {
  id: number;
  title: string;
  vtu_url?: string;
  pdf_url?: string;
  published_date?: string;
  summary_bullet_1: string;
  summary_bullet_2: string;
  category: string;
  created_at?: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  usn?: string;
}

export async function fetchStudyResources(params?: {
  subject_code?: string;
  module_number?: number;
  resource_type?: string;
  search?: string;
  year?: number;
  branch?: string;
  cycle?: string;
  scheme?: string;
  source?: string;
  status?: string;
  cumulative?: boolean;
  include_unverified?: boolean;
  pending_only?: boolean;
  voterId?: string;
  facultyToken?: string;
  adminKey?: string;
}): Promise<StudyResource[]> {
  const baseUrl = getApiBase();
  const q = new URLSearchParams();
  if (params?.subject_code) q.set("subject_code", params.subject_code);
  if (params?.module_number !== undefined && params.module_number !== null) {
    q.set("module_number", params.module_number.toString());
  }
  if (params?.resource_type && params.resource_type !== "all") {
    q.set("resource_type", params.resource_type);
  }
  if (params?.search) q.set("search", params.search);
  if (params?.year) q.set("year", params.year.toString());
  if (params?.branch && params.branch !== "ALL") q.set("branch", params.branch);
  if (params?.cycle && params.cycle !== "ALL") q.set("cycle", params.cycle);
  if (params?.scheme && params.scheme !== "ALL") q.set("scheme", params.scheme);
  if (params?.source && params.source !== "ALL") q.set("source", params.source);
  if (params?.status && params.status !== "ALL") q.set("status", params.status);
  if (params?.cumulative === false) q.set("cumulative", "false");
  if (params?.include_unverified) q.set("include_unverified", "true");
  if (params?.pending_only) q.set("pending_only", "true");

  const headers: Record<string, string> = {};
  if (params?.voterId) headers["X-Voter-Id"] = params.voterId;
  if (params?.facultyToken) headers["X-Faculty-Token"] = params.facultyToken;
  if (params?.adminKey) headers["X-Admin-Key"] = params.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources?${q.toString()}`, {
    cache: "no-store",
    headers,
  });
  if (!res.ok) throw new Error("Failed to fetch study resources");
  return await res.json();
}

export async function updateStudyResource(
  resourceId: number,
  input: StudyResourceUpdateInput,
  options?: { facultyToken?: string; adminKey?: string }
): Promise<StudyResource> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources/${resourceId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to update resource" }));
    throw new Error(err.detail || "Failed to update resource");
  }
  return await res.json();
}

export async function runResourceHealthCheck(
  options?: { facultyToken?: string; adminKey?: string; limit?: number }
): Promise<{ ok: boolean; checked: number; healthy: number; marked_broken: number; recovered: number }> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = {};
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;
  const limit = options?.limit ?? 40;

  const res = await fetch(`${baseUrl}/api/academics/resources/health-check?limit=${limit}`, {
    method: "POST",
    headers,
  });
  if (!res.ok) throw new Error("Failed to run link health check");
  return await res.json();
}

export async function restoreStudyResource(
  resourceId: number,
  options?: { facultyToken?: string; adminKey?: string }
): Promise<{
  ok: boolean;
  restored: boolean;
  broken: boolean;
  status_code?: number | null;
  error?: string | null;
  message?: string;
}> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = {};
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources/${resourceId}/restore`, {
    method: "POST",
    headers,
  });
  if (!res.ok) throw new Error("Failed to restore study resource");
  return await res.json();
}

export async function syncSubjectResourcesFromVtuAdda(
  subjectCode: string,
  options?: {
    facultyToken?: string;
    adminKey?: string;
    autoApprove?: boolean;
    checkLinks?: boolean;
  }
): Promise<{
  ok: boolean;
  subject_code?: string | null;
  found: number;
  inserted: number;
  replaced_broken: number;
  skipped_deleted: number;
  skipped_existing: number;
  skipped_broken: number;
}> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources/sync`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      subject_code: subjectCode.trim().toUpperCase(),
      auto_approve: Boolean(options?.autoApprove),
      check_links: options?.checkLinks ?? false,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to fetch resources for subject" }));
    throw new Error(err.detail || "Failed to fetch resources for subject");
  }
  return await res.json();
}

export async function submitStudyResource(
  input: StudyResourceInput,
  options?: { facultyToken?: string; adminKey?: string }
): Promise<StudyResource> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to submit resource" }));
    throw new Error(err.detail || "Failed to submit resource");
  }
  return await res.json();
}

export async function verifyStudyResource(
  resourceId: number,
  options?: { facultyToken?: string; adminKey?: string }
): Promise<StudyResource> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = {};
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources/${resourceId}/verify`, {
    method: "POST",
    headers,
  });
  if (!res.ok) throw new Error("Failed to verify study resource");
  return await res.json();
}

export async function deleteStudyResource(
  resourceId: number,
  options?: { facultyToken?: string; adminKey?: string }
): Promise<{ success: boolean; message: string }> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = {};
  if (options?.facultyToken) headers["X-Faculty-Token"] = options.facultyToken;
  if (options?.adminKey) headers["X-Admin-Key"] = options.adminKey;

  const res = await fetch(`${baseUrl}/api/academics/resources/${resourceId}`, {
    method: "DELETE",
    headers,
  });
  if (!res.ok) throw new Error("Failed to delete study resource");
  return await res.json();
}

export async function upvoteStudyResource(
  resourceId: number,
  voterId?: string
): Promise<{ success: boolean; upvotes: number; upvoted: boolean }> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = {};
  if (voterId) headers["X-Voter-Id"] = voterId;
  const res = await fetch(`${baseUrl}/api/academics/resources/${resourceId}/upvote`, {
    method: "POST",
    headers,
  });
  if (!res.ok) throw new Error("Failed to upvote resource");
  return await res.json();
}

export async function fetchVtuCirculars(category?: string): Promise<VtuCircular[]> {
  const baseUrl = getApiBase();
  const q = new URLSearchParams();
  if (category && category !== "all") q.set("category", category);
  const res = await fetch(`${baseUrl}/api/academics/circulars?${q.toString()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to fetch VTU circulars");
  return await res.json();
}

export async function subscribeWebPush(input: PushSubscriptionInput): Promise<{ success: boolean; message: string }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/academics/push/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("Failed to subscribe to Web Push");
  return await res.json();
}

export interface PresetAvatar {
  id: number;
  category: string;
  label?: string;
  image_data: string;
  created_at?: string;
}

export async function fetchPresetAvatars(category?: string): Promise<{ ok: boolean; categories: string[]; items: PresetAvatar[] }> {
  const baseUrl = getApiBase();
  const q = new URLSearchParams();
  if (category && category !== "all") q.set("category", category);
  const res = await fetch(`${baseUrl}/api/avatars/presets?${q.toString()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load avatar gallery");
  return await res.json();
}

export async function createAdminPresetAvatar(
  adminKey: string,
  payload: { category: string; label?: string; image_data: string }
): Promise<{ ok: boolean; item: PresetAvatar }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/avatars/presets`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to upload preset avatar");
  }
  return await res.json();
}

export async function deleteAdminPresetAvatar(adminKey: string, presetId: number): Promise<{ ok: boolean }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/avatars/presets/${presetId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete preset avatar");
  }
  return await res.json();
}

export async function deleteAdminAvatarCategory(adminKey: string, category: string): Promise<{ ok: boolean; deleted: number }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/avatars/categories/${encodeURIComponent(category)}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete avatar category");
  }
  return await res.json();
}

export async function deleteAllAdminPresetAvatars(adminKey: string): Promise<{ ok: boolean; deleted: number }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/avatars/presets`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete all preset avatars");
  }
  return await res.json();
}

/**
 * Center-crops and compresses an image file into a lightweight 192x192 WebP/JPEG Data URL (~5-15KB).
 */
export async function compressAvatarImage(file: File, size = 192): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Unsupported or corrupted image file"));
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas not supported"));
          return;
        }
        // Center-crop to square
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        let dataUrl = canvas.toDataURL("image/webp", 0.78);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        }
        resolve(dataUrl);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export async function fetchPublicSettings(): Promise<{
  ok: boolean;
  no_captcha_mode: boolean;
  vtu_use_render_playwright?: boolean;
}> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/settings/public`, { cache: "no-store" });
  if (!res.ok) return { ok: false, no_captcha_mode: false, vtu_use_render_playwright: false };
  const data = await res.json();
  if (typeof data.vtu_use_render_playwright === "boolean") {
    setRenderFallbackForced(data.vtu_use_render_playwright);
  }
  return data;
}

export async function fetchAdminSettings(adminKey: string): Promise<{
  ok: boolean;
  no_captcha_mode: boolean;
  vtu_use_render_playwright?: boolean;
}> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/settings`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to fetch admin settings");
  return await res.json();
}

export async function updateAdminSettings(
  adminKey: string,
  payload: { no_captcha_mode?: boolean; vtu_use_render_playwright?: boolean }
): Promise<{ ok: boolean; no_captcha_mode: boolean; vtu_use_render_playwright?: boolean }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/settings`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to update admin settings");
  const data = await res.json();
  if (typeof data.vtu_use_render_playwright === "boolean") {
    setRenderFallbackForced(data.vtu_use_render_playwright);
  }
  return data;
}

export interface ScraperFallbackAlertItem {
  id: number;
  usn: string;
  mode: string;
  portal_url?: string | null;
  error_message: string;
  http_status?: number | null;
  resolved: boolean;
  created_at?: string | null;
}

export interface VtuFallbackStatus {
  ok: boolean;
  use_render_playwright: boolean;
  is_serverless: boolean;
  unresolved_count: number;
  alerts: ScraperFallbackAlertItem[];
}

export async function fetchVtuFallbackStatus(adminKey: string): Promise<VtuFallbackStatus> {
  const res = await fetch(`${getApiBase()}/api/admin/vtu-fallback/status`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to fetch VTU fallback status");
  const data = await res.json();
  setRenderFallbackForced(Boolean(data.use_render_playwright));
  return data;
}

export async function toggleVtuFallback(
  adminKey: string,
  useRenderPlaywright: boolean
): Promise<{ ok: boolean; use_render_playwright: boolean }> {
  const res = await fetch(`${getApiBase()}/api/admin/vtu-fallback/toggle`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify({ use_render_playwright: useRenderPlaywright }),
  });
  if (!res.ok) throw new Error("Failed to toggle Playwright fallback");
  const data = await res.json();
  setRenderFallbackForced(Boolean(data.use_render_playwright));
  return data;
}

export async function resolveVtuFallbackAlert(
  adminKey: string,
  alertId: number
): Promise<{ ok: boolean; id: number }> {
  const res = await fetch(`${getApiBase()}/api/admin/vtu-fallback/alerts/${alertId}/resolve`, {
    method: "POST",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) throw new Error("Failed to resolve alert");
  return await res.json();
}

export interface AttendanceLogPayload {
  student_name: string;
  branch: string;
  input_mode: "percentage" | "classes";
  attended_classes?: number | null;
  total_classes?: number | null;
  current_attendance: number;
  target_attendance: number;
  action: "skip" | "attend" | "maintain";
  classes_count: number;
  ref_code?: string | null;
}

export interface AttendanceCalcLogItem {
  id: number;
  student_usn?: string | null;
  student_name: string;
  branch: string;
  input_mode: string;
  attended_classes?: number | null;
  total_classes?: number | null;
  current_attendance: number;
  target_attendance: number;
  action: "skip" | "attend" | "maintain" | string;
  classes_count: number;
  ip_address?: string | null;
  created_at?: string | null;
}

export interface AttendanceLogsData {
  total_entries: number;
  logs: AttendanceCalcLogItem[];
}

export interface AttendanceStudentSuggestion {
  name: string;
  branch: string;
}

export async function suggestAttendanceStudent(
  q: string
): Promise<AttendanceStudentSuggestion[]> {
  const clean = q.trim();
  if (clean.length < 2) return [];
  try {
    const baseUrl = getApiBase();
    const res = await fetch(
      `${baseUrl}/api/attendance/suggest-student?q=${encodeURIComponent(clean)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data.suggestions) ? data.suggestions : [];
  } catch {
    return [];
  }
}

export async function verifyAttendanceStudent(
  name: string,
  branch?: string
): Promise<{ exists: boolean; name?: string; branch?: string; error?: boolean }> {
  const clean = name.trim();
  if (clean.length < 2) return { exists: false };
  try {
    const baseUrl = getApiBase();
    const params = new URLSearchParams({ name: clean });
    if (branch && branch.trim()) params.set("branch", branch.trim());
    const res = await fetch(`${baseUrl}/api/attendance/verify-student?${params.toString()}`, {
      cache: "no-store",
    });
    if (!res.ok) return { exists: false, error: true };
    const data = await res.json().catch(() => ({}));
    return {
      exists: Boolean(data.exists),
      name: data.name,
      branch: data.branch,
    };
  } catch {
    return { exists: false, error: true };
  }
}

export async function logAttendanceCalculation(
  payload: AttendanceLogPayload
): Promise<{ ok: boolean; id?: number; deduplicated?: boolean }> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${baseUrl}/api/attendance/log`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to record attendance calculation");
  }
  return res.json();
}

export async function fetchAdminAttendanceLogs(adminKey: string): Promise<AttendanceLogsData> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/attendance-logs`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load attendance logs");
  return res.json();
}

export async function deleteAttendanceLog(
  logId: number,
  adminKey: string
): Promise<{ ok: boolean; message: string }> {
  const baseUrl = getApiBase();
  const res = await fetch(`${baseUrl}/api/admin/attendance-logs/${logId}`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to delete attendance log");
  }
  return res.json();
}

export interface AttendanceShareCredential {
  share_code: string;
  owner_token: string;
}

export interface AttendanceFriendResult {
  id: number;
  friend_name: string;
  branch: string;
  current_attendance: number;
  target_attendance: number;
  action: "skip" | "attend" | "maintain" | string;
  classes_count: number;
  share_code?: string;
  created_at?: string | null;
}

export async function createAttendanceShareInvite(payload: {
  owner_name: string;
  owner_branch: string;
  target_attendance: number;
  owner_classes_count: number;
  owner_action: "skip" | "attend" | "maintain";
}): Promise<{ ok: boolean; share_code: string; owner_token: string; target_attendance: number }> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  const res = await fetch(`${baseUrl}/api/attendance/share`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || "Failed to create share link");
  }
  return res.json();
}

export async function fetchAttendanceShareInbox(
  shares: AttendanceShareCredential[]
): Promise<AttendanceFriendResult[]> {
  const baseUrl = getApiBase();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getStoredStudentToken();
  if (token) headers["X-Student-Token"] = token;

  if (shares.length === 0 && !token) return [];

  try {
    const res = await fetch(`${baseUrl}/api/attendance/share/inbox`, {
      method: "POST",
      headers,
      body: JSON.stringify({ shares }),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data.friends) ? data.friends : [];
  } catch {
    return [];
  }
}






export interface OnboardingPayload {
  github_handle: string;
  linkedin_url: string;
  sunstone_builder_id?: string;
  leetcode_handle?: string;
  codeforces_handle?: string;
  instagram_handle?: string;
  snapchat_handle?: string;
  github_commits_30d?: number;
  leetcode_solved?: number;
  codeforces_rating?: number;
}

export async function submitStudentOnboarding(
  token: string,
  payload: OnboardingPayload
): Promise<Student> {
  const res = await fetch(`${API_BASE}/api/student/onboarding`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Student-Token": token,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.detail || "Failed to save onboarding profile.");
  }
  return data;
}

export async function updateStudentRadarCache(
  token: string,
  usn: string,
  metrics: {
    github_commits_30d?: number;
    leetcode_solved?: number;
    codeforces_rating?: number;
  }
): Promise<void> {
  await fetch(`${API_BASE}/api/student/radar-cache/${encodeURIComponent(usn)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Student-Token": token,
    },
    body: JSON.stringify(metrics),
  });
}

export interface CampusEvent {
  id: string;
  title: string;
  date: string;
  venue: string;
  category: "Hackathon" | "Workshop" | "Meetup";
  isFree: boolean;
  registerUrl: string;
}

export interface EventRsvpPerson {
  usn: string;
  name: string;
  branch: string;
  avatar_pixel_art: string;
  status: "GOING" | "LOOKING_FOR_SQUAD";
  role_tag: string;
}

export interface EventRsvpGroup {
  going_count: number;
  squad_count: number;
  going: EventRsvpPerson[];
  looking_for_squad: EventRsvpPerson[];
}

export async function fetchEventRsvps(): Promise<Record<string, EventRsvpGroup>> {
  const res = await fetch(`${API_BASE}/api/events/rsvps`, { cache: "no-store" });
  if (!res.ok) return {};
  const data = await res.json();
  return data?.events || {};
}

export async function toggleEventRsvp(
  token: string,
  eventId: string,
  status: "GOING" | "LOOKING_FOR_SQUAD" | "NONE",
  roleTag?: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/events/rsvp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify({ event_id: eventId, status, role_tag: roleTag }),
  });
  if (!res.ok) throw new Error("Failed to update RSVP");
}

export async function sendEventSquadInvite(
  token: string,
  payload: { event_id: string; event_title: string; to_usn: string }
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/events/invite`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || "Failed to send invite");
}

export async function fetchEventSquadInvites(token: string) {
  const res = await fetch(`${API_BASE}/api/events/invites`, {
    headers: { "X-Student-Token": token },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  return data?.invites || [];
}

export interface LabsStatusResponse {
  my_vote: string | null;
  winner_revealed: boolean;
  winner_feature_id: string | null;
  counts: Record<string, number> | null;
  total_votes: number;
}

export interface AdminLabsResults {
  winner_revealed: boolean;
  winner_feature_id: string | null;
  total_votes: number;
  counts: Record<string, number>;
  voters: Array<{
    usn: string;
    name: string;
    branch: string;
    feature_id: string;
    created_at: string | null;
  }>;
}

export async function fetchLabsStatus(token?: string): Promise<LabsStatusResponse> {
  const headers: Record<string, string> = {};
  if (token) headers["X-Student-Token"] = token;
  const res = await fetch(`${API_BASE}/api/labs/status`, { headers, cache: "no-store" });
  if (!res.ok) {
    return { my_vote: null, winner_revealed: false, winner_feature_id: null, counts: null, total_votes: 0 };
  }
  return res.json();
}

export async function submitLabsVote(token: string, featureId: string): Promise<{ ok: boolean; my_vote: string }> {
  const res = await fetch(`${API_BASE}/api/labs/vote`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify({ feature_id: featureId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || "Could not submit vote.");
  return data;
}

export async function fetchAdminLabsResults(adminKey: string): Promise<AdminLabsResults> {
  const res = await fetch(`${API_BASE}/api/admin/labs/results`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load Labs vote results.");
  return res.json();
}

export async function setAdminLabsReveal(adminKey: string, revealed: boolean): Promise<{ ok: boolean; winner_revealed: boolean }> {
  const res = await fetch(`${API_BASE}/api/admin/labs/reveal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Admin-Key": adminKey },
    body: JSON.stringify({ revealed }),
  });
  if (!res.ok) throw new Error("Failed to update winner visibility.");
  return res.json();
}

export interface InboxItem {
  id: string;
  kind: "card_game" | "event" | "bunk";
  direction?: "sent" | "received";
  title: string;
  from_usn: string;
  from_name: string;
  from_branch: string;
  link_url: string | null;
  read_at?: string | null;
  created_at: string | null;
}

export interface ChatMessageItem {
  id: number;
  room: string;
  display_mode: "NAME" | "BRANCH" | "ANON";
  sender_label: string;
  message: string;
  link_url: string | null;
  created_at: string | null;
}

export async function fetchStudentInbox(
  token: string
): Promise<{ items: InboxItem[]; unread_count: number }> {
  const res = await fetch(`${API_BASE}/api/inbox`, {
    headers: { "X-Student-Token": token },
    cache: "no-store",
  });
  if (!res.ok) return { items: [], unread_count: 0 };
  const data = await res.json();
  return { items: data?.items || [], unread_count: Number(data?.unread_count || 0) };
}

export async function markInboxRead(token: string): Promise<void> {
  await fetch(`${API_BASE}/api/inbox/mark-read`, {
    method: "POST",
    headers: { "X-Student-Token": token },
  }).catch(() => {});
}

export async function fetchChatMessages(
  room: string
): Promise<{ enabled: boolean; messages: ChatMessageItem[] }> {
  const res = await fetch(`${API_BASE}/api/chat/messages?room=${encodeURIComponent(room)}`, {
    cache: "no-store",
  });
  if (!res.ok) return { enabled: true, messages: [] };
  const data = await res.json();
  return { enabled: data?.enabled !== false, messages: data?.messages || [] };
}

export async function sendChatMessage(
  token: string,
  payload: { room: string; display_mode: "NAME" | "BRANCH" | "ANON"; message: string; link_url?: string }
): Promise<ChatMessageItem> {
  const res = await fetch(`${API_BASE}/api/chat/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || "Failed to send message.");
  return data.message;
}

export async function fetchAdminChatSettings(adminKey: string): Promise<{ enabled: boolean; total_messages: number }> {
  const res = await fetch(`${API_BASE}/api/admin/chat/settings`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load chat settings.");
  return res.json();
}

export async function setAdminChatEnabled(adminKey: string, enabled: boolean): Promise<{ ok: boolean; enabled: boolean }> {
  const res = await fetch(`${API_BASE}/api/admin/chat/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Admin-Key": adminKey },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error("Failed to update chat setting.");
  return res.json();
}

export async function clearAdminChatMessages(adminKey: string): Promise<{ ok: boolean; deleted: number }> {
  const res = await fetch(`${API_BASE}/api/admin/chat/messages?room=ALL_ROOMS`, {
    method: "DELETE",
    headers: { "X-Admin-Key": adminKey },
  });
  if (!res.ok) throw new Error("Failed to clear chat messages.");
  return res.json();
}

export interface GrindTickerEvent {
  id: number;
  usn: string;
  student_name: string;
  event_type: string;
  message: string;
  created_at: string;
}

export async function verifyPotdSolve(
  token: string,
  payload: { title_slug: string; date_ist?: string }
): Promise<{ ok: boolean; potd_streak: number; potd_solved_today: boolean; already_verified?: boolean }> {
  const res = await fetch(`${API_BASE}/api/potd/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || "Could not verify PotD solve.");
  return data;
}

export async function fetchGrindTicker(): Promise<GrindTickerEvent[]> {
  try {
    const res = await fetch(`${API_BASE}/api/radar/ticker`, { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.events) ? data.events : [];
  } catch {
    return [];
  }
}

export interface FocusSessionUser {
  usn: string;
  student_name: string;
  subject_tag: string;
  started_at: string;
  last_ping_at: string;
}

export async function fetchActiveFocus(): Promise<{
  real_count: number;
  ambient_override: number | null;
  users: FocusSessionUser[];
}> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 6000) : null;
  try {
    const res = await fetch(`${API_BASE}/api/focus/active`, {
      cache: "no-store",
      signal: controller?.signal,
    });
    if (!res.ok) return { real_count: 0, ambient_override: null, users: [] };
    const data = await res.json();
    const override =
      typeof data?.ambient_override === "number" ? data.ambient_override : null;
    return {
      real_count: Number(data?.real_count || 0),
      ambient_override: override,
      users: Array.isArray(data?.users) ? data.users : [],
    };
  } catch {
    return { real_count: 0, ambient_override: null, users: [] };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function fetchAdminFocusSettings(adminKey: string): Promise<{
  ambient_override: number | null;
  real_count: number;
  users: FocusSessionUser[];
}> {
  const res = await fetch(`${API_BASE}/api/admin/focus/settings`, {
    headers: { "X-Admin-Key": adminKey },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load focus settings.");
  const data = await res.json();
  return {
    ambient_override: typeof data?.ambient_override === "number" ? data.ambient_override : null,
    real_count: Number(data?.real_count || 0),
    users: Array.isArray(data?.users) ? data.users : [],
  };
}

export async function updateAdminFocusSettings(
  adminKey: string,
  ambientOverride: number | null
): Promise<{ ok: boolean; ambient_override: number | null }> {
  const res = await fetch(`${API_BASE}/api/admin/focus/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Admin-Key": adminKey },
    body: JSON.stringify({ ambient_override: ambientOverride }),
  });
  if (!res.ok) throw new Error("Failed to update focus settings.");
  return res.json();
}

export async function sendFocusHeartbeat(token: string, subjectTag: string): Promise<void> {
  await fetch(`${API_BASE}/api/focus/heartbeat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Student-Token": token },
    body: JSON.stringify({ subject_tag: subjectTag }),
  }).catch(() => {});
}

export async function leaveFocusSession(token: string): Promise<void> {
  await fetch(`${API_BASE}/api/focus/leave`, {
    method: "POST",
    headers: { "X-Student-Token": token },
    keepalive: true,
  }).catch(() => {});
}
