"use client";

import React, { useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Student } from "../lib/api";
import Identicon from "./Identicon";
import { sfx } from "../lib/sfx";

type LeaderboardMode = "academics" | "builders" | "dsa";

interface LeaderboardProps {
  toppers: Student[];
  allStudents?: Student[];
  branch: string;
  onSelectStudent: (student: Student, e?: React.MouseEvent) => void;
  isObsidian?: boolean;
}

const MODE_OPTIONS: ReadonlyArray<{ id: LeaderboardMode; label: string }> = [
  { id: "academics", label: "Academics" },
  { id: "builders", label: "Builders" },
  { id: "dsa", label: "DSA Grinders" },
];

export default function Leaderboard({
  toppers,
  allStudents,
  branch,
  onSelectStudent,
  isObsidian = false,
}: LeaderboardProps) {
  const [mode, setMode] = useState<LeaderboardMode>("academics");

  const pool = useMemo(() => {
    const src = allStudents && allStudents.length > 0 ? allStudents : toppers;
    return branch === "ALL"
      ? src
      : src.filter((s) => (s.branch || "").toUpperCase() === branch.toUpperCase());
  }, [allStudents, toppers, branch]);

  const ranked = useMemo(() => {
    if (mode === "builders") {
      return [...pool]
        .filter((s) => s.github_handle || (s.github_commits_30d || 0) > 0)
        .sort((a, b) => (b.github_commits_30d || 0) - (a.github_commits_30d || 0))
        .slice(0, 3);
    }
    if (mode === "dsa") {
      return [...pool]
        .filter(
          (s) =>
            s.leetcode_handle ||
            s.codeforces_handle ||
            (s.leetcode_solved || 0) > 0 ||
            (s.codeforces_rating || 0) > 0
        )
        .sort(
          (a, b) =>
            (b.leetcode_solved || 0) * 10 +
            (b.codeforces_rating || 0) -
            ((a.leetcode_solved || 0) * 10 + (a.codeforces_rating || 0))
        )
        .slice(0, 3);
    }
    return toppers.slice(0, 3);
  }, [mode, pool, toppers]);

  if (!toppers.length && !ranked.length) return null;

  const heading =
    mode === "builders"
      ? "Top Campus Builders"
      : mode === "dsa"
        ? "Top DSA Grinders"
        : branch === "ALL"
          ? "Campus Top Performers"
          : `${branch} Branch Toppers`;

  const sub =
    mode === "builders"
      ? "GitHub commits in the last 30 days"
      : mode === "dsa"
        ? "LeetCode solved + Codeforces rating"
        : "Highest aggregate percentages";

  return (
    <section
      aria-label={heading}
      className={`rounded-2xl border p-4 sm:p-5 mb-5 transition-colors ${
        isObsidian
          ? "bg-[#0c0e12]/85 border-white/10 text-white backdrop-blur-sm"
          : "bg-white border-slate-200 text-slate-900 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-bold text-sm sm:text-[15px] tracking-tight">{heading}</h2>
          <p className={`text-xs mt-0.5 ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
            {sub}
          </p>
        </div>

        {/* Segmented Control with Shared-Layout Active Pill */}
        <div
          role="tablist"
          aria-label="Leaderboard ranking mode"
          className={`inline-flex p-1 rounded-xl border self-start sm:self-auto ${
            isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-200"
          }`}
        >
          {MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  sfx.playMechanicalClick();
                  setMode(opt.id);
                }}
                className={`relative px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  active
                    ? isObsidian
                      ? "text-slate-950"
                      : "text-white"
                    : isObsidian
                      ? "text-zinc-400 hover:text-white"
                      : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="leaderboardActivePill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className={`absolute inset-0 rounded-lg ${
                      isObsidian ? "bg-cyan-400" : "bg-slate-900"
                    }`}
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {ranked.length === 0 ? (
          <motion.div
            key={`${mode}-empty`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
            className={`rounded-xl border border-dashed p-5 text-center text-xs font-mono ${
              isObsidian ? "border-white/10 text-zinc-500" : "border-slate-300 text-slate-500"
            }`}
          >
            No batchmates linked here yet. Complete Dev Radar setup to claim #1.
          </motion.div>
        ) : (
          <motion.div
            key={`${mode}-${branch}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          >
            {ranked.map((s, idx) => (
              <motion.button
                key={s.usn}
                type="button"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: idx * 0.04, ease: [0.22, 1, 0.36, 1] }}
                whileTap={{ scale: 0.985 }}
                onClick={(e) => {
                  sfx.playSonarChime();
                  onSelectStudent(s, e);
                }}
                className={`w-full text-left p-3.5 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  isObsidian
                    ? "bg-[#0a0c10] border-white/10 hover:border-cyan-400/50"
                    : "bg-slate-50/70 border-slate-200 hover:border-slate-900/40 hover:bg-white"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Identicon
                    usn={s.usn}
                    percentage={s.percentage}
                    totalBacklogs={s.total_backlogs}
                    customPixelArt={s.avatar_pixel_art}
                    size={36}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span
                        className={`text-[10px] font-mono font-bold tabular-nums px-1.5 py-0.5 rounded border ${
                          idx === 0
                            ? isObsidian
                              ? "border-cyan-400/40 bg-cyan-400/10 text-cyan-300"
                              : "border-slate-900 bg-slate-900 text-white"
                            : isObsidian
                              ? "border-white/10 bg-white/[0.04] text-zinc-400"
                              : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <span className={`text-[11px] font-mono font-medium ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                        {s.branch}
                      </span>
                      {s.potd_solved_today && (
                        <span
                          title="Solved today's Batch PotD"
                          className={`text-[11px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded border inline-flex items-center gap-0.5 ${
                            isObsidian
                              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          ✓ 🔥 {s.potd_streak || 1}d
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-[13px] tracking-tight truncate">
                      {s.name || "Anonymous"}
                    </h3>
                    <p className={`font-mono text-[10px] truncate ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                      {mode === "builders" && s.github_handle
                        ? `@${s.github_handle}`
                        : mode === "dsa" && s.leetcode_handle
                          ? `lc/${s.leetcode_handle}`
                          : s.usn}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0 font-mono tabular-nums">
                  {mode === "builders" ? (
                    <>
                      <span className={`text-base font-bold ${isObsidian ? "text-emerald-400" : "text-emerald-700"}`}>
                        {s.github_commits_30d || 0}
                      </span>
                      <span className={`text-[10px] block ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                        commits
                      </span>
                    </>
                  ) : mode === "dsa" ? (
                    <>
                      <span className={`text-base font-bold ${isObsidian ? "text-cyan-400" : "text-slate-900"}`}>
                        {s.leetcode_solved || 0}
                      </span>
                      <span className={`text-[10px] block ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                        {(s.codeforces_rating || 0) > 0 ? `CF ${s.codeforces_rating}` : "solved"}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className={`text-base font-bold ${isObsidian ? "text-cyan-400" : "text-slate-900"}`}>
                        {s.percentage.toFixed(1)}%
                      </span>
                      <span className={`text-[10px] block ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                        {s.total_marks} pts
                      </span>
                    </>
                  )}
                </div>
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
