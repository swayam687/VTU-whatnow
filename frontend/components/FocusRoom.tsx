"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  fetchActiveFocus,
  FocusSessionUser,
  leaveFocusSession,
  sendFocusHeartbeat,
} from "../lib/api";
import { MOTION, SURFACES, triggerHaptic } from "../lib/design-tokens";
import { getAmbientFocusCount } from "../lib/focusAmbient";
import { sfx } from "../lib/sfx";

interface FocusRoomProps {
  isObsidian?: boolean;
  token?: string | null;
  myUsn?: string;
  onSelectUsn?: (usn: string) => void;
  onOpenAuth?: () => void;
}

const PRESETS = [
  { id: "classic", label: "25/5", sub: "Classic", focusMin: 25, breakMin: 5 },
  { id: "deep", label: "50/10", sub: "Deep Work", focusMin: 50, breakMin: 10 },
  { id: "sprint", label: "15m", sub: "Quick Sprint", focusMin: 15, breakMin: 3 },
] as const;

const SUBJECT_TAGS = ["DSA", "Academics", "Project", "Exam Prep"] as const;

type DragMode = "none" | "move" | "dismiss";
const LONG_PRESS_MS = 420;
const DRAG_THRESHOLD_PX = 8;
const EDGE_MARGIN_PX = 12;

function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function FocusRoom({
  isObsidian = true,
  token,
  myUsn,
  onSelectUsn,
  onOpenAuth,
}: FocusRoomProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [isPressing, setIsPressing] = useState(false);
  const [dragMode, setDragMode] = useState<DragMode>("none");
  const [overCloseTarget, setOverCloseTarget] = useState(false);

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragModeRef = useRef<DragMode>("none");
  const pointerStateRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const [presetId, setPresetId] = useState<(typeof PRESETS)[number]["id"]>("classic");
  const [subjectTag, setSubjectTag] = useState<string>("DSA");
  const [isRunning, setIsRunning] = useState(false);
  const [isBreak, setIsBreak] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);

  const [ambientCount, setAmbientCount] = useState<number>(() => getAmbientFocusCount());
  const [ambientOverride, setAmbientOverride] = useState<number | null>(null);
  const [realUsers, setRealUsers] = useState<FocusSessionUser[]>([]);
  const [optimisticSelf, setOptimisticSelf] = useState(0);

  // Zero-MB Web Audio ambient brown noise / rain synthesizer
  const [audioOn, setAudioOn] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const noiseGainRef = useRef<GainNode | null>(null);

  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
  const totalPhaseSeconds = (isBreak ? preset.breakMin : preset.focusMin) * 60;
  const progress = totalPhaseSeconds > 0 ? 1 - secondsLeft / totalPhaseSeconds : 0;

  const effectiveAmbient = ambientOverride !== null ? ambientOverride : ambientCount;
  const myUpper = (myUsn || "").toUpperCase();
  const serverHasSelf = Boolean(myUpper && realUsers.some((u) => u.usn.toUpperCase() === myUpper));
  const totalCount = realUsers.length + effectiveAmbient + (serverHasSelf ? 0 : optimisticSelf);

  // Load active focus users + refresh ambient 10-min IST bucket (skip when tab is hidden)
  useEffect(() => {
    let active = true;
    const sync = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setAmbientCount(getAmbientFocusCount());
      fetchActiveFocus().then((res) => {
        if (!active) return;
        setRealUsers(res.users);
        setAmbientOverride(res.ambient_override);
      });
    };
    sync();
    const poll = setInterval(sync, 60_000);
    return () => {
      active = false;
      clearInterval(poll);
    };
  }, [isOpen]);

  // Timer countdown tick
  useEffect(() => {
    if (!isRunning) return;
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          sfx.playSonar();
          triggerHaptic([15, 60, 15]);
          const nextBreak = !isBreak;
          setIsBreak(nextBreak);
          return (nextBreak ? preset.breakMin : preset.focusMin) * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [isRunning, isBreak, preset.breakMin, preset.focusMin]);

  // Heartbeat every 2.5 minutes while running + leave on unload
  useEffect(() => {
    if (!isRunning || !token) return;
    const ping = setInterval(() => {
      sendFocusHeartbeat(token, subjectTag);
    }, 150_000);
    const onUnload = () => {
      leaveFocusSession(token);
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      clearInterval(ping);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [isRunning, token, subjectTag]);

  // Cleanup Web Audio on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const toggleAmbientAudio = () => {
    triggerHaptic(8);
    sfx.playMechanicalClick();
    if (audioOn) {
      if (noiseGainRef.current && audioCtxRef.current) {
        noiseGainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.08);
      }
      setAudioOn(false);
      return;
    }

    try {
      let ctx = audioCtxRef.current;
      if (!ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;

        // Soft brown noise (warm rain-like texture)
        const bufferSize = ctx.sampleRate * 2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          data[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = data[i];
          data[i] *= 2.4;
        }

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 420;

        const gain = ctx.createGain();
        gain.gain.value = 0;
        noiseGainRef.current = gain;

        source.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        source.start();
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      noiseGainRef.current?.gain.setTargetAtTime(0.16, ctx.currentTime, 0.12);
      setAudioOn(true);
    } catch {
      setAudioOn(false);
    }
  };

  const handleSelectPreset = (id: (typeof PRESETS)[number]["id"]) => {
    const next = PRESETS.find((p) => p.id === id) || PRESETS[0];
    triggerHaptic(6);
    sfx.playMechanicalClick();
    if (isRunning && token) {
      leaveFocusSession(token);
      setOptimisticSelf(0);
    }
    setPresetId(id);
    setIsRunning(false);
    setIsBreak(false);
    setSecondsLeft(next.focusMin * 60);
  };

  const handleToggleStart = () => {
    triggerHaptic(10);
    sfx.playMechanicalClick();
    if (isRunning) {
      setIsRunning(false);
      setOptimisticSelf(0);
      if (token) {
        leaveFocusSession(token);
        setRealUsers((prev) => prev.filter((u) => u.usn.toUpperCase() !== myUpper));
      }
      return;
    }

    setIsRunning(true);
    setOptimisticSelf(1);
    if (token) {
      sendFocusHeartbeat(token, subjectTag).then(() => {
        fetchActiveFocus().then((res) => setRealUsers(res.users));
      });
    }
  };

  const handleClose = () => {
    setIsOpen(false);
  };

  const clampPosition = (x: number, y: number, width: number, height: number) => {
    const maxX = Math.max(EDGE_MARGIN_PX, window.innerWidth - width - EDGE_MARGIN_PX);
    const maxY = Math.max(EDGE_MARGIN_PX, window.innerHeight - height - EDGE_MARGIN_PX);
    return {
      x: Math.min(Math.max(EDGE_MARGIN_PX, x), maxX),
      y: Math.min(Math.max(EDGE_MARGIN_PX, y), maxY),
    };
  };

  const isPointNearCloseTarget = (clientX: number, clientY: number) => {
    const targetX = window.innerWidth / 2;
    const targetY = window.innerHeight - 52;
    return Math.hypot(clientX - targetX, clientY - targetY) <= 56;
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const resetInteraction = () => {
    clearLongPressTimer();
    pointerStateRef.current = null;
    dragModeRef.current = "none";
    setDragMode("none");
    setIsPressing(false);
    setOverCloseTarget(false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    clearLongPressTimer();
    suppressNextClickRef.current = false;

    const targetEl = e.currentTarget;
    const rect = targetEl.getBoundingClientRect();
    pointerStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: pos ? pos.x : rect.left,
      originY: pos ? pos.y : rect.top,
      width: rect.width,
      height: rect.height,
    };

    setIsPressing(true);
    dragModeRef.current = "none";
    setDragMode("none");

    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }

    longPressTimerRef.current = setTimeout(() => {
      if (dragModeRef.current === "none") {
        dragModeRef.current = "dismiss";
        suppressNextClickRef.current = true;
        setDragMode("dismiss");
        setIsPressing(false);
        if (!pos) setPos({ x: rect.left, y: rect.top });
        triggerHaptic(18);
      }
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = pointerStateRef.current;
    if (!state) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (dragModeRef.current === "none") {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      clearLongPressTimer();
      dragModeRef.current = "move";
      suppressNextClickRef.current = true;
      setDragMode("move");
      setIsPressing(false);
    }

    setPos(clampPosition(state.originX + dx, state.originY + dy, state.width, state.height));
    if (dragModeRef.current === "dismiss") {
      setOverCloseTarget(isPointNearCloseTarget(e.clientX, e.clientY));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    clearLongPressTimer();
    const activeMode = dragModeRef.current;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const shouldDismiss =
      activeMode === "dismiss" && isPointNearCloseTarget(e.clientX, e.clientY);

    resetInteraction();

    if (activeMode !== "none") {
      setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);
    }

    if (shouldDismiss) {
      sfx.playClick();
      if (isRunning && token) {
        leaveFocusSession(token);
      }
      setIsRunning(false);
      setOptimisticSelf(0);
      setDismissed(true);
    }
  };

  const handlePillClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    triggerHaptic(8);
    sfx.playMechanicalClick();
    setIsOpen(true);
  };

  const ringRadius = 74;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const strokeDashoffset = ringCircumference * (1 - Math.min(1, Math.max(0, progress)));

  const isActivelyDragging = dragMode !== "none";

  return (
    <>
      {/* Draggable Floating Focus Presence Pill (bottom-left default, opposite FloatingAiBubble) */}
      <AnimatePresence>
        {!dismissed && !isOpen && (
          <motion.div
            key="focus-floating-pill"
            initial={{ opacity: 0, scale: 0.85, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.75, y: 12 }}
            transition={{ type: "spring", stiffness: 360, damping: 26 }}
            style={pos ? { left: `${pos.x}px`, top: `${pos.y}px` } : undefined}
            className={`fixed z-40 pointer-events-none select-none ${
              pos ? "" : "bottom-20 left-4 sm:bottom-6 sm:left-6"
            }`}
          >
            <button
              type="button"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={resetInteraction}
              onClick={handlePillClick}
              onContextMenu={(e) => {
                if (isPressing || isActivelyDragging) e.preventDefault();
              }}
              aria-label="Open Study With Me Focus Room (drag to move, long press and drag to bottom cross to remove)"
              title="Click to open • Drag to move • Long press & drag to bottom × to remove"
              style={{
                transform:
                  dragMode === "dismiss"
                    ? `scale(${overCloseTarget ? 0.84 : 1.08})`
                    : dragMode === "move"
                      ? "scale(1.04)"
                      : isPressing
                        ? "scale(0.95)"
                        : undefined,
              }}
              className={`pointer-events-auto inline-flex items-center gap-2 pl-3 pr-3.5 py-2.5 rounded-full border text-xs font-medium cursor-grab active:cursor-grabbing touch-none select-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                dragMode === "dismiss" && overCloseTarget
                  ? "bg-red-600 text-white border-red-500 shadow-xl"
                  : isObsidian
                    ? "bg-[#0c0e12]/95 text-slate-100 border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.45)] hover:border-cyan-400/50"
                    : "bg-white/95 text-slate-900 border-slate-200 shadow-[0_6px_20px_rgba(15,23,42,0.12)] hover:border-slate-400"
              }`}
            >
              <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
              </span>
              <span className="font-mono tabular-nums font-semibold">{totalCount}</span>
              <span
                className={
                  dragMode === "dismiss" && overCloseTarget
                    ? "text-red-100"
                    : isObsidian
                      ? "text-zinc-300"
                      : "text-slate-600"
                }
              >
                {isRunning ? formatClock(secondsLeft) : "focusing"}
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Circular Cross Target (shown only during long-press dismiss drag) */}
      <AnimatePresence>
        {dragMode === "dismiss" && (
          <motion.div
            key="focus-dismiss-cross"
            initial={{ opacity: 0, y: 40, scale: 0.75 }}
            animate={{ opacity: 1, y: 0, scale: overCloseTarget ? 1.16 : 1 }}
            exit={{ opacity: 0, y: 36, scale: 0.75 }}
            transition={{ type: "spring", stiffness: 380, damping: 24 }}
            className="fixed inset-x-0 bottom-6 z-30 flex justify-center pointer-events-none"
          >
            <div
              aria-hidden="true"
              className={`w-14 h-14 rounded-full border flex items-center justify-center transition-colors duration-150 ${
                overCloseTarget
                  ? "bg-red-600 text-white border-red-400 shadow-[0_8px_28px_rgba(220,38,38,0.45)]"
                  : "bg-white/95 dark:bg-zinc-900/95 text-slate-700 dark:text-zinc-200 border-slate-300 dark:border-white/20 shadow-xl"
              }`}
            >
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quiet Pomodoro Focus Room Modal */}
      <AnimatePresence>
        {isOpen && (
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={handleClose}
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={MOTION.springModal}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col ${
                isObsidian ? SURFACES.cardObsidian : SURFACES.cardPaper
              }`}
            >
              {/* Header */}
              <div className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${isObsidian ? "border-white/10" : "border-slate-200"}`}>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-emerald-400 font-semibold inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
                    {totalCount} batchmates in focus mode right now
                  </p>
                  <h2 className="text-base font-bold tracking-tight mt-0.5">
                    Study With Me • Focus Room
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer shrink-0 ${
                    isObsidian
                      ? "border-white/10 text-zinc-400 hover:text-white"
                      : "border-slate-200 text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Close
                </button>
              </div>

              {/* Body */}
              <div className="p-5 space-y-5 overflow-y-auto">
                {/* Preset Segmented Control */}
                <div
                  className={`grid grid-cols-3 gap-1.5 p-1 rounded-xl border ${
                    isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-200"
                  }`}
                >
                  {PRESETS.map((p) => {
                    const active = presetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectPreset(p.id)}
                        className={`py-2 px-2 rounded-lg text-center transition-colors cursor-pointer ${
                          active
                            ? isObsidian
                              ? "bg-cyan-400 text-slate-950 font-bold"
                              : "bg-slate-900 text-white font-bold"
                            : isObsidian
                              ? "text-zinc-400 hover:text-white"
                              : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <div className="text-xs font-mono tabular-nums">{p.label}</div>
                        <div className="text-[11px] opacity-80">{p.sub}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Circular Progress Ring & Countdown */}
                <div className="flex flex-col items-center justify-center">
                  <div className="relative w-44 h-44 flex items-center justify-center">
                    <svg className="w-full h-full -rotate-90" viewBox="0 0 180 180" aria-hidden="true">
                      <circle
                        cx="90"
                        cy="90"
                        r={ringRadius}
                        fill="none"
                        strokeWidth="6"
                        className={isObsidian ? "stroke-white/10" : "stroke-slate-200"}
                      />
                      <circle
                        cx="90"
                        cy="90"
                        r={ringRadius}
                        fill="none"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={strokeDashoffset}
                        className={
                          isBreak
                            ? "stroke-emerald-400 transition-[stroke-dashoffset] duration-700"
                            : "stroke-cyan-400 transition-[stroke-dashoffset] duration-700"
                        }
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className={`text-[11px] font-mono uppercase tracking-[0.14em] ${isBreak ? "text-emerald-400" : isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                        {isBreak ? "Break" : subjectTag}
                      </span>
                      <span className="text-4xl font-mono font-bold tabular-nums tracking-tight mt-0.5">
                        {formatClock(secondsLeft)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Subject Tags */}
                <div className="flex flex-wrap justify-center gap-1.5">
                  {SUBJECT_TAGS.map((tag) => {
                    const active = subjectTag === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          triggerHaptic(6);
                          setSubjectTag(tag);
                        }}
                        className={`px-3 py-1 rounded-full text-[11px] font-mono border cursor-pointer transition-colors ${
                          active
                            ? isObsidian
                              ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-300 font-semibold"
                              : "border-cyan-600 bg-cyan-50 text-cyan-800 font-semibold"
                            : isObsidian
                              ? "border-white/10 text-zinc-400 hover:text-white"
                              : "border-slate-200 text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>

                {/* Primary Controls */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleStart}
                    className={`flex-1 py-3 rounded-xl text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                      isRunning
                        ? isObsidian
                          ? "bg-white/10 text-white hover:bg-white/15 border border-white/15"
                          : "bg-slate-200 text-slate-900 hover:bg-slate-300"
                        : "bg-cyan-500 hover:bg-cyan-400 text-slate-950"
                    }`}
                  >
                    {isRunning ? "Pause & Leave" : "Start Focus"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleAmbientAudio}
                    title="Toggle synthesized brown noise / rain"
                    className={`px-3.5 py-3 rounded-xl border text-xs font-mono font-semibold cursor-pointer transition-colors shrink-0 ${
                      audioOn
                        ? isObsidian
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                          : "border-emerald-600 bg-emerald-50 text-emerald-700"
                        : isObsidian
                          ? "border-white/10 text-zinc-300 hover:border-white/25"
                          : "border-slate-200 text-slate-700 hover:border-slate-400"
                    }`}
                  >
                    {audioOn ? "Rain: On" : "Rain: Off"}
                  </button>
                </div>

                {!token && (
                  <p className={`text-[11px] font-mono text-center ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                    Timer works for everyone •{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onOpenAuth?.();
                      }}
                      className="text-cyan-400 hover:underline cursor-pointer"
                    >
                      Sign in
                    </button>{" "}
                    to appear on the live strip.
                  </p>
                )}

                {/* Who's Studying Strip */}
                <div className={`pt-3.5 border-t space-y-2 ${isObsidian ? "border-white/10" : "border-slate-200"}`}>
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className={isObsidian ? "text-zinc-400 uppercase tracking-wider" : "text-slate-500 uppercase tracking-wider"}>
                      Who&apos;s Studying
                    </span>
                    {effectiveAmbient > 0 && (
                      <span className={isObsidian ? "text-zinc-500" : "text-slate-400"}>
                        +{effectiveAmbient} in stealth focus
                      </span>
                    )}
                  </div>
                  {realUsers.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {realUsers.map((u) => (
                        <button
                          key={u.usn}
                          type="button"
                          onClick={() => {
                            triggerHaptic(6);
                            setIsOpen(false);
                            onSelectUsn?.(u.usn);
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-mono cursor-pointer transition-colors ${
                            isObsidian
                              ? "bg-[#0a0c10] border-white/10 text-zinc-200 hover:border-cyan-400/50"
                              : "bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-400"
                          }`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                          <span>{(u.student_name || u.usn).split(" ")[0]}</span>
                          <span className="opacity-55">• {u.subject_tag}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className={`text-[11px] font-mono ${isObsidian ? "text-zinc-500" : "text-slate-400"}`}>
                      Be the first visible student in this session.
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
