"use client";

import React, { useEffect, useState } from "react";
import {
  AdminLabsResults,
  fetchAdminLabsResults,
  setAdminLabsReveal,
} from "../lib/api";

const FEATURE_LABELS: Record<string, string> = {
  "semester-wrapped": "Semester Wrapped",
  "ai-roast": "AI Roast Mode",
  "senior-mentor": "Senior → Junior Mentorship",
};

export default function AdminLabsPanel({ adminKey }: { adminKey: string }) {
  const [data, setData] = useState<AdminLabsResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);

  const load = async () => {
    if (!adminKey) return;
    setLoading(true);
    try {
      setData(await fetchAdminLabsResults(adminKey));
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [adminKey]);

  const handleToggleReveal = async () => {
    if (!data || toggling) return;
    setToggling(true);
    try {
      const res = await setAdminLabsReveal(adminKey, !data.winner_revealed);
      setData((prev) => (prev ? { ...prev, winner_revealed: res.winner_revealed } : prev));
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#0c0e12] border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">
            Labs Voting Results ({data?.total_votes ?? 0} votes)
          </h3>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Voter names are visible ONLY to admin — students only see the winner once revealed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg text-xs font-mono border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            type="button"
            onClick={handleToggleReveal}
            disabled={!data || toggling}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              data?.winner_revealed
                ? "bg-amber-500 hover:bg-amber-600 text-slate-950"
                : "bg-emerald-600 hover:bg-emerald-500 text-white"
            }`}
          >
            {toggling ? "Saving..." : data?.winner_revealed ? "Hide Winner" : "Reveal Winner to Users"}
          </button>
        </div>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {Object.entries(FEATURE_LABELS).map(([id, label]) => {
              const count = data.counts[id] || 0;
              const isWinner = data.winner_feature_id === id && data.total_votes > 0;
              return (
                <div
                  key={id}
                  className={`rounded-xl border p-3 ${
                    isWinner
                      ? "border-emerald-500/40 bg-emerald-500/10"
                      : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40"
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{label}</div>
                  <div className="text-lg font-mono font-bold tabular-nums mt-1">
                    {count} <span className="text-[11px] font-normal opacity-60">vote{count === 1 ? "" : "s"}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {data.voters.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono">
              {data.voters.map((v) => (
                <div key={v.usn} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-white">{v.name}</span>
                    <span className="text-slate-500 ml-2">{v.usn} • {v.branch}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-600 dark:text-cyan-400 text-[10px]">
                    {FEATURE_LABELS[v.feature_id] || v.feature_id}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
