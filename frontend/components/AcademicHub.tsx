"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  fetchStudyResources,
  submitStudyResource,
  upvoteStudyResource,
  fetchVtuCirculars,
  subscribeWebPush,
  StudyResource,
  VtuCircular,
} from "../lib/api";
import {
  IconGraduationCap,
  IconFileText,
  IconBell,
  IconSearch,
  IconCheck,
  IconExternalLink,
  IconClose,
  IconPlusSquare,
  IconBolt,
  IconShield,
} from "./Icons";
import { sfx } from "../lib/sfx";

interface StudentSession {
  usn: string;
  name: string;
  branch: string;
  cgpa?: number;
  sgpa?: number;
  total_marks?: number;
  marks?: Array<{
    subject_code: string;
    subject_name: string;
    internal_marks: number;
    external_marks: number;
    credits?: number;
  }>;
}

interface AcademicHubProps {
  studentSession: StudentSession | null;
  isObsidian?: boolean;
}

interface SimulatorSubject {
  id: string;
  code: string;
  name: string;
  credits: number;
  cie: number; // 0 to 50
  targetGradePoint: number; // 4 to 10
}

const GRADE_THRESHOLDS: Record<number, { grade: string; minTotal: number }> = {
  10: { grade: "O (Outstanding)", minTotal: 90 },
  9: { grade: "A+ (Excellent)", minTotal: 80 },
  8: { grade: "A (Very Good)", minTotal: 70 },
  7: { grade: "B+ (Good)", minTotal: 60 },
  6: { grade: "B (Above Avg)", minTotal: 55 },
  5: { grade: "C (Average)", minTotal: 50 },
  4: { grade: "P (Pass)", minTotal: 40 },
};

const DEFAULT_SUBJECTS: SimulatorSubject[] = [
  { id: "1", code: "21CS51", name: "Software Engineering & Agile", credits: 3, cie: 38, targetGradePoint: 9 },
  { id: "2", code: "21CS52", name: "Computer Networks", credits: 4, cie: 35, targetGradePoint: 8 },
  { id: "3", code: "21CS53", name: "Theory of Computation", credits: 3, cie: 32, targetGradePoint: 8 },
  { id: "4", code: "21CS54", name: "Artificial Intelligence & ML", credits: 3, cie: 42, targetGradePoint: 9 },
  { id: "5", code: "21CSL55", name: "Computer Networks Lab", credits: 1, cie: 48, targetGradePoint: 10 },
  { id: "6", code: "21RMI56", name: "Research Methodology & IPR", credits: 2, cie: 45, targetGradePoint: 9 },
];

export default function AcademicHub({ studentSession, isObsidian = false }: AcademicHubProps) {
  const [activeTab, setActiveTab] = useState<"simulator" | "resources" | "circulars">("simulator");

  // --------------------------------------------------------------------------
  // TAB 1: Simulator State
  // --------------------------------------------------------------------------
  const [targetSgpa, setTargetSgpa] = useState<number>(8.5);
  const [targetCgpa, setTargetCgpa] = useState<number>(8.5);
  const [pastCredits, setPastCredits] = useState<number>(40);
  const [currentCgpa, setCurrentCgpa] = useState<number>(studentSession?.cgpa || 8.0);
  const [simulationMode, setSimulationMode] = useState<"sgpa" | "cgpa">("sgpa");
  const [subjects, setSubjects] = useState<SimulatorSubject[]>(DEFAULT_SUBJECTS);
  const [newSubjCode, setNewSubjCode] = useState<string>("");
  const [newSubjName, setNewSubjName] = useState<string>("");
  const [newSubjCredits, setNewSubjCredits] = useState<number>(3);

  // Initialize subjects from student session if available
  useEffect(() => {
    if (studentSession?.marks && studentSession.marks.length > 0) {
      const initialized = studentSession.marks.map((m, idx) => ({
        id: `sess-${idx}`,
        code: m.subject_code,
        name: m.subject_name || m.subject_code,
        credits: m.credits || 3,
        cie: Math.min(50, Math.max(0, m.internal_marks || 35)),
        targetGradePoint: 9,
      }));
      setSubjects(initialized);
    }
  }, [studentSession]);

  // Derived Required SGPA when in Target CGPA mode
  const currentSemCredits = useMemo(() => {
    return subjects.reduce((sum, s) => sum + s.credits, 0) || 20;
  }, [subjects]);

  const requiredSgpaFromCgpa = useMemo(() => {
    if (pastCredits <= 0) return targetCgpa;
    const totalCredits = pastCredits + currentSemCredits;
    const requiredTotalPoints = targetCgpa * totalCredits;
    const pastPoints = currentCgpa * pastCredits;
    const needed = (requiredTotalPoints - pastPoints) / currentSemCredits;
    return Number(Math.max(0, Math.min(10, needed)).toFixed(2));
  }, [targetCgpa, currentCgpa, pastCredits, currentSemCredits]);

  const effectiveTargetSgpa = simulationMode === "cgpa" ? requiredSgpaFromCgpa : targetSgpa;

  // Simulator subject calculations
  const simulatedResults = useMemo(() => {
    let totalTargetCredits = 0;
    let earnedGradePoints = 0;
    let totalSeeNeeded = 0;
    let theorySubjectCount = 0;

    const list = subjects.map((subj) => {
      const gradeRule = GRADE_THRESHOLDS[subj.targetGradePoint] || { grade: "P", minTotal: 40 };
      const minTotal = gradeRule.minTotal;
      // Formula: Total = CIE (50) + SEE/2 (50).
      // Required SEE (out of 100) = 2 * (minTotal - CIE)
      const rawSeeNeeded = 2 * (minTotal - subj.cie);
      const isUnreachable = rawSeeNeeded > 100;
      // VTU mandatory passing SEE is 35/100
      const minSeePass = Math.max(35, rawSeeNeeded);

      totalTargetCredits += subj.credits;
      earnedGradePoints += subj.targetGradePoint * subj.credits;
      if (!isUnreachable) {
        totalSeeNeeded += minSeePass;
        theorySubjectCount++;
      }

      let difficulty: "comfortable" | "moderate" | "intensive" | "impossible" = "comfortable";
      if (isUnreachable) {
        difficulty = "impossible";
      } else if (minSeePass > 80) {
        difficulty = "intensive";
      } else if (minSeePass > 60) {
        difficulty = "moderate";
      }

      return {
        ...subj,
        minTotal,
        requiredSee: isUnreachable ? ">100" : minSeePass,
        difficulty,
        isUnreachable,
      };
    });

    const projectedSgpa = totalTargetCredits > 0 ? (earnedGradePoints / totalTargetCredits).toFixed(2) : "0.00";
    const avgSeeNeeded = theorySubjectCount > 0 ? Math.round(totalSeeNeeded / theorySubjectCount) : 0;

    return {
      list,
      projectedSgpa: Number(projectedSgpa),
      avgSeeNeeded,
      totalCredits: totalTargetCredits,
    };
  }, [subjects]);

  const handleUpdateCie = (id: string, newCie: number) => {
    setSubjects((prev) =>
      prev.map((s) => (s.id === id ? { ...s, cie: Math.max(0, Math.min(50, newCie)) } : s))
    );
  };

  const handleUpdateGrade = (id: string, newGradePoint: number) => {
    setSubjects((prev) =>
      prev.map((s) => (s.id === id ? { ...s, targetGradePoint: newGradePoint } : s))
    );
  };

  const handleRemoveSubject = (id: string) => {
    sfx.playMechanicalClick();
    setSubjects((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddSubject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjCode.trim()) return;
    sfx.playMechanicalClick();
    const newSubj: SimulatorSubject = {
      id: `custom-${Date.now()}`,
      code: newSubjCode.trim().toUpperCase(),
      name: newSubjName.trim() || newSubjCode.trim().toUpperCase(),
      credits: newSubjCredits || 3,
      cie: 35,
      targetGradePoint: 9,
    };
    setSubjects((prev) => [...prev, newSubj]);
    setNewSubjCode("");
    setNewSubjName("");
  };

  // --------------------------------------------------------------------------
  // TAB 2: Notes & PYQs Hub State
  // --------------------------------------------------------------------------
  const [resources, setResources] = useState<StudyResource[]>([]);
  const [isLoadingResources, setIsLoadingResources] = useState<boolean>(false);
  const [resourceSubjFilter, setResourceSubjFilter] = useState<string>("all");
  const [resourceTypeFilter, setResourceTypeFilter] = useState<string>("all");
  const [resourceModuleFilter, setResourceModuleFilter] = useState<number | null>(null);
  const [resourceSearch, setResourceSearch] = useState<string>("");
  const [isContributeModalOpen, setIsContributeModalOpen] = useState<boolean>(false);

  // Contribute form
  const [contribCode, setContribCode] = useState<string>("");
  const [contribModule, setContribModule] = useState<number>(0);
  const [contribTitle, setContribTitle] = useState<string>("");
  const [contribDesc, setContribDesc] = useState<string>("");
  const [contribType, setContribType] = useState<string>("notes");
  const [contribUrl, setContribUrl] = useState<string>("");
  const [contribName, setContribName] = useState<string>(studentSession?.name || "");
  const [contribSubmitting, setContribSubmitting] = useState<boolean>(false);
  const [contribError, setContribError] = useState<string>("");

  const loadResources = async () => {
    setIsLoadingResources(true);
    try {
      const data = await fetchStudyResources({
        subject_code: resourceSubjFilter !== "all" ? resourceSubjFilter : undefined,
        module_number: resourceModuleFilter !== null ? resourceModuleFilter : undefined,
        resource_type: resourceTypeFilter !== "all" ? resourceTypeFilter : undefined,
        search: resourceSearch || undefined,
      });
      setResources(data);
    } catch {
      // Fallback
    } finally {
      setIsLoadingResources(false);
    }
  };

  useEffect(() => {
    if (activeTab === "resources") {
      loadResources();
    }
  }, [activeTab, resourceSubjFilter, resourceTypeFilter, resourceModuleFilter, resourceSearch]);

  const handleUpvote = async (id: number) => {
    sfx.playMechanicalClick();
    try {
      // Optimistic local update
      setResources((prev) =>
        prev.map((r) => (r.id === id ? { ...r, upvotes: r.upvotes + 1 } : r))
      );
      await upvoteStudyResource(id);
    } catch {
      // ignore
    }
  };

  const handleContributeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribCode.trim() || !contribTitle.trim() || !contribUrl.trim()) {
      setContribError("Please fill in Subject Code, Title, and Resource URL.");
      return;
    }
    setContribSubmitting(true);
    setContribError("");
    try {
      sfx.playSonarChime();
      const created = await submitStudyResource({
        subject_code: contribCode.trim().toUpperCase(),
        module_number: contribModule,
        title: contribTitle.trim(),
        description: contribDesc.trim() || undefined,
        resource_type: contribType,
        file_url: contribUrl.trim(),
        contributor_name: contribName.trim() || studentSession?.name || "Student Contributor",
        contributed_by_usn: studentSession?.usn || undefined,
      });
      // If student uploaded, let them know it was submitted for verification
      setIsContributeModalOpen(false);
      setContribTitle("");
      setContribDesc("");
      setContribUrl("");
      alert("Material submitted successfully! It will be visible on the hub once verified by faculty/admin.");
    } catch (err: unknown) {
      setContribError(err instanceof Error ? err.message : "Failed to contribute material.");
    } finally {
      setContribSubmitting(false);
    }
  };

  // --------------------------------------------------------------------------
  // TAB 3: VTU Circulars & Deadlines State
  // --------------------------------------------------------------------------
  const [circulars, setCirculars] = useState<VtuCircular[]>([]);
  const [circularCategory, setCircularCategory] = useState<string>("all");
  const [isLoadingCirculars, setIsLoadingCirculars] = useState<boolean>(false);
  const [pushStatus, setPushStatus] = useState<"idle" | "subscribing" | "subscribed" | "denied">("idle");

  const loadCirculars = async () => {
    setIsLoadingCirculars(true);
    try {
      const data = await fetchVtuCirculars(circularCategory !== "all" ? circularCategory : undefined);
      setCirculars(data);
    } catch {
      // Fallback
    } finally {
      setIsLoadingCirculars(false);
    }
  };

  useEffect(() => {
    if (activeTab === "circulars") {
      loadCirculars();
    }
  }, [activeTab, circularCategory]);

  const handleEnablePush = async () => {
    sfx.playMechanicalClick();
    if (typeof window === "undefined" || !("Notification" in window)) {
      alert("Push notifications are not supported in this browser.");
      return;
    }

    setPushStatus("subscribing");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setPushStatus("denied");
        return;
      }

      // Register or query push subscription
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          // Subscribe with a public key or application server key if configured
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZ_WJJn52ZsPWqwYN5Nzy3WSI_UnV94WuOWJ6GU",
          }).catch(() => null);
        }

        if (sub) {
          const rawSub = sub.toJSON();
          await subscribeWebPush({
            endpoint: sub.endpoint,
            p256dh: rawSub.keys?.p256dh || "sample-p256dh",
            auth: rawSub.keys?.auth || "sample-auth",
            usn: studentSession?.usn || undefined,
          });
        }
      }
      sfx.playSonarChime();
      setPushStatus("subscribed");
    } catch {
      setPushStatus("denied");
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Top Header / Nav Tabs */}
      <div className={`p-4 sm:p-6 rounded-3xl border transition-all ${
        isObsidian
          ? "bg-slate-900/60 border-slate-800 backdrop-blur-xl"
          : "bg-white border-slate-200/80 shadow-sm"
      }`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase border ${
                isObsidian
                  ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                  : "bg-indigo-50 text-indigo-700 border-indigo-200"
              }`}>
                Academic Intelligence
              </span>
              {studentSession && (
                <span className="text-xs text-slate-400 font-mono">
                  {studentSession.usn} • {studentSession.branch}
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              VTU Academic Hub
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Target CGPA &amp; CIE simulator, syllabus notes &amp; PYQs, and verified VTU circulars.
            </p>
          </div>

          {/* Sub-view Segmented Switcher */}
          <div className={`flex items-center p-1 rounded-2xl border ${
            isObsidian ? "bg-slate-950 border-slate-800" : "bg-slate-100 border-slate-200"
          }`}>
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setActiveTab("simulator");
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "simulator"
                  ? isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 shadow-sm border border-cyan-500/30"
                    : "bg-white text-slate-900 shadow-sm font-bold"
                  : isObsidian
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <IconGraduationCap className="w-4 h-4" />
              <span>Target Simulator</span>
            </button>

            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setActiveTab("resources");
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "resources"
                  ? isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 shadow-sm border border-cyan-500/30"
                    : "bg-white text-slate-900 shadow-sm font-bold"
                  : isObsidian
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <IconFileText className="w-4 h-4" />
              <span>Notes &amp; PYQs</span>
            </button>

            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setActiveTab("circulars");
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "circulars"
                  ? isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 shadow-sm border border-cyan-500/30"
                    : "bg-white text-slate-900 shadow-sm font-bold"
                  : isObsidian
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <IconBell className="w-4 h-4" />
              <span>VTU Circulars</span>
            </button>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* VIEW 1: TARGET CGPA & INTERNAL MARKS SIMULATOR */}
      {/* ===================================================================== */}
      {activeTab === "simulator" && (
        <div className="space-y-6">
          {/* Top Target Configuration Card */}
          <div className={`p-5 sm:p-6 rounded-3xl border ${
            isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
          }`}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Simulation Goal
                  </span>
                  <div className={`inline-flex rounded-xl p-0.5 border ${
                    isObsidian ? "bg-slate-950 border-slate-800" : "bg-slate-100 border-slate-200"
                  }`}>
                    <button
                      onClick={() => setSimulationMode("sgpa")}
                      className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${
                        simulationMode === "sgpa"
                          ? isObsidian ? "bg-cyan-500/20 text-cyan-300" : "bg-white text-slate-900 font-bold shadow-xs"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Target SGPA (Current Sem)
                    </button>
                    <button
                      onClick={() => setSimulationMode("cgpa")}
                      className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${
                        simulationMode === "cgpa"
                          ? isObsidian ? "bg-cyan-500/20 text-cyan-300" : "bg-white text-slate-900 font-bold shadow-xs"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Target Cumulative CGPA
                    </button>
                  </div>
                </div>

                {simulationMode === "sgpa" ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm font-semibold text-slate-300">Set Goal:</span>
                    {[7.5, 8.0, 8.5, 9.0, 9.5].map((g) => (
                      <button
                        key={g}
                        onClick={() => {
                          sfx.playMechanicalClick();
                          setTargetSgpa(g);
                        }}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                          targetSgpa === g
                            ? isObsidian
                              ? "bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20"
                              : "bg-slate-900 text-white"
                            : isObsidian
                            ? "bg-slate-800/80 text-slate-300 hover:bg-slate-800 border border-slate-700/60"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {g.toFixed(2)} SGPA
                      </button>
                    ))}
                    <div className="flex items-center gap-1.5 ml-2">
                      <span className="text-xs text-slate-400">Custom:</span>
                      <input
                        type="number"
                        step="0.05"
                        min="4"
                        max="10"
                        value={targetSgpa}
                        onChange={(e) => setTargetSgpa(parseFloat(e.target.value) || 4.0)}
                        className={`w-20 px-2.5 py-1 text-xs rounded-xl font-mono text-center border ${
                          isObsidian ? "bg-slate-950 border-slate-700 text-white" : "bg-white border-slate-300"
                        }`}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                    <div>
                      <label className="text-[11px] text-slate-400 uppercase font-semibold block mb-1">
                        Current Overall CGPA
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="10"
                        value={currentCgpa}
                        onChange={(e) => setCurrentCgpa(parseFloat(e.target.value) || 0)}
                        className={`w-full px-3 py-1.5 text-xs rounded-xl font-mono border ${
                          isObsidian ? "bg-slate-950 border-slate-700 text-white" : "bg-white border-slate-300"
                        }`}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 uppercase font-semibold block mb-1">
                        Completed Credits
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="160"
                        value={pastCredits}
                        onChange={(e) => setPastCredits(parseInt(e.target.value) || 0)}
                        className={`w-full px-3 py-1.5 text-xs rounded-xl font-mono border ${
                          isObsidian ? "bg-slate-950 border-slate-700 text-white" : "bg-white border-slate-300"
                        }`}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 uppercase font-semibold block mb-1">
                        Desired Target CGPA
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="4"
                        max="10"
                        value={targetCgpa}
                        onChange={(e) => setTargetCgpa(parseFloat(e.target.value) || 8.0)}
                        className={`w-full px-3 py-1.5 text-xs rounded-xl font-mono border font-bold text-cyan-400 ${
                          isObsidian ? "bg-slate-950 border-cyan-500/40" : "bg-white border-cyan-500"
                        }`}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Summary Metric Callout */}
              <div className={`p-4 rounded-2xl border flex items-center gap-6 ${
                isObsidian ? "bg-slate-950/80 border-slate-800" : "bg-slate-50 border-slate-200"
              }`}>
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    {simulationMode === "cgpa" ? "Required Sem SGPA" : "Goal SGPA"}
                  </div>
                  <div className="text-2xl sm:text-3xl font-black text-cyan-400 font-mono">
                    {effectiveTargetSgpa.toFixed(2)}
                  </div>
                </div>
                <div className="h-10 w-[1px] bg-slate-800" />
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Avg SEE / 100 Needed
                  </div>
                  <div className="text-2xl sm:text-3xl font-black text-emerald-400 font-mono">
                    {simulatedResults.avgSeeNeeded}
                    <span className="text-xs text-slate-500 font-normal ml-1">/100</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Subjects Simulator Table */}
          <div className={`rounded-3xl border overflow-hidden ${
            isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
          }`}>
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <span>Semester Course Breakdown &amp; CIE Plug-in</span>
                  <span className="text-xs font-mono text-cyan-400 font-normal">
                    ({subjects.length} active subjects)
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adjust internal marks (IA1 + IA2 + Labs out of 50) to instantly calculate minimum SEE external score required.
                </p>
              </div>

              <div className="text-xs text-slate-400 font-mono hidden sm:block">
                VTU 2021/2022 Scheme (50 CIE : 50 SEE)
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className={`border-b ${isObsidian ? "border-slate-800 bg-slate-950/60 text-slate-400" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
                    <th className="py-3 px-4 font-semibold">Subject</th>
                    <th className="py-3 px-3 font-semibold text-center">Credits</th>
                    <th className="py-3 px-4 font-semibold">Current CIE (out of 50)</th>
                    <th className="py-3 px-4 font-semibold">Target Grade</th>
                    <th className="py-3 px-4 font-semibold text-center">Min SEE Needed (out of 100)</th>
                    <th className="py-3 px-4 font-semibold text-right">Feasibility</th>
                    <th className="py-3 px-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-mono">
                  {simulatedResults.list.map((subj) => (
                    <tr key={subj.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="py-3.5 px-4 font-sans">
                        <div className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                          {subj.code}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-xs">
                          {subj.name}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-center font-bold text-slate-300">
                        {subj.credits}
                      </td>

                      {/* CIE Slider + Input */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <input
                            type="range"
                            min="0"
                            max="50"
                            value={subj.cie}
                            onChange={(e) => handleUpdateCie(subj.id, parseInt(e.target.value) || 0)}
                            className="w-24 sm:w-32 accent-cyan-400 h-1.5 rounded-lg bg-slate-700 cursor-pointer"
                          />
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              max="50"
                              value={subj.cie}
                              onChange={(e) => handleUpdateCie(subj.id, parseInt(e.target.value) || 0)}
                              className={`w-12 px-1.5 py-1 text-center font-bold text-xs rounded-lg border ${
                                isObsidian ? "bg-slate-950 border-slate-700 text-cyan-300" : "bg-white border-slate-300"
                              }`}
                            />
                            <span className="text-[10px] text-slate-500">/50</span>
                          </div>
                        </div>
                      </td>

                      {/* Target Grade Selector */}
                      <td className="py-3.5 px-4">
                        <select
                          value={subj.targetGradePoint}
                          onChange={(e) => handleUpdateGrade(subj.id, parseInt(e.target.value))}
                          className={`px-2.5 py-1 text-xs rounded-xl font-sans font-medium border cursor-pointer ${
                            isObsidian ? "bg-slate-950 border-slate-700 text-slate-200" : "bg-white border-slate-300"
                          }`}
                        >
                          <option value={10}>O (Grade 10: &ge;90)</option>
                          <option value={9}>A+ (Grade 9: &ge;80)</option>
                          <option value={8}>A (Grade 8: &ge;70)</option>
                          <option value={7}>B+ (Grade 7: &ge;60)</option>
                          <option value={6}>B (Grade 6: &ge;55)</option>
                          <option value={5}>C (Grade 5: &ge;50)</option>
                          <option value={4}>P (Grade 4: &ge;40)</option>
                        </select>
                      </td>

                      {/* Required SEE Score */}
                      <td className="py-3.5 px-4 text-center">
                        <span className={`inline-block px-3 py-1 rounded-xl font-bold text-xs sm:text-sm border ${
                          subj.isUnreachable
                            ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                            : subj.difficulty === "intensive"
                            ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                            : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                        }`}>
                          {subj.requiredSee} {typeof subj.requiredSee === "number" && "/100"}
                        </span>
                      </td>

                      {/* Feasibility Badge */}
                      <td className="py-3.5 px-4 text-right">
                        {subj.isUnreachable ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded-full">
                            Need CIE Boost
                          </span>
                        ) : subj.difficulty === "intensive" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full">
                            High Focus (80+)
                          </span>
                        ) : subj.difficulty === "moderate" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded-full">
                            Moderate (60-80)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                            Comfortable (&le;60)
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-2 text-right">
                        <button
                          onClick={() => handleRemoveSubject(subj.id)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title="Remove subject"
                        >
                          <IconClose className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Quick Add Custom Subject Form */}
            <form onSubmit={handleAddSubject} className={`p-4 border-t flex flex-wrap items-center gap-3 ${
              isObsidian ? "border-slate-800 bg-slate-950/40" : "border-slate-200 bg-slate-50/50"
            }`}>
              <div className="text-xs font-semibold text-slate-400 font-sans">
                + Add Custom Subject:
              </div>
              <input
                type="text"
                placeholder="Code (e.g. 21CS55)"
                value={newSubjCode}
                onChange={(e) => setNewSubjCode(e.target.value)}
                className={`w-28 px-3 py-1.5 text-xs rounded-xl font-mono uppercase border ${
                  isObsidian ? "bg-slate-900 border-slate-700 text-white" : "bg-white border-slate-300"
                }`}
              />
              <input
                type="text"
                placeholder="Subject Name"
                value={newSubjName}
                onChange={(e) => setNewSubjName(e.target.value)}
                className={`flex-1 min-w-[140px] px-3 py-1.5 text-xs rounded-xl border ${
                  isObsidian ? "bg-slate-900 border-slate-700 text-white" : "bg-white border-slate-300"
                }`}
              />
              <select
                value={newSubjCredits}
                onChange={(e) => setNewSubjCredits(parseInt(e.target.value))}
                className={`px-3 py-1.5 text-xs rounded-xl border ${
                  isObsidian ? "bg-slate-900 border-slate-700 text-white" : "bg-white border-slate-300"
                }`}
              >
                <option value={1}>1 Credit (Lab)</option>
                <option value={2}>2 Credits</option>
                <option value={3}>3 Credits (Theory)</option>
                <option value={4}>4 Credits (Core)</option>
              </select>
              <button
                type="submit"
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 border border-cyan-500/30"
                    : "bg-slate-900 text-white hover:bg-slate-800"
                }`}
              >
                Add Course
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 2: SUBJECT-CODE NOTES, MODULES & PYQS HUB */}
      {/* ===================================================================== */}
      {activeTab === "resources" && (
        <div className="space-y-6">
          {/* Controls Bar: Search, Category Filters, Contribute Button */}
          <div className={`p-4 sm:p-5 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
          }`}>
            <div className="flex flex-wrap items-center gap-2 flex-1">
              {/* Search */}
              <div className="relative min-w-[200px] flex-1 max-w-sm">
                <IconSearch className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search subject code, module, topic..."
                  value={resourceSearch}
                  onChange={(e) => setResourceSearch(e.target.value)}
                  className={`w-full pl-9 pr-3 py-2 text-xs rounded-xl border ${
                    isObsidian ? "bg-slate-950 border-slate-800 text-white placeholder-slate-500" : "bg-slate-50 border-slate-300"
                  }`}
                />
              </div>

              {/* Subject Code Chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto py-1">
                {["all", "21CS51", "21CS52", "21CS53", "21CS54", "21MAT11"].map((code) => (
                  <button
                    key={code}
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setResourceSubjFilter(code);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono uppercase transition-all cursor-pointer ${
                      resourceSubjFilter === code
                        ? isObsidian
                          ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                          : "bg-slate-900 text-white font-bold"
                        : isObsidian
                        ? "text-slate-400 hover:text-slate-200 bg-slate-950/60 border border-slate-800"
                        : "text-slate-600 hover:text-slate-900 bg-slate-100"
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>

            {/* Right side: Action Button */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => {
                  sfx.playMechanicalClick();
                  setIsContributeModalOpen(true);
                }}
                className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
                  isObsidian
                    ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400 font-bold shadow-md shadow-cyan-500/10"
                    : "bg-slate-900 text-white hover:bg-slate-800"
                }`}
              >
                <IconPlusSquare className="w-4 h-4" />
                <span>Contribute PDF / PYQ</span>
              </button>
            </div>
          </div>

          {/* Module & Type Filter Sub-row */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <span className="text-slate-400 font-semibold mr-1">Modules:</span>
              <button
                onClick={() => setResourceModuleFilter(null)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  resourceModuleFilter === null
                    ? isObsidian ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold" : "bg-slate-900 text-white font-bold"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                All Modules
              </button>
              {[1, 2, 3, 4, 5].map((mod) => (
                <button
                  key={mod}
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setResourceModuleFilter(mod);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-all ${
                    resourceModuleFilter === mod
                      ? isObsidian ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold" : "bg-slate-900 text-white font-bold"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Module {mod}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-slate-400 font-semibold mr-1">Type:</span>
              {["all", "notes", "pyq", "question_bank"].map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setResourceTypeFilter(t);
                  }}
                  className={`px-2 py-0.5 rounded-lg capitalize transition-all ${
                    resourceTypeFilter === t
                      ? isObsidian ? "bg-slate-800 text-white font-bold" : "bg-slate-200 text-slate-900 font-bold"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  {t.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>

          {/* Resources Grid */}
          {isLoadingResources ? (
            <div className="py-12 text-center text-xs text-slate-400 animate-pulse">
              Loading curated course notes and question papers...
            </div>
          ) : resources.length === 0 ? (
            <div className={`p-8 rounded-3xl border text-center space-y-3 ${
              isObsidian ? "bg-slate-900/30 border-slate-800" : "bg-white border-slate-200"
            }`}>
              <IconFileText className="w-8 h-8 text-slate-500 mx-auto" />
              <div className="font-bold text-sm text-slate-200">No resources found for this filter</div>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Be the first to contribute verified notes or previous year papers for this course!
              </p>
              <button
                onClick={() => setIsContributeModalOpen(true)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30 cursor-pointer"
              >
                Upload Resource
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {resources.map((item) => (
                <div
                  key={item.id}
                  className={`p-5 rounded-3xl border transition-all flex flex-col justify-between hover:border-cyan-500/30 ${
                    isObsidian ? "bg-slate-900/50 border-slate-800/80" : "bg-white border-slate-200 shadow-xs"
                  }`}
                >
                  <div>
                    {/* Header tags */}
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold font-mono tracking-wider uppercase bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                          {item.subject_code}
                        </span>
                        {item.module_number > 0 ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold text-slate-300 bg-slate-800/80 border border-slate-700/60">
                            Mod {item.module_number}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold text-slate-300 bg-slate-800/80 border border-slate-700/60">
                            Full Syllabus
                          </span>
                        )}
                      </div>

                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 capitalize">
                        {item.resource_type.replace("_", " ")}
                      </span>
                    </div>

                    {/* Title */}
                    <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 line-clamp-2 mb-1">
                      {item.title}
                    </h4>
                    {item.description && (
                      <p className="text-xs text-slate-400 line-clamp-2 mb-2 font-sans">
                        {item.description}
                      </p>
                    )}

                    {/* Contributor */}
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-4">
                      {item.is_faculty ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold text-[11px]">
                          <IconShield className="w-3 h-3" />
                          <span>Verified Faculty</span>
                        </span>
                      ) : (
                        <span>By {item.contributor_name || "Student Contributor"}</span>
                      )}
                    </div>
                  </div>

                  {/* Actions footer */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <button
                      onClick={() => handleUpvote(item.id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-mono transition-all cursor-pointer ${
                        isObsidian
                          ? "bg-slate-950 text-slate-300 hover:text-cyan-400 hover:border-cyan-500/40 border border-slate-800"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      <IconBolt className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{item.upvotes}</span>
                    </button>

                    <a
                      href={item.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                        isObsidian
                          ? "bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 border border-cyan-500/30"
                          : "bg-slate-900 text-white hover:bg-slate-800"
                      }`}
                    >
                      <span>Open PDF</span>
                      <IconExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Contribute Resource Modal */}
          {isContributeModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
              <div className={`w-full max-w-lg p-6 rounded-3xl border shadow-2xl relative ${
                isObsidian ? "bg-slate-900 border-slate-800 text-slate-100" : "bg-white border-slate-200 text-slate-900"
              }`}>
                <button
                  onClick={() => setIsContributeModalOpen(false)}
                  className="absolute top-5 right-5 p-1 rounded-xl text-slate-400 hover:text-white"
                >
                  <IconClose className="w-4 h-4" />
                </button>

                <h3 className="font-bold text-lg mb-1">Contribute Study Material</h3>
                <p className="text-xs text-slate-400 mb-5">
                  Share topper notes, module breakdowns, or solved question papers with fellow VTU students.
                </p>

                {contribError && (
                  <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs">
                    {contribError}
                  </div>
                )}

                <form onSubmit={handleContributeSubmit} className="space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-semibold block mb-1 text-slate-400">Subject Code *</label>
                      <input
                        type="text"
                        placeholder="e.g. 21CS51"
                        value={contribCode}
                        onChange={(e) => setContribCode(e.target.value)}
                        className={`w-full px-3 py-2 rounded-xl font-mono uppercase border ${
                          isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                        }`}
                        required
                      />
                    </div>
                    <div>
                      <label className="font-semibold block mb-1 text-slate-400">Module Scope</label>
                      <select
                        value={contribModule}
                        onChange={(e) => setContribModule(parseInt(e.target.value))}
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
                  </div>

                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Material Title *</label>
                    <input
                      type="text"
                      placeholder="e.g. Computer Networks Mod 2 Full Handwritten Notes"
                      value={contribTitle}
                      onChange={(e) => setContribTitle(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                      required
                    />
                  </div>

                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Description / Key Topics (Optional)</label>
                    <textarea
                      rows={2}
                      placeholder="e.g. Covers TCP 3-way handshake, congestion window algorithms, and 5 repeated VTU exam numericals with solutions."
                      value={contribDesc}
                      onChange={(e) => setContribDesc(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-semibold block mb-1 text-slate-400">Resource Category</label>
                      <select
                        value={contribType}
                        onChange={(e) => setContribType(e.target.value)}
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
                    <div>
                      <label className="font-semibold block mb-1 text-slate-400">Your Name / Title</label>
                      <input
                        type="text"
                        placeholder="e.g. Dept Topper / Akash"
                        value={contribName}
                        onChange={(e) => setContribName(e.target.value)}
                        className={`w-full px-3 py-2 rounded-xl border ${
                          isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                        }`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold block mb-1 text-slate-400">Public Document Link (Google Drive / PDF URL) *</label>
                    <input
                      type="url"
                      placeholder="https://drive.google.com/file/d/..."
                      value={contribUrl}
                      onChange={(e) => setContribUrl(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border ${
                        isObsidian ? "bg-slate-950 border-slate-800 text-white" : "bg-slate-50 border-slate-300"
                      }`}
                      required
                    />
                  </div>

                  <div className="pt-3 flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setIsContributeModalOpen(false)}
                      className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={contribSubmitting}
                      className="px-5 py-2 rounded-xl font-bold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-all cursor-pointer"
                    >
                      {contribSubmitting ? "Submitting..." : "Publish Material"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 3: VTU CIRCULARS & EXAM DEADLINES FEED */}
      {/* ===================================================================== */}
      {activeTab === "circulars" && (
        <div className="space-y-6">
          {/* Web Push Notification Banner */}
          <div className={`p-5 rounded-3xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            isObsidian
              ? "bg-cyan-950/20 border-cyan-500/30 text-cyan-100"
              : "bg-indigo-50/70 border-indigo-200 text-indigo-950"
          }`}>
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-cyan-500/20 text-cyan-400 shrink-0">
                <IconBell className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-sm">Instant VTU Deadline &amp; Timetable Alerts</h4>
                <p className="text-xs text-slate-400">
                  Receive browser push notifications the moment revaluation dates or exam timetables are published.
                </p>
              </div>
            </div>

            <button
              onClick={handleEnablePush}
              disabled={pushStatus === "subscribing" || pushStatus === "subscribed"}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                pushStatus === "subscribed"
                  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                  : pushStatus === "denied"
                  ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                  : isObsidian
                  ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400 shadow-md shadow-cyan-500/20"
                  : "bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              {pushStatus === "subscribed" ? (
                <span className="flex items-center gap-1.5">
                  <IconCheck className="w-3.5 h-3.5" />
                  <span>Push Alerts Active</span>
                </span>
              ) : pushStatus === "subscribing" ? (
                "Connecting..."
              ) : pushStatus === "denied" ? (
                "Permission Denied"
              ) : (
                "Enable Web Push Alerts"
              )}
            </button>
          </div>

          {/* Category Filter Chips */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
            <span className="text-slate-400 font-semibold mr-1">Categories:</span>
            {["all", "Timetable", "Exams", "Revaluation", "Circular"].map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  sfx.playMechanicalClick();
                  setCircularCategory(cat);
                }}
                className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer ${
                  circularCategory === cat
                    ? isObsidian
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                      : "bg-slate-900 text-white font-bold"
                    : isObsidian
                    ? "bg-slate-900/60 text-slate-400 hover:text-slate-200 border border-slate-800"
                    : "bg-slate-100 text-slate-600 hover:text-slate-900"
                }`}
              >
                {cat === "all" ? "All Updates" : cat}
              </button>
            ))}
          </div>

          {/* Circulars Timeline Cards */}
          {isLoadingCirculars ? (
            <div className="py-12 text-center text-xs text-slate-400 animate-pulse">
              Fetching official notifications from VTU portal...
            </div>
          ) : circulars.length === 0 ? (
            <div className={`p-8 rounded-3xl border text-center text-xs text-slate-400 ${
              isObsidian ? "bg-slate-900/30 border-slate-800" : "bg-white border-slate-200"
            }`}>
              No circulars found for this category.
            </div>
          ) : (
            <div className="space-y-4">
              {circulars.map((circ) => (
                <div
                  key={circ.id}
                  className={`p-5 sm:p-6 rounded-3xl border transition-all ${
                    isObsidian ? "bg-slate-900/50 border-slate-800 hover:border-slate-700" : "bg-white border-slate-200 shadow-xs"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${
                        circ.category.toLowerCase() === "timetable"
                          ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                          : circ.category.toLowerCase() === "revaluation"
                          ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                          : "bg-slate-800 text-slate-300 border-slate-700"
                      }`}>
                        {circ.category}
                      </span>
                      <span className="text-xs text-slate-400 font-mono">
                        {circ.published_date || "Recent Notice"}
                      </span>
                    </div>

                    {circ.vtu_url && (
                      <a
                        href={circ.vtu_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:underline"
                      >
                        <span>Official VTU Portal Notice</span>
                        <IconExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 mb-3">
                    {circ.title}
                  </h3>

                  {/* 2-Bullet Point Clean Non-Bureaucratic Summary */}
                  <div className={`p-4 rounded-2xl border space-y-2 text-xs sm:text-sm ${
                    isObsidian ? "bg-slate-950/70 border-slate-800/80 text-slate-300" : "bg-slate-50 border-slate-200 text-slate-700"
                  }`}>
                    <div className="flex items-start gap-2.5">
                      <span className="text-cyan-400 font-bold mt-0.5">•</span>
                      <span>{circ.summary_bullet_1}</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="text-cyan-400 font-bold mt-0.5">•</span>
                      <span>{circ.summary_bullet_2}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
