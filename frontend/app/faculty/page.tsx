"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import {
  fetchStudent,
  fetchFacultyAnalytics,
  fetchStudents,
  downloadFacultyCsv,
  compareStudents,
  getStoredFacultySession,
  clearStoredFacultySession,
  FacultySession,
  BacklogAnalytics,
  Student,
  Mark,
  fetchStudyResources,
  submitStudyResource,
  verifyStudyResource,
  deleteStudyResource,
  StudyResource,
} from "../../lib/api";
import { sfx } from "../../lib/sfx";
import { getSubjectName } from "../../lib/subjects";
import Identicon from "../../components/Identicon";
import StudentCard from "../../components/StudentCard";
import DenseStudentTable from "../../components/DenseStudentTable";
import StudentDetailModal, { OriginRect } from "../../components/StudentDetailModal";
import BranchTabs from "../../components/BranchTabs";
import CampusGraph from "../../components/CampusGraph";
import FadeContent from "../../components/FadeContent";
import DecryptedText from "../../components/DecryptedText";
import {
  IconSearch,
  IconClose,
  IconGrid,
  IconTable,
  IconCompare,
  IconShield,
  IconDownload,
  IconSun,
  IconMoon,
  IconRotateCcw,
  IconLock,
  IconCheck,
  IconFileText,
  IconPlusSquare,
  IconExternalLink,
  IconTrash,
} from "../../components/Icons";
import {
  cacheStudent,
  getCachedStudent,
  getCacheAgeString,
} from "../../lib/cache";

export default function FacultyPortalPage() {
  const [session, setSession] = useState<FacultySession | null>(null);
  const [analytics, setAnalytics] = useState<BacklogAnalytics | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isObsidian, setIsObsidian] = useState<boolean>(true);

  // Filter & Search States
  const [activeBranch, setActiveBranch] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("percentage");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [facultyTab, setFacultyTab] = useState<"directory" | "graph" | "resources">("directory");
  const [selectedRankBranch, setSelectedRankBranch] = useState<string>("ALL");
  const [academicFilter, setAcademicFilter] = useState<"all" | "at_risk" | "clean_pass" | "hidden">("all");
  const [failureRankMode, setFailureRankMode] = useState<"rate" | "count">("rate");
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Study Resources & Student Moderation States
  const [facultyResources, setFacultyResources] = useState<StudyResource[]>([]);
  const [pendingResources, setPendingResources] = useState<StudyResource[]>([]);
  const [resourcesLoading, setResourcesLoading] = useState<boolean>(false);
  const [resCode, setResCode] = useState<string>("");
  const [resModule, setResModule] = useState<number>(0);
  const [resTitle, setResTitle] = useState<string>("");
  const [resDesc, setResDesc] = useState<string>("");
  const [resType, setResType] = useState<string>("notes");
  const [resUrl, setResUrl] = useState<string>("");
  const [resSubmitting, setResSubmitting] = useState<boolean>(false);
  const [resFeedback, setResFeedback] = useState<string>("");

  // Dynamic branch list from enrolled student records (avoids ghost tabs with 0 students)
  const dynamicBranches = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.branch) set.add(s.branch.toUpperCase());
    });
    return ["ALL", ...Array.from(set).sort()];
  }, [students]);

  // Comparison State
  const [compareUsns, setCompareUsns] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [compareResult, setCompareResult] = useState<{
    student1: Student;
    student2: Student;
  } | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const compareTableRef = useRef<HTMLDivElement>(null);

  // Student Detail Modal state
  const [selectedUsn, setSelectedUsn] = useState<string | null>(null);
  const [detailStudent, setDetailStudent] = useState<Student | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [modalOriginRect, setModalOriginRect] = useState<OriginRect | null>(null);
  const [isDetailCached, setIsDetailCached] = useState(false);
  const [cachedAge, setCachedAge] = useState("");

  // Keyboard shortcut: Press "/" to focus search input (standard Linear/GitHub pattern)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !selectedUsn &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        sfx.playMechanicalClick();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedUsn]);

  useEffect(() => {
    // Check dark mode
    if (typeof window !== "undefined") {
      const isDark =
        document.documentElement.classList.contains("dark") ||
        !document.documentElement.classList.contains("light");
      setIsObsidian(isDark);
    }

    const current = getStoredFacultySession();
    if (!current) {
      setSession(null);
      setLoading(false);
      return;
    }
    setSession(current);

    // 1. Fetch faculty analytics (bypasses privacy filters)
    fetchFacultyAnalytics(current.token)
      .then((data) => setAnalytics(data))
      .catch((err) => {
        const msg = err instanceof Error ? err.message : "Failed to load faculty analytics";
        setError(msg);
      })
      .finally(() => setLoading(false));

    // 2. Fetch ALL students (including hidden profiles) with faculty token
    setStudentsLoading(true);
    fetchStudents({ facultyToken: current.token })
      .then((data) => setStudents(data))
      .catch((err) => console.error("Failed to load students:", err))
      .finally(() => setStudentsLoading(false));
  }, []);

  const handleSignOut = () => {
    sfx.playMechanicalClick();
    clearStoredFacultySession();
    setSession(null);
    window.location.href = "/";
  };

  const handleDownloadCsv = async () => {
    if (!session) return;
    sfx.playMechanicalClick();
    setDownloadingCsv(true);
    setDownloadSuccess(false);
    setError(null);
    try {
      await downloadFacultyCsv(session.token);
      setDownloadSuccess(true);
      sfx.playSonar();
      setTimeout(() => setDownloadSuccess(false), 4000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "CSV download failed";
      setError(msg);
    } finally {
      setDownloadingCsv(false);
    }
  };

  const handleRefreshData = async () => {
    if (!session || isRefreshing) return;
    sfx.playMechanicalClick();
    setIsRefreshing(true);
    setError(null);
    try {
      const [analyticsData, studentsData] = await Promise.all([
        fetchFacultyAnalytics(session.token),
        fetchStudents({ facultyToken: session.token }),
      ]);
      setAnalytics(analyticsData);
      setStudents(studentsData);
      sfx.playSonar();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to refresh faculty data";
      setError(msg);
    } finally {
      setIsRefreshing(false);
    }
  };

  const loadFacultyResources = async () => {
    setResourcesLoading(true);
    try {
      const [allList, pendingList] = await Promise.all([
        fetchStudyResources({ include_unverified: true }),
        fetchStudyResources({ pending_only: true }),
      ]);
      setFacultyResources(allList);
      setPendingResources(pendingList);
    } catch {
      // ignore
    } finally {
      setResourcesLoading(false);
    }
  };

  useEffect(() => {
    if (session?.token && facultyTab === "resources") {
      loadFacultyResources();
    }
  }, [session, facultyTab]);

  const handleFacultyUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resCode.trim() || !resTitle.trim() || !resUrl.trim()) return;
    setResSubmitting(true);
    setResFeedback("");
    try {
      sfx.playSonarChime();
      await submitStudyResource(
        {
          subject_code: resCode.trim().toUpperCase(),
          module_number: resModule,
          title: resTitle.trim(),
          description: resDesc.trim() || undefined,
          resource_type: resType,
          file_url: resUrl.trim(),
          contributor_name: session?.name || "Faculty",
          is_faculty: true,
        },
        { facultyToken: session?.token }
      );
      setResFeedback("✅ Resource published directly to student Academic Hub!");
      setResTitle("");
      setResDesc("");
      setResUrl("");
      await loadFacultyResources();
    } catch (err: unknown) {
      setResFeedback("❌ " + (err instanceof Error ? err.message : "Failed to publish resource"));
    } finally {
      setResSubmitting(false);
    }
  };

  const handleVerifyStudentResource = async (id: number) => {
    sfx.playSonarChime();
    try {
      await verifyStudyResource(id, { facultyToken: session?.token });
      await loadFacultyResources();
    } catch {
      // ignore
    }
  };

  const handleDeleteResource = async (id: number) => {
    if (!confirm("Are you sure you want to remove this resource?")) return;
    sfx.playMechanicalClick();
    try {
      await deleteStudyResource(id, { facultyToken: session?.token });
      await loadFacultyResources();
    } catch {
      // ignore
    }
  };

  // Toggle compare selection for a student
  const handleToggleCompare = async (usn: string) => {
    sfx.playMechanicalClick();
    const cleanUsn = usn.trim().toUpperCase();

    let nextCompare: string[];
    if (compareUsns.includes(cleanUsn)) {
      nextCompare = compareUsns.filter((u) => u !== cleanUsn);
      setCompareUsns(nextCompare);
      if (nextCompare.length < 2) {
        setCompareResult(null);
      }
      return;
    } else {
      if (compareUsns.length >= 2) {
        // Replace second student
        nextCompare = [compareUsns[0], cleanUsn];
      } else {
        nextCompare = [...compareUsns, cleanUsn];
      }
      setCompareUsns(nextCompare);
    }

    if (nextCompare.length === 2 && session) {
      setComparing(true);
      setCompareError(null);
      try {
        const res = await compareStudents(nextCompare[0], nextCompare[1]);
        if (res.student1 && res.student2) {
          setCompareResult({ student1: res.student1, student2: res.student2 });
          sfx.playSonar();
          setTimeout(() => {
            compareTableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 100);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Comparison failed";
        setCompareError(msg);
      } finally {
        setComparing(false);
      }
    }
  };

  const handleClearCompare = () => {
    sfx.playMechanicalClick();
    setCompareUsns([]);
    setCompareResult(null);
    setCompareError(null);
  };

  const handleSwapCompare = async () => {
    if (compareUsns.length !== 2 || !compareResult) return;
    sfx.playMechanicalClick();
    const swappedUsns = [compareUsns[1], compareUsns[0]];
    setCompareUsns(swappedUsns);
    setCompareResult({
      student1: compareResult.student2,
      student2: compareResult.student1,
    });
  };

  // Filtered & Sorted Student List (Includes all hidden / deleted students)
  const filteredStudents = useMemo(() => {
    let result = [...students];

    // Branch filter
    if (activeBranch !== "ALL") {
      result = result.filter((s) => s.branch?.toUpperCase() === activeBranch.toUpperCase());
    }

    // Academic Standing Filter (All / At-Risk Backlogs / Clean Pass / Hidden)
    if (academicFilter === "at_risk") {
      result = result.filter((s) => (s.total_backlogs || 0) > 0);
    } else if (academicFilter === "clean_pass") {
      result = result.filter((s) => (s.total_backlogs || 0) === 0);
    } else if (academicFilter === "hidden") {
      result = result.filter((s) => s.is_hidden);
    }

    // Search filter (Name or USN)
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      result = result.filter(
        (s) =>
          (s.name && s.name.toLowerCase().includes(q)) ||
          (s.usn && s.usn.toLowerCase().includes(q))
      );
    }

    // Sort
    if (sortBy === "usn") {
      result.sort((a, b) => a.usn.localeCompare(b.usn));
    } else if (sortBy === "total_marks") {
      result.sort((a, b) => (b.total_marks || 0) - (a.total_marks || 0));
    } else if (sortBy === "backlogs") {
      result.sort((a, b) => (a.total_backlogs || 0) - (b.total_backlogs || 0));
    } else {
      result.sort((a, b) => (b.percentage || 0) - (a.percentage || 0));
    }

    return result;
  }, [students, activeBranch, academicFilter, search, sortBy]);

  // Modal navigation
  const currentIndex = useMemo(() => {
    if (!selectedUsn) return -1;
    return filteredStudents.findIndex((s) => s.usn.toUpperCase() === selectedUsn.toUpperCase());
  }, [selectedUsn, filteredStudents]);

  const prevUsn = currentIndex > 0 ? filteredStudents[currentIndex - 1]?.usn : null;
  const nextUsn =
    currentIndex >= 0 && currentIndex < filteredStudents.length - 1
      ? filteredStudents[currentIndex + 1]?.usn
      : null;

  // Open detail modal and fetch full unredacted marks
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

    // 1. 0ms local cache check
    const cached = getCachedStudent(usn);
    if (cached) {
      setDetailStudent(cached.student);
      setIsDetailCached(true);
      setCachedAge(getCacheAgeString(cached.timestamp));
      setDetailLoading(false);
    } else {
      setDetailLoading(true);
      setIsDetailCached(false);
      setCachedAge("");
    }

    // 2. Fresh network fetch using faculty token so hidden profiles are unredacted
    try {
      const freshData = await fetchStudent(usn, undefined, session?.token);
      setDetailStudent(freshData);
      cacheStudent(freshData);
      setIsDetailCached(false);
    } catch (err) {
      console.warn("Could not fetch fresh student detail for faculty:", err);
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

  // Branch statistics for department tabs
  const branchStats = useMemo(() => {
    const stats: Record<string, any> = {};
    dynamicBranches.forEach((b) => {
      const bStudents =
        b === "ALL" ? students : students.filter((s) => s.branch?.toUpperCase() === b);
      const total = bStudents.length;
      const avg = total > 0 ? bStudents.reduce((acc, s) => acc + s.percentage, 0) / total : 0;
      stats[b] = {
        branch: b,
        total_students: total,
        avg_percentage: avg,
        highest_percentage: total > 0 ? Math.max(...bStudents.map((s) => s.percentage)) : 0,
        lowest_percentage: total > 0 ? Math.min(...bStudents.map((s) => s.percentage)) : 0,
        total_backlogs: bStudents.reduce((acc, s) => acc + (s.total_backlogs || 0), 0),
      };
    });
    return stats;
  }, [students, dynamicBranches]);

  // Branch student counts for tabs
  const branchCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: students.length };
    dynamicBranches.forEach((b) => {
      if (b !== "ALL") {
        counts[b] = students.filter((s) => s.branch?.toUpperCase() === b).length;
      }
    });
    return counts;
  }, [students, dynamicBranches]);

  // Unified Comparison Maps & Subjects
  const s1MarksMap = useMemo(() => {
    const map = new Map<string, Mark>();
    (compareResult?.student1?.marks || []).forEach((m) => map.set(m.subject_code, m));
    return map;
  }, [compareResult?.student1]);

  const s2MarksMap = useMemo(() => {
    const map = new Map<string, Mark>();
    (compareResult?.student2?.marks || []).forEach((m) => map.set(m.subject_code, m));
    return map;
  }, [compareResult?.student2]);

  // Sort subjects: Sem 1 at top, then Sem 2, then Sem 3... within same semester by subject code
  const allSubjectCodes = useMemo(() => {
    const s1Map = new Map<string, Mark>();
    (compareResult?.student1?.marks || []).forEach((m) => s1Map.set(m.subject_code.toUpperCase(), m));
    const s2Map = new Map<string, Mark>();
    (compareResult?.student2?.marks || []).forEach((m) => s2Map.set(m.subject_code.toUpperCase(), m));

    const set = new Set<string>();
    (compareResult?.student1?.marks || []).forEach((m) => set.add(m.subject_code.toUpperCase()));
    (compareResult?.student2?.marks || []).forEach((m) => set.add(m.subject_code.toUpperCase()));

    return Array.from(set).sort((codeA, codeB) => {
      const mA = s1Map.get(codeA) || s2Map.get(codeA);
      const mB = s1Map.get(codeB) || s2Map.get(codeB);
      const semA = parseInt(String(mA?.semester || "1").replace(/\D/g, ""), 10) || 1;
      const semB = parseInt(String(mB?.semester || "1").replace(/\D/g, ""), 10) || 1;
      if (semA !== semB) return semA - semB;
      return codeA.localeCompare(codeB);
    });
  }, [compareResult]);

  // Delta stats
  const pctDiff = compareResult
    ? compareResult.student1.percentage - compareResult.student2.percentage
    : 0;
  const marksDiff = compareResult
    ? (compareResult.student1.total_marks || 0) - (compareResult.student2.total_marks || 0)
    : 0;

  // Active deadliest subjects list for failure rankings (supports sorting by fail_rate or fail_count)
  const activeSubjectList = useMemo(() => {
    if (!analytics) return [];
    let list =
      selectedRankBranch === "ALL"
        ? [...analytics.overall_deadliest_subjects]
        : [...(analytics.branches.find((b) => b.branch === selectedRankBranch)?.top_failed_subjects || [])];

    if (failureRankMode === "rate") {
      list.sort((a, b) => (b.fail_rate || 0) - (a.fail_rate || 0) || (b.fail_count || 0) - (a.fail_count || 0));
    } else {
      list.sort((a, b) => (b.fail_count || 0) - (a.fail_count || 0) || (b.fail_rate || 0) - (a.fail_rate || 0));
    }
    return list;
  }, [analytics, selectedRankBranch, failureRankMode]);

  // If not authenticated as faculty, show clean redirect prompt
  if (!loading && !session) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4 bg-slate-950 text-white font-sans">
        <div className="max-w-md w-full p-6 sm:p-8 rounded-3xl border border-white/10 bg-slate-900/90 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 mx-auto flex items-center justify-center">
            <IconLock className="w-6 h-6 text-cyan-400" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">Faculty Authentication Required</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            The Faculty Portal provides elevated access to unredacted academic records, cross-branch analytics, and CSV exports. Please sign in via the Faculty tab on the home portal.
          </p>
          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs transition-colors"
            >
              ← Return to Main Portal &amp; Sign In
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      className={`min-h-screen font-sans transition-colors duration-200 ${
        isObsidian ? "bg-[#07090e] text-slate-100" : "bg-[#f8fafc] text-slate-900"
      }`}
    >
      {/* Sleek Faculty Header */}
      <header
        className={`sticky top-0 z-40 backdrop-blur-md border-b transition-colors ${
          isObsidian ? "bg-[#07090e]/85 border-slate-800/80" : "bg-white/85 border-slate-200"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          {/* Brand & Portal Badge */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <Link
              href="/"
              className="font-black text-sm sm:text-base tracking-tight hover:opacity-80 transition-opacity flex items-center gap-1 shrink-0"
            >
              <span className="hidden sm:inline">VTU WhatNow</span>
              <span className="sm:hidden font-extrabold">WhatNow</span>
            </Link>
            <span
              className={`hidden md:inline-flex text-[10px] sm:text-xs font-bold px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full border whitespace-nowrap ${
                isObsidian
                  ? "bg-cyan-950/40 text-cyan-300 border-cyan-800/50"
                  : "bg-cyan-50 text-cyan-700 border-cyan-200"
              }`}
            >
              Faculty Portal • 100% Unredacted
            </span>
            <span
              className={`md:hidden text-[10px] font-bold px-1.5 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${
                isObsidian
                  ? "bg-cyan-950/40 text-cyan-300 border-cyan-800/50"
                  : "bg-cyan-50 text-cyan-700 border-cyan-200"
              }`}
            >
              Faculty
            </span>
          </div>

          {/* Header Action Tools */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Live Refresh Data Button */}
            <button
              onClick={handleRefreshData}
              disabled={isRefreshing}
              title="Refresh live campus directory and backlog analytics"
              className={`p-2 rounded-xl border text-xs transition-all cursor-pointer disabled:opacity-50 ${
                isObsidian
                  ? "bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800"
                  : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <IconRotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin text-cyan-400" : ""}`} />
            </button>

            {/* Compact Native Download CSV Button */}
            <button
              onClick={handleDownloadCsv}
              disabled={downloadingCsv}
              title="Download unredacted student marksheet CSV"
              className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs disabled:opacity-50 shrink-0 ${
                downloadSuccess
                  ? "bg-emerald-600 text-white"
                  : isObsidian
                  ? "bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30"
                  : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200"
              }`}
            >
              {downloadingCsv ? (
                <IconRotateCcw className="w-3.5 h-3.5 animate-spin" />
              ) : downloadSuccess ? (
                <IconCheck className="w-3.5 h-3.5" />
              ) : (
                <IconDownload className="w-3.5 h-3.5" />
              )}
              <span className="font-bold hidden sm:inline">
                {downloadingCsv ? "Exporting..." : downloadSuccess ? "Downloaded" : "Export CSV"}
              </span>
              <span className="font-bold sm:hidden">
                {downloadingCsv ? "..." : downloadSuccess ? "Done" : "CSV"}
              </span>
              <span className="text-[10px] opacity-70 font-mono hidden md:inline">
                ({students.length})
              </span>
            </button>

            {/* Dark / Light Toggle */}
            <button
              onClick={() => {
                const nextDark = !isObsidian;
                setIsObsidian(nextDark);
                if (typeof document !== "undefined") {
                  document.documentElement.classList.toggle("dark", nextDark);
                  document.documentElement.classList.toggle("light", !nextDark);
                }
              }}
              title="Toggle Theme"
              className={`p-2 rounded-xl border text-xs transition-all cursor-pointer ${
                isObsidian
                  ? "bg-slate-900 border-slate-800 text-amber-400 hover:bg-slate-800"
                  : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {isObsidian ? <IconMoon className="w-3.5 h-3.5" /> : <IconSun className="w-3.5 h-3.5" />}
            </button>

            {/* Sign Out */}
            <button
              onClick={handleSignOut}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-all cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-6 sm:space-y-8">
        {/* Error notification banner if any */}
        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold flex items-center justify-between">
            <span className="flex items-center gap-2">
              <IconShield className="w-4 h-4 shrink-0 text-rose-400" />
              {error}
            </span>
            <button onClick={() => setError(null)} className="opacity-70 hover:opacity-100 font-bold p-1">
              ✕
            </button>
          </div>
        )}

        {/* Faculty Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <button
            onClick={() => {
              sfx.playMechanicalClick();
              setFacultyTab("directory");
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
              facultyTab === "directory"
                ? isObsidian
                  ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                  : "bg-slate-900 text-white font-bold"
                : isObsidian
                ? "text-slate-400 hover:text-slate-200 hover:bg-slate-900/60"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            }`}
          >
            <IconGrid className="w-3.5 h-3.5" />
            <span>Directory &amp; Analytics</span>
          </button>

          <button
            onClick={() => {
              sfx.playSonarChime();
              setFacultyTab("graph");
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
              facultyTab === "graph"
                ? isObsidian
                  ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                  : "bg-slate-900 text-white font-bold"
                : isObsidian
                ? "text-slate-400 hover:text-slate-200 hover:bg-slate-900/60"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span>Campus Graph Topology</span>
          </button>

          <button
            onClick={() => {
              sfx.playMechanicalClick();
              setFacultyTab("resources");
            }}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
              facultyTab === "resources"
                ? isObsidian
                  ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                  : "bg-slate-900 text-white font-bold"
                : isObsidian
                ? "text-slate-400 hover:text-slate-200 hover:bg-slate-900/60"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            }`}
          >
            <IconFileText className="w-3.5 h-3.5" />
            <span>Study Resources &amp; Moderation</span>
            {pendingResources.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold animate-pulse">
                {pendingResources.length} review
              </span>
            ) : facultyResources.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-slate-800 text-slate-300 font-bold">
                {facultyResources.length}
              </span>
            ) : null}
          </button>
        </div>

        {facultyTab === "graph" ? (
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-950">
            <CampusGraph
              students={students}
              onSelectStudent={handleOpenDetail}
              isObsidian={isObsidian}
            />
          </div>
        ) : facultyTab === "resources" ? (
          <div className="space-y-6">
            {/* 1. STUDENT SUBMISSION REVIEW QUEUE (Review, Accept or Reject) */}
            <div className={`p-5 sm:p-6 rounded-3xl border transition-all ${
              pendingResources.length > 0
                ? isObsidian
                  ? "bg-amber-950/20 border-amber-500/30 shadow-lg shadow-amber-950/10"
                  : "bg-amber-50/70 border-amber-300 shadow-sm"
                : isObsidian
                ? "bg-slate-900/50 border-slate-800"
                : "bg-white border-slate-200"
            }`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase border bg-amber-500/15 text-amber-400 border-amber-500/30">
                      Faculty Verification Queue
                    </span>
                    <span className="text-xs font-mono font-bold text-amber-300">
                      {pendingResources.length} {pendingResources.length === 1 ? "submission" : "submissions"} awaiting review
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-100 mt-1">
                    Student-Submitted Notes &amp; PYQs for Approval
                  </h3>
                  <p className="text-xs text-slate-400">
                    Review student uploads before they appear on the student portal. Click &quot;View Resource&quot; to inspect the document or Drive link, then choose <strong>Accept &amp; Publish</strong> or <strong>Reject &amp; Delete</strong>.
                  </p>
                </div>
              </div>

              {resourcesLoading ? (
                <div className="py-6 text-center text-xs text-slate-500 animate-pulse">
                  Checking for pending student uploads...
                </div>
              ) : pendingResources.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-2xl bg-slate-950/40">
                  ✅ No pending student uploads. All student submissions have been reviewed and approved or rejected!
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingResources.map((item) => (
                    <div
                      key={item.id}
                      className={`p-4 rounded-2xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                        isObsidian ? "bg-slate-950 border-amber-500/30" : "bg-white border-amber-200 shadow-xs"
                      }`}
                    >
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                            {item.subject_code}
                          </span>
                          <span className="text-[10px] text-slate-400 font-semibold">
                            {item.module_number > 0 ? `Module ${item.module_number}` : "Full Course"}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-slate-500">
                            {item.resource_type.replace("_", " ")}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            ⏳ Pending Faculty Review
                          </span>
                        </div>

                        <div className="font-bold text-sm text-slate-100">{item.title}</div>
                        {item.description && (
                          <div className="text-xs text-slate-400 leading-relaxed">{item.description}</div>
                        )}

                        <div className="text-[11px] text-slate-400 font-mono flex items-center gap-2">
                          <span>Submitted by: <strong className="text-slate-300">{item.contributor_name}</strong></span>
                          {item.contributed_by_usn && (
                            <span className="text-cyan-400">({item.contributed_by_usn})</span>
                          )}
                        </div>
                      </div>

                      {/* Action buttons: View Resource, Accept (Verify), Reject (Delete) */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-800">
                        <a
                          href={item.file_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 border border-cyan-500/30 transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <IconExternalLink className="w-3.5 h-3.5" />
                          <span>View Resource</span>
                        </a>

                        <button
                          onClick={() => handleVerifyStudentResource(item.id)}
                          className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 text-slate-950 hover:bg-emerald-400 shadow-md shadow-emerald-500/20 transition-all cursor-pointer flex items-center gap-1.5"
                          title="Accept and publish to student portal"
                        >
                          <IconCheck className="w-3.5 h-3.5" />
                          <span>Accept &amp; Publish</span>
                        </button>

                        <button
                          onClick={() => handleDeleteResource(item.id)}
                          className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 border border-rose-500/30 transition-all cursor-pointer flex items-center gap-1.5"
                          title="Reject and delete submission"
                        >
                          <IconTrash className="w-3.5 h-3.5" />
                          <span>Reject &amp; Delete</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2. Upload Google Drive / Resource Form */}
            <div className={`p-5 sm:p-6 rounded-3xl border ${
              isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
            }`}>
              <div className="mb-4">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase border bg-cyan-500/10 text-cyan-400 border-cyan-500/20">
                  Faculty Official Publisher
                </span>
                <h3 className="text-base sm:text-lg font-bold text-slate-100 mt-1">
                  Publish Curated Notes, PYQs &amp; Google Drive Hub
                </h3>
                <p className="text-xs text-slate-400">
                  Resources uploaded here are automatically verified and badged with &quot;Verified Faculty&quot; on the student Academic Hub.
                </p>
              </div>

              {resFeedback && (
                <div className={`mb-4 p-3 rounded-2xl text-xs font-semibold ${
                  resFeedback.startsWith("✅")
                    ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400"
                    : "bg-rose-500/10 border border-rose-500/20 text-rose-400"
                }`}>
                  {resFeedback}
                </div>
              )}

              <form onSubmit={handleFacultyUpload} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Subject Code *</label>
                    <input
                      type="text"
                      placeholder="e.g. 21CS51"
                      value={resCode}
                      onChange={(e) => setResCode(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl font-mono uppercase border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                      required
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Module Scope</label>
                    <select
                      value={resModule}
                      onChange={(e) => setResModule(parseInt(e.target.value))}
                      className={`w-full px-3 py-2 rounded-xl border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                    >
                      <option value={0}>Full Course (Modules 1-5)</option>
                      <option value={1}>Module 1</option>
                      <option value={2}>Module 2</option>
                      <option value={3}>Module 3</option>
                      <option value={4}>Module 4</option>
                      <option value={5}>Module 5</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Resource Category</label>
                    <select
                      value={resType}
                      onChange={(e) => setResType(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                    >
                      <option value="notes">Lecture Notes</option>
                      <option value="pyq">Previous Year Papers (PYQ)</option>
                      <option value="question_bank">Question Bank / Formula Sheet</option>
                      <option value="syllabus">Syllabus Breakdown</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="font-semibold block mb-1 text-slate-400">Heading / Title *</label>
                  <input
                    type="text"
                    placeholder="e.g. Software Engineering Complete Question Bank &amp; Agile Lecture Notes"
                    value={resTitle}
                    onChange={(e) => setResTitle(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border ${
                      isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                    }`}
                    required
                  />
                </div>

                <div>
                  <label className="font-semibold block mb-1 text-slate-400">Description / Syllabus Coverage</label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Verified syllabus coverage according to 2022 scheme. Includes unit test model answers and repeated question markings."
                    value={resDesc}
                    onChange={(e) => setResDesc(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border ${
                      isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                    }`}
                  />
                </div>

                <div>
                  <label className="font-semibold block mb-1 text-slate-400">Google Drive / Cloud Folder Link *</label>
                  <input
                    type="url"
                    placeholder="https://drive.google.com/drive/folders/..."
                    value={resUrl}
                    onChange={(e) => setResUrl(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border ${
                      isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                    }`}
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={resSubmitting}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-all cursor-pointer shadow-md shadow-cyan-500/20"
                >
                  {resSubmitting ? "Publishing..." : "Publish Official Resource"}
                </button>
              </form>
            </div>

            {/* 3. Manage & Delete Live Published Materials */}
            {(() => {
              const publishedResources = facultyResources.filter((r) => r.is_verified);
              return (
                <div className={`p-5 sm:p-6 rounded-3xl border ${
                  isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
                }`}>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                        <span>Live Published Student &amp; Faculty Materials</span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                          {publishedResources.length} live
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400">
                        These resources are actively visible to all students on the Academic Hub. Faculty can delete any item at any time.
                      </p>
                    </div>
                  </div>

                  {resourcesLoading ? (
                    <div className="py-8 text-center text-xs text-slate-500 animate-pulse">
                      Loading live materials...
                    </div>
                  ) : publishedResources.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      No live materials published yet. Use the publisher form above or accept student submissions.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {publishedResources.map((item) => (
                        <div
                          key={item.id}
                          className={`p-4 rounded-2xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                            isObsidian ? "bg-slate-950 border-slate-800/80" : "bg-slate-50 border-slate-200"
                          }`}
                        >
                          <div className="space-y-1 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                                {item.subject_code}
                              </span>
                              <span className="text-[10px] text-slate-400 font-semibold">
                                {item.module_number > 0 ? `Module ${item.module_number}` : "Full Course"}
                              </span>
                              <span className="text-[10px] uppercase font-bold text-slate-500">
                                {item.resource_type.replace("_", " ")}
                              </span>
                              {item.is_faculty ? (
                                <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                  Verified Faculty
                                </span>
                              ) : (
                                <span className="text-[10px] text-cyan-400 bg-cyan-500/10 px-1.5 py-0.5 rounded font-mono">
                                  Approved Student Note ({item.contributor_name})
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-sm text-slate-200">{item.title}</div>
                            {item.description && (
                              <div className="text-xs text-slate-400">{item.description}</div>
                            )}
                            <a
                              href={item.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline pt-1"
                            >
                              <span>Open Resource Link</span>
                              <IconExternalLink className="w-3 h-3" />
                            </a>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() => handleDeleteResource(item.id)}
                              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 border border-rose-500/30 transition-all cursor-pointer flex items-center gap-1.5"
                              title="Delete this resource from the platform"
                            >
                              <IconTrash className="w-3.5 h-3.5" />
                              <span>Delete Resource</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        ) : (
          <>
        {/* ========================================================================= */}
        {/* ATTACHED SIDE-BY-SIDE COMPARISON TABLE (Unified Synchronous Scroll) */}
        {/* ========================================================================= */}
        {compareResult && (
          <section
            ref={compareTableRef}
            className={`rounded-3xl p-4 sm:p-6 border transition-all scroll-mt-20 ${
              isObsidian
                ? "bg-[#0b0e14] border-cyan-800/40 text-white shadow-xl shadow-cyan-950/20"
                : "bg-white border-cyan-200 text-slate-900 shadow-md"
            }`}
          >
            {/* Top Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
                    Side-by-Side Comparison Matrix
                  </span>
                </div>
                <h3 className="text-base sm:text-xl font-bold tracking-tight">
                  {compareResult.student1.name || compareResult.student1.usn} vs{" "}
                  {compareResult.student2.name || compareResult.student2.usn}
                </h3>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  onClick={handleSwapCompare}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    isObsidian
                      ? "bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800"
                      : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  ⇄ Swap
                </button>
                <button
                  onClick={handleClearCompare}
                  className="px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-all cursor-pointer"
                >
                  ✕ Clear Comparison
                </button>
              </div>
            </div>

            {/* Student Comparison Header Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 my-4">
              {/* Student A Card */}
              <div
                className={`p-3.5 sm:p-4 rounded-2xl border ${
                  isObsidian ? "bg-cyan-950/20 border-cyan-800/40" : "bg-cyan-50/60 border-cyan-200"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <Identicon
                    usn={compareResult.student1.usn}
                    percentage={compareResult.student1.percentage}
                    totalBacklogs={compareResult.student1.total_backlogs}
                    customPixelArt={compareResult.student1.avatar_pixel_art}
                    size={40}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300">
                        Student A
                      </span>
                      {compareResult.student1.is_hidden && (
                        <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1">
                          <IconLock className="w-2.5 h-2.5" />
                          Hidden
                        </span>
                      )}
                    </div>
                    <h4 className="font-bold text-sm sm:text-base mt-1 truncate">
                      {compareResult.student1.name || compareResult.student1.usn}
                    </h4>
                    <p className="font-mono text-[11px] opacity-70">
                      {compareResult.student1.usn} • {compareResult.student1.branch}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-lg sm:text-xl font-black font-mono text-cyan-400">
                      {compareResult.student1.percentage.toFixed(1)}%
                    </span>
                    <p className="text-[10px] opacity-60 font-mono">
                      {compareResult.student1.total_marks}/{compareResult.student1.max_marks} pts
                    </p>
                    <p className="text-[10px] font-mono font-semibold text-emerald-400 mt-0.5">
                      SGPA: {compareResult.student1.sgpa ? compareResult.student1.sgpa.toFixed(2) : (compareResult.student1.cgpa ? compareResult.student1.cgpa.toFixed(2) : (compareResult.student1.percentage / 9.5).toFixed(2))}
                      <span className="opacity-60 font-normal ml-1">({compareResult.student1.credits_earned ?? (compareResult.student1.total_backlogs === 0 ? 20 : 15)} Cr)</span>
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 pt-2 border-t border-slate-800/40 flex items-center justify-between text-xs">
                  <span className="opacity-70 text-[11px]">Backlog Status:</span>
                  <span
                    className={`font-bold font-mono text-[11px] px-2 py-0.5 rounded-full ${
                      compareResult.student1.total_backlogs > 0
                        ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                        : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    {compareResult.student1.total_backlogs > 0
                      ? `${compareResult.student1.total_backlogs} Pending`
                      : "0 (All Clear)"}
                  </span>
                </div>
              </div>

              {/* Student B Card */}
              <div
                className={`p-3.5 sm:p-4 rounded-2xl border ${
                  isObsidian ? "bg-indigo-950/20 border-indigo-800/40" : "bg-indigo-50/60 border-indigo-200"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <Identicon
                    usn={compareResult.student2.usn}
                    percentage={compareResult.student2.percentage}
                    totalBacklogs={compareResult.student2.total_backlogs}
                    customPixelArt={compareResult.student2.avatar_pixel_art}
                    size={40}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                        Student B
                      </span>
                      {compareResult.student2.is_hidden && (
                        <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1">
                          <IconLock className="w-2.5 h-2.5" />
                          Hidden
                        </span>
                      )}
                    </div>
                    <h4 className="font-bold text-sm sm:text-base mt-1 truncate">
                      {compareResult.student2.name || compareResult.student2.usn}
                    </h4>
                    <p className="font-mono text-[11px] opacity-70">
                      {compareResult.student2.usn} • {compareResult.student2.branch}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-lg sm:text-xl font-black font-mono text-indigo-400">
                      {compareResult.student2.percentage.toFixed(1)}%
                    </span>
                    <p className="text-[10px] opacity-60 font-mono">
                      {compareResult.student2.total_marks}/{compareResult.student2.max_marks} pts
                    </p>
                    <p className="text-[10px] font-mono font-semibold text-emerald-400 mt-0.5">
                      SGPA: {compareResult.student2.sgpa ? compareResult.student2.sgpa.toFixed(2) : (compareResult.student2.cgpa ? compareResult.student2.cgpa.toFixed(2) : (compareResult.student2.percentage / 9.5).toFixed(2))}
                      <span className="opacity-60 font-normal ml-1">({compareResult.student2.credits_earned ?? (compareResult.student2.total_backlogs === 0 ? 20 : 15)} Cr)</span>
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 pt-2 border-t border-slate-800/40 flex items-center justify-between text-xs">
                  <span className="opacity-70 text-[11px]">Backlog Status:</span>
                  <span
                    className={`font-bold font-mono text-[11px] px-2 py-0.5 rounded-full ${
                      compareResult.student2.total_backlogs > 0
                        ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                        : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    {compareResult.student2.total_backlogs > 0
                      ? `${compareResult.student2.total_backlogs} Pending`
                      : "0 (All Clear)"}
                  </span>
                </div>
              </div>
            </div>

            {/* Performance Lead Strip */}
            <div
              className={`p-2.5 sm:p-3 rounded-xl border flex flex-wrap items-center justify-around gap-2 text-center text-xs mb-4 ${
                isObsidian ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
              }`}
            >
              <div>
                <span className="opacity-50 text-[9px] font-bold uppercase tracking-wider block">
                  Percentage Lead
                </span>
                <span className="font-mono font-bold text-xs sm:text-sm">
                  {pctDiff > 0 ? (
                    <span className="text-cyan-400">
                      {compareResult.student1.name || "Student A"} ahead by +{pctDiff.toFixed(1)}%
                    </span>
                  ) : pctDiff < 0 ? (
                    <span className="text-indigo-400">
                      {compareResult.student2.name || "Student B"} ahead by +{Math.abs(pctDiff).toFixed(1)}%
                    </span>
                  ) : (
                    <span className="opacity-60">Equal Percentage</span>
                  )}
                </span>
              </div>
              <div className="h-6 w-px bg-slate-300 dark:bg-slate-800 hidden sm:block" />
              <div>
                <span className="opacity-50 text-[9px] font-bold uppercase tracking-wider block">
                  Total Marks Lead
                </span>
                <span className="font-mono font-bold text-xs sm:text-sm">
                  {marksDiff > 0 ? (
                    <span className="text-cyan-400">+{marksDiff} Marks (Student A)</span>
                  ) : marksDiff < 0 ? (
                    <span className="text-indigo-400">+{Math.abs(marksDiff)} Marks (Student B)</span>
                  ) : (
                    <span className="opacity-60">Equal Total Marks</span>
                  )}
                </span>
              </div>
            </div>

            {/* Unified Synchronized Table: Both Students Scroll Together */}
            <div className="space-y-2">
              <h4 className="font-bold text-xs sm:text-sm">
                Subject-by-Subject Breakdown ({allSubjectCodes.length} Subjects)
              </h4>

              {allSubjectCodes.length === 0 ? (
                <div className="p-6 text-center text-xs opacity-60 border rounded-2xl">
                  No subject records found for these students.
                </div>
              ) : (
                <div
                  className={`border rounded-2xl overflow-hidden divide-y ${
                    isObsidian ? "border-slate-800 divide-slate-800/80" : "border-slate-200 divide-slate-100"
                  }`}
                >
                  {/* Table Header (Desktop) */}
                  <div
                    className={`hidden sm:grid grid-cols-12 gap-2 p-3 text-[10px] font-bold uppercase tracking-wider ${
                      isObsidian ? "bg-slate-900/80 text-slate-400" : "bg-slate-100/70 text-slate-500"
                    }`}
                  >
                    <div className="col-span-5">Subject</div>
                    <div className="col-span-3 text-center text-cyan-400">
                      {compareResult.student1.name || "Student A"} (A)
                    </div>
                    <div className="col-span-3 text-center text-indigo-400">
                      {compareResult.student2.name || "Student B"} (B)
                    </div>
                    <div className="col-span-1 text-right">Lead</div>
                  </div>

                  {/* Scrollable Synchronized Subject Rows */}
                  <div className="max-h-96 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/70">
                    {allSubjectCodes.map((code) => {
                      const m1 = s1MarksMap.get(code);
                      const m2 = s2MarksMap.get(code);
                      const rawName = m1?.subject_name || m2?.subject_name;
                      const subjectName = getSubjectName(code, rawName);
                      const score1 = m1 ? m1.total : null;
                      const score2 = m2 ? m2.total : null;
                      const lead = score1 !== null && score2 !== null ? score1 - score2 : null;

                      return (
                        <div
                          key={code}
                          className={`p-3 sm:grid sm:grid-cols-12 sm:gap-2 sm:items-center transition-colors ${
                            isObsidian ? "hover:bg-slate-900/40" : "hover:bg-slate-50/60"
                          }`}
                        >
                          {/* Subject Code & Name */}
                          <div className="col-span-5 mb-2 sm:mb-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-bold">{code}</span>
                              {(m1?.semester || m2?.semester) && (
                                <span
                                  className={`text-[9px] px-1.5 py-0.5 rounded border ${
                                    isObsidian
                                      ? "bg-slate-800 text-slate-400 border-slate-700"
                                      : "bg-slate-100 text-slate-500 border-slate-200"
                                  }`}
                                >
                                  Sem {m1?.semester || m2?.semester}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] opacity-75 line-clamp-1 mt-0.5 font-medium">
                              {subjectName || `Course ${code}`}
                            </p>
                          </div>

                          {/* Student A Marks */}
                          <div
                            className={`col-span-3 flex sm:flex-col items-center justify-between sm:justify-center p-2 sm:p-0 rounded-xl mb-1 sm:mb-0 ${
                              isObsidian ? "bg-cyan-950/20 sm:bg-transparent" : "bg-cyan-50/50 sm:bg-transparent"
                            }`}
                          >
                            <span className="text-[10px] font-bold text-cyan-400 sm:hidden">Student A:</span>
                            {m1 ? (
                              <div className="text-center font-mono tabular-nums">
                                <span className="font-bold text-xs sm:text-sm">{m1.total}</span>
                                <span className="text-[10px] opacity-50 ml-1">
                                  (Int: {m1.internal_marks}, Ext: {m1.external_marks})
                                </span>
                                <span
                                  className={`ml-1 text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                    m1.status === "P"
                                      ? isObsidian
                                        ? "text-emerald-400 bg-emerald-950/40"
                                        : "text-emerald-700 bg-emerald-50"
                                      : isObsidian
                                      ? "text-rose-400 bg-rose-950/40"
                                      : "text-rose-700 bg-rose-50"
                                  }`}
                                >
                                  {m1.status}
                                </span>
                              </div>
                            ) : (
                              <span className="opacity-40 text-xs italic">—</span>
                            )}
                          </div>

                          {/* Student B Marks */}
                          <div
                            className={`col-span-3 flex sm:flex-col items-center justify-between sm:justify-center p-2 sm:p-0 rounded-xl mb-1 sm:mb-0 ${
                              isObsidian
                                ? "bg-indigo-950/20 sm:bg-transparent"
                                : "bg-indigo-50/50 sm:bg-transparent"
                            }`}
                          >
                            <span className="text-[10px] font-bold text-indigo-400 sm:hidden">Student B:</span>
                            {m2 ? (
                              <div className="text-center font-mono tabular-nums">
                                <span className="font-bold text-xs sm:text-sm">{m2.total}</span>
                                <span className="text-[10px] opacity-50 ml-1">
                                  (Int: {m2.internal_marks}, Ext: {m2.external_marks})
                                </span>
                                <span
                                  className={`ml-1 text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                    m2.status === "P"
                                      ? isObsidian
                                        ? "text-emerald-400 bg-emerald-950/40"
                                        : "text-emerald-700 bg-emerald-50"
                                      : isObsidian
                                      ? "text-rose-400 bg-rose-950/40"
                                      : "text-rose-700 bg-rose-50"
                                  }`}
                                >
                                  {m2.status}
                                </span>
                              </div>
                            ) : (
                              <span className="opacity-40 text-xs italic">—</span>
                            )}
                          </div>

                          {/* Lead Indicator */}
                          <div className="col-span-1 text-right flex items-center justify-end font-mono tabular-nums">
                            {lead !== null ? (
                              lead > 0 ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300">
                                  +{lead} A
                                </span>
                              ) : lead < 0 ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                                  +{Math.abs(lead)} B
                                </span>
                              ) : (
                                <span className="text-[10px] opacity-40 font-bold">Tie</span>
                              )
                            ) : (
                              <span className="text-[10px] opacity-30">—</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ========================================================================= */}
        {/* STUDENT EXPLORER & COMPARISON DIRECTORY (Includes All Hidden Records) */}
        {/* ========================================================================= */}
        <section
          className={`rounded-3xl p-4 sm:p-6 border transition-all ${
            isObsidian ? "bg-[#0b0e14] border-slate-800 text-white" : "bg-white border-slate-200 text-slate-900 shadow-sm"
          }`}
        >
          {/* Section Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
                  Campus Directory &amp; Comparison Selector
                </span>
              </div>
              <h3 className="text-lg sm:text-xl font-bold mt-1 tracking-tight">
                Search Students &amp; Compare Marksheets
              </h3>
              <p className="text-xs opacity-60 mt-0.5 max-w-xl">
                Faculty mode reveals 100% of student records including hidden profiles. Click on any student to view their unredacted marksheet, or click &quot;Compare&quot; to compare students.
              </p>
            </div>

            {/* Active Compare Pill / Status */}
            <div
              className={`flex items-center gap-3 px-3.5 py-2 rounded-2xl border text-xs self-start md:self-auto ${
                compareUsns.length > 0
                  ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                  : isObsidian
                  ? "bg-slate-900/60 border-slate-800 text-slate-400"
                  : "bg-slate-100 border-slate-200 text-slate-600"
              }`}
            >
              <span className="font-bold">
                {compareUsns.length === 0
                  ? "Select any student below to compare"
                  : compareUsns.length === 1
                  ? `Selected 1/2 (${compareUsns[0]})`
                  : `Comparing ${compareUsns[0]} & ${compareUsns[1]}`}
              </span>
              {compareUsns.length > 0 && (
                <button
                  onClick={handleClearCompare}
                  className="text-[10px] font-bold text-rose-400 hover:text-rose-300 underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Department Tabs (Dynamic based on enrolled student records) */}
          <div className="py-2">
            <BranchTabs
              branches={dynamicBranches}
              activeBranch={activeBranch}
              onSelect={setActiveBranch}
              branchStats={branchStats}
              isObsidian={isObsidian}
            />
          </div>

          {/* Quick Academic Standing Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 pb-2">
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setAcademicFilter("all");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                academicFilter === "all"
                  ? isObsidian
                    ? "bg-slate-100 text-slate-950 font-bold"
                    : "bg-slate-900 text-white font-bold"
                  : isObsidian
                  ? "bg-slate-900/60 text-slate-400 border border-slate-800/80 hover:bg-slate-800"
                  : "bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200"
              }`}
            >
              All Records
              <span className="font-mono text-[10px] opacity-70">({students.length})</span>
            </button>

            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setAcademicFilter("at_risk");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                academicFilter === "at_risk"
                  ? "bg-rose-500 text-white font-bold"
                  : isObsidian
                  ? "bg-rose-950/20 text-rose-300 border border-rose-800/30 hover:bg-rose-950/40"
                  : "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
              }`}
            >
              At-Risk / Backlogs
              <span className="font-mono text-[10px] opacity-70">
                ({students.filter((s) => (s.total_backlogs || 0) > 0).length})
              </span>
            </button>

            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setAcademicFilter("clean_pass");
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                academicFilter === "clean_pass"
                  ? "bg-emerald-600 text-white font-bold"
                  : isObsidian
                  ? "bg-emerald-950/20 text-emerald-300 border border-emerald-800/30 hover:bg-emerald-950/40"
                  : "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
              }`}
            >
              Clean Pass
              <span className="font-mono text-[10px] opacity-70">
                ({students.filter((s) => (s.total_backlogs || 0) === 0).length})
              </span>
            </button>

            {students.some((s) => s.is_hidden) && (
              <button
                onClick={() => {
                  sfx.playMechanicalClick();
                  setAcademicFilter("hidden");
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  academicFilter === "hidden"
                    ? "bg-purple-600 text-white font-bold"
                    : isObsidian
                    ? "bg-purple-950/20 text-purple-300 border border-purple-800/30 hover:bg-purple-950/40"
                    : "bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100"
                }`}
              >
                <IconLock className="w-3 h-3" />
                Hidden Profiles
                <span className="font-mono text-[10px] opacity-70">
                  ({students.filter((s) => s.is_hidden).length})
                </span>
              </button>
            )}
          </div>

          {/* Search, Sort, and View Controls */}
          <div
            className={`flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between p-3 rounded-2xl border transition-all mt-2 mb-4 ${
              isObsidian
                ? "bg-[#0c0e12] border-slate-800/90 text-white"
                : "bg-white border-slate-200/90 shadow-sm text-slate-900"
            }`}
          >
            <div className="relative flex-1">
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student name or USN (e.g. 1RM25CS..., 1RM25CD...)"
                className={`w-full h-9 pl-9 pr-24 sm:pr-28 rounded-xl border text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                  isObsidian
                    ? "bg-slate-950 border-slate-800 text-white placeholder-slate-500"
                    : "bg-slate-50/70 border-slate-200 text-slate-900"
                }`}
              />
              <span className="absolute left-3 top-2.5 opacity-40">
                <IconSearch className="w-4 h-4" />
              </span>
              {!search && (
                <span className="hidden sm:inline-flex items-center absolute right-3 top-2 px-1.5 py-0.5 rounded text-[10px] font-mono opacity-40 border border-current">
                  /
                </span>
              )}
              {search ? (
                <div className="absolute right-2.5 top-1.5 flex items-center gap-1.5">
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-500/10 text-blue-600 dark:text-cyan-400 border border-blue-500/20">
                    <span className="opacity-60 text-[9px]">USN</span>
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
              ) : null}
            </div>

            {/* Sort & View Mode Switcher */}
            <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium opacity-60">Sort:</span>
                <select
                  value={sortBy}
                  onChange={(e) => {
                    sfx.playMechanicalClick();
                    setSortBy(e.target.value);
                  }}
                  className={`h-9 text-xs font-semibold rounded-xl border px-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    isObsidian
                      ? "bg-slate-950 border-slate-800 text-slate-200"
                      : "bg-white border-slate-200 text-slate-700"
                  }`}
                >
                  <option value="percentage">Highest Percentage</option>
                  <option value="total_marks">Total Marks</option>
                  <option value="backlogs">Least Backlogs</option>
                  <option value="usn">USN Sequence</option>
                </select>
              </div>

              <div className="h-9 flex items-center bg-slate-100 dark:bg-white/5 p-0.5 rounded-xl border border-slate-200 dark:border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setViewMode("grid");
                  }}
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
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setViewMode("table");
                  }}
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

          {/* Results Summary */}
          <div className="flex items-center justify-between text-xs opacity-60 pb-3">
            <span>
              Showing <strong>{filteredStudents.length}</strong> students{" "}
              {activeBranch !== "ALL" && `in ${activeBranch}`}
              {students.some((s) => s.is_hidden) && (
                <span className="ml-1 text-purple-400 font-medium">
                  ({students.filter((s) => s.is_hidden).length} hidden profiles visible to faculty)
                </span>
              )}
            </span>
          </div>

          {/* Student Grid / Table View */}
          {studentsLoading ? (
            <div className="py-12 text-center text-xs opacity-60">
              <div className="w-6 h-6 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <span>Loading complete campus directory...</span>
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="py-12 text-center text-xs opacity-60 border border-dashed rounded-2xl">
              No students match &quot;{search}&quot;.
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
                {filteredStudents.map((st, idx) => (
                  <StudentCard
                    key={st.usn}
                    student={st}
                    rank={sortBy === "percentage" && !search ? idx + 1 : undefined}
                    isSelectedForCompare={compareUsns.includes(st.usn)}
                    onToggleCompare={() => handleToggleCompare(st.usn)}
                    onOpenDetail={(e) => handleOpenDetail(st.usn, e)}
                    isObsidian={isObsidian}
                  />
                ))}
              </div>
            </FadeContent>
          ) : (
            /* Table View */
            <FadeContent
              key={`table-${activeBranch}-${sortBy}`}
              trigger="mount"
              duration={0.35}
              blur={false}
              className="w-full"
            >
              <DenseStudentTable
                students={filteredStudents}
                compareUsns={compareUsns}
                onToggleCompare={handleToggleCompare}
                onOpenDetail={handleOpenDetail}
                isObsidian={isObsidian}
              />
            </FadeContent>
          )}
        </section>

        {/* ========================================================================= */}
        {/* SUBJECT ANALYTICS & BACKLOG STATISTICS (Branch Summary & Rankings) */}
        {/* ========================================================================= */}
        <section
          className={`rounded-3xl p-4 sm:p-6 border transition-all ${
            isObsidian ? "bg-[#0b0e14] border-slate-800 text-white" : "bg-white border-slate-200 text-slate-900 shadow-sm"
          }`}
        >
          {/* Section Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400">
                  Academic Performance Intelligence
                </span>
              </div>
              <h3 className="text-lg sm:text-xl font-bold mt-1 tracking-tight">
                Subject Analytics &amp; Backlog Statistics
              </h3>
              <p className="text-xs opacity-60 mt-0.5 max-w-xl">
                Branch-wise backlog distributions and subjects with the highest fail rates across semester exams (100% student coverage).
              </p>
            </div>

            {/* Quick Metrics */}
            <div
              className={`flex items-center gap-4 p-2.5 rounded-2xl border self-start md:self-auto ${
                isObsidian ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="text-center px-2">
                <span className="block text-lg sm:text-xl font-black text-rose-500 font-mono">
                  {analytics ? analytics.total_failed_papers : "..."}
                </span>
                <span className="text-[9px] uppercase font-semibold opacity-60">Pending Papers</span>
              </div>
              <div className="w-px h-6 bg-slate-300 dark:bg-slate-800" />
              <div className="text-center px-2">
                <span className="block text-lg sm:text-xl font-black text-emerald-500 font-mono">
                  {analytics && analytics.branches.length > 0
                    ? `${(
                        (analytics.branches.reduce((acc, b) => acc + b.clean_pass_students, 0) /
                          Math.max(
                            1,
                            analytics.branches.reduce((acc, b) => acc + b.total_students, 0)
                          )) *
                        100
                      ).toFixed(1)}%`
                    : "..."}
                </span>
                <span className="text-[9px] uppercase font-semibold opacity-60">Campus Pass Rate</span>
              </div>
            </div>
          </div>

          {/* Subject Failure Rankings with Branch Filters */}
          <div className="pt-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-rose-400">
                  Subject Failure Rankings
                </h4>
                <p className="text-xs opacity-60">Subjects with the highest number of failed papers</p>
              </div>

              {/* Ranking Mode & Branch Filter Pills */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Ranking Sort Mode (Rate % vs Count) */}
                <div className="flex items-center bg-slate-100 dark:bg-white/5 p-0.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs">
                  <button
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setFailureRankMode("rate");
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all ${
                      failureRankMode === "rate"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-bold"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >2
                    Fail Rate %
                  </button>
                  <button
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setFailureRankMode("count");
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all ${
                      failureRankMode === "count"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-bold"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    Fail Count
                  </button>
                </div>

                {/* Dynamic Branch Filter Pills */}
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {dynamicBranches.map((b) => (
                    <button
                      key={b}
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setSelectedRankBranch(b);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        selectedRankBranch === b
                          ? "bg-rose-500 text-white"
                          : isObsidian
                          ? "bg-slate-900 text-slate-400 hover:bg-slate-800"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Rankings List */}
            <div
              className={`border rounded-2xl overflow-hidden divide-y ${
                isObsidian ? "border-slate-800 divide-slate-800/80" : "border-slate-200 divide-slate-100"
              }`}
            >
              {activeSubjectList.length === 0 ? (
                <div className="p-6 text-center text-xs opacity-60">
                  No failed papers recorded for {selectedRankBranch}.
                </div>
              ) : (
                activeSubjectList.map((subj, idx) => (
                  <div
                    key={`${subj.subject_code}-${subj.branch}`}
                    className="p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-500/5 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                          idx === 0
                            ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                            : idx === 1
                            ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                            : "bg-slate-500/10 text-slate-400"
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs">{subj.subject_code}</span>
                          {subj.branch && subj.branch !== "ALL" && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-500/10 opacity-70">
                              {subj.branch}
                            </span>
                          )}
                        </div>
                        <p className="text-xs opacity-70 truncate max-w-sm sm:max-w-md">
                          {getSubjectName(subj.subject_code, subj.subject_name)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 sm:gap-6 self-end sm:self-auto shrink-0">
                      <div className="w-28 sm:w-36">
                        <div className="flex justify-between text-[9px] mb-1 font-semibold font-mono">
                          <span className="text-rose-400">{subj.fail_rate}% Fail</span>
                          <span className="opacity-50">{subj.fail_count} Fails</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              subj.fail_rate >= 40
                                ? "bg-rose-500"
                                : subj.fail_rate >= 20
                                ? "bg-amber-500"
                                : "bg-blue-500"
                            }`}
                            style={{ width: `${Math.min(subj.fail_rate, 100)}%` }}
                          />
                        </div>
                      </div>

                      <div className="text-right min-w-[65px] font-mono">
                        <span className="block text-xs font-bold">
                          {subj.pass_count} / {subj.total_students}
                        </span>
                        <span className="text-[9px] opacity-50 uppercase tracking-wider font-sans">
                          Passed
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
        </>
        )}
      </div>

      {/* Floating Quick Comparison Dock */}
      {compareUsns.length > 0 && (
        <aside
          aria-label="Comparison dock"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl shadow-2xl border backdrop-blur-md flex items-center gap-3 transition-all animate-in fade-in slide-in-from-bottom-4 duration-200 bg-slate-900/95 border-cyan-500/30 text-white"
        >
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-500" />
            </span>
            <span className="text-xs font-semibold">
              {compareUsns.length === 1 ? (
                <>
                  Comparing: <span className="font-mono text-cyan-300 font-bold">{compareUsns[0]}</span>{" "}
                  <span className="opacity-60 text-[11px]">(Pick 1 more student)</span>
                </>
              ) : (
                <>
                  Comparing: <span className="font-mono text-cyan-300 font-bold">{compareUsns[0]}</span> &amp;{" "}
                  <span className="font-mono text-indigo-300 font-bold">{compareUsns[1]}</span>
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5 pl-2 border-l border-white/10">
            {compareUsns.length === 2 && (
              <button
                onClick={() => {
                  sfx.playMechanicalClick();
                  compareTableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className="px-2.5 py-1 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-[11px] transition-all cursor-pointer flex items-center gap-1"
              >
                <IconCompare className="w-3.5 h-3.5" />
                View Matrix
              </button>
            )}
            <button
              onClick={handleClearCompare}
              className="px-2 py-1 rounded-xl bg-white/5 hover:bg-white/10 text-rose-400 hover:text-rose-300 text-[11px] font-semibold transition-all cursor-pointer"
            >
              Clear
            </button>
          </div>
        </aside>
      )}

      {/* Student Detail Modal (Unredacted full marksheet & analytics for Faculty) */}
      <StudentDetailModal
        isOpen={Boolean(selectedUsn)}
        usn={selectedUsn}
        student={detailStudent}
        isLoading={detailLoading}
        isCached={isDetailCached}
        cachedAge={cachedAge}
        myUsn=""
        studentSession={null}
        originRect={modalOriginRect}
        compareUsns={compareUsns}
        isObsidian={isObsidian}
        isComparingLoading={comparing}
        onClose={handleCloseDetail}
        onToggleCompare={handleToggleCompare}
        onCompareWithMe={() => {}}
        onOpenAuth={() => {}}
        onOpenPixelModal={() => {}}
        onRetry={(u) => handleOpenDetail(u)}
        onNavigatePrev={prevUsn ? () => handleOpenDetail(prevUsn) : undefined}
        onNavigateNext={nextUsn ? () => handleOpenDetail(nextUsn) : undefined}
        hasPrev={Boolean(prevUsn)}
        hasNext={Boolean(nextUsn)}
        currentIndex={currentIndex >= 0 ? currentIndex + 1 : undefined}
        totalStudents={filteredStudents.length > 0 ? filteredStudents.length : undefined}
      />
    </main>
  );
}
