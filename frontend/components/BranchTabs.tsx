"use client";

import React from "react";
import { BranchStat } from "../lib/api";
import { sfx } from "../lib/sfx";

interface BranchTabsProps {
  branches: string[];
  activeBranch: string;
  onSelect: (branch: string) => void;
  branchStats?: Record<string, BranchStat>;
  isObsidian?: boolean;
}

export default function BranchTabs({
  branches,
  activeBranch,
  onSelect,
  branchStats = {},
  isObsidian = false,
}: BranchTabsProps) {
  const allTotal = Object.entries(branchStats)
    .filter(([key]) => key !== "ALL")
    .reduce((sum, [, stat]) => sum + (stat?.total_students || 0), 0);

  return (
    <div className="flex sm:grid sm:grid-cols-4 md:grid-cols-7 gap-2 overflow-x-auto pb-2 sm:pb-0 scrollbar-none -mx-4 px-4 sm:mx-0 sm:px-0 snap-x">
      {branches.map((b) => {
        const isActive = activeBranch === b;
        const count =
          b === "ALL"
            ? (branchStats["ALL"]?.total_students ?? allTotal)
            : branchStats[b]?.total_students;
        return (
          <button
            key={b}
            onClick={() => {
              sfx.playMechanicalClick();
              onSelect(b);
            }}
            className={`flex-shrink-0 flex items-center justify-between sm:flex-col sm:justify-center px-3.5 py-2 sm:py-2.5 rounded-xl border backdrop-blur-md text-left sm:text-center transition-all snap-start cursor-pointer ${
              isObsidian
                ? isActive
                  ? "bg-cyan-500/20 text-white border-cyan-400 font-bold shadow-sm shadow-cyan-500/15"
                  : "bg-[#0c0e12]/80 text-slate-300 border-white/10 hover:border-white/20 hover:bg-[#11151c]"
                : isActive
                ? "bg-slate-950 text-white border-slate-950 font-bold shadow-sm"
                : "bg-white/80 text-slate-700 border-slate-200/80 hover:border-slate-300 hover:bg-white shadow-xs"
            }`}
          >
            <span className="font-semibold text-xs tracking-tight">{b}</span>
            <span
              className={`text-[10px] font-mono tabular-nums ml-2.5 sm:ml-0 sm:mt-0.5 px-2 py-0.5 rounded-full font-medium ${
                isObsidian
                  ? isActive
                    ? "bg-cyan-400/25 text-white"
                    : "bg-white/10 text-slate-300"
                  : isActive
                  ? "bg-white/15 text-cyan-300"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {count !== undefined ? count : 0}
            </span>
          </button>
        );
      })}
    </div>
  );
}
