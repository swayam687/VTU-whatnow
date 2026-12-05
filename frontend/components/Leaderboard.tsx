"use client";

import React from "react";
import { Student } from "../lib/api";
import Identicon from "./Identicon";
import { sfx } from "../lib/sfx";

interface LeaderboardProps {
  toppers: Student[];
  branch: string;
  onSelectStudent: (student: Student, e?: React.MouseEvent) => void;
  isObsidian?: boolean;
}

export default function Leaderboard({
  toppers,
  branch,
  onSelectStudent,
  isObsidian = false,
}: LeaderboardProps) {
  if (!toppers.length) return null;

  const topThree = toppers.slice(0, 3);

  return (
    <div
      className={`rounded-2xl border backdrop-blur-md p-4 sm:p-5 mb-5 transition-all ${
        isObsidian
          ? "bg-[#0c0e12]/80 border-white/10 text-white"
          : "bg-white/80 border-slate-200/80 text-slate-900 shadow-xs"
      }`}
    >
      <div className="flex items-center justify-between mb-3.5">
        <div>
          <h2 className="font-bold text-xs sm:text-sm tracking-tight">
            {branch === "ALL" ? "Campus Top Performers" : `${branch} Branch Toppers`}
          </h2>
          <p className={`text-[11px] ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
            Highest aggregate percentages
          </p>
        </div>
        <span
          className={`text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${
            isObsidian
              ? "bg-white/5 text-cyan-300 border-white/10"
              : "bg-slate-100 text-slate-700 border-slate-200"
          }`}
        >
          TOP 3
        </span>
      </div>

      {/* Podium Cards for Top 3 (Clean hairline terminal cards + subtle medal & gradient) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {topThree.map((s, idx) => {
          const medals = ["🥇", "🥈", "🥉"];
          const medal = medals[idx] || "🏅";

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
              {/* Faint gold/silver/bronze tint behind text for rank #1-#3 */}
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
                  <h3 className="font-bold text-xs truncate">
                    {s.name || "Anonymous"}
                  </h3>
                  <p className="font-mono text-[10px] opacity-60 tabular-nums">{s.usn}</p>
                </div>
              </div>

              <div className="relative text-right shrink-0 font-mono tabular-nums">
                <span className={`text-sm sm:text-base font-bold ${isObsidian ? "text-cyan-400" : "text-slate-900"}`}>
                  {s.percentage.toFixed(1)}%
                </span>
                <span className="text-[10px] opacity-60 block">
                  {s.total_marks} pts
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
