"use client";

import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Student, updateStudentRadarCache } from "../lib/api";

interface GitHubRadar {
  ok: boolean;
  profile?: { login: string; avatarUrl: string; publicRepos: number; followers: number; url: string };
  topLanguages?: string[];
  totalStars?: number;
  contributions?: Array<{ date: string; count: number; level: number }>;
  commits30d?: number;
  recentActivity?: Array<{ type: string; repo: string; detail: string; createdAt: string }>;
}

interface LeetCodeRadar {
  ok: boolean;
  totalSolved?: number;
  easySolved?: number;
  mediumSolved?: number;
  hardSolved?: number;
}

interface CodeforcesRadar {
  ok: boolean;
  rating?: number;
  rank?: string;
}

interface DevRadarSectionProps {
  student: Student;
  isObsidian?: boolean;
  isOwner?: boolean;
  ownerToken?: string;
  onEditProfile?: () => void;
  onOpenAttendance?: () => void;
  onOpenNotes?: () => void;
}

const LEVEL_COLORS_DARK = ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"];
const LEVEL_COLORS_LIGHT = ["#e2e8f0", "#86efac", "#4ade80", "#16a34a", "#166534"];

function ExternalIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

function cfColor(rating: number): string {
  if (rating >= 2100) return "text-amber-400 border-amber-500/35 bg-amber-500/10";
  if (rating >= 1600) return "text-sky-400 border-sky-500/35 bg-sky-500/10";
  if (rating >= 1400) return "text-cyan-400 border-cyan-500/35 bg-cyan-500/10";
  if (rating >= 1200) return "text-emerald-400 border-emerald-500/35 bg-emerald-500/10";
  return "text-zinc-400 border-white/10 bg-white/5";
}

export default function DevRadarSection({
  student,
  isObsidian = true,
  isOwner = false,
  ownerToken,
  onEditProfile,
  onOpenAttendance,
  onOpenNotes,
}: DevRadarSectionProps) {
  const [loading, setLoading] = useState(false);
  const [gh, setGh] = useState<GitHubRadar | null>(null);
  const [lc, setLc] = useState<LeetCodeRadar | null>(null);
  const [cf, setCf] = useState<CodeforcesRadar | null>(null);

  useEffect(() => {
    const ghHandle = student.github_handle || "";
    const lcHandle = student.leetcode_handle || "";
    const cfHandle = student.codeforces_handle || "";
    setGh(null);
    setLc(null);
    setCf(null);
    if (!ghHandle && !lcHandle && !cfHandle) return;

    let cancelled = false;
    setLoading(true);
    Promise.all([
      ghHandle
        ? fetch(`/api/radar/github?user=${encodeURIComponent(ghHandle)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : Promise.resolve(null),
      lcHandle
        ? fetch(`/api/radar/leetcode?user=${encodeURIComponent(lcHandle)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : Promise.resolve(null),
      cfHandle
        ? fetch(`/api/radar/codeforces?user=${encodeURIComponent(cfHandle)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : Promise.resolve(null),
    ]).then(([ghRes, lcRes, cfRes]) => {
      if (cancelled) return;
      setGh(ghRes);
      setLc(lcRes);
      setCf(cfRes);
      setLoading(false);

      const lastSync = student.radar_synced_at ? Date.parse(student.radar_synced_at) : 0;
      const stale = !lastSync || Date.now() - lastSync > 6 * 60 * 60 * 1000;
      if (isOwner && ownerToken && stale && (ghRes?.ok || lcRes?.ok || cfRes?.ok)) {
        updateStudentRadarCache(ownerToken, student.usn, {
          github_commits_30d: ghRes?.ok ? Number(ghRes.commits30d || 0) : undefined,
          leetcode_solved: lcRes?.ok ? Number(lcRes.totalSolved || 0) : undefined,
          codeforces_rating: cfRes?.ok ? Number(cfRes.rating || 0) : undefined,
        }).catch(() => {});
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    student.usn,
    student.github_handle,
    student.leetcode_handle,
    student.codeforces_handle,
    student.radar_synced_at,
    isOwner,
    ownerToken,
  ]);

  const palette = isObsidian ? LEVEL_COLORS_DARK : LEVEL_COLORS_LIGHT;
  const surfaceCls = isObsidian
    ? "rounded-xl border border-white/10 bg-[#0b0d11] p-4"
    : "rounded-xl border border-slate-200 bg-slate-50/70 p-4";

  const pillCls = isObsidian
    ? "inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-mono border border-white/10 text-zinc-200 hover:border-cyan-400/60 hover:text-white transition-colors"
    : "inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-mono border border-slate-200 bg-white text-slate-800 hover:border-slate-900 transition-colors";

  const builderHref =
    student.builder_url ||
    (student.sunstone_builder_id
      ? `https://builders.sunstone.in/builders/${encodeURIComponent(student.sunstone_builder_id)}`
      : "");

  const hasAnyHandle = Boolean(
    student.github_handle ||
      student.leetcode_handle ||
      student.codeforces_handle ||
      student.linkedin_url ||
      builderHref ||
      student.instagram_handle ||
      student.snapchat_handle
  );

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className={`pt-5 border-t space-y-3.5 ${isObsidian ? "border-white/10" : "border-slate-200"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`text-xs font-semibold tracking-tight ${isObsidian ? "text-zinc-200" : "text-slate-900"}`}>
            Dev Radar &amp; Profiles
          </h3>
          {student.bio_tagline && (
            <p className={`text-xs mt-0.5 leading-snug ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
              {student.bio_tagline}
            </p>
          )}
        </div>
        {isOwner && onEditProfile && (
          <button
            type="button"
            onClick={onEditProfile}
            className="min-h-[32px] px-3 py-1 rounded-lg text-[11px] font-mono font-semibold border border-cyan-500/35 text-cyan-400 hover:bg-cyan-500/10 active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            Edit Profile
          </button>
        )}
      </div>

      {/* Compact Logo-Only Social Row (owner can click unlinked icons to add) */}
      {(hasAnyHandle || (isOwner && onEditProfile)) && (
        <div className="flex flex-wrap items-center gap-2">
          {student.github_handle ? (
            <a
              href={`https://github.com/${student.github_handle}`}
              target="_blank"
              rel="noreferrer"
              title={`GitHub (@${student.github_handle})`}
              aria-label={`GitHub @${student.github_handle}`}
              className={`w-9 h-9 rounded-xl border inline-flex items-center justify-center transition-colors ${
                isObsidian
                  ? "border-white/10 bg-[#0b0d11] text-zinc-200 hover:border-cyan-400/60 hover:text-white"
                  : "border-slate-200 bg-white text-slate-800 hover:border-slate-900"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5a12 12 0 0 0-3.79 23.4c.6.11.82-.26.82-.58v-2.02c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6.02 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.63-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z" />
              </svg>
            </a>
          ) : isOwner && onEditProfile ? (
            <button
              type="button"
              onClick={onEditProfile}
              title="Add GitHub"
              aria-label="Add GitHub"
              className={`w-9 h-9 rounded-xl border border-dashed inline-flex items-center justify-center opacity-55 hover:opacity-100 transition-opacity cursor-pointer ${
                isObsidian ? "border-white/25 text-zinc-400 hover:border-cyan-400 hover:text-cyan-300" : "border-slate-300 text-slate-500 hover:border-slate-700"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5a12 12 0 0 0-3.79 23.4c.6.11.82-.26.82-.58v-2.02c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6.02 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.63-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z" />
              </svg>
            </button>
          ) : null}

          {student.linkedin_url ? (
            <a
              href={student.linkedin_url}
              target="_blank"
              rel="noreferrer"
              title="LinkedIn"
              aria-label="LinkedIn"
              className={`w-9 h-9 rounded-xl border inline-flex items-center justify-center transition-colors ${
                isObsidian
                  ? "border-white/10 bg-[#0b0d11] text-cyan-400 hover:border-cyan-400/60"
                  : "border-slate-200 bg-white text-sky-700 hover:border-sky-600"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9h4v12H3V9Zm7 0h3.8v1.7h.05c.53-.98 1.82-2 3.75-2 4.01 0 4.75 2.64 4.75 6.07V21h-4v-5.5c0-1.31-.02-3-1.83-3-1.83 0-2.11 1.43-2.11 2.9V21h-4V9Z" />
              </svg>
            </a>
          ) : isOwner && onEditProfile ? (
            <button
              type="button"
              onClick={onEditProfile}
              title="Add LinkedIn"
              aria-label="Add LinkedIn"
              className={`w-9 h-9 rounded-xl border border-dashed inline-flex items-center justify-center opacity-55 hover:opacity-100 transition-opacity cursor-pointer ${
                isObsidian ? "border-white/25 text-zinc-400 hover:border-cyan-400 hover:text-cyan-300" : "border-slate-300 text-slate-500 hover:border-slate-700"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9h4v12H3V9Zm7 0h3.8v1.7h.05c.53-.98 1.82-2 3.75-2 4.01 0 4.75 2.64 4.75 6.07V21h-4v-5.5c0-1.31-.02-3-1.83-3-1.83 0-2.11 1.43-2.11 2.9V21h-4V9Z" />
              </svg>
            </button>
          ) : null}

          {student.instagram_handle ? (
            <a
              href={`https://instagram.com/${student.instagram_handle}`}
              target="_blank"
              rel="noreferrer"
              title={`Instagram (@${student.instagram_handle})`}
              aria-label={`Instagram @${student.instagram_handle}`}
              className={`w-9 h-9 rounded-xl border inline-flex items-center justify-center transition-colors ${
                isObsidian
                  ? "border-white/10 bg-[#0b0d11] text-pink-400 hover:border-pink-400/60"
                  : "border-slate-200 bg-white text-pink-600 hover:border-pink-500"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2" width="20" height="20" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              </svg>
            </a>
          ) : isOwner && onEditProfile ? (
            <button
              type="button"
              onClick={onEditProfile}
              title="Add Instagram"
              aria-label="Add Instagram"
              className={`w-9 h-9 rounded-xl border border-dashed inline-flex items-center justify-center opacity-55 hover:opacity-100 transition-opacity cursor-pointer ${
                isObsidian ? "border-white/25 text-zinc-400 hover:border-pink-400 hover:text-pink-300" : "border-slate-300 text-slate-500 hover:border-slate-700"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2" width="20" height="20" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
              </svg>
            </button>
          ) : null}

          {student.snapchat_handle ? (
            <a
              href={`https://www.snapchat.com/add/${student.snapchat_handle}`}
              target="_blank"
              rel="noreferrer"
              title={`Snapchat (@${student.snapchat_handle})`}
              aria-label={`Snapchat @${student.snapchat_handle}`}
              className={`w-9 h-9 rounded-xl border inline-flex items-center justify-center transition-colors ${
                isObsidian
                  ? "border-white/10 bg-[#0b0d11] text-amber-300 hover:border-amber-400/60"
                  : "border-slate-200 bg-white text-amber-500 hover:border-amber-500"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3c-2.8 0-4.5 2-4.5 4.7v2.4c-.6.2-1.4.2-1.8.6-.4.5.3 1.1 1 1.4-.4 1.3-1.4 2.4-2.7 3 .2.6 1 .9 2 1 .2.5.4 1.1.8 1.2 1.2.3 2 .1 3.1.8.6.4 1.3.9 2.1.9s1.5-.5 2.1-.9c1.1-.7 1.9-.5 3.1-.8.4-.1.6-.7.8-1.2 1-.1 1.8-.4 2-1-1.3-.6-2.3-1.7-2.7-3 .7-.3 1.4-.9 1-1.4-.4-.4-1.2-.4-1.8-.6V7.7C16.5 5 14.8 3 12 3Z" />
              </svg>
            </a>
          ) : isOwner && onEditProfile ? (
            <button
              type="button"
              onClick={onEditProfile}
              title="Add Snapchat"
              aria-label="Add Snapchat"
              className={`w-9 h-9 rounded-xl border border-dashed inline-flex items-center justify-center opacity-55 hover:opacity-100 transition-opacity cursor-pointer ${
                isObsidian ? "border-white/25 text-zinc-400 hover:border-amber-400 hover:text-amber-300" : "border-slate-300 text-slate-500 hover:border-slate-700"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3c-2.8 0-4.5 2-4.5 4.7v2.4c-.6.2-1.4.2-1.8.6-.4.5.3 1.1 1 1.4-.4 1.3-1.4 2.4-2.7 3 .2.6 1 .9 2 1 .2.5.4 1.1.8 1.2 1.2.3 2 .1 3.1.8.6.4 1.3.9 2.1.9s1.5-.5 2.1-.9c1.1-.7 1.9-.5 3.1-.8.4-.1.6-.7.8-1.2 1-.1 1.8-.4 2-1-1.3-.6-2.3-1.7-2.7-3 .7-.3 1.4-.9 1-1.4-.4-.4-1.2-.4-1.8-.6V7.7C16.5 5 14.8 3 12 3Z" />
              </svg>
            </button>
          ) : null}

          {builderHref && (
            <a href={builderHref} target="_blank" rel="noreferrer" className={pillCls} title={`Sunstone Builder: ${student.sunstone_builder_id || "Profile"}`}>
              <span className="text-emerald-400">Builder</span>
              <ExternalIcon />
            </a>
          )}
        </div>
      )}

      {!student.github_handle && !student.leetcode_handle && !student.codeforces_handle ? (
        <div className={`${surfaceCls} text-xs ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
          Not linked yet — claim your USN to flex your GitHub &amp; LeetCode.
        </div>
      ) : loading ? (
        <div className={`${surfaceCls} space-y-3 animate-pulse`}>
          <div className={`h-4 w-36 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200"}`} />
          <div className={`h-[88px] w-full rounded-lg ${isObsidian ? "bg-white/[0.05]" : "bg-slate-200/70"}`} />
        </div>
      ) : (
        <div className="space-y-3">
          {gh?.ok && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
              className={`${surfaceCls} space-y-3.5`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className={`text-[11px] font-medium ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                    GitHub activity (30d)
                  </span>
                  <div className="flex items-baseline gap-2 mt-0.5 font-mono tabular-nums">
                    <span className="text-xl font-bold tracking-tight">{gh.commits30d || 0}</span>
                    <span className={`text-xs ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>commits</span>
                  </div>
                </div>
                <div className={`flex items-center gap-3 text-[11px] font-mono tabular-nums ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                  <span>{gh.profile?.publicRepos || 0} repos</span>
                  <span>{gh.totalStars || 0} stars</span>
                  <span>{gh.profile?.followers || 0} followers</span>
                </div>
              </div>

              {gh.topLanguages && gh.topLanguages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {gh.topLanguages.map((lang) => (
                    <span
                      key={lang}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono border ${
                        isObsidian
                          ? "border-white/10 bg-white/[0.04] text-cyan-300"
                          : "border-slate-200 bg-white text-slate-800"
                      }`}
                    >
                      {lang}
                    </span>
                  ))}
                </div>
              )}

              {/* True 7-Row GitHub Contribution Calendar */}
              {gh.contributions && gh.contributions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="overflow-x-auto pb-1">
                    <div
                      className="grid grid-flow-col gap-[3px] w-max"
                      style={{ gridTemplateRows: "repeat(7, minmax(0, 1fr))" }}
                    >
                      {gh.contributions.map((day) => {
                        const lvl = Math.min(4, Math.max(0, day.level || 0));
                        return (
                          <span
                            key={day.date}
                            title={`${day.date}: ${day.count} contributions`}
                            className="w-[10px] h-[10px] sm:w-[11px] sm:h-[11px] rounded-[2px] transition-opacity hover:opacity-80"
                            style={{ backgroundColor: palette[lvl] }}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <div className={`flex items-center justify-end gap-1.5 text-[10px] font-mono ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                    <span>Less</span>
                    {palette.map((c, i) => (
                      <span key={i} className="w-[9px] h-[9px] rounded-[2px]" style={{ backgroundColor: c }} />
                    ))}
                    <span>More</span>
                  </div>
                </div>
              )}

              {gh.recentActivity && gh.recentActivity.length > 0 && (
                <div className={`pt-3 border-t divide-y ${isObsidian ? "border-white/10 divide-white/[0.06]" : "border-slate-200 divide-slate-200/70"}`}>
                  {gh.recentActivity.slice(0, 4).map((ev, idx) => (
                    <div key={idx} className="py-1.5 flex items-center justify-between gap-3 text-xs">
                      <span className={`truncate ${isObsidian ? "text-zinc-300" : "text-slate-700"}`}>
                        {ev.detail}
                      </span>
                      <span className={`shrink-0 font-mono text-[10px] ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
                        {ev.repo.split("/")[1] || ev.repo}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {(lc?.ok || cf?.ok) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {lc?.ok && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: 0.05 }}
                  className={`${surfaceCls} space-y-2.5`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className={`text-[11px] font-medium ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                      LeetCode
                    </span>
                    <span className="text-sm font-mono font-bold tabular-nums">
                      {lc.totalSolved || 0} <span className={`text-xs font-normal ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>solved</span>
                    </span>
                  </div>
                  <div className={`grid grid-cols-3 divide-x text-center font-mono text-xs pt-1 ${isObsidian ? "divide-white/10" : "divide-slate-200"}`}>
                    <div>
                      <div className="text-[10px] text-emerald-400">Easy</div>
                      <div className="font-bold tabular-nums mt-0.5">{lc.easySolved || 0}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-amber-400">Med</div>
                      <div className="font-bold tabular-nums mt-0.5">{lc.mediumSolved || 0}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-rose-400">Hard</div>
                      <div className="font-bold tabular-nums mt-0.5">{lc.hardSolved || 0}</div>
                    </div>
                  </div>
                </motion.div>
              )}

              {cf?.ok && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: 0.08 }}
                  className={`${surfaceCls} flex items-center justify-between`}
                >
                  <div>
                    <span className={`text-[11px] font-medium ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                      Codeforces
                    </span>
                    <p className="text-sm font-semibold mt-0.5 capitalize">{cf.rank || "unrated"}</p>
                  </div>
                  <span className={`px-3 py-1 rounded-lg border font-mono text-sm font-bold tabular-nums ${cfColor(cf.rating || 0)}`}>
                    {cf.rating || 0}
                  </span>
                </motion.div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Quick Actions (Bunk Invite & Shared Notes) */}
      {(onOpenAttendance || onOpenNotes) && (
        <div className={`${surfaceCls} space-y-2`}>
          <p className={`text-[10px] font-mono uppercase tracking-wider ${isObsidian ? "text-zinc-500" : "text-slate-500"}`}>
            Quick Actions
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {onOpenAttendance && (
              <button
                type="button"
                onClick={onOpenAttendance}
                className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer flex items-center justify-between"
              >
                <span>Send Bunk Invite Link</span>
                <span className="font-mono">→</span>
              </button>
            )}
            {onOpenNotes && (
              <button
                type="button"
                onClick={onOpenNotes}
                className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center justify-between ${
                  isObsidian ? "border-white/15 hover:bg-white/5 text-white" : "border-slate-300 hover:bg-white text-slate-900"
                }`}
              >
                <span>Browse Shared Notes &amp; PYQs</span>
                <span className="font-mono">→</span>
              </button>
            )}
          </div>
        </div>
      )}
    </motion.section>
  );
}
