"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { sfx } from "../lib/sfx";

interface LabsModalProps {
  isOpen: boolean;
  isObsidian?: boolean;
  onClose: () => void;
}

const LAB_FEATURES = [
  {
    id: "semester-wrapped",
    title: "Semester Wrapped",
    tag: "Coming Soon",
    desc: "Spotify-Wrapped-style animated recap card of your semester SGPA, top subject, and coding streak.",
  },
  {
    id: "ai-roast",
    title: "AI Roast Mode",
    tag: "Coming Soon",
    desc: "Friendly, brutally honest breakdown of your attendance vs. CGPA vs. GitHub commits.",
  },
  {
    id: "senior-mentor",
    title: "Senior → Junior Mentorship",
    tag: "Coming Soon",
    desc: "Auto-match 1RM26 juniors with 1RM25 toppers who scored 90+ in the exact same subject code.",
  },
];

const STORAGE_KEY = "vtu_labs_upvotes_v1";

export default function LabsModal({ isOpen, isObsidian = true, onClose }: LabsModalProps) {
  const [votes, setVotes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setVotes(JSON.parse(raw));
    } catch {}
  }, []);

  const toggleVote = (id: string) => {
    sfx.playMechanicalClick();
    setVotes((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
              isObsidian ? "bg-[#0c0e12] border-white/12 text-white" : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            <div className={`px-5 py-4 border-b flex items-center justify-between ${isObsidian ? "border-white/10" : "border-slate-100"}`}>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-cyan-500 font-semibold">
                  Roadmap &amp; Experiments
                </p>
                <h2 className="text-base font-bold mt-0.5">VTU WhatNow Labs</h2>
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
            <div className="p-5 space-y-3">
              {LAB_FEATURES.map((f) => {
                const voted = Boolean(votes[f.id]);
                return (
                  <div
                    key={f.id}
                    className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
                      isObsidian ? "border-white/10 bg-white/[0.02]" : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold">{f.title}</h3>
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border border-cyan-500/30 text-cyan-400 bg-cyan-500/10">
                          {f.tag}
                        </span>
                      </div>
                      <p className={`text-xs mt-1 leading-relaxed ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                        {f.desc}
                      </p>
                    </div>
                    <button
                      onClick={() => toggleVote(f.id)}
                      className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                        voted
                          ? "bg-cyan-500 text-slate-950 border-cyan-500"
                          : isObsidian
                            ? "border-white/15 text-zinc-300 hover:border-cyan-400"
                            : "border-slate-300 text-slate-700 hover:border-slate-900"
                      }`}
                    >
                      {voted ? "▲ Voted" : "▲ Vote"}
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
