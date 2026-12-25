"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { SubjectBacklogStat } from "../lib/api";
import { getSubjectName } from "../lib/subjects";
import { getCachedStudent } from "../lib/cache";
import { sfx } from "../lib/sfx";

interface SubjectGravityCanvasProps {
  subjects: SubjectBacklogStat[];
  isObsidian?: boolean;
  viewerUsn?: string | null;
}

type Outcome = "survived" | "failed" | "none";

interface Orb {
  code: string;
  name: string;
  failCount: number;
  passCount: number;
  failRate: number;
  outcome: Outcome;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

export default function SubjectGravityCanvas({
  subjects,
  isObsidian = true,
  viewerUsn,
}: SubjectGravityCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const orbsRef = useRef<Orb[]>([]);
  const selectedRef = useRef<string | null>(null);
  const [selected, setSelected] = useState<Orb | null>(null);

  const outcomeMap = useMemo(() => {
    const map = new Map<string, Outcome>();
    if (!viewerUsn) return map;
    const cached = getCachedStudent(viewerUsn);
    const marks = cached?.student?.marks || [];
    for (const m of marks) {
      const code = (m.subject_code || "").trim().toUpperCase();
      if (!code) continue;
      if (m.status === "P") map.set(code, "survived");
      else if (m.status === "F" || m.status === "A") map.set(code, "failed");
    }
    return map;
  }, [viewerUsn]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(300, container.clientWidth);
    const height = width < 640 ? 400 : 440;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const visible = subjects.slice(0, 18);
    const maxFail = Math.max(...visible.map((s) => s.fail_count || 0), 1);

    orbsRef.current = visible.map((s, idx) => {
      const code = (s.subject_code || "").trim().toUpperCase();
      const failCount = s.fail_count || 0;
      const failRate = Number(s.fail_rate || 0);
      const passCount = s.pass_count ?? Math.max(0, (s.total_students || 0) - failCount);
      const norm = failCount / maxFail;
      const r = Math.round((width < 640 ? 24 : 28) + norm * (width < 640 ? 26 : 38));
      const angle = (idx / Math.max(visible.length, 1)) * Math.PI * 2;
      return {
        code,
        name: s.subject_name || getSubjectName(code) || code,
        failCount,
        passCount,
        failRate,
        outcome: outcomeMap.get(code) || "none",
        x: width / 2 + Math.cos(angle) * (width * 0.25),
        y: height / 2 + Math.sin(angle) * (height * 0.22),
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        r,
      };
    });

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const tick = () => {
      t += 0.03;
      const orbs = orbsRef.current;

      // Soft gravity toward center + gentle elastic collision
      for (let i = 0; i < orbs.length; i++) {
        const a = orbs[i];
        a.vx += (width / 2 - a.x) * 0.00028;
        a.vy += (height / 2 - a.y) * 0.00032;

        for (let j = i + 1; j < orbs.length; j++) {
          const b = orbs[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const minDist = a.r + b.r + 6;
          if (dist < minDist) {
            const push = (minDist - dist) * 0.035;
            const nx = dx / dist;
            const ny = dy / dist;
            a.vx -= nx * push;
            a.vy -= ny * push;
            b.vx += nx * push;
            b.vy += ny * push;
          }
        }

        a.vx *= 0.96;
        a.vy *= 0.96;
        a.x += a.vx;
        a.y += a.vy;

        if (a.x - a.r < 8) {
          a.x = 8 + a.r;
          a.vx *= -0.5;
        }
        if (a.x + a.r > width - 8) {
          a.x = width - 8 - a.r;
          a.vx *= -0.5;
        }
        if (a.y - a.r < 8) {
          a.y = 8 + a.r;
          a.vy *= -0.5;
        }
        if (a.y + a.r > height - 8) {
          a.y = height - 8 - a.r;
          a.vy *= -0.5;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (const orb of orbs) {
        const isBrutal = orb.failRate >= 30;
        const isSelected = selectedRef.current === orb.code;
        const pulse = orb.outcome === "failed" ? Math.sin(t * 2.2) * 3 : 0;

        // Orb fill
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
        if (isObsidian) {
          ctx.fillStyle = isBrutal ? "rgba(225, 29, 72, 0.22)" : "rgba(217, 119, 6, 0.18)";
        } else {
          ctx.fillStyle = isBrutal ? "rgba(225, 29, 72, 0.14)" : "rgba(217, 119, 6, 0.13)";
        }
        ctx.fill();

        // Outcome ring
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, orb.r + (isSelected ? 3 : 0) + Math.max(0, pulse), 0, Math.PI * 2);
        ctx.lineWidth = isSelected ? 2.5 : orb.outcome === "none" ? 1 : 2;
        ctx.strokeStyle =
          orb.outcome === "survived"
            ? "#10b981"
            : orb.outcome === "failed"
              ? "#f43f5e"
              : isBrutal
                ? isObsidian
                  ? "rgba(244,63,94,0.5)"
                  : "rgba(225,29,72,0.45)"
                : isObsidian
                  ? "rgba(251,191,36,0.4)"
                  : "rgba(217,119,6,0.4)";
        ctx.stroke();

        // Label
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = isObsidian ? "#f8fafc" : "#0f172a";
        ctx.font = `600 ${Math.max(9, Math.min(12, Math.floor(orb.r * 0.24)))}px ui-monospace, SFMono-Regular, monospace`;
        ctx.fillText(orb.code, orb.x, orb.y - 6);

        ctx.fillStyle = isBrutal ? "#fb7185" : isObsidian ? "#fcd34d" : "#b45309";
        ctx.font = `700 ${Math.max(9, Math.min(11, Math.floor(orb.r * 0.22)))}px ui-monospace, SFMono-Regular, monospace`;
        ctx.fillText(`${orb.failRate.toFixed(0)}%`, orb.x, orb.y + 8);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [subjects, isObsidian, outcomeMap]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = orbsRef.current.find((o) => Math.hypot(mx - o.x, my - o.y) <= o.r + 4) || null;
    sfx.playMechanicalClick();
    selectedRef.current = hit ? hit.code : null;
    setSelected(hit);
  };

  if (!subjects.length) {
    return (
      <div className="p-8 text-center text-xs font-mono opacity-60">
        No subject failure data for this filter.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative space-y-3">
      {/* Legend */}
      <div className={`flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
        <span>Tap any orb to inspect pass vs. fail</span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-500" />
            Survived
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-rose-500" />
            Not Alone
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/40 border border-amber-500/60" />
            Moderate
          </span>
        </div>
      </div>

      {/* Physics Canvas */}
      <div className={`rounded-2xl border overflow-hidden ${isObsidian ? "bg-[#080a0e] border-white/10" : "bg-slate-50 border-slate-200"}`}>
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          className="block w-full cursor-pointer touch-manipulation"
        />
      </div>

      {/* Minimal Bottom Reality-Check Card */}
      <AnimatePresence>
        {selected && (
          <motion.div
            key={selected.code}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18 }}
            className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isObsidian ? "bg-[#0c0e12] border-white/15 text-white" : "bg-white border-slate-200 text-slate-900 shadow-sm"
            }`}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-sm">{selected.code}</span>
                {selected.outcome === "survived" && (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                    SURVIVED
                  </span>
                )}
                {selected.outcome === "failed" && (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/10 text-rose-400">
                    NOT ALONE
                  </span>
                )}
              </div>
              <p className={`text-xs mt-0.5 truncate ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                {selected.name}
              </p>
              <p className="text-xs font-mono mt-2 tabular-nums">
                <span className="text-rose-400 font-semibold">{selected.failCount} Failed ({selected.failRate.toFixed(1)}%)</span>
                <span className="mx-1.5 opacity-40">•</span>
                <span className="text-emerald-400 font-semibold">{selected.passCount} Passed</span>
              </p>
              <p className={`text-xs mt-1 ${isObsidian ? "text-zinc-300" : "text-slate-700"}`}>
                {selected.outcome === "survived"
                  ? `You passed this — ${selected.failCount} batchmates didn't.`
                  : selected.outcome === "failed"
                    ? `You're not alone — ${selected.failCount} batchmates (${selected.failRate.toFixed(1)}%) also couldn't clear this paper.`
                    : `${selected.failCount} batchmates (${selected.failRate.toFixed(1)}%) struggled with this paper.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                selectedRef.current = null;
                setSelected(null);
              }}
              className={`self-start sm:self-center px-3 py-1.5 rounded-lg text-xs font-mono border cursor-pointer ${
                isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-500 hover:text-slate-900"
              }`}
            >
              Close
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
