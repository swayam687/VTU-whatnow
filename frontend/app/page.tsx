"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import BranchTabs from "../components/BranchTabs";
import StudentCard from "../components/StudentCard";
import Leaderboard from "../components/Leaderboard";
import BatchPotdCard from "../components/BatchPotdCard";
import GrindTicker from "../components/GrindTicker";
import FocusRoom from "../components/FocusRoom";
import CompareModal from "../components/CompareModal";
import AcademicHub from "../components/AcademicHub";
import BacklogMatrix from "../components/BacklogMatrix";
import AttendanceCalculator from "../components/AttendanceCalculator";
import EventsHub from "../components/EventsHub";
import Navbar from "../components/Navbar";
import StudyBreakHub from "../components/StudyBreakHub";
import BenchmarkPulseHero from "../components/BenchmarkPulseHero";
import {
  Student,
  BranchStat,
  fetchStudents,
  fetchStudent,
  fetchBranches,
  fetchLeaderboard,
  checkBackendHealth,
  fetchPublicSettings,
  getApiBase,
  isUsingVercelCoreApi,
  AuthSession,
  verifyStudentSession,
  getStoredStudentToken,
  getStoredStudentSession,
  setStoredStudentSession,
  clearStoredStudentSession,
} from "../lib/api";
import { BatchId, getActiveBatch, setActiveBatch } from "../lib/batches";
import { BatchGate } from "../components/BatchSelector";
import {
  IconSearch,
  IconClose,
  IconCompare,
  IconShield,
  IconKey,
  IconLock,
  IconBolt,
  IconGrid,
  IconTable,
} from "../components/Icons";
import {
  LayoutGridIcon,
  type LayoutGridIconHandle,
  GraduationCapIcon,
  type GraduationCapIconHandle,
  ChartColumnIcon,
  type ChartColumnIconHandle,
} from "@animateicons/react/lucide";
import DenseStudentTable from "../components/DenseStudentTable";
import {
  cacheStudent,
  getCachedStudent,
  cacheStudentsList,
  getCachedStudentsList,
  getCacheAgeString,
} from "../lib/cache";
import InstallAppModal from "../components/InstallAppModal";
import StudentAuthModal from "../components/StudentAuthModal";
import PixelAvatarModal from "../components/PixelAvatarModal";
import StudentDetailModal, { OriginRect } from "../components/StudentDetailModal";
import OnboardingModal from "../components/OnboardingModal";
import StudentDossierDrawer from "../components/StudentDossierDrawer";
import ConsentBanner from "../components/ConsentBanner";
import PrivacySettingsModal from "../components/PrivacySettingsModal";
import { sfx } from "../lib/sfx";
import FadeContent from "../components/FadeContent";
import DecryptedText from "../components/DecryptedText";
import CursorGrid from "../components/CursorGrid";

export default function Dashboard() {
  const [activeBatch, setActiveBatchState] = useState<BatchId | null>(null);
  const [batchHydrated, setBatchHydrated] = useState(false);
  const [activeBranch, setActiveBranch] = useState("ALL");
  const [students, setStudents] = useState<Student[]>([]);
  const [branchStats, setBranchStats] = useState<Record<string, BranchStat>>({});
  const [toppers, setToppers] = useState<Student[]>([]);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"percentage" | "backlogs" | "usn">("percentage");
  const [loading, setLoading] = useState(true);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [retryingBackend, setRetryingBackend] = useState(false);
  const [retryMessage, setRetryMessage] = useState<string | null>(null);
  const [wakeGuideOpen, setWakeGuideOpen] = useState(false);

  // Student Authentication state (Session-only, resets on browser close)
  const [studentSession, setStudentSession] = useState<AuthSession | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [dossierStudent, setDossierStudent] = useState<Student | null>(null);
  const [isEditRadarOpen, setIsEditRadarOpen] = useState(false);
  const [onboardingSkippedForSession, setOnboardingSkippedForSession] = useState(false);
  const [isCheckingOnboarding, setIsCheckingOnboarding] = useState(false);
  const [tickerRefreshKey, setTickerRefreshKey] = useState(0);

  // View state: 'dashboard' | 'academics' | 'backlogs' | 'attendance'
  const [currentView, setCurrentView] = useState<"dashboard" | "academics" | "backlogs" | "attendance" | "events">("dashboard");
  const handleSelectView = (view: "dashboard" | "academics" | "backlogs" | "attendance" | "events") => {
    setCurrentView(view);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
  const [attendanceInviteRef, setAttendanceInviteRef] = useState<string | null>(null);

  // AnimateIcons ref handles for tactile click micro-animations
  const resultsNavRef = React.useRef<LayoutGridIconHandle>(null);
  const academicsNavRef = React.useRef<GraduationCapIconHandle>(null);
  const backlogsNavRef = React.useRef<ChartColumnIconHandle>(null);

  // Display mode: 'grid' (cards) vs 'table' (dense Linear/Notion style)
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  useEffect(() => {
    try {
      const savedView = localStorage.getItem("vtu_view_mode") as "grid" | "table" | null;
      if (savedView === "grid" || savedView === "table") {
        setViewMode(savedView);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSetViewMode = (mode: "grid" | "table") => {
    sfx.playMechanicalClick();
    setViewMode(mode);
    try {
      localStorage.setItem("vtu_view_mode", mode);
    } catch {
      // ignore
    }
  };

  // Offline / Cache tracking for Student Detail Modal
  const [isDetailCached, setIsDetailCached] = useState(false);
  const [cachedAge, setCachedAge] = useState("");

  // Art Direction: Obsidian Dark Mode vs Clean Light Mode
  const [isObsidian, setIsObsidian] = useState(true);

  useEffect(() => {
    const savedTheme = localStorage.getItem("vtu_theme");
    const obsidian = savedTheme !== "paper";
    setIsObsidian(obsidian);
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", obsidian);
      document.body.className = obsidian ? "theme-obsidian dark" : "theme-paper";
    }
  }, []);

  const handleToggleTheme = () => {
    setIsObsidian((prev) => {
      const next = !prev;
      localStorage.setItem("vtu_theme", next ? "obsidian" : "paper");
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", next);
        document.body.className = next ? "theme-obsidian dark" : "theme-paper";
      }
      return next;
    });
  };

  // Compare state
  const [compareUsns, setCompareUsns] = useState<string[]>([]);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [isComparingLoading, setIsComparingLoading] = useState(false);
  const [compareStudent1, setCompareStudent1] = useState<Student | null>(null);
  const [compareStudent2, setCompareStudent2] = useState<Student | null>(null);
  const [allCollegeStudents, setAllCollegeStudents] = useState<Student[]>([]);

  // Student Detail Modal state
  const [selectedUsn, setSelectedUsn] = useState<string | null>(null);
  const [detailStudent, setDetailStudent] = useState<Student | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [modalOriginRect, setModalOriginRect] = useState<OriginRect | null>(null);

  // User Profile / "This is Me" state
  const [myUsn, setMyUsn] = useState<string>("");
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isPixelModalOpen, setIsPixelModalOpen] = useState(false);

  // Authenticated student record
  const myStudent = useMemo(() => {
    const targetUsn = (studentSession?.usn || myUsn || "").toUpperCase();
    if (!targetUsn) return null;
    return (
      students.find((s) => s.usn.toUpperCase() === targetUsn) ||
      allCollegeStudents.find((s) => s.usn.toUpperCase() === targetUsn) ||
      null
    );
  }, [students, allCollegeStudents, studentSession, myUsn]);

  // Sync public portal flags (including Admin's Playwright fallback switch) on mount/batch switch
  useEffect(() => {
    if (!activeBatch) return;
    fetchPublicSettings().catch(() => {});
  }, [activeBatch]);

  // Restore active batch & authenticated session from localStorage/sessionStorage on mount
  useEffect(() => {
    let initialBatch = getActiveBatch();
    if (typeof window !== "undefined") {
      try {
        const params = new URLSearchParams(window.location.search);
        const attRef = (params.get("att_ref") || "").trim();
        const batchParam = (params.get("b") || "").trim().toUpperCase();
        if (attRef) {
          setAttendanceInviteRef(attRef);
          setCurrentView("attendance");
          if (!initialBatch) {
            const fallbackBatch: BatchId = batchParam === "1RM26" ? "1RM26" : "1RM25";
            setActiveBatch(fallbackBatch);
            initialBatch = fallbackBatch;
          }
          params.delete("att_ref");
          params.delete("b");
          const remaining = params.toString();
          const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ""}${window.location.hash}`;
          window.history.replaceState({}, "", cleanUrl);
        }
      } catch {
        // ignore
      }
    }
    setActiveBatchState(initialBatch);
    setBatchHydrated(true);

    if (initialBatch) {
      try {
        const storedSession = getStoredStudentSession();
        if (storedSession) {
          // Optimistically restore session immediately so mobile users never experience sudden logout
          setStudentSession(storedSession);
          setMyUsn(storedSession.usn);
          if (storedSession.onboarding_completed !== true && initialBatch === "1RM25") {
            setIsCheckingOnboarding(true);
          }

          // Verify session validity with backend in the background
          verifyStudentSession(storedSession.token)
            .then((res) => {
              if (res.revoked) {
                // Password was changed or USN deleted/hidden by admin
                clearStoredStudentSession();
                setStudentSession(null);
                setMyUsn("");
              } else if (res.valid && res.usn) {
                setMyUsn(res.usn);
                if (typeof res.onboarding_completed === "boolean") {
                  setStudentSession((prev) => {
                    if (!prev) return prev;
                    const updated = { ...prev, onboarding_completed: res.onboarding_completed };
                    setStoredStudentSession(updated);
                    return updated;
                  });
                }
              }
            })
            .finally(() => {
              setIsCheckingOnboarding(false);
            });
        }
      } catch {
        // ignore
      }
    }

    const handleBatchEvent = (e: Event) => {
      const next = (e as CustomEvent<BatchId>).detail;
      if (next && next !== activeBatch) {
        setActiveBatchState(next);
      }
    };
    window.addEventListener("vtu:batch-changed", handleBatchEvent);

    // Session state synchronization: clean up session if token is revoked
    const handleRevocation = () => {
      clearStoredStudentSession();
      setStudentSession(null);
      setMyUsn("");
      loadStudentsData(null);
    };

    window.addEventListener("vtu:session-revoked", handleRevocation);

    // Also re-verify on window focus (e.g. user returns to tab)
    const handleFocus = () => {
      const activeToken = getStoredStudentToken();
      if (activeToken) {
        verifyStudentSession(activeToken).then((res) => {
          // CRUCIAL: Only revoke if explicitly revoked (401), NOT on network lag or offline
          if (res.revoked) {
            handleRevocation();
          }
        });
      }
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("vtu:batch-changed", handleBatchEvent);
      window.removeEventListener("vtu:session-revoked", handleRevocation);
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  const handleAuthSuccess = (session: AuthSession) => {
    setStudentSession(session);
    setMyUsn(session.usn);
    setOnboardingSkippedForSession(false);
    // Reload student data with the new auth token
    loadStudentsData(session.token);
    // Pre-cache authenticated student's full marksheet for 0ms instant offline viewing
    fetchStudent(session.usn)
      .then((data) => cacheStudent(data))
      .catch(() => {});
  };

  const handleSignOut = () => {
    clearStoredStudentSession();
    setStudentSession(null);
    setMyUsn("");
    loadStudentsData(null);
  };

  const handleCompareWithMe = async (targetStudent: Student) => {
    if (isComparingLoading) return;
    sfx.playMechanicalClick();
    if (!studentSession?.usn && !myUsn) {
      setIsAuthModalOpen(true);
      return;
    }
    setIsComparingLoading(true);
    try {
      const pool = allCollegeStudents.length > 0 ? allCollegeStudents : students;
      let myProfile = pool.find((s) => s.usn.toUpperCase() === myUsn.toUpperCase());
      if (!myProfile && myUsn) {
        try {
          myProfile = await fetchStudent(myUsn);
        } catch {
          // Fallback
        }
      }
      if (myProfile) {
        setCompareStudent1(myProfile);
        setCompareStudent2(targetStudent);
        setSelectedUsn(null);
        setIsCompareOpen(true);
      } else {
        alert(`Could not find profile for ${myUsn}. Please ensure your marks have been scraped.`);
      }
    } finally {
      setIsComparingLoading(false);
    }
  };

  // Load initial branches & backend health once batch is selected
  const loadBranchData = () => {
    checkBackendHealth().then((isUp) => setBackendOnline(isUp));
    fetchBranches()
      .then((stats) => {
        const map: Record<string, BranchStat> = {};
        stats.forEach((s) => {
          map[s.branch] = s;
        });
        setBranchStats(map);
      })
      .catch((err) => console.error("Error loading branches", err));
  };

  useEffect(() => {
    if (!batchHydrated || !activeBatch) return;
    loadBranchData();
  }, [batchHydrated, activeBatch]);

  const handleBatchChange = (nextBatch: BatchId) => {
    setActiveBatch(nextBatch);
    setActiveBatchState(nextBatch);
    setStudents([]);
    setToppers([]);
    setAllCollegeStudents([]);
    setBranchStats({});
    setSearch("");
    setActiveBranch("ALL");
    setBackendOnline(null);
    setRetryMessage(null);
    setSelectedUsn(null);
    setDetailStudent(null);
    setLoading(true);
    const nextSession = getStoredStudentSession();
    setStudentSession(nextSession);
    setMyUsn(nextSession?.usn || "");
  };

  // Auto-recovery polling when Render free tier backend is spinning up from cold sleep
  useEffect(() => {
    if (backendOnline !== false) return;
    const checkAndRecover = async () => {
      if (document.hidden) return;
      const isUp = await checkBackendHealth();
      if (isUp) {
        setBackendOnline(true);
        setRetryMessage(null);
        setWakeGuideOpen(false);
        loadBranchData();
        loadStudentsData();
      }
    };
    const interval = setInterval(checkAndRecover, 4000);
    const onVisibility = () => {
      if (!document.hidden) checkAndRecover();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [backendOnline]);

  // Load students & leaderboard on branch or sort change (with 0ms local storage cache)
  const loadStudentsData = (authToken?: string | null) => {
    const effectiveToken = authToken !== undefined
      ? (authToken || undefined)
      : (studentSession?.token || getStoredStudentToken() || undefined);

    // 0ms Instant Cache Load: only use cached full directory when authenticated
    if (effectiveToken && students.length === 0) {
      const cached = getCachedStudentsList();
      if (cached && cached.students.length > 0) {
        setStudents(cached.students);
        setLoading(false); // Dashboard shows immediately without waiting for server wakeup!
      }
    } else {
      setLoading(true);
    }

    Promise.all([
      fetchStudents({ branch: activeBranch, search: "", sort: sortBy, token: effectiveToken }),
      fetchLeaderboard({ branch: activeBranch, limit: 5 }),
    ])
      .then(([studentList, topperList]) => {
        setStudents(studentList);
        setToppers(topperList);
        if (effectiveToken && activeBranch === "ALL" && !sortBy && studentList.length > 0) {
          setAllCollegeStudents(studentList);
          cacheStudentsList(studentList);
        }
      })
      .catch((err) => console.error("Error loading data", err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!batchHydrated || !activeBatch) return;
    loadStudentsData();
  }, [batchHydrated, activeBatch, activeBranch, sortBy, studentSession?.token]);

  // Client-side search filtering
  const filteredStudents = useMemo(() => {
    if (!search.trim()) return students;
    const q = search.toLowerCase().trim();
    return students.filter(
      (s) => s.name.toLowerCase().includes(q) || s.usn.toLowerCase().includes(q)
    );
  }, [students, search]);

  // Unauthenticated server-side search fallback: Allows visitors to search ANY crowdsourced student
  const [serverSearchResults, setServerSearchResults] = useState<Student[]>([]);
  useEffect(() => {
    if (studentSession || !search.trim() || search.trim().length < 3) {
      setServerSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      fetchStudents({ search: search.trim(), branch: activeBranch })
        .then((res) => setServerSearchResults(res))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [search, studentSession, activeBranch]);

  // Precompute academic merit & overall ranks across ALL students in current view (before search filtering)
  const { meritRankMap, overallRankMap } = useMemo(() => {
    const sorted = [...students].sort((a, b) => {
      const aClean = a.total_backlogs === 0;
      const bClean = b.total_backlogs === 0;
      if (aClean !== bClean) return aClean ? -1 : 1;
      if (a.percentage !== b.percentage) return b.percentage - a.percentage;
      if (a.total_marks !== b.total_marks) return b.total_marks - a.total_marks;
      return a.usn.localeCompare(b.usn);
    });

    let meritCounter = 0;
    const meritMap = new Map<string, number>();
    const overallMap = new Map<string, number>();

    sorted.forEach((s, idx) => {
      overallMap.set(s.usn, idx + 1);
      if (s.total_backlogs === 0) {
        meritCounter++;
        meritMap.set(s.usn, meritCounter);
      }
    });

    return { meritRankMap: meritMap, overallRankMap: overallMap };
  }, [students]);

  const { myHeroRank, myHeroRankTotal, myHeroRankScope } = useMemo(() => {
    if (!myStudent) {
      return { myHeroRank: undefined, myHeroRankTotal: undefined, myHeroRankScope: undefined };
    }
    const localRank = meritRankMap.get(myStudent.usn) ?? overallRankMap.get(myStudent.usn);
    if (localRank !== undefined) {
      return {
        myHeroRank: localRank,
        myHeroRankTotal: students.length,
        myHeroRankScope: activeBranch === "ALL" ? "Campus" : activeBranch,
      };
    }
    if (allCollegeStudents.length > 0) {
      const sortedCampus = [...allCollegeStudents].sort((a, b) => {
        const aClean = a.total_backlogs === 0;
        const bClean = b.total_backlogs === 0;
        if (aClean !== bClean) return aClean ? -1 : 1;
        if (a.percentage !== b.percentage) return b.percentage - a.percentage;
        if (a.total_marks !== b.total_marks) return b.total_marks - a.total_marks;
        return a.usn.localeCompare(b.usn);
      });
      const idx = sortedCampus.findIndex((s) => s.usn.toUpperCase() === myStudent.usn.toUpperCase());
      if (idx >= 0) {
        return {
          myHeroRank: idx + 1,
          myHeroRankTotal: allCollegeStudents.length,
          myHeroRankScope: "Campus",
        };
      }
    }
    return { myHeroRank: undefined, myHeroRankTotal: undefined, myHeroRankScope: undefined };
  }, [myStudent, meritRankMap, overallRankMap, students.length, activeBranch, allCollegeStudents]);

  const displayStudents = useMemo(() => {
    if (search.trim()) {
      return filteredStudents.length > 0 ? filteredStudents : serverSearchResults;
    }
    if (sortBy === "percentage") {
      return [...students].sort((a, b) => {
        const rankA = overallRankMap.get(a.usn) ?? 999999;
        const rankB = overallRankMap.get(b.usn) ?? 999999;
        return rankA - rankB;
      });
    }
    return students;
  }, [search, students, filteredStudents, serverSearchResults, sortBy, overallRankMap]);

  // Dynamic branch list combining active departments with enrolled students
  const availableBranches = useMemo(() => {
    const activeCore = ["CSE", "DS", "CY", "ISE", "AIML", "ECE"].filter(
      (b) => (branchStats[b]?.total_students || 0) > 0
    );
    const extraBranches = Object.keys(branchStats).filter(
      (b) => b && b !== "ALL" && !activeCore.includes(b) && (branchStats[b]?.total_students || 0) > 0
    );
    return ["ALL", ...(activeCore.length > 0 ? activeCore : ["CSE", "DS", "CY"]), ...extraBranches.sort()];
  }, [branchStats]);

  // Aggregate metrics for hero counter cards
  const heroStats = useMemo(() => {
    // Total students and average from branch stats
    const branchCount = activeBranch === "ALL"
      ? Object.values(branchStats).reduce((sum, b) => sum + b.total_students, 0)
      : (branchStats[activeBranch]?.total_students || 0);

    // If students list is fully populated (e.g. authenticated user with all records), calculate exact metrics
    if (students.length > 5 || (branchCount === 0 && students.length > 0)) {
      const count = students.length;
      const avg = count > 0 ? students.reduce((sum, s) => sum + s.percentage, 0) / count : 0;
      const max = count > 0 ? Math.max(...students.map((s) => s.percentage)) : 0;
      return {
        count,
        avg: Math.round(avg * 10) / 10,
        max: Math.round(max * 10) / 10,
      };
    }

    // Otherwise (public view before login or while loading), use aggregate data from /api/branches
    const count = branchCount > 0 ? branchCount : students.length;
    let avg = 0;
    if (activeBranch === "ALL" && branchCount > 0) {
      avg = Object.values(branchStats).reduce((sum, b) => sum + (b.avg_percentage * b.total_students), 0) / branchCount;
    } else if (branchStats[activeBranch]) {
      avg = branchStats[activeBranch].avg_percentage;
    } else if (students.length > 0) {
      avg = students.reduce((sum, s) => sum + s.percentage, 0) / students.length;
    }
    const max = students.length > 0 ? Math.max(...students.map((s) => s.percentage)) : 0;

    return {
      count,
      avg: Math.round(avg * 10) / 10,
      max: Math.round(max * 10) / 10,
    };
  }, [students, branchStats, activeBranch]);

  // Open detail modal and fetch full marks (with 0ms instant cached load & FLIP shared element transition)
  const handleOpenDetail = async (usn: string, e?: React.MouseEvent) => {
    if (e && e.currentTarget) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setModalOriginRect({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    } else {
      setModalOriginRect(null);
    }

    setSelectedUsn(usn);

    // Step 1: 0ms Local Cache Check (only when authenticated, so logged-out users cannot view cached marksheets)
    const cached = studentSession ? getCachedStudent(usn) : null;
    if (cached) {
      setDetailStudent(cached.student);
      setIsDetailCached(true);
      setCachedAge(getCacheAgeString(cached.timestamp));
      setDetailLoading(false); // Display instantly in 0ms!
    } else {
      setDetailLoading(true);
      setIsDetailCached(false);
      setCachedAge("");
    }

    // Step 2: Background network fetch (Stale-While-Revalidate)
    try {
      const freshData = await fetchStudent(usn);
      setDetailStudent(freshData);
      cacheStudent(freshData); // Update cache for next time
      setIsDetailCached(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      if (!studentSession && (msg.toLowerCase().includes("sign in") || msg.toLowerCase().includes("401"))) {
        setSelectedUsn(null);
        setDetailStudent(null);
        setIsAuthModalOpen(true);
      } else {
        console.warn("Could not fetch fresh student data, offline or server asleep", err);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCloseDetail = () => {
    setSelectedUsn(null);
    setDetailStudent(null);
    setIsDetailCached(false);
    setCachedAge("");
    setModalOriginRect(null);
  };

  // Compare toggle
  const handleToggleCompare = (usn: string) => {
    setCompareUsns((prev) => {
      if (prev.includes(usn)) {
        return prev.filter((u) => u !== usn);
      }
      if (prev.length >= 2) {
        return [prev[0], usn];
      }
      return [...prev, usn];
    });
  };

  // Launch compare modal
  const handleOpenCompare = async () => {
    if (isComparingLoading || compareUsns.length < 2) return;
    if (!studentSession?.usn && !myUsn) {
      sfx.playMechanicalClick();
      setIsAuthModalOpen(true);
      return;
    }
    sfx.playSonarChime();
    setIsComparingLoading(true);
    try {
      const [s1, s2] = await Promise.all([
        fetchStudent(compareUsns[0]),
        fetchStudent(compareUsns[1]),
      ]);
      setCompareStudent1(s1);
      setCompareStudent2(s2);
      setIsCompareOpen(true);
    } catch (err) {
      console.error("Failed to fetch students for comparison", err);
    } finally {
      setIsComparingLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative">
      {/* Interactive Ambient Tech Grid with Click Pulse & Cursor Glow (Dark + Light Mode) */}
      <div className={`fixed inset-0 pointer-events-none z-0 ${isObsidian ? "opacity-55" : "opacity-65"}`}>
        <CursorGrid
          cellSize={38}
          gridStyle="lines"
          gridColor={isObsidian ? "#cbd5e1" : "#64748b"}
          color={isObsidian ? "#e2e8f0" : "#0f172a"}
          lineWidth={1}
          gridOpacity={isObsidian ? 0.12 : 0.08}
          maxOpacity={isObsidian ? 0.32 : 0.24}
          fillOpacity={isObsidian ? 0.04 : 0.03}
          radius={160}
          spotlight={isObsidian ? 0.28 : 0.16}
          clickPulse={true}
          pulseSpeed={240}
          ambient={0}
          edgeFade={0.15}
        />
      </div>

      {/* Navigation (sticky z-40 above all backdrop-blur content) */}
      <div className="sticky top-0 z-40">
        <Navbar
          currentView={currentView}
          onSelectView={handleSelectView}
          isObsidian={isObsidian}
          onToggleTheme={handleToggleTheme}
          studentSession={studentSession}
          onOpenAuth={() => setIsAuthModalOpen(true)}
          onSignOut={handleSignOut}
          activeBatch={activeBatch}
          onBatchChange={handleBatchChange}
        />
      </div>

      <div className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8 pb-20 lg:pb-8 space-y-5 sm:space-y-6">
        {batchHydrated && !activeBatch ? (
          <BatchGate onSelectBatch={handleBatchChange} isObsidian={isObsidian} />
        ) : (
        <>
        {/* Backend Offline Notice (never shown for normal Vercel zero-sleep browsing unless health check genuinely fails) */}
        {backendOnline === false && (!isUsingVercelCoreApi() || retryMessage) && (
          <div className="bg-amber-50 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-900 dark:text-amber-200 text-xs shadow-sm">
            <div className="min-w-0">
              <p className="font-bold text-xs sm:text-sm">Server Offline</p>
              <p className="opacity-85 mt-0.5 break-all">
                {retryMessage || (
                  <>
                    Unable to reach <code className="font-mono text-[11px] bg-amber-100/80 dark:bg-amber-900/50 px-1 py-0.5 rounded">{getApiBase()}</code>. Make sure the backend server is running or waking up.
                  </>
                )}
              </p>
            </div>
            <button
              disabled={retryingBackend}
              onClick={async () => {
                sfx.playMechanicalClick();
                setRetryingBackend(true);
                setRetryMessage(null);
                const targetUrl = getApiBase();
                const isUp = await checkBackendHealth(8000);
                setRetryingBackend(false);
                if (isUp) {
                  setBackendOnline(true);
                  setRetryMessage(null);
                  loadBranchData();
                  loadStudentsData();
                } else {
                  setBackendOnline(false);
                  const isLocal = targetUrl.includes("localhost") || targetUrl.includes("127.0.0.1");
                  if (!isLocal) {
                    setWakeGuideOpen(true);
                  }
                  setRetryMessage(
                    isLocal
                      ? `Still cannot reach ${targetUrl}. Start the local backend server (uvicorn on port 8000) and try again.`
                      : `Still cannot reach ${targetUrl}. Follow the steps to wake the server.`
                  );
                }
              }}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 disabled:cursor-wait text-white font-semibold text-xs rounded-xl transition-colors whitespace-nowrap"
            >
              {retryingBackend ? "Retrying..." : "Retry Connection"}
            </button>
          </div>
        )}

        {/* Wake Server Instruction Modal (shown when hosted backend stays asleep after Retry) */}
        {wakeGuideOpen && backendOnline === false && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <div
              className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
                isObsidian
                  ? "bg-[#0c0e12] border-white/12 text-white"
                  : "bg-white border-slate-200 text-slate-900"
              }`}
            >
              <div className={`px-5 py-4 border-b flex items-start justify-between gap-3 ${isObsidian ? "border-white/10" : "border-slate-100"}`}>
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-amber-500 font-semibold">
                    Server Asleep
                  </p>
                  <h3 className="text-base font-bold tracking-tight mt-0.5">
                    Wake the Backend in 1 Step
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setWakeGuideOpen(false)}
                  className={`px-2 py-1 rounded-lg text-xs font-mono border cursor-pointer ${
                    isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Close
                </button>
              </div>

              <div className="p-5 space-y-4">
                <ol className={`text-xs leading-relaxed space-y-1.5 list-decimal list-inside ${isObsidian ? "text-zinc-300" : "text-slate-700"}`}>
                  <li>Tap <strong>Click Me</strong> below to open the backend link in a new tab.</li>
                  <li>Complete any quick check if shown and wait until you see the screen below.</li>
                  <li>Come back to this tab — your results will reload automatically.</li>
                </ol>

                <div className={`rounded-xl border overflow-hidden ${isObsidian ? "border-white/10 bg-black" : "border-slate-200 bg-slate-950"}`}>
                  <img
                    src="/render-online.png"
                    alt='Expected online response: {"service":"VTU WhatNow API","status":"online"}'
                    className="w-full h-auto block"
                  />
                  <p className="px-3 py-1.5 text-[10px] font-mono text-zinc-400 border-t border-white/10 text-center">
                    Wait until the page matches this image
                  </p>
                </div>

                <div className="space-y-2">
                  <a
                    href={getApiBase()}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.playMechanicalClick()}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-3 rounded-xl text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors"
                  >
                    Click Me — Open Server ↗
                  </a>
                  <button
                    type="button"
                    disabled={retryingBackend}
                    onClick={async () => {
                      sfx.playMechanicalClick();
                      setRetryingBackend(true);
                      const isUp = await checkBackendHealth(8000);
                      setRetryingBackend(false);
                      if (isUp) {
                        setBackendOnline(true);
                        setRetryMessage(null);
                        setWakeGuideOpen(false);
                        loadBranchData();
                        loadStudentsData();
                      }
                    }}
                    className={`w-full py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                      isObsidian
                        ? "border-white/12 text-zinc-200 hover:bg-white/[0.05]"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {retryingBackend ? "Checking..." : "I'm Back — Check Again"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            VIEW 1: VTU Academic Hub (Simulator, Notes & PYQs, Circulars)
        ========================================================================= */}
        {currentView === "academics" && (
          <AcademicHub
            studentSession={studentSession}
            isObsidian={isObsidian}
          />
        )}

        {/* =========================================================================
            VIEW 2: Subject Analytics & Backlog Statistics
        ========================================================================= */}
        {currentView === "backlogs" && (
          <BacklogMatrix
            students={students}
            onSelectStudent={handleOpenDetail}
            isObsidian={isObsidian}
            viewerUsn={studentSession?.usn || null}
          />
        )}

        {currentView === "events" && (
          <EventsHub
            students={students}
            studentSession={studentSession}
            isObsidian={isObsidian}
            onOpenAuth={() => setIsAuthModalOpen(true)}
          />
        )}

        {/* =========================================================================
            VIEW 2B: Attendance Skip & Target Calculator
        ========================================================================= */}
        {currentView === "attendance" && (
          <AttendanceCalculator
            studentSession={studentSession}
            isObsidian={isObsidian}
            onOpenAuth={() => setIsAuthModalOpen(true)}
            inviteRefCode={attendanceInviteRef}
            activeBatch={activeBatch}
          />
        )}

        {/* =========================================================================
            VIEW 3: Standard Dashboard (Cards, Podium, Table)
        ========================================================================= */}
        {currentView === "dashboard" && (
          <>
            {/* Top Benchmark Pulse Hero (replaces the 3 stacked summary/profile/compare cards) */}
            <BenchmarkPulseHero
              isObsidian={isObsidian}
              activeBranch={activeBranch}
              heroStats={heroStats}
              toppers={toppers}
              studentSession={studentSession}
              myStudent={myStudent}
              myRank={myHeroRank}
              myRankTotal={myHeroRankTotal}
              myRankScopeLabel={myHeroRankScope}
              hasCompareTarget={students.length > 0}
              onOpenDetail={handleOpenDetail}
              onCompareWithTopper={() => {
                if (!studentSession) return;
                const topperCandidate =
                  toppers && toppers.length > 0
                    ? toppers[0]
                    : students.find((s) => s.total_backlogs === 0) || students[0];
                if (
                  topperCandidate &&
                  topperCandidate.usn.toUpperCase() !== studentSession.usn.toUpperCase()
                ) {
                  handleCompareWithMe(topperCandidate);
                }
              }}
              onOpenAvatar={() => setIsPixelModalOpen(true)}
              onOpenPrivacy={() => setIsPrivacyModalOpen(true)}
              onSignOut={handleSignOut}
              onOpenAuth={() => setIsAuthModalOpen(true)}
            />

            {/* Department Stream Tabs */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <h2 className="font-bold text-xs uppercase tracking-wider opacity-70">
                  Departments
                </h2>
                <span className="text-[11px] opacity-40">Filter by branch</span>
              </div>
              <BranchTabs
                branches={availableBranches}
                activeBranch={activeBranch}
                onSelect={setActiveBranch}
                branchStats={branchStats}
                isObsidian={isObsidian}
              />
            </section>

            {/* Live "Who's Grinding" Ticker + Daily Batch PotD (1RM25) */}
            {activeBatch === "1RM25" && (
              <>
                <GrindTicker
                  isObsidian={isObsidian}
                  refreshKey={tickerRefreshKey}
                  onSelectUsn={(usn) => {
                    const pool = allCollegeStudents.length > 0 ? allCollegeStudents : students;
                    const found = pool.find((s) => s.usn.toUpperCase() === usn.toUpperCase());
                    if (found) setDossierStudent(found);
                  }}
                />
                <BatchPotdCard
                  isObsidian={isObsidian}
                  token={studentSession?.token}
                  myStudent={myStudent}
                  solvedTodayCount={
                    (allCollegeStudents.length > 0 ? allCollegeStudents : students).filter(
                      (s) => s.potd_solved_today
                    ).length
                  }
                  onOpenAuth={() => setIsAuthModalOpen(true)}
                  onOpenEditRadar={() => setIsEditRadarOpen(true)}
                  onVerified={(usn, streak) => {
                    const mark = (s: Student) =>
                      s.usn.toUpperCase() === usn.toUpperCase()
                        ? { ...s, potd_solved_today: true, potd_streak: streak }
                        : s;
                    setStudents((prev) => prev.map(mark));
                    setAllCollegeStudents((prev) => prev.map(mark));
                    setTickerRefreshKey((k) => k + 1);
                  }}
                />
              </>
            )}

            {/* Top Performers Podium */}
            <Leaderboard
              toppers={toppers}
              allStudents={students}
              branch={activeBranch}
              onSelectStudent={(s, e) => handleOpenDetail(s.usn, e)}
              isObsidian={isObsidian}
            />

            {/* Search & Sort Controls (Unified h-9 baseline alignment) */}
            <div
              className={`flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between p-3 rounded-2xl border transition-all ${
                isObsidian
                  ? "bg-[#0c0e12] border-slate-800/90 text-white"
                  : "bg-white border-slate-200/90 shadow-sm text-slate-900"
              }`}
            >
              <div className="relative flex-1">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search student name or USN (e.g. 1RM25CS..., 1RM25CD...)"
                  className={`w-full h-9 pl-9 pr-24 sm:pr-28 rounded-xl border text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    isObsidian
                      ? "bg-slate-950 border-slate-800 text-white placeholder-slate-500"
                      : "bg-slate-50/70 border-slate-200 text-slate-900"
                  }`}
                />
                <span className="absolute left-3 top-2.5 opacity-40">
                  <IconSearch className="w-4 h-4" />
                </span>
                {search ? (
                  <div className="absolute right-2.5 top-1.5 flex items-center gap-1.5">
                    <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-500/10 text-blue-600 dark:text-cyan-400 border border-blue-500/20">
                      <span className="opacity-60 text-[11px]">USN</span>
                      <DecryptedText
                        text={search.toUpperCase()}
                        speed={30}
                        maxIterations={6}
                        animateOn="view"
                        className="font-mono font-bold"
                      />
                    </span>
                    <button
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setSearch("");
                      }}
                      className="opacity-40 hover:opacity-100 p-1"
                      title="Clear search"
                    >
                      <IconClose className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <span className="absolute right-3 top-2 hidden sm:inline-flex items-center gap-1 text-[10px] font-mono opacity-40 pointer-events-none">
                    <span className="opacity-50">decode:</span>
                    <DecryptedText
                      text="1RM25CS..."
                      speed={50}
                      animateOn="hover"
                      className="font-mono font-medium"
                    />
                  </span>
                )}
              </div>

              {/* Sort Filter & View Mode Toggle (Matched h-9 height) */}
              <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium opacity-60">Sort:</span>
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      sfx.playMechanicalClick();
                      setSortBy(e.target.value as any);
                    }}
                    className={`h-9 text-xs font-semibold rounded-xl border px-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                      isObsidian
                        ? "bg-slate-950 border-slate-800 text-slate-200"
                        : "bg-white border-slate-200 text-slate-700"
                    }`}
                  >
                    <option value="percentage">Highest Percentage</option>
                    <option value="backlogs">Least Backlogs</option>
                    <option value="usn">USN Sequence</option>
                  </select>
                </div>

                {/* Linear-style Grid vs Table View Mode Switcher */}
                <div className="h-9 flex items-center bg-slate-100 dark:bg-white/5 p-0.5 rounded-xl border border-slate-200 dark:border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSetViewMode("grid")}
                    title="Card Grid View"
                    className={`h-full px-2.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                      viewMode === "grid"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <IconGrid className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetViewMode("table")}
                    title="Dense Spreadsheet Table View"
                    className={`h-full px-2.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                      viewMode === "table"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <IconTable className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Table</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Student Cards Grid */}
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs opacity-70 px-1">
                <p>
                  Showing <span className="font-bold">{filteredStudents.length}</span> students
                  {activeBranch !== "ALL" && (
                    <span> in <strong>{activeBranch}</strong></span>
                  )}
                </p>
                {compareUsns.length > 0 && (
                  <p className="text-blue-500 font-medium">
                    {compareUsns.length} selected for comparison
                  </p>
                )}
              </div>

              {loading ? (
                <div className="space-y-4 py-2">
                  {/* Clean Server Warmup Card */}
                  <div
                    className={`p-6 sm:p-8 rounded-2xl border text-center transition-all ${
                      isObsidian
                        ? "bg-[#0d1117] border-white/10 text-slate-100"
                        : "bg-white border-slate-200/90 text-slate-900 shadow-xs"
                    }`}
                  >
                    <div className="flex flex-col items-center justify-center max-w-md mx-auto space-y-3">
                      <div className={`w-11 h-11 rounded-xl flex items-center justify-center border ${
                        isObsidian ? "bg-white/5 border-white/10 text-slate-300" : "bg-slate-50 border-slate-200 text-slate-700"
                      }`}>
                        <IconBolt className="w-5 h-5 animate-pulse" />
                      </div>

                      <div>
                        <h3 className="text-sm sm:text-base font-bold tracking-tight">
                          Connecting to server and compiling ranks
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                          Initial cloud spin-up can take up to 20 seconds. Standings will appear immediately once connected.
                        </p>
                      </div>

                      {/* Hairline Progress Indicator */}
                      <div className="w-36 h-1 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden relative">
                        <div className="h-full bg-slate-900 dark:bg-white w-1/2 rounded-full animate-[pulse_1.5s_ease-in-out_infinite]" />
                      </div>
                    </div>
                  </div>

                  {/* Shimmering Skeleton Cards Grid (matches mobile row & desktop card geometry) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-3.5 w-full">
                    {[...Array(6)].map((_, i) => (
                      <div key={i} className="w-full">
                        {/* Mobile compact row skeleton (< sm) */}
                        <div
                          className={`sm:hidden rounded-2xl border p-3 flex items-center justify-between gap-2.5 animate-pulse w-full ${
                            isObsidian ? "bg-[#0c0e12] border-slate-800/90" : "bg-white border-slate-200/90 shadow-xs"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-[34px] h-[34px] rounded-xl shrink-0 ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className={`h-3.5 w-8 rounded-full ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                                <div className={`h-3.5 w-7 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                              </div>
                              <div className={`h-3 w-32 max-w-[75%] rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/80"}`} />
                              <div className={`h-2.5 w-20 rounded ${isObsidian ? "bg-white/5" : "bg-slate-100"}`} />
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="flex flex-col items-end space-y-1">
                              <div className={`h-3.5 w-11 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/80"}`} />
                              <div className={`h-2.5 w-14 rounded ${isObsidian ? "bg-white/5" : "bg-slate-100"}`} />
                              <div className={`h-4 w-14 rounded-full mt-0.5 ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                            </div>
                            <div className={`w-8 h-8 rounded-xl shrink-0 ${isObsidian ? "bg-white/5" : "bg-slate-100"}`} />
                          </div>
                        </div>

                        {/* Desktop rich card skeleton (>= sm) */}
                        <div
                          className={`hidden sm:flex rounded-3xl border flex-col justify-between p-4 animate-pulse w-full ${
                            isObsidian ? "bg-[#0c0e12] border-slate-800/90" : "bg-white border-slate-200/90 shadow-xs"
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <div className={`w-[38px] h-[38px] rounded-xl shrink-0 ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <div className={`h-4 w-10 rounded-full ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                                    <div className={`h-4 w-8 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                                  </div>
                                  <div className={`h-3.5 w-32 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/80"}`} />
                                  <div className={`h-2.5 w-20 rounded ${isObsidian ? "bg-white/5" : "bg-slate-100"}`} />
                                </div>
                              </div>
                              <div className={`h-8 w-20 rounded-xl shrink-0 ${isObsidian ? "bg-white/5" : "bg-slate-100"}`} />
                            </div>

                            <div className={`grid grid-cols-2 gap-2 my-2.5 p-2.5 rounded-2xl border ${
                              isObsidian ? "bg-slate-900/50 border-slate-800/70" : "bg-slate-50 border-slate-100"
                            }`}>
                              <div className="space-y-1.5 flex flex-col items-center">
                                <div className={`h-2.5 w-16 rounded ${isObsidian ? "bg-white/5" : "bg-slate-200/60"}`} />
                                <div className={`h-4 w-20 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/80"}`} />
                              </div>
                              <div className="space-y-1.5 flex flex-col items-center">
                                <div className={`h-2.5 w-16 rounded ${isObsidian ? "bg-white/5" : "bg-slate-200/60"}`} />
                                <div className={`h-4 w-20 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200/80"}`} />
                              </div>
                            </div>
                          </div>

                          <div className={`pt-2 border-t flex items-center justify-between ${
                            isObsidian ? "border-slate-800/30" : "border-slate-100"
                          }`}>
                            <div className={`h-4 w-16 rounded-full ${isObsidian ? "bg-white/10" : "bg-slate-200/70"}`} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : displayStudents.length === 0 ? (
                <div
                  className={`text-center py-14 rounded-2xl border ${
                    isObsidian
                      ? "bg-[#0d1117] border-white/10 text-slate-400"
                      : "bg-white border-slate-200 text-slate-500"
                  }`}
                >
                  <IconSearch className="w-6 h-6 mx-auto text-slate-400 mb-2" />
                  <p className="font-bold text-sm text-slate-900 dark:text-slate-100">No students found</p>
                  <p className="text-xs opacity-60 mt-0.5">
                    No results match &quot;{search}&quot;. Verify your query or scrape USNs in the Admin portal.
                  </p>
                </div>
              ) : viewMode === "grid" ? (
                <FadeContent
                  key={`grid-${activeBranch}-${sortBy}`}
                  trigger="mount"
                  duration={0.35}
                  blur={false}
                  className="w-full"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-3.5 w-full">
                    {displayStudents.map((s, idx) => (
                      <StudentCard
                        key={s.usn}
                        student={s}
                        rank={meritRankMap.get(s.usn) ?? overallRankMap.get(s.usn)}
                        isSelectedForCompare={compareUsns.includes(s.usn)}
                        onToggleCompare={() => handleToggleCompare(s.usn)}
                        onOpenDetail={(e) => { handleOpenDetail(s.usn, e); }}
                        isObsidian={isObsidian}
                        isMyProfile={s.usn.toUpperCase() === myUsn.toUpperCase()}
                        showCompareHint={idx === 0}
                      />
                    ))}

                    {/* Public Locked Teaser Card */}
                    {!studentSession && (
                      <div
                        onClick={() => {
                          sfx.playMechanicalClick();
                          setIsAuthModalOpen(true);
                        }}
                        className={`col-span-1 sm:col-span-2 lg:col-span-3 p-6 sm:p-7 rounded-2xl sm:rounded-3xl border border-dashed cursor-pointer text-center space-y-3 transition-all hover:border-solid active:scale-[0.99] group ${
                          isObsidian
                            ? "bg-white/[0.02] border-white/15 hover:bg-white/[0.04] text-white"
                            : "bg-slate-50/70 border-slate-300 hover:bg-slate-100/70 text-slate-800"
                        }`}
                      >
                        <div className={`w-10 h-10 mx-auto rounded-xl flex items-center justify-center border transition-transform group-hover:scale-105 ${
                          isObsidian ? "bg-white/5 border-white/10 text-cyan-400" : "bg-white border-slate-200 text-blue-600 shadow-xs"
                        }`}>
                          <IconLock className="w-4 h-4" />
                        </div>
                        <div className="space-y-1">
                          <h3 className="font-bold text-base sm:text-lg tracking-tight">
                            Unlock your academic profile
                          </h3>
                          <p className={`text-xs sm:text-sm max-w-md mx-auto leading-relaxed ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                            Sign in with your USN to see your rank, detailed marks, and compare with peers.
                          </p>
                        </div>
                        <div className="pt-1.5">
                          <button
                            type="button"
                            className="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 shadow-sm inline-flex items-center gap-2 transition-transform active:scale-[0.98] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 dark:focus-visible:ring-cyan-400"
                          >
                            <IconKey className="w-3.5 h-3.5" />
                            <span>Sign In with USN</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </FadeContent>
              ) : (
                <FadeContent
                  key={`table-${activeBranch}-${sortBy}`}
                  trigger="mount"
                  duration={0.35}
                  blur={false}
                  className="space-y-3"
                >
                  <DenseStudentTable
                    students={displayStudents}
                    compareUsns={compareUsns}
                    onToggleCompare={handleToggleCompare}
                    onOpenDetail={handleOpenDetail}
                    myUsn={myUsn}
                    isObsidian={isObsidian}
                    externalMeritRankMap={meritRankMap}
                    externalOverallRankMap={overallRankMap}
                  />

                  {/* Public Locked Teaser Card */}
                  {!studentSession && (
                    <div
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setIsAuthModalOpen(true);
                      }}
                      className={`p-6 sm:p-7 rounded-2xl sm:rounded-3xl border border-dashed cursor-pointer text-center space-y-3 transition-all hover:border-solid active:scale-[0.99] group ${
                        isObsidian
                          ? "bg-white/[0.02] border-white/15 hover:bg-white/[0.04] text-white"
                          : "bg-slate-50/70 border-slate-300 hover:bg-slate-100/70 text-slate-800"
                      }`}
                    >
                      <div className={`w-10 h-10 mx-auto rounded-xl flex items-center justify-center border transition-transform group-hover:scale-105 ${
                        isObsidian ? "bg-white/5 border-white/10 text-cyan-400" : "bg-white border-slate-200 text-blue-600 shadow-xs"
                      }`}>
                        <IconLock className="w-4 h-4" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="font-bold text-base sm:text-lg tracking-tight">
                          Unlock your academic profile
                        </h3>
                        <p className={`text-xs sm:text-sm max-w-md mx-auto leading-relaxed ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                          Sign in with your USN to see your rank, detailed marks, and compare with peers.
                        </p>
                      </div>
                      <div className="pt-1.5">
                        <button
                          type="button"
                          className="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 shadow-sm inline-flex items-center gap-2 transition-transform active:scale-[0.98] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 dark:focus-visible:ring-cyan-400"
                        >
                          <IconKey className="w-3.5 h-3.5" />
                          <span>Sign In with USN</span>
                        </button>
                      </div>
                    </div>
                  )}
                </FadeContent>
              )}
            </div>
          </>
        )}

        </>
        )}

        {/* Study Break Hub: Student-Built Tools & Break Zone */}
        <StudyBreakHub isObsidian={isObsidian} />

        {/* Global Footer */}
        <footer className="pt-8 pb-12 border-t border-slate-200/60 dark:border-white/5 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs opacity-60">
          <p>© {new Date().getFullYear()} VTU WhatNow • Open Student Results Intelligence</p>
          <div className="flex items-center gap-4">
            <Link href="/privacy" className="hover:underline flex items-center gap-1 text-cyan-400">
              <IconShield className="w-3.5 h-3.5" />
              <span>Privacy Policy &amp; Opt-Out</span>
            </Link>
            <Link href="/admin" className="hover:underline">Admin Portal</Link>
          </div>
        </footer>
      </div>

      {/* Floating Comparison Action Bar */}
      {compareUsns.length > 0 && (
        <div className="fixed bottom-16 sm:bottom-6 left-1/2 transform -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-md mx-auto pointer-events-auto">
          <div
            className={`rounded-2xl p-3 shadow-xl flex items-center justify-between gap-2.5 border transition-all ${
              isObsidian
                ? "bg-slate-950/95 border-cyan-500/50 text-white shadow-cyan-950/40"
                : "bg-white/95 border-blue-500/50 text-slate-900 shadow-blue-500/10"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping shrink-0" />
              <div className="text-xs min-w-0">
                <span className="font-bold">{compareUsns.length} / 2</span> Selected
                <p className="text-[10px] opacity-70 truncate font-mono">
                  {compareUsns
                    .map((u) => {
                      const found = (allCollegeStudents.length > 0 ? allCollegeStudents : students).find(
                        (s) => s.usn === u
                      );
                      return found ? `${found.name} (${found.branch})` : u;
                    })
                    .join(" vs ")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => {
                  sfx.playMechanicalClick();
                  setCompareUsns([]);
                }}
                className="px-2 py-1 text-xs opacity-60 hover:opacity-100 transition-opacity cursor-pointer"
              >
                Clear
              </button>
              <button
                disabled={compareUsns.length < 2 || isComparingLoading}
                onClick={handleOpenCompare}
                className={`px-3 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all shrink-0 ${
                  isComparingLoading
                    ? "bg-blue-600/80 text-white cursor-wait pointer-events-none opacity-90 shadow-sm"
                    : compareUsns.length === 2
                    ? "bg-blue-600 hover:bg-blue-700 text-white shadow-sm cursor-pointer active:scale-95"
                    : "bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed"
                }`}
              >
                {isComparingLoading ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin shrink-0" />
                    <span>Loading...</span>
                  </>
                ) : (
                  <>
                    <IconCompare className="w-3.5 h-3.5" />
                    <span>Compare</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compare Modal */}
      {isCompareOpen && compareStudent1 && compareStudent2 && (
        <CompareModal
          student1={compareStudent1}
          student2={compareStudent2}
          allStudents={allCollegeStudents.length > 0 ? allCollegeStudents : students}
          viewer={studentSession ? { usn: studentSession.usn, name: studentSession.name } : myUsn ? { usn: myUsn } : null}
          onClose={() => setIsCompareOpen(false)}
        />
      )}

      {/* Student Marksheet Detail Modal with Smooth Shared Element Transition & Prev/Next Navigation */}
      {(() => {
        const currentIndex =
          selectedUsn && students.length > 0
            ? students.findIndex((s) => s.usn.toUpperCase() === selectedUsn.toUpperCase())
            : -1;
        const prevUsn = currentIndex > 0 ? students[currentIndex - 1]?.usn : null;
        const nextUsn =
          currentIndex >= 0 && currentIndex < students.length - 1
            ? students[currentIndex + 1]?.usn
            : null;

        return (
          <StudentDetailModal
            isOpen={Boolean(selectedUsn)}
            usn={selectedUsn}
            student={detailStudent}
            isLoading={detailLoading}
            isCached={isDetailCached}
            cachedAge={cachedAge}
            myUsn={myUsn}
            studentSession={studentSession}
            originRect={modalOriginRect}
            compareUsns={compareUsns}
            isObsidian={isObsidian}
            isComparingLoading={isComparingLoading}
            onClose={handleCloseDetail}
            onToggleCompare={handleToggleCompare}
            onCompareWithMe={handleCompareWithMe}
            onOpenAuth={() => setIsAuthModalOpen(true)}
            onOpenPixelModal={() => setIsPixelModalOpen(true)}
            onOpenAttendance={() => setCurrentView("attendance")}
            onOpenNotes={() => setCurrentView("academics")}
            onRetry={(u) => handleOpenDetail(u)}
            onNavigatePrev={prevUsn ? () => handleOpenDetail(prevUsn) : undefined}
            onNavigateNext={nextUsn ? () => handleOpenDetail(nextUsn) : undefined}
            hasPrev={Boolean(prevUsn)}
            hasNext={Boolean(nextUsn)}
            currentIndex={currentIndex >= 0 ? currentIndex + 1 : undefined}
            totalStudents={students.length > 0 ? students.length : undefined}
            rank={selectedUsn ? meritRankMap.get(selectedUsn) : undefined}
            overallRank={selectedUsn ? overallRankMap.get(selectedUsn) : undefined}
          />
        );
      })()}

      {/* Mobile Bottom Navigation Bar (Thumb Zone): Results | Hub | Analytics | Profile */}
      <nav
        aria-label="Mobile Navigation"
        className={`lg:hidden fixed bottom-0 left-0 right-0 z-30 backdrop-blur-xl border-t px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] flex items-center justify-around transition-colors touch-manipulation min-h-[3.5rem] ${
          isObsidian
            ? "bg-[#08090a]/90 border-white/10 text-slate-400"
            : "bg-white/90 border-slate-200/80 text-slate-500 shadow-sm"
        }`}
      >
        <button
          onClick={() => {
            resultsNavRef.current?.startAnimation();
            sfx.playMechanicalClick();
            handleSelectView("dashboard");
          }}
          className={`group flex flex-col items-center justify-center py-1 px-3 rounded-lg transition-all duration-150 cursor-pointer select-none touch-manipulation active:scale-[0.92] ${
            currentView === "dashboard"
              ? isObsidian
                ? "text-cyan-400 font-semibold"
                : "text-cyan-600 font-semibold"
              : "opacity-60 hover:opacity-100"
          }`}
        >
          <div className="relative flex items-center justify-center transition-transform duration-150 group-active:scale-95">
            <LayoutGridIcon ref={resultsNavRef} size={20} />
          </div>
          <span className="text-[10px] font-medium tracking-tight mt-1 leading-tight">Results</span>
        </button>

        <button
          onClick={() => {
            academicsNavRef.current?.startAnimation();
            sfx.playSonarChime();
            handleSelectView("academics");
          }}
          className={`group flex flex-col items-center justify-center py-1 px-3 rounded-lg transition-all duration-150 cursor-pointer select-none touch-manipulation active:scale-[0.92] ${
            currentView === "academics"
              ? isObsidian
                ? "text-cyan-400 font-semibold"
                : "text-cyan-600 font-semibold"
              : "opacity-60 hover:opacity-100"
          }`}
        >
          <div className="relative flex items-center justify-center transition-transform duration-150 group-active:scale-95">
            <GraduationCapIcon ref={academicsNavRef} size={20} />
          </div>
          <span className="text-[10px] font-medium tracking-tight mt-1 leading-tight">Hub</span>
        </button>

        <button
          onClick={() => {
            backlogsNavRef.current?.startAnimation();
            sfx.playMechanicalClick();
            handleSelectView("backlogs");
          }}
          className={`group flex flex-col items-center justify-center py-1 px-3 rounded-lg transition-all duration-150 cursor-pointer select-none touch-manipulation active:scale-[0.92] ${
            currentView === "backlogs"
              ? isObsidian
                ? "text-cyan-400 font-semibold"
                : "text-cyan-600 font-semibold"
              : "opacity-60 hover:opacity-100"
          }`}
        >
          <div className="relative flex items-center justify-center transition-transform duration-150 group-active:scale-95">
            <ChartColumnIcon ref={backlogsNavRef} size={20} />
          </div>
          <span className="text-[10px] font-medium tracking-tight mt-1 leading-tight">Analytics</span>
        </button>

        <button
          onClick={() => {
            sfx.playMechanicalClick();
            handleSelectView("attendance");
          }}
          className={`group flex flex-col items-center justify-center py-1 px-2.5 rounded-lg transition-all duration-150 cursor-pointer select-none touch-manipulation active:scale-[0.92] ${
            currentView === "attendance"
              ? isObsidian
                ? "text-cyan-400 font-semibold"
                : "text-cyan-600 font-semibold"
              : "opacity-60 hover:opacity-100"
          }`}
        >
          <div className="relative flex items-center justify-center transition-transform duration-150 group-active:scale-95">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
          </div>
          <span className="text-[10px] font-medium tracking-tight mt-1 leading-tight">Attend</span>
        </button>

        <button
          onClick={() => {
            sfx.playMechanicalClick();
            handleSelectView("events");
          }}
          className={`group flex flex-col items-center justify-center py-1 px-3 rounded-lg transition-all duration-150 cursor-pointer select-none touch-manipulation active:scale-[0.92] ${
            currentView === "events"
              ? isObsidian
                ? "text-cyan-400 font-semibold"
                : "text-cyan-600 font-semibold"
              : "opacity-60 hover:opacity-100"
          }`}
        >
          <div className="relative flex items-center justify-center transition-transform duration-150 group-active:scale-95">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          </div>
          <span className="text-[10px] font-medium tracking-tight mt-1 leading-tight">Events</span>
        </button>
      </nav>

      {/* PWA Install Modal for Mobile */}
      <InstallAppModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
        isObsidian={isObsidian}
      />

      {/* Student Authentication & USN Claim Modal */}
      <StudentAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
        isObsidian={isObsidian}
        initialUsn={myUsn}
      />

      {/* Phase 1: Batchmate Dev Radar Slide-Over Dossier */}
      <StudentDossierDrawer
        student={dossierStudent}
        isObsidian={isObsidian}
        isOwner={Boolean(studentSession && dossierStudent && studentSession.usn.toUpperCase() === dossierStudent.usn.toUpperCase())}
        ownerToken={
          studentSession && dossierStudent && studentSession.usn.toUpperCase() === dossierStudent.usn.toUpperCase()
            ? studentSession.token
            : undefined
        }
        onClose={() => setDossierStudent(null)}
        onCompare={(s) => {
          setDossierStudent(null);
          handleCompareWithMe(s);
        }}
        onOpenMarksheet={(usn) => {
          setDossierStudent(null);
          handleOpenDetail(usn);
        }}
        onEditProfile={() => {
          setIsEditRadarOpen(true);
        }}
        onOpenAttendance={() => setCurrentView("attendance")}
        onOpenNotes={() => setCurrentView("academics")}
      />

      {/* Soft-Reminder Profiles Popup (1RM25 only: shows on every login until all 7 links are filled) + Owner Edit Mode */}
      {studentSession && activeBatch === "1RM25" && (() => {
        const profileSrc = myStudent || dossierStudent;
        const hasAllProfileLinks = Boolean(
          profileSrc?.github_handle?.trim() &&
          profileSrc?.linkedin_url?.trim() &&
          (profileSrc?.sunstone_builder_id?.trim() || profileSrc?.builder_url?.trim()) &&
          profileSrc?.leetcode_handle?.trim() &&
          profileSrc?.codeforces_handle?.trim() &&
          profileSrc?.instagram_handle?.trim() &&
          profileSrc?.snapchat_handle?.trim()
        );
        const needsReminder = !hasAllProfileLinks;
        return (
        <OnboardingModal
          isOpen={
            (!onboardingSkippedForSession && (studentSession.onboarding_completed !== true || (profileSrc !== null && needsReminder))) ||
            isEditRadarOpen
          }
          mandatory={needsReminder && !isEditRadarOpen}
          isFetching={isCheckingOnboarding && !isEditRadarOpen && !profileSrc}
          token={studentSession.token}
          isObsidian={isObsidian}
          initialStudent={profileSrc}
          onClose={() => {
            setIsEditRadarOpen(false);
            if (needsReminder || studentSession.onboarding_completed !== true) {
              setOnboardingSkippedForSession(true);
            }
          }}
          onCompleted={(updated) => {
            setIsEditRadarOpen(false);
            setOnboardingSkippedForSession(true);
            setStudentSession((prev) => {
              if (!prev) return prev;
              const nextSession = { ...prev, onboarding_completed: true };
              setStoredStudentSession(nextSession);
              return nextSession;
            });
            setStudents((prev) =>
              prev.map((s) => (s.usn.toUpperCase() === updated.usn.toUpperCase() ? { ...s, ...updated } : s))
            );
            setDossierStudent((prev) => (prev && prev.usn.toUpperCase() === updated.usn.toUpperCase() ? { ...prev, ...updated } : prev));
          }}
        />
        );
      })()}

      {/* 10x10 Custom Pixel Avatar Studio Modal */}
      {studentSession && (
        <PixelAvatarModal
          isOpen={isPixelModalOpen}
          onClose={() => setIsPixelModalOpen(false)}
          usn={studentSession.usn}
          name={studentSession.name}
          percentage={myStudent?.percentage ?? detailStudent?.percentage ?? 75}
          totalBacklogs={myStudent?.total_backlogs ?? detailStudent?.total_backlogs ?? 0}
          initialPixelArt={
            myStudent?.avatar_pixel_art ||
            (typeof window !== "undefined"
              ? localStorage.getItem(`vtu_avatar_${studentSession.usn.toUpperCase()}`) || ""
              : "")
          }
          isObsidian={isObsidian}
          onAvatarSaved={(savedArt) => {
            setStudents((prev) =>
              prev.map((s) =>
                s.usn.toUpperCase() === studentSession.usn.toUpperCase()
                  ? { ...s, avatar_pixel_art: savedArt }
                  : s
              )
            );
            if (detailStudent && detailStudent.usn.toUpperCase() === studentSession.usn.toUpperCase()) {
              setDetailStudent((prev) => (prev ? { ...prev, avatar_pixel_art: savedArt } : null));
            }
            try {
              localStorage.setItem(`vtu_avatar_${studentSession.usn.toUpperCase()}`, savedArt);
            } catch {}
          }}
        />
      )}

      {/* One-Time Disclaimer & Student Consent Banner */}
      <ConsentBanner
        isObsidian={isObsidian}
        isLoggedIn={Boolean(studentSession)}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onOpenPrivacySettings={() => setIsPrivacyModalOpen(true)}
      />

      {/* Floating "Study With Me" Pomodoro Focus Room (1RM25 only, bottom-left opposite AI bubble) */}
      {activeBatch === "1RM25" && (
        <FocusRoom
          isObsidian={isObsidian}
          token={studentSession?.token}
          myUsn={studentSession?.usn || myUsn}
          onOpenAuth={() => setIsAuthModalOpen(true)}
          onSelectUsn={(usn) => {
            const pool = allCollegeStudents.length > 0 ? allCollegeStudents : students;
            const found = pool.find((s) => s.usn.toUpperCase() === usn.toUpperCase());
            if (found) setDossierStudent(found);
          }}
        />
      )}

      {/* Student Privacy Settings Modal */}
      {studentSession && (
        <PrivacySettingsModal
          isOpen={isPrivacyModalOpen}
          onClose={() => setIsPrivacyModalOpen(false)}
          usn={studentSession.usn}
          studentToken={studentSession.token}
          isObsidian={isObsidian}
          onUpdated={() => {
            fetchStudents({ branch: activeBranch, search, sort: sortBy, token: studentSession.token }).then((res) => setStudents(res));
          }}
        />
      )}
    </div>
  );
}
