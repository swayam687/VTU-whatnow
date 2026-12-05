"use client";

import React, { useState } from "react";
import {
  BATCH_LIST,
  BatchId,
  detectBatchFromUsn,
  setActiveBatch,
} from "../lib/batches";
import { IconArrowRight, IconSearch, IconShield } from "./Icons";
import { sfx } from "../lib/sfx";

interface BatchGateProps {
  onSelectBatch: (batch: BatchId) => void;
  isObsidian?: boolean;
}

export function BatchGate({ onSelectBatch, isObsidian = true }: BatchGateProps) {
  const [prefixInput, setPrefixInput] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const matchedBatch = detectBatchFromUsn(prefixInput);

  const handleChoose = (batch: BatchId) => {
    sfx.playSonarChime();
    setActiveBatch(batch);
    onSelectBatch(batch);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const detected = detectBatchFromUsn(prefixInput);
    if (detected) {
      handleChoose(detected);
      return;
    }
    const clean = prefixInput.trim().toUpperCase();
    if (clean === "25" || clean === "2025") {
      handleChoose("1RM25");
      return;
    }
    if (clean === "26" || clean === "2026") {
      handleChoose("1RM26");
      return;
    }
    setErrorMsg("Enter a valid USN prefix: 1RM25 (Seniors) or 1RM26 (Juniors).");
  };

  return (
    <div className="max-w-xl mx-auto my-8 sm:my-14 px-2">
      <div
        className={`rounded-3xl border p-6 sm:p-8 shadow-xl transition-all ${
          isObsidian
            ? "bg-[#0d0f12] border-slate-800 text-white"
            : "bg-white border-slate-200 text-slate-900 shadow-slate-200/60"
        }`}
      >
        <div className="flex items-center gap-2 mb-3">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold border ${
              isObsidian
                ? "bg-cyan-500/10 text-cyan-300 border-cyan-500/30"
                : "bg-blue-50 text-blue-700 border-blue-200"
            }`}
          >
            <IconShield className="w-3 h-3" />
            <span>VTU Batch Gateway</span>
          </span>
        </div>

        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight mb-1.5">
          Enter your USN starting prefix
        </h1>
        <p className={`text-xs sm:text-sm mb-5 leading-relaxed ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
          Type the first 5 characters of your USN (e.g.{" "}
          <span className="font-mono font-bold">1RM25</span> or{" "}
          <span className="font-mono font-bold">1RM26</span>) to connect to your batch&apos;s live portal, rankings, and Academic Hub.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3 mb-6">
          <div className="relative flex items-center gap-2">
            <div className="relative flex-1">
              <IconSearch className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-45" />
              <input
                type="text"
                value={prefixInput}
                onChange={(e) => {
                  setPrefixInput(e.target.value.toUpperCase());
                  setErrorMsg("");
                }}
                placeholder="e.g. 1RM25 or 1RM26"
                maxLength={12}
                autoFocus
                className={`w-full pl-10 pr-4 py-3 rounded-xl border font-mono text-sm sm:text-base uppercase tracking-wider focus:outline-hidden focus:ring-2 transition-all ${
                  isObsidian
                    ? "bg-slate-950 border-slate-800 text-white placeholder-slate-500 focus:ring-cyan-500/50 focus:border-cyan-500"
                    : "bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:ring-blue-500/40 focus:border-blue-500"
                }`}
              />
            </div>
            <button
              type="submit"
              className={`px-4 sm:px-5 py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 shrink-0 cursor-pointer transition-all active:scale-[0.97] ${
                matchedBatch
                  ? isObsidian
                    ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                    : "bg-blue-600 text-white hover:bg-blue-700"
                  : isObsidian
                    ? "bg-slate-800 text-slate-200 hover:bg-slate-700"
                    : "bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              <span>Continue</span>
              <IconArrowRight className="w-4 h-4" />
            </button>
          </div>
          {errorMsg && (
            <p className="text-xs text-rose-500 font-medium">{errorMsg}</p>
          )}
        </form>

        <div className="space-y-2">
          <div className={`text-[11px] font-mono uppercase tracking-wider font-semibold ${isObsidian ? "text-slate-500" : "text-slate-500"}`}>
            Or select your batch directly
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {BATCH_LIST.map((batch) => {
              const isHighlighted = matchedBatch === batch.id;
              return (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => handleChoose(batch.id)}
                  className={`p-4 rounded-2xl border text-left transition-all cursor-pointer active:scale-[0.98] ${
                    isHighlighted
                      ? isObsidian
                        ? "border-cyan-400 bg-cyan-950/30 ring-1 ring-cyan-400/50"
                        : "border-blue-500 bg-blue-50/70 ring-1 ring-blue-500/40"
                      : isObsidian
                        ? "border-slate-800 bg-slate-950/70 hover:border-cyan-500/50 hover:bg-slate-900"
                        : "border-slate-200 bg-slate-50 hover:border-blue-400 hover:bg-white shadow-xs"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span
                      className={`font-mono font-extrabold text-sm px-2 py-0.5 rounded-lg ${
                        isObsidian
                          ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                          : "bg-blue-100 text-blue-700"
                      }`}
                    >
                      {batch.id}
                    </span>
                    <IconArrowRight className="w-4 h-4 opacity-50" />
                  </div>
                  <div className="font-bold text-sm mt-2">{batch.label}</div>
                  <div className={`text-[11px] mt-0.5 ${isObsidian ? "text-slate-400" : "text-slate-600"}`}>
                    {batch.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface BatchSwitcherProps {
  activeBatch: BatchId;
  onChange: (batch: BatchId) => void;
  isObsidian?: boolean;
  compact?: boolean;
}

export function BatchSwitcher({
  activeBatch,
  onChange,
  isObsidian = true,
  compact = false,
}: BatchSwitcherProps) {
  return (
    <div
      className={`inline-flex items-center rounded-xl p-0.5 border ${
        isObsidian
          ? "bg-slate-950 border-slate-800"
          : "bg-slate-100 border-slate-200"
      }`}
      role="group"
      aria-label="Select Student Batch"
    >
      {BATCH_LIST.map((b) => {
        const active = activeBatch === b.id;
        return (
          <button
            key={b.id}
            type="button"
            onClick={() => {
              if (b.id === activeBatch) return;
              sfx.playMechanicalClick();
              setActiveBatch(b.id);
              onChange(b.id);
            }}
            title={b.label}
            className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-bold transition-all cursor-pointer whitespace-nowrap ${
              active
                ? isObsidian
                  ? "bg-cyan-500 text-slate-950 shadow-xs"
                  : "bg-slate-900 text-white shadow-xs"
                : isObsidian
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {compact ? b.id : b.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
