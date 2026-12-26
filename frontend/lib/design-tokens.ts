/**
 * Shared design tokens matching VTU WhatNow's paper / obsidian + cyan language.
 */

export const MOTION = {
  springSnappy: { type: "spring" as const, stiffness: 420, damping: 32 },
  springModal: { type: "spring" as const, stiffness: 320, damping: 28 },
  easeOut: [0.22, 1, 0.36, 1] as const,
  fast: 0.16,
  normal: 0.22,
};

export const SURFACES = {
  cardObsidian: "bg-[#0c0e12]/90 border-white/10 text-white",
  cardPaper: "bg-white border-slate-200 text-slate-900 shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
  subObsidian: "bg-[#0a0c10] border-white/10 text-zinc-200",
  subPaper: "bg-slate-50/80 border-slate-200 text-slate-800",
  pillObsidian: "bg-white/[0.04] border-white/10 text-zinc-300",
  pillPaper: "bg-slate-100 border-slate-200 text-slate-700",
};

/** Subtle tactile feedback on mobile browsers (no-op when unsupported). */
export function triggerHaptic(ms: number | number[] = 10): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore unsupported vibration errors
    }
  }
}
