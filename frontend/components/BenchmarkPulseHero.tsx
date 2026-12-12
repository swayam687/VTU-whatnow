"use client";

import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Student, AuthSession } from "../lib/api";
import Identicon from "./Identicon";
import CountUp from "./CountUp";
import BlurText from "./BlurText";
import {
  IconArrowRight,
  IconClose,
  IconCompare,
  IconFileText,
  IconKey,
  IconPencil,
  IconShield,
} from "./Icons";
import { sfx } from "../lib/sfx";

interface BenchmarkPulseHeroProps {
  isObsidian: boolean;
  activeBranch: string;
  heroStats: { count: number; avg: number; max: number };
  toppers: Student[];
  studentSession: AuthSession | null;
  myStudent: Student | null;
  myRank?: number;
  myRankTotal?: number;
  myRankScopeLabel?: string;
  hasCompareTarget: boolean;
  onOpenDetail: (usn: string, e?: React.MouseEvent) => void;
  onCompareWithTopper: () => void;
  onOpenAvatar: () => void;
  onOpenPrivacy: () => void;
  onSignOut: () => void;
  onOpenAuth: () => void;
}

function getFirstName(fullName?: string): string {
  const clean = (fullName || "").trim();
  if (!clean) return "Student";
  const first = clean.split(/\s+/)[0];
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export default function BenchmarkPulseHero({
  isObsidian,
  activeBranch,
  heroStats,
  toppers,
  studentSession,
  myStudent,
  myRank,
  myRankTotal,
  myRankScopeLabel,
  hasCompareTarget,
  onOpenDetail,
  onCompareWithTopper,
  onOpenAvatar,
  onOpenPrivacy,
  onSignOut,
  onOpenAuth,
}: BenchmarkPulseHeroProps) {
  const avgPct = Math.min(100, Math.max(0, heroStats.avg || 0));
  const peakRaw = toppers?.[0]?.percentage ?? heroStats.max ?? 0;
  const peakPct = Math.min(100, Math.max(avgPct, peakRaw));
  const myPct = myStudent ? Math.min(100, Math.max(0, myStudent.percentage)) : null;

  // Sweep smoothly from 0% on initial page load / reload once metrics are ready
  const [hasEntered, setHasEntered] = useState(false);
  const hasData = avgPct > 0 || peakPct > 0 || (myPct !== null && myPct > 0);

  useEffect(() => {
    if (!hasData || hasEntered) return;
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => {
        setHasEntered(true);
      });
    });
    return () => {
      cancelAnimationFrame(outerRaf);
      cancelAnimationFrame(innerRaf);
    };
  }, [hasData, hasEntered]);

  // Clamp dot coordinates inside track edges so markers never clip
  const clampMarker = (val: number) => Math.min(97.5, Math.max(2.5, val));
  const avgPos = hasEntered ? clampMarker(avgPct) : 0;
  const peakPos = hasEntered ? clampMarker(peakPct) : 0;
  const myPos = myPct !== null ? (hasEntered ? clampMarker(myPct) : 0) : null;

  // Highlighted span on the benchmark track (only shown when signed in so blue/cyan always represents "You")
  let spanLeft = avgPct;
  let spanWidth = 0;
  let isBelowAvg = false;

  if (myPct !== null) {
    if (myPct >= avgPct) {
      spanLeft = avgPct;
      spanWidth = Math.max(0, myPct - avgPct);
    } else {
      isBelowAvg = true;
      spanLeft = myPct;
      spanWidth = Math.max(0, avgPct - myPct);
    }
  }

  const animSpanLeft = hasEntered ? spanLeft : 0;
  const animSpanWidth = hasEntered ? spanWidth : 0;
  const animBaseWidth = hasEntered ? (isBelowAvg && myPct !== null ? myPct : avgPct) : 0;
  const trackTransition = { duration: 1.05, ease: [0.22, 1, 0.36, 1] as const };

  // Right-side standing badge text
  let standingBadge = `${peakPct.toFixed(1)}% Peak`;
  if (studentSession && myPct !== null) {
    const delta = myPct - avgPct;
    const rankDenom = myRankTotal && myRankTotal > 0 ? myRankTotal : heroStats.count;
    if (myRank && rankDenom > 0) {
      const topPct = Math.max(1, Math.min(99, Math.round((myRank / rankDenom) * 100)));
      standingBadge =
        topPct <= 50
          ? `Top ${topPct}% • ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs Avg`
          : `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs Avg`;
    } else {
      standingBadge = `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs Avg`;
    }
  }

  const branchTitle =
    activeBranch === "ALL" ? "Batch Benchmark Spectrum" : `${activeBranch} Benchmark Spectrum`;

  const displayName = studentSession ? getFirstName(studentSession.name) : "";
  const isUserTopper =
    Boolean(studentSession && toppers?.[0] && toppers[0].usn.toUpperCase() === studentSession.usn.toUpperCase());

  return (
    <section
      aria-label="Benchmark Pulse Overview"
      className={`rounded-2xl sm:rounded-3xl p-4 sm:p-5 border backdrop-blur-md transition-all space-y-4 ${
        isObsidian
          ? "bg-[#0c0e12]/90 border-white/10 text-slate-100 shadow-lg shadow-black/25"
          : "bg-white/90 border-slate-200/90 text-slate-900 shadow-sm"
      }`}
    >
      {/* Top Identity / Public Header Row */}
      {studentSession ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              onClick={() => {
                sfx.playMechanicalClick();
                onOpenAvatar();
              }}
              className="cursor-pointer group relative shrink-0 transition-transform hover:scale-105 active:scale-95"
              title="Customize Avatar"
            >
              <Identicon
                usn={studentSession.usn}
                name={studentSession.name}
                percentage={myStudent?.percentage}
                totalBacklogs={myStudent?.total_backlogs}
                customPixelArt={myStudent?.avatar_pixel_art}
                size={46}
                isEditable={true}
                onEditClick={onOpenAvatar}
              />
            </div>

            <div className="min-w-0">
              <h1 className="font-bold text-base sm:text-lg tracking-tight leading-snug truncate">
                Hey, {displayName}
              </h1>
              <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-xs font-mono">
                <span
                  className={`font-semibold px-2 py-0.5 rounded-md border ${
                    isObsidian
                      ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                      : "bg-slate-950 border-slate-950 text-cyan-300"
                  }`}
                >
                  {studentSession.usn}
                </span>
                <span className={isObsidian ? "text-slate-400" : "text-slate-600"}>
                  • {studentSession.branch}
                  {myRank !== undefined ? ` • Rank #${myRank}${myRankScopeLabel ? ` ${myRankScopeLabel}` : ""}` : ""}
                </span>
              </div>
            </div>
          </div>

          {/* Secondary Compact Icon Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                onOpenAvatar();
              }}
              title="Avatar"
              aria-label="Customize Avatar"
              className={`p-2 rounded-xl border transition-all active:scale-95 cursor-pointer ${
                isObsidian
                  ? "bg-white/5 border-white/10 text-cyan-300 hover:bg-cyan-500/15 hover:border-cyan-500/30"
                  : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-950 hover:text-cyan-300"
              }`}
            >
              <IconPencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                onOpenPrivacy();
              }}
              title="Privacy Settings"
              aria-label="Privacy Settings"
              className={`p-2 rounded-xl border transition-all active:scale-95 cursor-pointer ${
                isObsidian
                  ? "bg-white/5 border-white/10 text-cyan-300 hover:bg-cyan-500/15 hover:border-cyan-500/30"
                  : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-950 hover:text-cyan-300"
              }`}
            >
              <IconShield className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                onSignOut();
              }}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-2 rounded-xl border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 transition-all active:scale-95 cursor-pointer"
            >
              <IconClose className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl overflow-hidden shrink-0 border border-white/10 bg-black flex items-center justify-center shadow-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/preview-badge.jpg"
                alt="VTU WhatNow"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <BlurText
                text="Departmental Results"
                delay={35}
                animateBy="words"
                direction="top"
                className="font-bold text-base sm:text-lg tracking-tight leading-snug"
              />
              <p className={`text-xs font-mono tabular-nums mt-0.5 ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                <CountUp to={heroStats.count} duration={0.9} className="font-semibold" /> Students •{" "}
                {activeBranch === "ALL" ? "All Branches" : activeBranch}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              onOpenAuth();
            }}
            className={`px-3.5 sm:px-4 py-2 rounded-xl font-bold text-xs active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
              isObsidian
                ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20"
                : "bg-slate-950 hover:bg-slate-900 text-white shadow-xs"
            }`}
          >
            <IconKey className={`w-3.5 h-3.5 ${isObsidian ? "" : "text-cyan-400"}`} />
            <span>Sign In</span>
          </button>
        </div>
      )}

      {/* Visual Benchmark Spectrum Track */}
      <div
        className={`p-3.5 sm:p-4 rounded-2xl border space-y-2.5 ${
          isObsidian
            ? "bg-white/[0.03] border-white/10"
            : "bg-slate-50/90 border-slate-200/80"
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <span className={isObsidian ? "text-slate-400" : "text-slate-600"}>
            {branchTitle}
          </span>
          <span
            className={`font-bold shrink-0 ${
              myPct !== null
                ? isBelowAvg
                  ? "text-amber-500"
                  : isObsidian
                  ? "text-cyan-400"
                  : "text-cyan-700"
                : "text-amber-500"
            }`}
          >
            {standingBadge}
          </span>
        </div>

        {/* Spectrum Bar */}
        <div
          className={`relative h-3 rounded-full ${
            isObsidian ? "bg-white/10" : "bg-slate-200/90"
          }`}
          role="img"
          aria-label={`Class average ${avgPct.toFixed(1)}%, highest ${peakPct.toFixed(1)}%${
            myPct !== null ? `, your score ${myPct.toFixed(1)}%` : ""
          }`}
        >
          {/* Subtle quartile ticks */}
          <div className={`absolute top-0 bottom-0 left-1/4 w-px ${isObsidian ? "bg-white/10" : "bg-slate-300/80"}`} />
          <div className={`absolute top-0 bottom-0 left-1/2 w-px ${isObsidian ? "bg-white/10" : "bg-slate-300/80"}`} />
          <div className={`absolute top-0 bottom-0 left-3/4 w-px ${isObsidian ? "bg-white/10" : "bg-slate-300/80"}`} />

          {/* Avg base trail sweeping from 0% up to Avg (or You if below Avg) */}
          <motion.div
            initial={{ width: "0%" }}
            animate={{ width: `${animBaseWidth}%` }}
            transition={trackTransition}
            className={`absolute top-0 bottom-0 left-0 z-0 rounded-l-full ${
              isObsidian ? "bg-slate-400/60" : "bg-slate-900"
            }`}
          />

          {/* Highlighted span (Avg -> You, or Avg -> Peak when public) */}
          <motion.div
            initial={{ left: "0%", width: "0%" }}
            animate={{ left: `${animSpanLeft}%`, width: `${animSpanWidth}%` }}
            transition={trackTransition}
            className={`absolute top-0 bottom-0 z-10 rounded-r-full ${
              isBelowAvg
                ? "bg-amber-500"
                : isObsidian
                ? "bg-cyan-400/90"
                : "bg-cyan-600"
            }`}
          />

          {/* Class Average Vertical Marker */}
          <motion.div
            initial={{ left: "0%" }}
            animate={{ left: `${avgPos}%` }}
            transition={trackTransition}
            title={`Class Avg: ${avgPct.toFixed(1)}%`}
            className={`absolute -top-0.5 -bottom-0.5 z-20 w-1 -ml-0.5 rounded-full ${
              isObsidian ? "bg-slate-300" : "bg-slate-700"
            }`}
          />

          {/* Rank #1 Topper Dot */}
          <motion.div
            initial={{ left: "0%" }}
            animate={{ left: `${peakPos}%` }}
            transition={trackTransition}
            title={`Rank #1: ${peakPct.toFixed(1)}%`}
            className={`absolute top-1/2 -translate-y-1/2 z-20 w-3.5 h-3.5 -ml-[7px] rounded-full bg-amber-400 border-2 shadow-sm ${
              isObsidian ? "border-[#0c0e12]" : "border-white"
            }`}
          />

          {/* Authenticated Student's Dot */}
          {myPos !== null && (
            <motion.div
              initial={{ left: "0%" }}
              animate={{ left: `${myPos}%` }}
              transition={trackTransition}
              title={`Your Score: ${myPct?.toFixed(1)}%`}
              className={`absolute top-1/2 -translate-y-1/2 z-20 w-4 h-4 -ml-2 rounded-full border-2 shadow-sm ${
                isBelowAvg
                  ? "bg-amber-500"
                  : isObsidian
                  ? "bg-cyan-400 shadow-cyan-500/40"
                  : "bg-cyan-600"
              } ${isObsidian ? "border-[#0c0e12]" : "border-white"}`}
            />
          )}
        </div>

        {/* Spectrum Readout Legend */}
        <div className={`flex items-center justify-between gap-2 text-xs font-mono tabular-nums ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
          <span>
            Avg{" "}
            <strong className={isObsidian ? "text-slate-100" : "text-slate-900"}>
              <CountUp key={`avg-${activeBranch}-${avgPct}`} to={avgPct} decimals={1} suffix="%" duration={0.8} />
            </strong>
          </span>

          {myPct !== null ? (
            <span>
              You{" "}
              <strong className={isBelowAvg ? "text-amber-500" : isObsidian ? "text-cyan-400" : "text-cyan-700"}>
                <CountUp key={`you-${myPct}`} to={myPct} decimals={1} suffix="%" duration={0.8} />
              </strong>
            </span>
          ) : (
            <span>
              <strong className={isObsidian ? "text-slate-200" : "text-slate-900"}>
                <CountUp key={`cnt-${activeBranch}-${heroStats.count}`} to={heroStats.count} duration={0.8} />
              </strong>{" "}
              Students
            </span>
          )}

          <span>
            #1{" "}
            <strong className="text-amber-500">
              <CountUp key={`max-${activeBranch}-${peakPct}`} to={peakPct} decimals={1} suffix="%" duration={0.8} />
            </strong>
          </span>
        </div>
      </div>

      {/* Unified Bottom Action Row */}
      {studentSession ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={(e) => {
              sfx.playMechanicalClick();
              onOpenDetail(studentSession.usn, e);
            }}
            className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 active:scale-[0.98] cursor-pointer ${
              isObsidian
                ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20"
                : "bg-slate-950 hover:bg-slate-900 text-white shadow-xs"
            }`}
          >
            <IconFileText className={`w-4 h-4 ${isObsidian ? "" : "text-cyan-400"}`} />
            <span>View Marksheet</span>
          </button>

          <button
            type="button"
            disabled={!hasCompareTarget || isUserTopper}
            onClick={() => {
              sfx.playMechanicalClick();
              onCompareWithTopper();
            }}
            className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold border transition-all flex items-center justify-center gap-2 active:scale-[0.98] ${
              !hasCompareTarget || isUserTopper
                ? "opacity-50 cursor-not-allowed border-slate-200 dark:border-white/10"
                : isObsidian
                ? "bg-white/5 hover:bg-white/10 border-white/15 text-white cursor-pointer"
                : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-900 cursor-pointer"
            }`}
          >
            <IconCompare className={`w-4 h-4 ${isObsidian ? "text-cyan-400" : "text-cyan-700"}`} />
            <span>{isUserTopper ? "You're Rank #1" : "Compare vs #1"}</span>
          </button>
        </div>
      ) : (
        <div
          className={`flex items-center justify-between gap-3 pt-1 text-xs ${
            isObsidian ? "text-slate-400" : "text-slate-600"
          }`}
        >
          <span className="truncate">
            Sign in with your USN to place your score on the spectrum and unlock full marksheets.
          </span>
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              onOpenAuth();
            }}
            className={`inline-flex items-center gap-1 font-semibold shrink-0 hover:underline cursor-pointer ${
              isObsidian ? "text-cyan-400" : "text-cyan-700"
            }`}
          >
            <span>Unlock</span>
            <IconArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
