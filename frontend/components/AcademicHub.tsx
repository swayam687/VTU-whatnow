"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  fetchStudyResources,
  submitStudyResource,
  upvoteStudyResource,
  fetchVtuCirculars,
  subscribeWebPush,
  getApiBase,
  StudyResource,
  VtuCircular,
} from "../lib/api";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
import {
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
}

interface AcademicHubProps {
  studentSession: StudentSession | null;
  isObsidian?: boolean;
}

export default function AcademicHub({ studentSession, isObsidian = false }: AcademicHubProps) {
  // Dedicated 2-tab view: Notes & PYQs Hub vs Official VTU Circulars & Deadlines
  const [activeTab, setActiveTab] = useState<"resources" | "circulars">("resources");

  // --------------------------------------------------------------------------
  // TAB 1: Notes & PYQs Hub State
  // --------------------------------------------------------------------------
  const [resources, setResources] = useState<StudyResource[]>([]);
  const [isLoadingResources, setIsLoadingResources] = useState<boolean>(false);
  const [resourceSubjFilter, setResourceSubjFilter] = useState<string>("all");
  const [resourceTypeFilter, setResourceTypeFilter] = useState<string>("all");
  const [resourceModuleFilter, setResourceModuleFilter] = useState<number | null>(null);
  const [resourceSearch, setResourceSearch] = useState<string>("");
  const [resourceYearFilter, setResourceYearFilter] = useState<number | null>(() => {
    const usn = (studentSession?.usn || "").toUpperCase();
    if (usn.startsWith("1RM26")) return 1;
    if (usn.startsWith("1RM25")) return 2;
    return null;
  });
  const [resourceCycleFilter, setResourceCycleFilter] = useState<string>("ALL");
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
  const [contribSuccessToast, setContribSuccessToast] = useState<string>("");

  const upvotingIdsRef = useRef<Set<number>>(new Set());

  const getVoterId = (): string => {
    if (studentSession?.usn) {
      return `usn:${studentSession.usn.trim().toUpperCase()}`;
    }
    if (typeof window !== "undefined") {
      const storageKey = "vtu_voter_id";
      let id = localStorage.getItem(storageKey);
      if (!id) {
        id = `anon:${typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
        localStorage.setItem(storageKey, id);
      }
      return id;
    }
    return "anonymous";
  };

  const loadResources = async () => {
    setIsLoadingResources(true);
    try {
      const data = await fetchStudyResources({
        subject_code: resourceSubjFilter !== "all" ? resourceSubjFilter : undefined,
        module_number: resourceModuleFilter !== null ? resourceModuleFilter : undefined,
        resource_type: resourceTypeFilter !== "all" ? resourceTypeFilter : undefined,
        search: resourceSearch || undefined,
        year: resourceYearFilter ?? undefined,
        cycle: resourceYearFilter === 1 && resourceCycleFilter !== "ALL" ? resourceCycleFilter : undefined,
        branch:
          resourceYearFilter !== null && resourceYearFilter >= 2
            ? resourceCycleFilter !== "ALL"
              ? resourceCycleFilter
              : studentSession?.branch || undefined
            : undefined,
        cumulative: true,
        voterId: getVoterId(),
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
  }, [activeTab, resourceSubjFilter, resourceTypeFilter, resourceModuleFilter, resourceSearch, resourceYearFilter, resourceCycleFilter, studentSession?.usn]);

  const handleUpvote = async (id: number) => {
    if (upvotingIdsRef.current.has(id)) return;
    const target = resources.find((r) => r.id === id);
    if (!target) return;

    upvotingIdsRef.current.add(id);
    sfx.playMechanicalClick();

    const wasUpvoted = Boolean(target.has_upvoted);
    const prevUpvotes = target.upvotes;
    const optimisticUpvotes = wasUpvoted ? Math.max(0, prevUpvotes - 1) : prevUpvotes + 1;

    setResources((prev) =>
      prev.map((r) =>
        r.id === id ? { ...r, upvotes: optimisticUpvotes, has_upvoted: !wasUpvoted } : r
      )
    );

    try {
      const res = await upvoteStudyResource(id, getVoterId());
      setResources((prev) =>
        prev.map((r) =>
          r.id === id ? { ...r, upvotes: res.upvotes, has_upvoted: res.upvoted } : r
        )
      );
    } catch {
      setResources((prev) =>
        prev.map((r) =>
          r.id === id ? { ...r, upvotes: prevUpvotes, has_upvoted: wasUpvoted } : r
        )
      );
    } finally {
      upvotingIdsRef.current.delete(id);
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
      await submitStudyResource({
        subject_code: contribCode.trim().toUpperCase(),
        module_number: contribModule,
        title: contribTitle.trim(),
        description: contribDesc.trim() || undefined,
        resource_type: contribType,
        file_url: contribUrl.trim(),
        contributor_name: contribName.trim() || studentSession?.name || "Student Contributor",
        contributed_by_usn: studentSession?.usn || undefined,
      });
      setIsContributeModalOpen(false);
      setContribSuccessToast("🎉 Resource submitted for faculty review! It will appear here once approved by faculty.");
      setContribTitle("");
      setContribDesc("");
      setContribUrl("");
    } catch (err: unknown) {
      setContribError(err instanceof Error ? err.message : "Failed to contribute material.");
    } finally {
      setContribSubmitting(false);
    }
  };

  // --------------------------------------------------------------------------
  // TAB 2: VTU Circulars & Deadlines State
  // --------------------------------------------------------------------------
  const [circulars, setCirculars] = useState<VtuCircular[]>([]);
  const [circularCategory, setCircularCategory] = useState<string>("all");
  const [isLoadingCirculars, setIsLoadingCirculars] = useState<boolean>(false);
  const [pushStatus, setPushStatus] = useState<"idle" | "subscribing" | "subscribed" | "denied">("idle");
  const [expandedCirculars, setExpandedCirculars] = useState<Record<number, boolean>>({});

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

  const toggleCircularExpand = (id: number) => {
    sfx.playMechanicalClick();
    setExpandedCirculars((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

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

      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          let publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
          if (!publicKey) {
            const keyRes = await fetch(`${getApiBase()}/api/academics/push/public-key`).then((r) => r.json()).catch(() => null);
            publicKey = keyRes?.public_key || "";
          }
          if (!publicKey) {
            setPushStatus("denied");
            return;
          }
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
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
              Syllabus notes, previous year question papers (PYQs), and verified official VTU circulars.
            </p>
          </div>

          {/* Sub-view Segmented Switcher */}
          <div className={`flex items-center p-1 rounded-2xl border ${
            isObsidian ? "bg-slate-950 border-slate-800" : "bg-slate-100 border-slate-200"
          }`}>
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                setActiveTab("resources");
              }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "resources"
                  ? isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 shadow-sm border border-cyan-500/30 font-bold"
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
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "circulars"
                  ? isObsidian
                    ? "bg-cyan-500/20 text-cyan-300 shadow-sm border border-cyan-500/30 font-bold"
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
      {/* VIEW 1: SUBJECT-CODE NOTES, MODULES & PYQS HUB */}
      {/* ===================================================================== */}
      {activeTab === "resources" && (
        <div className="space-y-6">
          {/* Submission Success Toast */}
          {contribSuccessToast && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3 animate-in fade-in">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <IconCheck className="w-4 h-4 shrink-0" />
                <span>{contribSuccessToast}</span>
              </div>
              <button
                onClick={() => setContribSuccessToast("")}
                className="text-slate-400 hover:text-slate-200 text-xs p-1 cursor-pointer"
              >
                <IconClose className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Controls Bar: Search, Subject Chips, Contribute Button */}
          <div className={`p-4 sm:p-5 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            isObsidian ? "bg-slate-900/50 border-slate-800" : "bg-white border-slate-200"
          }`}>
            {/* Cumulative Year & Cycle/Branch Filter Row */}
            <div className={`w-full flex flex-wrap items-center gap-2 pb-3 border-b ${isObsidian ? "border-slate-800/80" : "border-slate-200/80"}`}>
              <span className={`text-[11px] font-semibold mr-1 ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                Year:
              </span>
              {[
                { label: "All Years", value: null as number | null },
                { label: "1st Year", value: 1 },
                { label: "2nd Year+", value: 2 },
                { label: "3rd Year+", value: 3 },
                { label: "4th Year+", value: 4 },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setResourceYearFilter(opt.value);
                    setResourceCycleFilter("ALL");
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer active:scale-[0.98] ${
                    resourceYearFilter === opt.value
                      ? isObsidian
                        ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40 font-semibold"
                        : "bg-slate-900 text-white border-slate-900 font-semibold"
                      : isObsidian
                      ? "bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              {resourceYearFilter === 1 && (
                <div className="flex items-center gap-1.5 ml-auto">
                  {["ALL", "P-CYCLE", "C-CYCLE"].map((cyc) => (
                    <button
                      key={cyc}
                      type="button"
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setResourceCycleFilter(cyc);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-all cursor-pointer ${
                        resourceCycleFilter === cyc
                          ? isObsidian
                            ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40 font-bold"
                            : "bg-slate-900 text-white border-slate-900 font-bold"
                          : isObsidian
                          ? "bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white"
                          : "bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {cyc === "ALL" ? "Both Cycles" : cyc}
                    </button>
                  ))}
                </div>
              )}

              {resourceYearFilter !== null && resourceYearFilter >= 2 && (
                <select
                  aria-label="Filter by branch"
                  value={resourceCycleFilter}
                  onChange={(e) => {
                    sfx.playMechanicalClick();
                    setResourceCycleFilter(e.target.value);
                  }}
                  className={`ml-auto px-2.5 py-1 rounded-lg text-xs font-mono border outline-none cursor-pointer ${
                    isObsidian
                      ? "bg-slate-950 border-slate-800 text-slate-200"
                      : "bg-slate-50 border-slate-300 text-slate-900"
                  }`}
                >
                  <option value="ALL">My Branch / All</option>
                  {["CSE", "DS", "CY", "ISE", "AIML", "ECE", "EEE", "MECH", "CIVIL"].map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              )}
            </div>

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
                {["all", "1BMATCS301", "1BCS302", "1BCS303", "1BCS304", "1BCS305", "1BCSL306"].map((code) => (
                  <button
                    key={code}
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setResourceSubjFilter(code);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono uppercase whitespace-nowrap shrink-0 transition-all cursor-pointer ${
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
                <span>Upload PDF / PYQ</span>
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
              <div className={`font-bold text-sm ${isObsidian ? "text-slate-200" : "text-slate-800"}`}>No resources found for this filter</div>
              <p className={`text-xs max-w-sm mx-auto ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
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
                      <p className={`text-xs line-clamp-2 mb-2 font-sans ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                        {item.description}
                      </p>
                    )}

                    {/* Source / Contributor Attribution */}
                    <div className={`flex flex-wrap items-center gap-2 text-xs mb-4 ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                      {item.is_faculty || item.source === "FACULTY_UPLOAD" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 border border-emerald-500/25 font-semibold text-[11px]">
                          <IconShield className="w-3 h-3" />
                          <span>Faculty Verified</span>
                        </span>
                      ) : item.source === "EXTERNAL_SYNC" ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                          isObsidian
                            ? "bg-slate-800/80 text-slate-300 border-slate-700"
                            : "bg-slate-100 text-slate-700 border-slate-200"
                        }`}>
                          {item.source_url ? (
                            <a
                              href={item.source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:underline inline-flex items-center gap-1"
                            >
                              <span>Fetched from VTU Adda</span>
                              <IconExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span>Fetched from VTU Adda</span>
                          )}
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
                      aria-pressed={Boolean(item.has_upvoted)}
                      title={item.has_upvoted ? "Click to remove your upvote" : "Upvote this resource"}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-mono transition-all cursor-pointer border ${
                        item.has_upvoted
                          ? isObsidian
                            ? "bg-cyan-500/20 text-cyan-300 border-cyan-400/60 shadow-[0_0_12px_rgba(34,211,238,0.18)]"
                            : "bg-cyan-50 text-cyan-700 border-cyan-400 shadow-xs"
                          : isObsidian
                            ? "bg-slate-950 text-slate-300 hover:text-cyan-400 hover:border-cyan-500/40 border-slate-800"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200 border-transparent"
                      }`}
                    >
                      <IconBolt
                        className={`w-3.5 h-3.5 ${
                          item.has_upvoted
                            ? isObsidian
                              ? "text-cyan-300 fill-cyan-400/30"
                              : "text-cyan-600 fill-cyan-500/25"
                            : "text-cyan-400"
                        }`}
                      />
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
                      <span>Open Link</span>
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

                <h3 className="font-bold text-lg mb-1">Upload Study Material</h3>
                <p className="text-xs text-slate-400 mb-5">
                  Share topper notes, Google Drive links, or solved question papers. Submissions are reviewed by faculty before appearing publicly on the portal.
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
                        placeholder="e.g. 1BCS305"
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
                    <label className="font-semibold block mb-1 text-slate-400">Public Document Link (Google Drive / Cloud URL) *</label>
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
                      {contribSubmitting ? "Submitting for Review..." : "Submit for Faculty Review"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 2: VTU CIRCULARS & EXAM DEADLINES FEED */}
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
                {typeof navigator !== "undefined" &&
                  /iPad|iPhone|iPod/.test(navigator.userAgent) &&
                  !(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) && (
                    <p className="text-[11px] text-amber-400 font-mono mt-1">
                      iOS tip: Tap Share → Add to Home Screen first so Safari enables Web Push alerts.
                    </p>
                  )}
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
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold"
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

          {/* Circulars Timeline Cards (Click to Expand Full Details) */}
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
              {circulars.map((circ) => {
                const isExpanded = !!expandedCirculars[circ.id];
                return (
                  <div
                    key={circ.id}
                    onClick={() => toggleCircularExpand(circ.id)}
                    className={`p-5 sm:p-6 rounded-3xl border transition-all cursor-pointer select-none ${
                      isObsidian
                        ? isExpanded
                          ? "bg-slate-900/80 border-cyan-500/40 shadow-lg shadow-cyan-950/20"
                          : "bg-slate-900/50 border-slate-800 hover:border-slate-700"
                        : isExpanded
                        ? "bg-white border-blue-400 shadow-md"
                        : "bg-white border-slate-200 shadow-xs hover:border-slate-300"
                    }`}
                  >
                    {/* Header: Category & Published Date */}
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

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold text-cyan-400">
                          {isExpanded ? "Collapse Details ▲" : "Click to Expand Details ▼"}
                        </span>
                      </div>
                    </div>

                    {/* Official Circular Title */}
                    <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 mb-3">
                      {circ.title}
                    </h3>

                    {/* 2-Line Key Takeaways (Always Visible Summary) */}
                    <div className={`p-4 rounded-2xl border space-y-2 text-xs sm:text-sm ${
                      isObsidian
                        ? "bg-slate-950/70 border-slate-800/80 text-slate-300"
                        : "bg-slate-50 border-slate-200 text-slate-700"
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

                    {/* Expanded Comprehensive Details (Shown on Click) */}
                    {isExpanded && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800/80 space-y-3 animate-in fade-in duration-200 text-xs"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className={`p-3 rounded-xl border ${
                            isObsidian ? "bg-slate-950/40 border-slate-800" : "bg-slate-50 border-slate-200"
                          }`}>
                            <div className={`font-semibold uppercase text-[10px] tracking-wider mb-1 ${
                              isObsidian ? "text-slate-400" : "text-slate-600"
                            }`}>
                              Action Required
                            </div>
                            <div className={`text-xs leading-relaxed ${isObsidian ? "text-slate-200" : "text-slate-800 font-medium"}`}>
                              Submit applications or verify timetable schedules through your college portal before deadline.
                            </div>
                          </div>

                          <div className={`p-3 rounded-xl border ${
                            isObsidian ? "bg-slate-950/40 border-slate-800" : "bg-slate-50 border-slate-200"
                          }`}>
                            <div className={`font-semibold uppercase text-[10px] tracking-wider mb-1 ${
                              isObsidian ? "text-slate-400" : "text-slate-600"
                            }`}>
                              Eligibility &amp; Coverage
                            </div>
                            <div className={`text-xs leading-relaxed ${isObsidian ? "text-slate-200" : "text-slate-800 font-medium"}`}>
                              Applicable for VTU 2021 &amp; 2022 Scheme regular and backlog students.
                            </div>
                          </div>
                        </div>

                        {/* Official Links Cluster */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                          <span className="text-slate-500 font-mono text-[11px]">
                            Source: Visvesvaraya Technological University Examination Authority
                          </span>

                          <div className="flex items-center gap-2">
                            {circ.vtu_url && (
                              <a
                                href={circ.vtu_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold transition-all ${
                                  isObsidian
                                    ? "bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 border border-cyan-500/30"
                                    : "bg-slate-900 text-white hover:bg-slate-800"
                                }`}
                              >
                                <span>Official University Notice</span>
                                <IconExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
