"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Student, updateStudentRadarCache } from "../lib/api";
import { sfx } from "../lib/sfx";

interface GitHubRadar {
  ok: boolean;
  profile?: { login: string; avatarUrl: string; publicRepos: number; followers: number; url: string };
  topLanguages?: string[];
  totalStars?: number;
  contributions?: Array<{ date: string; count: number; level: number }>;
  commits30d?: number;
  totalLastYear?: number;
  recentActivity?: Array<{ type: string; repo: string; detail: string; createdAt: string }>;
}

interface LeetCodeRadar {
  ok: boolean;
  ranking?: number;
  totalSolved?: number;
  easySolved?: number;
  mediumSolved?: number;
  hardSolved?: number;
  recentSubmissions?: Array<{ title: string; url: string }>;
}

interface CodeforcesRadar {
  ok: boolean;
  handle?: string;
  rating?: number;
  maxRating?: number;
  rank?: string;
}

interface StudentDossierDrawerProps {
  student: Student | null;
  isObsidian?: boolean;
  isOwner?: boolean;
  ownerToken?: string;
  onClose: () => void;
  onCompare?: (student: Student) => void;
  onOpenMarksheet?: (usn: string) => void;
  onEditProfile?: () => void;
  onOpenAttendance?: () => void;
  onOpenNotes?: () => void;
}

const LEVEL_COLORS_DARK = ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"];
const LEVEL_COLORS_LIGHT = ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"];

function cfColor(rating: number): string {
  if (rating >= 2100) return "text-amber-400 border-amber-500/40 bg-amber-500/10";
  if (rating >= 1600) return "text-sky-400 border-sky-500/40 bg-sky-500/10";
  if (rating >= 1400) return "text-cyan-400 border-cyan-500/40 bg-cyan-500/10";
  if (rating >= 1200) return "text-emerald-400 border-emerald-500/40 bg-emerald-500/10";
  return "text-zinc-400 border-white/10 bg-white/5";
}

export default function StudentDossierDrawer({
  student,
  isObsidian = true,
  isOwner = false,
  ownerToken,
  onClose,
  onCompare,
  onOpenMarksheet,
  onEditProfile,
  onOpenAttendance,
  onOpenNotes,
}: StudentDossierDrawerProps) {
  const [tab, setTab] = useState<"academics" | "radar" | "activity">("radar");
  const [loadingRadar, setLoadingRadar] = useState(false);
  const [gh, setGh] = useState<GitHubRadar | null>(null);
  const [lc, setLc] = useState<LeetCodeRadar | null>(null);
  const [cf, setCf] = useState<CodeforcesRadar | null>(null);

  useEffect(() => {
    if (!student) return;
    setTab(student.github_handle ? "radar" : "academics");
    setGh(null);
    setLc(null);
    setCf(null);

    const ghHandle = student.github_handle || "";
    const lcHandle = student.leetcode_handle || "";
    const cfHandle = student.codeforces_handle || "";
    if (!ghHandle && !lcHandle && !cfHandle) return;

    let cancelled = false;
    setLoadingRadar(true);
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
      setLoadingRadar(false);

      // Silently refresh backend cache if viewer is the authenticated owner and data is stale (>6h)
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
  }, [student, isOwner, ownerToken]);

  const cardCls = isObsidian
    ? "rounded-xl border border-white/10 bg-white/[0.025] p-4"
    : "rounded-xl border border-slate-200 bg-slate-50/70 p-4";

  return (
    <AnimatePresence>
      {student && (
        <div className="fixed inset-0 z-[70] flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className={`relative w-full max-w-md h-full border-l shadow-2xl flex flex-col overflow-hidden ${
              isObsidian ? "bg-[#090b0f] border-white/12 text-white" : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            {/* Header */}
            <div className={`p-5 border-b ${isObsidian ? "border-white/10" : "border-slate-200"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                      {student.branch}
                    </span>
                    {student.sunstone_builder_id && (
                      <a
                        href={`https://builders.sunstone.in/builders/${encodeURIComponent(student.sunstone_builder_id)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] font-mono px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                      >
                        Builder: {student.sunstone_builder_id} ↗
                      </a>
                    )}
                  </div>
                  <h2 className="text-lg font-bold tracking-tight mt-2 truncate">{student.name}</h2>
                  <p className={`text-xs font-mono ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>{student.usn}</p>
                  {student.bio_tagline && (
                    <p className={`text-xs mt-1.5 leading-snug ${isObsidian ? "text-zinc-300" : "text-slate-600"}`}>
                      {student.bio_tagline}
                    </p>
                  )}
                </div>
                <button
                  onClick={onClose}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer ${
                    isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Close
                </button>
              </div>

              {/* 3-Tab Switcher */}
              <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl mt-4 border ${isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-200"}`}>
                {(["radar", "academics", "activity"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setTab(t);
                    }}
                    className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      tab === t
                        ? isObsidian
                          ? "bg-cyan-500 text-slate-950"
                          : "bg-slate-900 text-white"
                        : isObsidian
                          ? "text-zinc-400 hover:text-white"
                          : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {t === "radar" ? "Dev Radar" : t === "academics" ? "Academics" : "Activity"}
                  </button>
                ))}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {tab === "activity" ? (
                <div className="space-y-3">
                  <div className={cardCls}>
                    <p className="text-[10px] font-mono uppercase text-zinc-500">Quick Actions</p>
                    <div className="mt-3 space-y-2">
                      {onOpenAttendance && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenAttendance();
                          }}
                          className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer text-left flex items-center justify-between"
                        >
                          <span>Send Bunk Invite Link</span>
                          <span className="font-mono">→</span>
                        </button>
                      )}
                      {onOpenNotes && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenNotes();
                          }}
                          className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer text-left flex items-center justify-between ${
                            isObsidian ? "border-white/12 hover:bg-white/5 text-white" : "border-slate-300 hover:bg-slate-50 text-slate-900"
                          }`}
                        >
                          <span>Browse Shared Notes &amp; PYQs</span>
                          <span className="font-mono">→</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className={cardCls}>
                    <p className="text-[10px] font-mono uppercase text-zinc-500">Radar Status</p>
                    <p className={`text-xs mt-1.5 font-mono ${isObsidian ? "text-zinc-300" : "text-slate-700"}`}>
                      {student.radar_synced_at
                        ? `Last synced ${new Date(student.radar_synced_at).toLocaleString()}`
                        : "Syncs automatically every 6h via Vercel Edge cache."}
                    </p>
                  </div>
                </div>
              ) : tab === "academics" ? (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className={cardCls}>
                      <p className="text-[10px] font-mono uppercase text-zinc-500">CGPA</p>
                      <p className="text-xl font-bold font-mono tabular-nums mt-1">{(student.cgpa || 0).toFixed(2)}</p>
                    </div>
                    <div className={cardCls}>
                      <p className="text-[10px] font-mono uppercase text-zinc-500">SGPA</p>
                      <p className="text-xl font-bold font-mono tabular-nums mt-1">{(student.sgpa || 0).toFixed(2)}</p>
                    </div>
                    <div className={cardCls}>
                      <p className="text-[10px] font-mono uppercase text-zinc-500">Backlogs</p>
                      <p className={`text-xl font-bold font-mono tabular-nums mt-1 ${(student.total_backlogs || 0) > 0 ? "text-rose-400" : "text-emerald-400"}`}>
                        {student.total_backlogs || 0}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    {onCompare && (
                      <button
                        onClick={() => onCompare(student)}
                        className="w-full py-2.5 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer"
                      >
                        Compare With My Marks
                      </button>
                    )}
                    {onOpenMarksheet && (
                      <button
                        onClick={() => onOpenMarksheet(student.usn)}
                        className={`w-full py-2.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                          isObsidian ? "border-white/12 hover:bg-white/5 text-white" : "border-slate-300 hover:bg-slate-50 text-slate-900"
                        }`}
                      >
                        Open Full Marksheet
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Quick-link Pills */}
                  <div className="flex flex-wrap gap-2">
                    {student.github_handle && (
                      <a href={`https://github.com/${student.github_handle}`} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-white/15 hover:border-cyan-400 transition-colors">
                        GitHub @{student.github_handle}
                      </a>
                    )}
                    {student.linkedin_url && (
                      <a href={student.linkedin_url} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-sky-500/30 text-sky-400 hover:bg-sky-500/10 transition-colors">
                        LinkedIn ↗
                      </a>
                    )}
                    {student.instagram_handle && (
                      <a href={`https://instagram.com/${student.instagram_handle}`} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-pink-500/30 text-pink-400 hover:bg-pink-500/10 transition-colors">
                        IG @{student.instagram_handle}
                      </a>
                    )}
                    {student.snapchat_handle && (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-amber-400/30 text-amber-300">
                        Snap @{student.snapchat_handle}
                      </span>
                    )}
                    {isOwner && onEditProfile && (
                      <button
                        onClick={onEditProfile}
                        className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 cursor-pointer"
                      >
                        Edit Profile
                      </button>
                    )}
                  </div>

                  {!student.github_handle && !student.leetcode_handle && !student.codeforces_handle ? (
                    <div className={`${cardCls} text-xs text-zinc-400`}>
                      Not linked yet — claim your USN to flex your GitHub &amp; LeetCode.
                    </div>
                  ) : loadingRadar ? (
                    <div className={`${cardCls} text-xs font-mono text-zinc-400 animate-pulse`}>
                      Fetching live GitHub, LeetCode & Codeforces radar...
                    </div>
                  ) : (
                    <>
                      {/* GitHub Card */}
                      {gh?.ok && (
                        <div className={`${cardCls} space-y-3`}>
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-[10px] font-mono uppercase text-zinc-500">GitHub Radar</p>
                              <p className="text-sm font-bold font-mono tabular-nums mt-0.5">
                                {gh.commits30d || 0} <span className="text-xs font-normal text-zinc-400">commits (30d)</span>
                              </p>
                            </div>
                            <div className="text-right text-[11px] font-mono text-zinc-400">
                              <div>{gh.profile?.publicRepos || 0} repos</div>
                              <div>{gh.totalStars || 0} stars • {gh.profile?.followers || 0} followers</div>
                            </div>
                          </div>

                          {/* Auto Tech Stack */}
                          {gh.topLanguages && gh.topLanguages.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {gh.topLanguages.map((lang) => (
                                <span
                                  key={lang}
                                  className="px-2 py-0.5 rounded-md text-[10px] font-mono border border-cyan-500/30 bg-cyan-500/10 text-cyan-400"
                                >
                                  {lang}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Green Box Contribution Grid */}
                          {gh.contributions && gh.contributions.length > 0 && (
                            <div>
                              <div
                                className="grid grid-flow-col gap-[3px] w-max"
                                style={{ gridTemplateRows: "repeat(7, minmax(0, 1fr))" }}
                              >
                                {gh.contributions.map((day) => {
                                  const palette = isObsidian ? LEVEL_COLORS_DARK : LEVEL_COLORS_LIGHT;
                                  const lvl = Math.min(4, Math.max(0, day.level || 0));
                                  return (
                                    <span
                                      key={day.date}
                                      title={`${day.date}: ${day.count} contributions`}
                                      className="w-[10px] h-[10px] rounded-[2px]"
                                      style={{ backgroundColor: palette[lvl] }}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Recent Activity */}
                          {gh.recentActivity && gh.recentActivity.length > 0 && (
                            <div className="space-y-1.5 pt-2 border-t border-white/10">
                              <p className="text-[10px] font-mono uppercase text-zinc-500">Recent Activity</p>
                              {gh.recentActivity.slice(0, 4).map((ev, idx) => (
                                <div key={idx} className="text-[11px] flex items-center justify-between gap-2">
                                  <span className="truncate text-zinc-300">{ev.detail}</span>
                                  <span className="shrink-0 font-mono text-[10px] text-zinc-500">{ev.repo.split("/")[1] || ev.repo}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* LeetCode Card */}
                      {lc?.ok && (
                        <div className={`${cardCls} space-y-2.5`}>
                          <div className="flex items-center justify-between">
                            <p className="text-[10px] font-mono uppercase text-zinc-500">LeetCode</p>
                            <span className="text-xs font-mono font-bold tabular-nums">{lc.totalSolved || 0} solved</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs">
                            <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                              <div className="text-[10px] uppercase">Easy</div>
                              <div className="font-bold tabular-nums">{lc.easySolved || 0}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400">
                              <div className="text-[10px] uppercase">Med</div>
                              <div className="font-bold tabular-nums">{lc.mediumSolved || 0}</div>
                            </div>
                            <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400">
                              <div className="text-[10px] uppercase">Hard</div>
                              <div className="font-bold tabular-nums">{lc.hardSolved || 0}</div>
                            </div>
                          </div>
                          {lc.recentSubmissions && lc.recentSubmissions.length > 0 && (
                            <div className="space-y-1 pt-2 border-t border-white/10">
                              {lc.recentSubmissions.slice(0, 4).map((s, i) => (
                                <a key={i} href={s.url} target="_blank" rel="noreferrer" className="block text-[11px] truncate text-cyan-400 hover:underline">
                                  ✓ {s.title}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Codeforces Card */}
                      {cf?.ok && (
                        <div className={`${cardCls} flex items-center justify-between`}>
                          <div>
                            <p className="text-[10px] font-mono uppercase text-zinc-500">Codeforces</p>
                            <p className="text-sm font-bold font-mono mt-0.5 capitalize">{cf.rank || "unrated"}</p>
                          </div>
                          <span className={`px-3 py-1 rounded-lg border font-mono text-sm font-bold tabular-nums ${cfColor(cf.rating || 0)}`}>
                            {cf.rating || 0}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
