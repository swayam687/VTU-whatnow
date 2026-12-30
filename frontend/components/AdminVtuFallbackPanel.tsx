"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  VtuFallbackStatus,
  fetchVtuFallbackStatus,
  getRenderApiBase,
  resolveVtuFallbackAlert,
  toggleVtuFallback,
} from "../lib/api";

interface AdminVtuFallbackPanelProps {
  adminKey: string;
}

export default function AdminVtuFallbackPanel({ adminKey }: AdminVtuFallbackPanelProps) {
  const [data, setData] = useState<VtuFallbackStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!adminKey) return;
    try {
      const res = await fetchVtuFallbackStatus(adminKey);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load fallback status");
    }
  }, [adminKey]);

  useEffect(() => {
    load();
    const iv = setInterval(() => {
      if (!document.hidden) load();
    }, 30_000);
    return () => clearInterval(iv);
  }, [load]);

  const handleToggle = async () => {
    if (!adminKey || busy || !data) return;
    setBusy(true);
    try {
      const next = !data.use_render_playwright;
      const res = await toggleVtuFallback(adminKey, next);
      setData((prev) => (prev ? { ...prev, use_render_playwright: res.use_render_playwright } : prev));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to switch mode");
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async (id: number) => {
    if (!adminKey || resolvingId !== null) return;
    setResolvingId(id);
    try {
      await resolveVtuFallbackAlert(adminKey, id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to resolve alert");
    } finally {
      setResolvingId(null);
    }
  };

  const useRender = Boolean(data?.use_render_playwright);
  const unresolved = data?.unresolved_count ?? 0;

  return (
    <div className="bg-white dark:bg-[#0c0e12] border border-slate-200 dark:border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
              VTU Fetch Mode & Fallback Alerts
            </h3>
            {unresolved > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400">
                {unresolved} alert{unresolved > 1 ? "s" : ""}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Normal mode uses fast zero-sleep HTTP on Vercel. Flip ON only if VTU blocks HTTP so students route to Render Playwright.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={useRender}
            disabled={busy || !data}
            onClick={handleToggle}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
              useRender
                ? "bg-amber-500 text-slate-950 border-amber-400"
                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
            }`}
          >
            <span
              className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${
                useRender ? "bg-slate-950/30 justify-end" : "bg-emerald-500/30 justify-start"
              }`}
            >
              <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
            </span>
            <span>{useRender ? "Playwright (Render)" : "Fast HTTP (Vercel)"}</span>
          </button>

          <a
            href={getRenderApiBase()}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 text-[11px] font-mono text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-white/[0.05] whitespace-nowrap"
          >
            Wake Render ↗
          </a>
        </div>
      </div>

      {error && (
        <p className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
          {error}
        </p>
      )}

      {data && data.alerts.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-white/10">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Recent Plain-HTTP Failures
            </p>
            <button
              type="button"
              onClick={load}
              className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {data.alerts.slice(0, 12).map((alert) => (
              <div
                key={alert.id}
                className={`p-2.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  alert.resolved
                    ? "border-slate-200/60 dark:border-white/5 opacity-60"
                    : "border-rose-500/30 bg-rose-500/[0.04]"
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap font-mono text-[11px]">
                    <span className="font-bold text-slate-900 dark:text-white">{alert.usn}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-zinc-300">
                      {alert.mode}
                    </span>
                    {alert.http_status && (
                      <span className="text-rose-500">HTTP {alert.http_status}</span>
                    )}
                    {alert.created_at && (
                      <span className="text-slate-400 dark:text-zinc-500">
                        {new Date(alert.created_at).toLocaleString()}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-zinc-300 break-words">
                    {alert.error_message}
                  </p>
                </div>
                {!alert.resolved && (
                  <button
                    type="button"
                    disabled={resolvingId === alert.id}
                    onClick={() => handleResolve(alert.id)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-white/15 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {resolvingId === alert.id ? "Saving..." : "Mark Resolved"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
