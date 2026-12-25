"use client";

import React, { useEffect, useState } from "react";
import {
  clearAdminChatMessages,
  fetchAdminChatSettings,
  setAdminChatEnabled,
} from "../lib/api";

export default function AdminChatPanel({ adminKey }: { adminKey: string }) {
  const [enabled, setEnabled] = useState(true);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!adminKey) return;
    try {
      const res = await fetchAdminChatSettings(adminKey);
      setEnabled(res.enabled);
      setCount(res.total_messages);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
  }, [adminKey]);

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await setAdminChatEnabled(adminKey, !enabled);
      setEnabled(res.enabled);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (busy) return;
    if (!confirm("Delete ALL campus chat messages permanently?")) return;
    setBusy(true);
    try {
      await clearAdminChatMessages(adminKey);
      setCount(0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#0c0e12] border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="font-bold text-sm text-slate-900 dark:text-white">
          Campus Live Chat Control ({count} messages)
        </h3>
        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          Turn live chat ON/OFF or wipe messages. Anonymous sender USNs are never saved in the DB — even admin cannot view them.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleToggle}
          disabled={busy}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            enabled
              ? "bg-amber-500 hover:bg-amber-600 text-slate-950"
              : "bg-emerald-600 hover:bg-emerald-500 text-white"
          }`}
        >
          {enabled ? "Pause Chat" : "Resume Chat"}
        </button>
        <button
          type="button"
          onClick={handleClear}
          disabled={busy}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 cursor-pointer"
        >
          Clear All Chats
        </button>
      </div>
    </div>
  );
}
