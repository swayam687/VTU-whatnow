"use client";

import React, { useEffect, useState } from "react";
import {
  fetchAdminFocusSettings,
  FocusSessionUser,
  updateAdminFocusSettings,
} from "../lib/api";
import { getAmbientFocusCount } from "../lib/focusAmbient";

export default function AdminFocusPanel({ adminKey }: { adminKey: string }) {
  const [ambientOverride, setAmbientOverride] = useState<number | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [realUsers, setRealUsers] = useState<FocusSessionUser[]>([]);
  const [busy, setBusy] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const load = async () => {
    if (!adminKey) return;
    try {
      const res = await fetchAdminFocusSettings(adminKey);
      setAmbientOverride(res.ambient_override);
      if (typeof res.ambient_override === "number") {
        setDraftCount(res.ambient_override);
      }
      setRealUsers(res.users);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
    const poll = setInterval(load, 30_000);
    return () => clearInterval(poll);
  }, [adminKey]);

  const applyOverride = async (next: number | null) => {
    if (busy) return;
    setBusy(true);
    setSavedMsg(null);
    try {
      const res = await updateAdminFocusSettings(adminKey, next);
      setAmbientOverride(res.ambient_override);
      if (typeof res.ambient_override === "number") {
        setDraftCount(res.ambient_override);
      }
      setSavedMsg(next === null ? "Switched to Auto IST schedule" : `Stealth count set to ${next}`);
    } finally {
      setBusy(false);
    }
  };

  const isAuto = ambientOverride === null;
  const shownStealth = isAuto ? getAmbientFocusCount() : ambientOverride;
  const totalShown = realUsers.length + shownStealth;

  return (
    <div className="bg-white dark:bg-[#0c0e12] border border-slate-200/90 dark:border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">
            Focus Room Control ({realUsers.length} real live • {totalShown} total shown)
          </h3>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Adjust the stealth/ambient count (0–50) or use Auto. Real live users cannot be edited or removed here.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => applyOverride(null)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
              isAuto
                ? "bg-cyan-500 text-slate-950 border-cyan-500"
                : "border-slate-300 dark:border-white/15 text-slate-700 dark:text-zinc-300 hover:border-cyan-400"
            }`}
          >
            Auto
          </button>

          <div className="inline-flex items-center rounded-lg border border-slate-300 dark:border-white/15 overflow-hidden">
            <button
              type="button"
              disabled={busy}
              onClick={() => applyOverride(Math.max(0, (isAuto ? draftCount : ambientOverride) - 1))}
              className="px-2.5 py-1.5 text-xs font-mono font-bold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Decrease stealth focus count"
            >
              −
            </button>
            <input
              type="number"
              min={0}
              max={50}
              step={1}
              value={isAuto ? draftCount : ambientOverride}
              onChange={(e) => {
                const v = Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0)));
                setDraftCount(v);
              }}
              className="w-12 py-1.5 text-center text-xs font-mono tabular-nums bg-transparent outline-none text-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => applyOverride(Math.min(50, (isAuto ? draftCount : ambientOverride) + 1))}
              className="px-2.5 py-1.5 text-xs font-mono font-bold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Increase stealth focus count"
            >
              +
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => applyOverride(draftCount)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-950 cursor-pointer"
          >
            Set
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => applyOverride(0)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 cursor-pointer"
          >
            Set 0
          </button>
        </div>
      </div>

      {savedMsg && (
        <p className="text-[11px] font-mono text-emerald-500">{savedMsg}</p>
      )}

      {/* Read-only list of real live users */}
      <div className="pt-3 border-t border-slate-200 dark:border-white/10">
        <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-2">
          Real Live Users ({realUsers.length}) — Read Only
        </p>
        {realUsers.length === 0 ? (
          <p className="text-[11px] font-mono text-slate-400 dark:text-zinc-500">
            No real students in focus mode right now.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {realUsers.map((u) => (
              <span
                key={u.usn}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-mono"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                <span>{u.student_name || u.usn}</span>
                <span className="opacity-70">({u.usn})</span>
                <span className="opacity-70">• {u.subject_tag}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
