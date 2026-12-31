"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  fetchLabsStatus,
  getStoredStudentToken,
  LabsStatusResponse,
  submitLabsVote,
} from "../lib/api";
import { sfx } from "../lib/sfx";
import { MOTION, triggerHaptic } from "../lib/design-tokens";

interface LabsModalProps {
  isOpen: boolean;
  isObsidian?: boolean;
  onClose: () => void;
}

const LAB_FEATURES = [
  {
    id: "semester-wrapped",
    title: "Semester Wrapped",
    desc: "Spotify-Wrapped-style animated recap card of your semester SGPA, top subject, and coding streak.",
  },
  {
    id: "ai-roast",
    title: "AI Roast Mode",
    desc: "Friendly, brutally honest breakdown of your attendance vs. CGPA vs. GitHub commits.",
  },
  {
    id: "senior-mentor",
    title: "Senior → Junior Mentorship",
    desc: "Auto-match 1RM26 juniors with 1RM25 toppers who scored 90+ in the exact same subject code.",
  },
  {
    id: "confession-wall",
    title: "Confession / Shoutout Wall (Moderated)",
    tag: "Community • Coming Soon",
    desc: "Anonymous 1-line shoutouts and college memes tied to the batch—auto-filtered for slurs and toxicity so it stays fun.",
  },
  {
    id: "find-my-twin",
    title: "Find My Twin (Score & Coding Match)",
    tag: "Social • Coming Soon",
    desc: "1 tap reveals the 3 batchmates closest to your exact SGPA, LeetCode, GitHub, and branch profile.",
  },
];

export default function LabsModal({ isOpen, isObsidian = true, onClose }: LabsModalProps) {
  const [status, setStatus] = useState<LabsStatusResponse>({
    my_vote: null,
    winner_revealed: false,
    winner_feature_id: null,
    counts: null,
    total_votes: 0,
  });
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMsg(null);
    const token = getStoredStudentToken() || undefined;
    fetchLabsStatus(token).then(setStatus).catch(() => {});
  }, [isOpen]);

  const handleVote = async (id: string) => {
    triggerHaptic(10);
    sfx.playMechanicalClick();
    setMsg(null);
    const token = getStoredStudentToken();
    if (!token) {
      setMsg("Sign in with your USN first to cast your vote.");
      return;
    }
    if (status.my_vote) {
      setMsg("You already voted — only 1 vote per student.");
      return;
    }
    setSubmitting(id);
    try {
      const res = await submitLabsVote(token, id);
      setStatus((prev) => ({
        ...prev,
        my_vote: res.my_vote,
        total_votes: prev.total_votes + 1,
      }));
      sfx.playSonar();
      setMsg("Vote recorded! Results stay hidden until the admin reveals the winner.");
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : "Could not record vote.");
    } finally {
      setSubmitting(null);
    }
  };

  const winnerTitle = LAB_FEATURES.find((f) => f.id === status.winner_feature_id)?.title;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={MOTION.springModal}
            className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden max-h-[88vh] flex flex-col ${
              isObsidian ? "bg-[#0c0e12] border-white/12 text-white" : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            <div className={`px-5 py-4 border-b flex items-center justify-between ${isObsidian ? "border-white/10" : "border-slate-100"}`}>
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-cyan-500 font-semibold">
                  1 Vote Per Student • {status.total_votes} total
                </p>
                <h2 className="text-base font-bold mt-0.5">VTU WhatNow Labs</h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer ${
                  isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-500 hover:text-slate-900"
                }`}
              >
                Close
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto">
              {status.winner_revealed && winnerTitle && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-mono text-emerald-400">
                  Winner Announced: <strong className="text-white">{winnerTitle}</strong>
                </div>
              )}

              {LAB_FEATURES.map((f) => {
                const isMine = status.my_vote === f.id;
                const isWinner = status.winner_revealed && status.winner_feature_id === f.id;
                const voteCount = status.winner_revealed && status.counts ? status.counts[f.id] || 0 : null;
                return (
                  <div
                    key={f.id}
                    className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
                      isWinner
                        ? "border-emerald-500/50 bg-emerald-500/[0.06]"
                        : isObsidian
                          ? "border-white/10 bg-white/[0.02]"
                          : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold">{f.title}</h3>
                        {"tag" in f && f.tag && (
                          <span
                            className={`text-[11px] font-mono px-1.5 py-0.5 rounded border ${
                              isObsidian
                                ? "border-cyan-400/30 text-cyan-300 bg-cyan-400/10"
                                : "border-cyan-200 text-cyan-700 bg-cyan-50"
                            }`}
                          >
                            {f.tag}
                          </span>
                        )}
                        {isWinner && (
                          <span className="text-[11px] font-mono uppercase px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-400 bg-emerald-500/10">
                            Winner
                          </span>
                        )}
                        {voteCount !== null && (
                          <span className="text-[11px] font-mono text-cyan-400">
                            {voteCount} vote{voteCount === 1 ? "" : "s"}
                          </span>
                        )}
                      </div>
                      <p className={`text-xs mt-1 leading-relaxed ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                        {f.desc}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(status.my_vote) || submitting !== null}
                      onClick={() => handleVote(f.id)}
                      className={`shrink-0 inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-mono font-semibold border transition-all active:scale-95 disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        isMine
                          ? "bg-cyan-400 text-slate-950 border-cyan-400"
                          : isObsidian
                            ? "border-white/15 text-zinc-300 hover:border-cyan-400/60"
                            : "border-slate-300 text-slate-700 hover:border-slate-900"
                      }`}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 5l9 13H3z" />
                      </svg>
                      <span>{isMine ? "Voted" : submitting === f.id ? "..." : "Vote"}</span>
                    </button>
                  </div>
                );
              })}

              {msg && (
                <p className={`text-xs font-mono ${msg.includes("recorded") ? "text-emerald-400" : "text-amber-400"}`}>
                  {msg}
                </p>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
