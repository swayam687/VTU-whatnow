"use client";

import React, { useEffect, useState } from "react";
import { fetchGrindTicker, GrindTickerEvent } from "../lib/api";
import { triggerHaptic } from "../lib/design-tokens";

interface GrindTickerProps {
  isObsidian?: boolean;
  onSelectUsn?: (usn: string) => void;
  refreshKey?: number;
}

export default function GrindTicker({
  isObsidian = true,
  onSelectUsn,
  refreshKey = 0,
}: GrindTickerProps) {
  const [events, setEvents] = useState<GrindTickerEvent[]>([]);

  useEffect(() => {
    let active = true;
    fetchGrindTicker().then((rows) => {
      if (active) setEvents(rows);
    });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (events.length === 0) return null;

  // Duplicate list once so the -50% CSS keyframe loops seamlessly
  const loopItems = [...events, ...events];

  return (
    <div
      aria-label="Live batch activity"
      className={`grind-ticker-viewport relative overflow-hidden rounded-xl border mb-4 py-2 ${
        isObsidian
          ? "bg-[#0c0e12]/80 border-white/10 text-zinc-300"
          : "bg-white border-slate-200 text-slate-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      }`}
    >
      <div className="grind-ticker-track items-center gap-6 px-3">
        {loopItems.map((ev, i) => (
          <React.Fragment key={`${ev.id}-${i}`}>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                onSelectUsn?.(ev.usn);
              }}
              className="shrink-0 inline-flex items-center gap-2 text-[11px] font-mono whitespace-nowrap cursor-pointer hover:text-cyan-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              <span>{ev.message}</span>
            </button>
            <span className={isObsidian ? "text-white/20 text-[11px]" : "text-slate-300 text-[11px]"} aria-hidden="true">
              •
            </span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
