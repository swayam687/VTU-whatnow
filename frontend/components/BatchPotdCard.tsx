"use client";

import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Student, verifyPotdSolve } from "../lib/api";
import { MOTION, SURFACES, triggerHaptic } from "../lib/design-tokens";
import { sfx } from "../lib/sfx";

interface PotdData {
  ok: boolean;
  date: string;
  link: string;
  title: string;
  titleSlug: string;
  difficulty: string;
}

interface BatchPotdCardProps {
  isObsidian?: boolean;
  token?: string | null;
  myStudent?: Student | null;
  solvedTodayCount: number;
  onVerified?: (usn: string, streak: number) => void;
  onOpenAuth?: () => void;
  onOpenEditRadar?: () => void;
}

function getIstDateStr(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export default function BatchPotdCard({
  isObsidian = true,
  token,
  myStudent,
  solvedTodayCount,
  onVerified,
  onOpenAuth,
  onOpenEditRadar,
}: BatchPotdCardProps) {
  const [potd, setPotd] = useState<PotdData | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/radar/potd")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.ok) setPotd(d);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading || !potd) return null;

  const solvedToday = Boolean(myStudent?.potd_solved_today);
  const myStreak = Number(myStudent?.potd_streak || 0);
  const diff = (potd.difficulty || "Medium").toLowerCase();
  const diffCls =
    diff === "easy"
      ? isObsidian
        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/25"
        : "bg-emerald-50 text-emerald-700 border-emerald-200"
      : diff === "hard"
        ? isObsidian
          ? "bg-rose-500/10 text-rose-400 border-rose-500/25"
          : "bg-rose-50 text-rose-700 border-rose-200"
        : isObsidian
          ? "bg-amber-500/10 text-amber-400 border-amber-500/25"
          : "bg-amber-50 text-amber-700 border-amber-200";

  const handleVerify = async () => {
    triggerHaptic(10);
    sfx.playMechanicalClick();
    setStatusMsg(null);

    if (!token || !myStudent) {
      onOpenAuth?.();
      return;
    }

    const lcHandle = (myStudent.leetcode_handle || "").trim().replace(/^@/, "");
    if (!lcHandle) {
      setStatusMsg({ text: "Link your LeetCode username in your profile first.", tone: "warn" });
      onOpenEditRadar?.();
      return;
    }

    setVerifying(true);
    try {
      const lcRes = await fetch(`/api/radar/leetcode?user=${encodeURIComponent(lcHandle)}`);
      const lcData = await lcRes.json().catch(() => null);
      if (!lcRes.ok || !lcData?.ok) {
        setStatusMsg({ text: "Could not reach LeetCode right now. Try again in a moment.", tone: "warn" });
        return;
      }

      const recent: Array<{ slug?: string; title?: string }> = Array.isArray(lcData.recentSubmissions)
        ? lcData.recentSubmissions
        : [];
      const found = recent.some(
        (s) => (s.slug || "").toLowerCase() === potd.titleSlug.toLowerCase()
      );

      if (!found) {
        setStatusMsg({
          text: "Not found in your last 5 accepted LeetCode submissions yet.",
          tone: "warn",
        });
        return;
      }

      const verified = await verifyPotdSolve(token, {
        title_slug: potd.titleSlug,
        date_ist: getIstDateStr(),
      });
      sfx.playSonar();
      setStatusMsg({
        text: verified.already_verified
          ? `Already verified today • 🔥 ${verified.potd_streak}d streak`
          : `Verified! 🔥 ${verified.potd_streak}d streak`,
        tone: "ok",
      });
      onVerified?.(myStudent.usn, verified.potd_streak);
    } catch (err: unknown) {
      setStatusMsg({
        text: err instanceof Error ? err.message : "Verification failed.",
        tone: "warn",
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <motion.section
      aria-label="Daily Coding Problem"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: MOTION.normal, ease: MOTION.easeOut }}
      className={`rounded-3xl border p-5 mb-5 ${
        isObsidian ? SURFACES.cardObsidian : SURFACES.cardPaper
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-cyan-500 font-semibold">
              Batch PotD
            </span>
            <span className={`text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${diffCls}`}>
              {potd.difficulty}
            </span>
            <span className={`text-[11px] font-mono tabular-nums ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
              {solvedTodayCount} solved today
            </span>
          </div>
          <h3 className="text-base font-bold tracking-tight truncate">
            {potd.title}
          </h3>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 shrink-0">
          <a
            href={potd.link}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => triggerHaptic(6)}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-2xl border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
              isObsidian
                ? "border-white/15 text-zinc-200 hover:border-cyan-400/50 hover:text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-400"
            }`}
          >
            Solve on LeetCode ↗
          </a>
          <button
            type="button"
            disabled={verifying || solvedToday}
            onClick={handleVerify}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-2xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
              solvedToday
                ? isObsidian
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/35"
                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-cyan-500 hover:bg-cyan-400 text-slate-950"
            }`}
          >
            {solvedToday ? (
              <span className="font-mono tabular-nums">✓ 🔥 {myStreak}d</span>
            ) : verifying ? (
              "Checking..."
            ) : (
              "Verify Solve"
            )}
          </button>
        </div>
      </div>

      {statusMsg && (
        <p
          className={`mt-2.5 text-xs font-mono ${
            statusMsg.tone === "ok"
              ? isObsidian
                ? "text-emerald-400"
                : "text-emerald-700"
              : isObsidian
                ? "text-amber-400"
                : "text-amber-700"
          }`}
        >
          {statusMsg.text}
        </p>
      )}
    </motion.section>
  );
}
