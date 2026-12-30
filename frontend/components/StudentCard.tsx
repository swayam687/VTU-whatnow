"use client";

import React, { useEffect, useState } from "react";
import { Student } from "../lib/api";
import { IconExternalLink, IconCompare } from "./Icons";
import Identicon from "./Identicon";
import { sfx } from "../lib/sfx";

const COMPARE_HINT_KEY = "vtu_compare_hint_seen";
const COMPARE_HINT_EVENT = "vtu:compare-hint-seen";

function markCompareHintSeen(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(COMPARE_HINT_KEY, "true");
    window.dispatchEvent(new Event(COMPARE_HINT_EVENT));
  } catch {
    // ignore
  }
}

interface StudentCardProps {
  student: Student;
  rank?: number;
  isSelectedForCompare?: boolean;
  onToggleCompare?: () => void;
  onOpenDetail: (e?: React.MouseEvent) => void;
  isObsidian?: boolean;
  isMyProfile?: boolean;
  /** Highlights the mobile Compare button with a one-time pulsing glow until the user taps it once. */
  showCompareHint?: boolean;
}

function StudentCard({
  student,
  rank,
  isSelectedForCompare = false,
  onToggleCompare,
  onOpenDetail,
  isObsidian = false,
  isMyProfile = false,
  showCompareHint = false,
}: StudentCardProps) {
  const [hintSeen, setHintSeen] = useState(true);

  useEffect(() => {
    if (!showCompareHint || typeof window === "undefined") return;
    try {
      setHintSeen(localStorage.getItem(COMPARE_HINT_KEY) === "true");
    } catch {
      setHintSeen(true);
    }
    const onSeen = () => setHintSeen(true);
    window.addEventListener(COMPARE_HINT_EVENT, onSeen);
    return () => window.removeEventListener(COMPARE_HINT_EVENT, onSeen);
  }, [showCompareHint]);

  const showGlowHint = showCompareHint && !hintSeen && !isSelectedForCompare;
  // Backlog control: if student opted to hide pending subjects, show "Hidden" publicly.
  // Only show "All Clear" if show_my_backlogs is true (or verified owner) AND total_backlogs === 0.
  const isHiddenByStudent = !isMyProfile && student.show_my_backlogs === false;
  const hasBacklogs = student.total_backlogs > 0;
  const isTopper = student.percentage >= 80 && !hasBacklogs;

  // Status pill: "Hidden" if opted out, "Re-attempts" if has backlogs, "All Clear" ONLY if 0 backlogs & opted in
  let pendingStatusBadge: React.ReactNode;
  if (isHiddenByStudent) {
    pendingStatusBadge = (
      <span
        className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full border ${
          isObsidian
            ? "bg-slate-900 text-slate-400 border-slate-800"
            : "bg-slate-100 text-slate-600 border-slate-200"
        }`}
        title="Student opted to hide pending subjects status (Hidden)"
      >
        Hidden
      </span>
    );
  } else if (hasBacklogs) {
    pendingStatusBadge = (
      <span
        className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full border ${
          isObsidian
            ? "bg-rose-950/30 text-rose-400 border-rose-800/40"
            : "bg-rose-50 text-rose-700 border-rose-200"
        }`}
      >
        {student.total_backlogs} Re-attempt{student.total_backlogs > 1 ? "s" : ""}
      </span>
    );
  } else {
    pendingStatusBadge = (
      <span
        className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-full border ${
          isObsidian
            ? "bg-emerald-950/30 text-emerald-400 border-emerald-800/40"
            : "bg-emerald-50 text-emerald-700 border-emerald-200"
        }`}
      >
        All Clear
      </span>
    );
  }

  return (
    <div className="w-full flex flex-col h-full">
      {/* ============================================================ */}
      {/* MOBILE COMPACT ROW LAYOUT (< sm screens)                     */}
      {/* High-density, touch-friendly list item                       */}
      {/* ============================================================ */}
      <div
        onClick={(e) => {
          if (isTopper) sfx.playSonarChime();
          else sfx.playMechanicalClick();
          onOpenDetail(e);
        }}
        className={`sm:hidden group relative rounded-2xl border transition-all p-3 flex items-center justify-between gap-2.5 cursor-pointer active:scale-[0.99] w-full ${
          isObsidian
            ? isSelectedForCompare
              ? "bg-[#0f1115] border-cyan-400 ring-2 ring-cyan-500/30 text-white shadow-md shadow-cyan-950/20"
              : isMyProfile
              ? "bg-amber-950/20 border-amber-500/50 text-white"
              : "bg-[#0c0e12] border-slate-800/90 text-white"
            : isSelectedForCompare
            ? "bg-blue-50/40 border-blue-600 ring-2 ring-blue-500/20 text-slate-900 shadow-sm"
            : isMyProfile
            ? "bg-amber-50/50 border-amber-300 text-slate-900"
            : "bg-white border-slate-200/90 text-slate-900 shadow-sm"
        }`}
      >
        {/* Left: Avatar + Identity */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Identicon
            usn={student.usn}
            name={student.name}
            percentage={student.percentage}
            totalBacklogs={student.total_backlogs}
            customPixelArt={student.avatar_pixel_art}
            size={34}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider ${
                  isObsidian
                    ? "bg-slate-800 text-slate-300 border border-slate-700"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {student.branch || "ENG"}
              </span>
              {rank !== undefined && (
                <span
                  className={`text-[11px] font-extrabold px-1.5 py-0.5 rounded border font-mono ${
                    rank === 1
                      ? isObsidian
                        ? "bg-amber-500/20 text-amber-400 border-amber-500/30"
                        : "bg-amber-100 text-amber-800 border-amber-200"
                      : isObsidian
                      ? "bg-slate-800 text-slate-300 border-slate-700"
                      : "bg-slate-100 text-slate-700 border-slate-200"
                  }`}
                >
                  #{rank}
                </span>
              )}
              {isMyProfile && (
                <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                  You
                </span>
              )}
              {student.is_hidden && (
                <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                  🔒 Hidden
                </span>
              )}
            </div>
            <h3 className="font-bold text-xs leading-snug truncate mt-0.5">
              {student.name || student.usn}
            </h3>
            <p className="font-mono text-[11px] opacity-60 tracking-wider">
              {student.usn}
            </p>
          </div>
        </div>

        {/* Right: Metrics + Compare Button */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="text-right">
            <div
              className={`text-sm font-black font-mono tabular-nums leading-none ${
                isTopper
                  ? isObsidian ? "text-amber-400" : "text-amber-600"
                  : student.percentage >= 60
                  ? isObsidian ? "text-cyan-400" : "text-blue-600"
                  : "text-rose-500"
              }`}
            >
              {student.percentage.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono opacity-70 mt-0.5">
              {student.sgpa ? student.sgpa.toFixed(2) : (student.cgpa ? student.cgpa.toFixed(2) : (student.percentage / 9.5).toFixed(2))} SGPA
            </div>
            <div className="mt-1">{pendingStatusBadge}</div>
          </div>

          {onToggleCompare && (
            <div className="relative ml-auto shrink-0 flex flex-col items-center">
              <div className="relative">
                {showGlowHint && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-cyan-400/80 animate-ping"
                  />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    sfx.playMechanicalClick();
                    markCompareHintSeen();
                    onToggleCompare();
                  }}
                  title={isSelectedForCompare ? "Remove from comparison" : "Compare with another student"}
                  aria-label={isSelectedForCompare ? "Remove from comparison" : "Compare with another student"}
                  className={`relative p-2 rounded-xl text-xs border transition-all cursor-pointer active:scale-95 ${
                    isSelectedForCompare
                      ? isObsidian
                        ? "bg-cyan-500 text-slate-950 border-cyan-400 font-bold"
                        : "bg-cyan-600 text-white border-cyan-600 font-bold"
                      : showGlowHint
                      ? isObsidian
                        ? "bg-cyan-500/20 text-cyan-300 border-cyan-400 ring-2 ring-cyan-400/50 shadow-[0_0_16px_rgba(34,211,238,0.45)]"
                        : "bg-cyan-50 text-cyan-700 border-cyan-500 ring-2 ring-cyan-400/50 shadow-[0_0_14px_rgba(6,182,212,0.35)]"
                      : isObsidian
                      ? "bg-white/5 text-slate-300 border-white/10 hover:bg-cyan-500/15 hover:text-cyan-300 hover:border-cyan-500/40"
                      : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-cyan-50 hover:text-cyan-700 hover:border-cyan-400"
                  }`}
                >
                  <IconCompare className="w-3.5 h-3.5" />
                </button>
              </div>
              {showGlowHint && (
                <span className="mt-1 text-[10px] font-mono font-semibold text-cyan-500 dark:text-cyan-400 leading-none whitespace-nowrap">
                  Compare
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ============================================================ */}
      {/* DESKTOP RICH CARD VIEW (>= sm screens)                       */}
      {/* Multi-column grid card with stats & clean alignment          */}
      {/* ============================================================ */}
      <div
        onClick={(e) => {
          if (isTopper) sfx.playSonarChime();
          else sfx.playMechanicalClick();
          onOpenDetail(e);
        }}
        className={`hidden sm:flex group relative rounded-3xl border transition-all flex-col justify-between p-4.5 cursor-pointer active:scale-[0.995] w-full h-full ${
          isObsidian
            ? isSelectedForCompare
              ? "bg-[#0f1115] border-cyan-400 ring-2 ring-cyan-500/30 text-white shadow-md shadow-cyan-950/20"
              : isMyProfile
              ? "bg-amber-950/15 border-amber-500/50 text-white"
              : "bg-[#0c0e12] border-slate-800/90 hover:border-slate-700 text-white shadow-sm"
            : isSelectedForCompare
            ? "bg-blue-50/30 border-blue-600 ring-2 ring-blue-500/20 text-slate-900 shadow-sm"
            : isMyProfile
            ? "bg-amber-50/40 border-amber-300 text-slate-900"
            : "bg-white border-slate-200/90 hover:border-slate-300 text-slate-900 shadow-sm hover:shadow-md"
        }`}
      >
        {/* Top Header */}
        <div>
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <Identicon
                usn={student.usn}
                name={student.name}
                percentage={student.percentage}
                totalBacklogs={student.total_backlogs}
                customPixelArt={student.avatar_pixel_art}
                size={38}
              />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                      isObsidian
                        ? "bg-slate-800 text-slate-300 border border-slate-700"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {student.branch || "ENG"}
                  </span>
                  {rank !== undefined && (
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded border font-mono ${
                        rank === 1
                          ? isObsidian
                            ? "bg-amber-500/20 text-amber-400 border-amber-500/30"
                            : "bg-amber-100 text-amber-800 border-amber-200"
                          : isObsidian
                          ? "bg-slate-800 text-slate-300 border-slate-700"
                          : "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      #{rank}
                    </span>
                  )}
                  {isTopper && (
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded border ${
                        isObsidian
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}
                    >
                      Topper
                    </span>
                  )}
                  {student.is_hidden && (
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                      🔒 Hidden
                    </span>
                  )}
                  {isMyProfile && (
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                      You
                    </span>
                  )}
                </div>

                <h3 className="font-bold text-sm leading-snug truncate group-hover:text-cyan-400 transition-colors">
                  {student.name || student.usn}
                </h3>
                <p className="font-mono text-[11px] opacity-50 mt-0.5 tracking-wider">
                  {student.usn}
                </p>
              </div>
            </div>

            {/* Compare Toggle */}
            {onToggleCompare && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  sfx.playMechanicalClick();
                  onToggleCompare();
                }}
                title={isSelectedForCompare ? "Remove from comparison" : "Add to comparison"}
                aria-label={isSelectedForCompare ? "Remove from comparison" : "Add to comparison"}
                className={`ml-auto shrink-0 p-2 rounded-xl text-xs font-semibold border flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${
                  isSelectedForCompare
                    ? isObsidian
                      ? "bg-cyan-500 text-slate-950 border-cyan-400 font-bold"
                      : "bg-cyan-600 text-white border-cyan-600 font-bold"
                    : isObsidian
                    ? "bg-white/5 text-slate-300 border-white/10 hover:bg-cyan-500/15 hover:text-cyan-300 hover:border-cyan-500/40"
                    : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-cyan-50 hover:text-cyan-700 hover:border-cyan-400"
                }`}
              >
                <IconCompare className="w-3.5 h-3.5" />
                <span className="text-[11px] uppercase font-bold">
                  {isSelectedForCompare ? "Added" : "Compare"}
                </span>
              </button>
            )}
          </div>

          {/* Stats Row */}
          <div
            onClick={() => {
              sfx.playMechanicalClick();
              onOpenDetail();
            }}
            className={`grid grid-cols-2 gap-2 my-2.5 p-2.5 rounded-2xl cursor-pointer text-center border ${
              isObsidian
                ? "bg-slate-900/50 border-slate-800/70"
                : "bg-slate-50 border-slate-100"
            }`}
          >
            <div>
              <p className="text-[11px] uppercase font-semibold opacity-50 tracking-wider">Score & Credits</p>
              <p className="text-sm font-bold mt-0.5 font-mono tabular-nums">
                {student.total_marks}
                <span className="text-[11px] opacity-60 font-medium ml-1">
                  • {student.credits_earned ?? (student.total_backlogs === 0 ? 20 : 15)} Cr
                </span>
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase font-semibold opacity-50 tracking-wider">Score & SGPA</p>
              <p
                className={`text-sm font-black mt-0.5 font-mono tabular-nums ${
                  isTopper
                    ? isObsidian ? "text-amber-400" : "text-amber-600"
                    : student.percentage >= 60
                    ? isObsidian ? "text-cyan-400" : "text-blue-600"
                    : "text-rose-500"
                }`}
              >
                {student.percentage.toFixed(1)}%
                <span className="text-[11px] opacity-75 font-bold ml-1">
                  ({student.sgpa ? student.sgpa.toFixed(2) : (student.cgpa ? student.cgpa.toFixed(2) : (student.percentage / 9.5).toFixed(2))})
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Footer / Status & Socials */}
        <div className="pt-2 border-t border-slate-800/30 flex items-center justify-between gap-2 text-xs">
          <div>{pendingStatusBadge}</div>

          {/* Sunstone Builder Profile Link */}
          <div className="flex items-center gap-1 opacity-80">
            {student.builder_url && (
              <a
                href={student.builder_url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  e.stopPropagation();
                  sfx.playMechanicalClick();
                }}
                title="Sunstone Builder Profile"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-colors"
              >
                <IconExternalLink className="w-3 h-3" />
                <span>Builder</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default React.memo(StudentCard, (prev, next) => {
  return (
    prev.student === next.student &&
    prev.rank === next.rank &&
    prev.isSelectedForCompare === next.isSelectedForCompare &&
    prev.isObsidian === next.isObsidian &&
    prev.isMyProfile === next.isMyProfile &&
    prev.showCompareHint === next.showCompareHint
  );
});
