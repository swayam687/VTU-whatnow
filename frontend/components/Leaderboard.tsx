"use client";

import React, { useMemo, useState } from "react";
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
    return branch === "ALL" ? src : src.filter((s) => (s.branch || "").toUpperCase() === branch.toUpperCase());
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
        .filter((s) => s.leetcode_handle || s.codeforces_handle || (s.leetcode_solved || 0) > 0 || (s.codeforces_rating || 0) > 0)
        .sort(
          (a, b) =>
            (b.leetcode_solved || 0) * 10 + (b.codeforces_rating || 0) -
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
      ? "Ranked by GitHub commits (last 30 days)"
      : mode === "dsa"
        ? "Ranked by LeetCode solved + Codeforces rating"
        : "Highest aggregate percentages";

  return (
    <div
      className={`rounded-2xl border backdrop-blur-md p-4 sm:p-5 mb-5 transition-all ${
        isObsidian
          ? "bg-[#0c0e12]/80 border-white/10 text-white"
          : "bg-white/80 border-slate-200/80 text-slate-900 shadow-xs"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3.5">
        <div>
          <h2 className="font-bold text-xs sm:text-sm tracking-tight">{heading}</h2>
          <p className={`text-[11px] ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>{sub}</p>
        </div>

        {/* 3-Way Segmented Toggle */}
        <div
          className={`inline-flex p-0.5 rounded-xl border self-start sm:self-auto ${
            isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-200"
          }`}
        >
          {(
            [
              ["academics", "Academics"],
              ["builders", "Builders"],
              ["dsa", "DSA Grinders"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                setMode(id);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === id
                  ? isObsidian
                    ? "bg-cyan-500 text-slate-950"
                    : "bg-slate-900 text-white"
                  : isObsidian
                    ? "text-zinc-400 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {ranked.length === 0 ? (
        <div
          className={`rounded-xl border border-dashed p-4 text-center text-xs font-mono ${
            isObsidian ? "border-white/10 text-zinc-500" : "border-slate-300 text-slate-500"
          }`}
        >
          No batchmates linked for this board yet — complete your Dev Radar setup to claim #1.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {ranked.map((s, idx) => {
            const medal = ["🥇", "🥈", "🥉"][idx] || "🏅";
            return (
              <div
                key={s.usn}
                onClick={(e) => {
                  sfx.playSonarChime();
                  onSelectStudent(s, e);
                }}
                className={`relative overflow-hidden p-3 sm:p-3.5 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-all duration-150 hover:scale-[1.01] ${
                  isObsidian
                    ? "bg-[#0b0d11]/90 border-white/10 hover:border-cyan-500/40"
                    : "bg-white border-slate-200/90 hover:border-cyan-400 shadow-2xs"
                }`}
              >
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 bg-gradient-to-r ${
                    idx === 0
                      ? "from-amber-500/[0.07] via-transparent to-transparent"
                      : idx === 1
                        ? "from-slate-400/[0.06] via-transparent to-transparent"
                        : "from-orange-500/[0.05] via-transparent to-transparent"
                  }`}
                />
                <div className="relative flex items-center gap-2.5 min-w-0 flex-1">
                  <Identicon
                    usn={s.usn}
                    percentage={s.percentage}
                    totalBacklogs={s.total_backlogs}
                    customPixelArt={s.avatar_pixel_art}
                    size={34}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-xs leading-none" aria-label={`Rank ${idx + 1}`}>
                        {medal}
                      </span>
                      <span className="text-[10px] font-mono font-semibold opacity-60 uppercase">
                        {s.branch}
                      </span>
                    </div>
                    <h3 className="font-bold text-xs truncate">{s.name || "Anonymous"}</h3>
                    <p className="font-mono text-[10px] opacity-60 truncate">
                      {mode === "builders" && s.github_handle
                        ? `@${s.github_handle}`
                        : mode === "dsa" && s.leetcode_handle
                          ? `lc/${s.leetcode_handle}`
                          : s.usn}
                    </p>
                  </div>
                </div>

                <div className="relative text-right shrink-0 font-mono tabular-nums">
                  {mode === "builders" ? (
                    <>
                      <span className={`text-sm sm:text-base font-bold ${isObsidian ? "text-emerald-400" : "text-emerald-700"}`}>
                        {s.github_commits_30d || 0}
                      </span>
                      <span className="text-[10px] opacity-60 block">commits / 30d</span>
                    </>
                  ) : mode === "dsa" ? (
                    <>
                      <span className={`text-sm sm:text-base font-bold ${isObsidian ? "text-cyan-400" : "text-slate-900"}`}>
                        {s.leetcode_solved || 0}
                      </span>
                      <span className="text-[10px] opacity-60 block">
                        {(s.codeforces_rating || 0) > 0 ? `CF ${s.codeforces_rating}` : "solved"}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className={`text-sm sm:text-base font-bold ${isObsidian ? "text-cyan-400" : "text-slate-900"}`}>
                        {s.percentage.toFixed(1)}%
                      </span>
                      <span className="text-[10px] opacity-60 block">{s.total_marks} pts</span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
