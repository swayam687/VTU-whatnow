"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Student, submitStudentOnboarding } from "../lib/api";
import { sfx } from "../lib/sfx";

interface OnboardingModalProps {
  isOpen: boolean;
  isObsidian?: boolean;
  /** When true, modal cannot be dismissed (first-time mandatory gate). */
  mandatory?: boolean;
  /** When true, backend is still verifying whether the user already completed setup. */
  isFetching?: boolean;
  token: string;
  initialStudent?: Partial<Student> | null;
  onClose?: () => void;
  onCompleted: (updated: Student) => void;
}

export default function OnboardingModal({
  isOpen,
  isObsidian = true,
  mandatory = true,
  isFetching = false,
  token,
  initialStudent,
  onClose,
  onCompleted,
}: OnboardingModalProps) {
  const [githubHandle, setGithubHandle] = useState(initialStudent?.github_handle || "");
  const [linkedinUrl, setLinkedinUrl] = useState(initialStudent?.linkedin_url || "");
  const [builderId, setBuilderId] = useState(initialStudent?.sunstone_builder_id || "");
  const [leetcodeHandle, setLeetcodeHandle] = useState(initialStudent?.leetcode_handle || "");
  const [codeforcesHandle, setCodeforcesHandle] = useState(initialStudent?.codeforces_handle || "");
  const [instagramHandle, setInstagramHandle] = useState(initialStudent?.instagram_handle || "");
  const [snapchatHandle, setSnapchatHandle] = useState(initialStudent?.snapchat_handle || "");

  const [ghStatus, setGhStatus] = useState<"idle" | "checking" | "valid" | "invalid">("idle");
  const [ghPreview, setGhPreview] = useState<{ avatarUrl: string; login: string; repos: number; commits30d: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setGithubHandle(initialStudent?.github_handle || "");
    setLinkedinUrl(initialStudent?.linkedin_url || "");
    setBuilderId(initialStudent?.sunstone_builder_id || "");
    setLeetcodeHandle(initialStudent?.leetcode_handle || "");
    setCodeforcesHandle(initialStudent?.codeforces_handle || "");
    setInstagramHandle(initialStudent?.instagram_handle || "");
    setSnapchatHandle(initialStudent?.snapchat_handle || "");
    setError(null);
    setGhStatus(initialStudent?.github_handle ? "valid" : "idle");
  }, [isOpen, initialStudent]);

  const validateGithub = async (rawHandle: string) => {
    const clean = rawHandle.trim().replace(/^@/, "");
    if (!clean) {
      setGhStatus("idle");
      setGhPreview(null);
      return null;
    }
    setGhStatus("checking");
    try {
      const res = await fetch(`/api/radar/github?user=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setGhStatus("invalid");
        setGhPreview(null);
        return null;
      }
      setGhStatus("valid");
      setGhPreview({
        avatarUrl: data.profile?.avatarUrl || "",
        login: data.profile?.login || clean,
        repos: Number(data.profile?.publicRepos || 0),
        commits30d: Number(data.commits30d || 0),
      });
      return data;
    } catch {
      setGhStatus("invalid");
      setGhPreview(null);
      return null;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanGh = githubHandle.trim().replace(/^@/, "");
    const cleanLi = linkedinUrl.trim();
    const cleanBuilderRaw = builderId.trim();
    const cleanBuilder = cleanBuilderRaw.toLowerCase().includes("builders.sunstone.in/builders/")
      ? cleanBuilderRaw.split("/builders/")[1].split("?")[0].split("#")[0].replace(/^\/+|\/+$/g, "")
      : cleanBuilderRaw;

    if (!cleanGh) {
      setError("GitHub username is required.");
      return;
    }
    if (!cleanLi || !cleanLi.toLowerCase().includes("linkedin.com/in/")) {
      setError("Enter a valid LinkedIn profile URL (e.g. https://linkedin.com/in/your-name).");
      return;
    }

    setSubmitting(true);
    sfx.playMechanicalClick();
    try {
      // Live-verify GitHub handle and fetch initial cached leaderboard stats in parallel
      const cleanLc = leetcodeHandle.trim().replace(/^@/, "");
      const cleanCf = codeforcesHandle.trim().replace(/^@/, "");

      const [ghData, lcData, cfData] = await Promise.all([
        validateGithub(cleanGh),
        cleanLc
          ? fetch(`/api/radar/leetcode?user=${encodeURIComponent(cleanLc)}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        cleanCf
          ? fetch(`/api/radar/codeforces?user=${encodeURIComponent(cleanCf)}`)
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (!ghData) {
        setError("That GitHub username could not be verified. Check the spelling and try again.");
        setSubmitting(false);
        return;
      }

      const updated = await submitStudentOnboarding(token, {
        github_handle: ghData.profile?.login || cleanGh,
        linkedin_url: cleanLi.startsWith("http") ? cleanLi : `https://${cleanLi}`,
        sunstone_builder_id: cleanBuilder || undefined,
        leetcode_handle: cleanLc || undefined,
        codeforces_handle: cleanCf || undefined,
        instagram_handle: instagramHandle.trim().replace(/^@/, "") || undefined,
        snapchat_handle: snapchatHandle.trim().replace(/^@/, "") || undefined,
        github_commits_30d: Number(ghData.commits30d || 0),
        leetcode_solved: Number(lcData?.totalSolved || 0),
        codeforces_rating: Number(cfData?.rating || 0),
      });

      sfx.playSonar();
      onCompleted(updated);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = isObsidian
    ? "w-full px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/12 text-white placeholder:text-zinc-500 text-sm outline-none focus:border-cyan-400 transition-colors"
    : "w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 placeholder:text-slate-400 text-sm outline-none focus:border-slate-900 transition-colors";

  const labelCls = `block text-[11px] font-mono uppercase tracking-wider mb-1.5 ${
    isObsidian ? "text-zinc-400" : "text-slate-600"
  }`;

  const savedLi = Boolean(initialStudent?.linkedin_url && initialStudent.linkedin_url.toLowerCase().includes("linkedin.com/in/"));
  const savedBuilder = Boolean((initialStudent?.sunstone_builder_id || initialStudent?.builder_url || "").trim());
  const savedLc = Boolean((initialStudent?.leetcode_handle || "").trim());
  const savedCf = Boolean((initialStudent?.codeforces_handle || "").trim());
  const savedIg = Boolean((initialStudent?.instagram_handle || "").trim());
  const savedSnap = Boolean((initialStudent?.snapchat_handle || "").trim());
  const savedGh = Boolean((initialStudent?.github_handle || "").trim());
  const linkedCount = [savedGh, savedLi, savedBuilder, savedLc, savedCf, savedIg, savedSnap].filter(Boolean).length;

  const verifiedBadge = (
    <span className="text-[10px] font-mono text-emerald-500 dark:text-emerald-400 font-semibold">
      ✓ Verified
    </span>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col ${
              isObsidian
                ? "bg-[#0c0e12] border-white/12 text-white"
                : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            {/* Header */}
            <div className={`px-6 py-5 border-b flex items-start justify-between gap-4 ${isObsidian ? "border-white/10" : "border-slate-100"}`}>
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-cyan-500 font-semibold">
                    {mandatory ? "Batchmate Radar" : "Edit Dev Radar Profile"}
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold tabular-nums border ${
                      linkedCount === 7
                        ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-500 dark:text-emerald-400"
                        : isObsidian
                          ? "bg-white/[0.04] border-white/10 text-zinc-400"
                          : "bg-slate-100 border-slate-200 text-slate-600"
                    }`}
                  >
                    {linkedCount}/7 linked
                  </span>
                </div>
                <h2 className="text-lg font-bold tracking-tight mt-1">
                  {mandatory ? "Complete Your Profiles" : "Update Your Links"}
                </h2>
                <p className={`text-xs mt-1 leading-relaxed ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                  {mandatory
                    ? "Already saved links show as Verified. Add any missing ones and hit Verify, or tap Later to enter."
                    : "Changes sync immediately to your Dossier and leaderboard stats."}
                </p>
              </div>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer shrink-0 ${
                    isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {mandatory ? "Later" : "ESC"}
                </button>
              )}
            </div>

            {/* Body */}
            {isFetching && mandatory ? (
              <div className="px-6 py-10 flex flex-col items-center justify-center text-center gap-3">
                <div
                  className={`w-8 h-8 rounded-full border-2 animate-spin ${
                    isObsidian
                      ? "border-white/15 border-t-cyan-400"
                      : "border-slate-200 border-t-cyan-600"
                  }`}
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-semibold tracking-tight">Fetching your profile…</p>
                  <p className={`text-xs max-w-xs leading-relaxed ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                    Checking your saved setup so you don&apos;t have to fill this again.
                  </p>
                </div>
              </div>
            ) : (
            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
              {/* GitHub Username (Compulsory + Live Check) */}
              <div>
                <div className="flex items-center justify-between">
                  <label className={labelCls}>GitHub Username *</label>
                  {ghStatus === "checking" && (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-cyan-400 font-semibold">
                      <span className="w-2.5 h-2.5 rounded-full border border-cyan-400/40 border-t-cyan-400 animate-spin" aria-hidden="true" />
                      Fetching...
                    </span>
                  )}
                  {ghStatus === "valid" && (
                    <span className="text-[10px] font-mono text-emerald-500 dark:text-emerald-400 font-semibold">
                      ✓ Verified{ghPreview ? ` • ${ghPreview.commits30d} commits (30d)` : ""}
                    </span>
                  )}
                  {ghStatus === "invalid" && (
                    <span className="text-[10px] font-mono text-rose-400 font-semibold">Not found</span>
                  )}
                </div>
                <input
                  type="text"
                  value={githubHandle}
                  onChange={(e) => {
                    setGithubHandle(e.target.value);
                    if (ghStatus !== "idle") setGhStatus("idle");
                  }}
                  onBlur={() => validateGithub(githubHandle)}
                  placeholder="e.g. torvalds"
                  required
                  className={inputCls}
                />
              </div>

              {/* LinkedIn Profile URL (Compulsory) */}
              <div>
                <div className="flex items-center justify-between">
                  <label className={labelCls}>LinkedIn Profile URL *</label>
                  {savedLi && verifiedBadge}
                </div>
                <input
                  type="url"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/your-name"
                  required
                  className={inputCls}
                />
              </div>

              {/* Sunstone Builder ID (Optional) */}
              <div>
                <div className="flex items-center justify-between">
                  <label className={labelCls}>Sunstone Builder ID or Link (Optional)</label>
                  {savedBuilder && verifiedBadge}
                </div>
                <input
                  type="text"
                  value={builderId}
                  onChange={(e) => setBuilderId(e.target.value)}
                  placeholder="your-name or https://builders.sunstone.in/builders/your-name"
                  className={inputCls}
                />
              </div>

              {/* Other Profiles — always visible so users can fill any missing link */}
              <div className={`rounded-xl border p-4 space-y-3 ${isObsidian ? "border-white/10 bg-white/[0.02]" : "border-slate-200 bg-slate-50/60"}`}>
                <p className={`text-[11px] font-mono uppercase tracking-wider ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                  Other Profiles (Optional)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>LeetCode</label>
                      {savedLc && verifiedBadge}
                    </div>
                    <input
                      type="text"
                      value={leetcodeHandle}
                      onChange={(e) => setLeetcodeHandle(e.target.value)}
                      placeholder="your-username"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Codeforces</label>
                      {savedCf && verifiedBadge}
                    </div>
                    <input
                      type="text"
                      value={codeforcesHandle}
                      onChange={(e) => setCodeforcesHandle(e.target.value)}
                      placeholder="your-handle"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Instagram</label>
                      {savedIg && verifiedBadge}
                    </div>
                    <input
                      type="text"
                      value={instagramHandle}
                      onChange={(e) => setInstagramHandle(e.target.value)}
                      placeholder="@handle"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Snapchat</label>
                      {savedSnap && verifiedBadge}
                    </div>
                    <input
                      type="text"
                      value={snapchatHandle}
                      onChange={(e) => setSnapchatHandle(e.target.value)}
                      placeholder="@handle"
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {onClose ? (
                  <button
                    type="button"
                    onClick={onClose}
                    className={`w-full py-3 rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                      isObsidian
                        ? "border-white/12 text-zinc-300 hover:text-white hover:bg-white/[0.05]"
                        : "border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                    }`}
                  >
                    Later
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-xl text-sm font-semibold tracking-tight bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 transition-colors cursor-pointer"
                >
                  {submitting ? "Verifying..." : "Verify"}
                </button>
              </div>
            </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
