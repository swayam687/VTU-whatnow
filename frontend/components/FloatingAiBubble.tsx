"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { COMPANION_AI_CONFIG } from "../lib/companionAi";
import { IconClose, IconExternalLink } from "./Icons";
import { sfx } from "../lib/sfx";

const LONG_PRESS_MS = 320;
const DRAG_THRESHOLD_PX = 8;
const EDGE_MARGIN_PX = 12;
const CLOSE_ZONE_RADIUS_PX = 76;

type DragMode = "none" | "move" | "dismiss";

export default function FloatingAiBubble() {
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);

  // Session-only dismissal: resets automatically every time the user opens/refreshes the site
  const [dismissed, setDismissed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  // Viewport position for free dragging (null = default corner until measured)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [isPressing, setIsPressing] = useState(false);
  const [dragMode, setDragMode] = useState<DragMode>("none");
  const [overCloseTarget, setOverCloseTarget] = useState(false);

  // Media preview playback state
  const [videoError, setVideoError] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);

  const bubbleRef = useRef<HTMLButtonElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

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

  const clampPosition = (x: number, y: number, width: number, height: number) => {
    const maxX = Math.max(EDGE_MARGIN_PX, window.innerWidth - width - EDGE_MARGIN_PX);
    const maxY = Math.max(EDGE_MARGIN_PX, window.innerHeight - height - EDGE_MARGIN_PX);
    return {
      x: Math.min(Math.max(EDGE_MARGIN_PX, x), maxX),
      y: Math.min(Math.max(EDGE_MARGIN_PX, y), maxY),
    };
  };

  useEffect(() => {
    setMounted(true);

    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const rect = bubbleRef.current?.getBoundingClientRect();
        const w = rect?.width || 120;
        const h = rect?.height || 48;
        return clampPosition(prev.x, prev.y, w, h);
      });
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  // Lock page scroll & handle Escape key when full-screen preview is open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // Auto-play video/audio with sound when opened from user click
  useEffect(() => {
    if (!isOpen) return;
    setIsPlaying(true);
    setIsMuted(false);

    const timer = setTimeout(() => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (v && !videoError) {
        v.muted = false;
        v.currentTime = 0;
        v.play().catch(() => {
          v.muted = true;
          setIsMuted(true);
          v.play().catch(() => setIsPlaying(false));
        });
      }
      if (a && COMPANION_AI_CONFIG.previewAudioUrl) {
        a.muted = false;
        a.currentTime = 0;
        a.play().catch(() => {
          a.muted = true;
          setIsMuted(true);
        });
      }
    }, 80);

    return () => clearTimeout(timer);
  }, [isOpen, videoError]);

  if (!mounted || !COMPANION_AI_CONFIG.enabled) {
    return null;
  }

  // Keep admin and faculty dashboards unobstructed
  if (pathname?.startsWith("/admin") || pathname?.startsWith("/faculty")) {
    return null;
  }

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const isPointNearCloseTarget = (clientX: number, clientY: number) => {
    const targetX = window.innerWidth / 2;
    const targetY = window.innerHeight - 52;
    return Math.hypot(clientX - targetX, clientY - targetY) <= CLOSE_ZONE_RADIUS_PX;
  };

  const resetInteraction = () => {
    clearLongPressTimer();
    dragModeRef.current = "none";
    pointerStateRef.current = null;
    setIsPressing(false);
    setDragMode("none");
    setOverCloseTarget(false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    clearLongPressTimer();
    suppressNextClickRef.current = false;

    const targetEl = e.currentTarget;
    const rect = targetEl.getBoundingClientRect();
    const pointerId = e.pointerId;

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
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore if capture is unavailable
    }

    // Long press activates dismiss mode (reveals bottom circular Cross button)
    longPressTimerRef.current = setTimeout(() => {
      if (dragModeRef.current === "none") {
        dragModeRef.current = "dismiss";
        suppressNextClickRef.current = true;
        setDragMode("dismiss");
        setIsPressing(false);
        if (!pos) {
          setPos({ x: rect.left, y: rect.top });
        }
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(18);
        }
      }
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = pointerStateRef.current;
    if (!state) return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    // Moving quickly before long-press fires -> free-drag mode around the screen
    if (dragModeRef.current === "none") {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      clearLongPressTimer();
      dragModeRef.current = "move";
      suppressNextClickRef.current = true;
      setDragMode("move");
      setIsPressing(false);
    }

    const next = clampPosition(
      state.originX + dx,
      state.originY + dy,
      state.width,
      state.height
    );
    setPos(next);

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
      setDismissed(true);
    }
  };

  const handleBubbleClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    sfx.playMechanicalClick();
    setIsOpen(true);
  };

  const togglePlayPause = () => {
    sfx.playClick();
    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);

    const v = videoRef.current;
    const a = audioRef.current;
    if (v && !videoError) {
      if (nextPlaying) v.play().catch(() => {});
      else v.pause();
    }
    if (a && COMPANION_AI_CONFIG.previewAudioUrl) {
      if (nextPlaying) a.play().catch(() => {});
      else a.pause();
    }
  };

  const toggleMute = () => {
    sfx.playClick();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (videoRef.current) videoRef.current.muted = nextMuted;
    if (audioRef.current) audioRef.current.muted = nextMuted;
  };

  const hasWebsiteUrl = Boolean(COMPANION_AI_CONFIG.websiteUrl.trim());
  const hasAvatar = Boolean(COMPANION_AI_CONFIG.avatarUrl.trim()) && !avatarError;
  const isActivelyDragging = dragMode !== "none";

  return (
    <>
      {/* Draggable Floating AI Bubble */}
      <AnimatePresence>
        {!dismissed && !isOpen && (
          <motion.div
            key="ai-floating-bubble"
            initial={{ opacity: 0, scale: 0.85, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.75, y: 12 }}
            transition={{ type: "spring", stiffness: 360, damping: 26 }}
            style={
              pos
                ? { left: `${pos.x}px`, top: `${pos.y}px` }
                : undefined
            }
            className={`fixed z-40 pointer-events-none select-none ${
              pos ? "" : "bottom-20 right-4 sm:bottom-6 sm:right-6"
            }`}
          >
            <button
              ref={bubbleRef}
              type="button"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={resetInteraction}
              onClick={handleBubbleClick}
              onContextMenu={(e) => {
                if (isPressing || isActivelyDragging) e.preventDefault();
              }}
              aria-label={`Open ${COMPANION_AI_CONFIG.name} (drag to move, long press and drag to bottom cross to remove)`}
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
              className={`pointer-events-auto group relative flex items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 rounded-full border cursor-grab active:cursor-grabbing touch-none select-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 dark:focus-visible:ring-cyan-400 ${
                dragMode === "dismiss" && overCloseTarget
                  ? "bg-red-600 text-white border-red-500 shadow-xl transition-transform duration-150"
                  : isActivelyDragging
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white border-slate-300 dark:border-white/25 shadow-2xl transition-transform duration-100"
                  : "ai-bubble-float bg-white/95 dark:bg-[#0e1116]/95 text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-white/15 shadow-[0_6px_20px_rgba(15,23,42,0.12)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] hover:border-slate-300 dark:hover:border-white/30 transition-all duration-150"
              }`}
            >
              {/* Avatar / Face Icon (no green dot) */}
              <span className="relative w-9 h-9 rounded-full overflow-hidden shrink-0 border border-slate-200 dark:border-white/15 bg-slate-100 dark:bg-zinc-800 flex items-center justify-center">
                {hasAvatar ? (
                  <img
                    src={COMPANION_AI_CONFIG.avatarUrl}
                    alt={COMPANION_AI_CONFIG.name}
                    onError={() => setAvatarError(true)}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <svg
                    className="w-5 h-5 text-slate-800 dark:text-slate-100"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="8.5" r="4" />
                    <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
                  </svg>
                )}
              </span>

              {/* Label */}
              <span className="flex flex-col items-start text-left leading-tight">
                <span className="text-xs font-semibold tracking-tight">
                  {COMPANION_AI_CONFIG.name}
                </span>
                <span
                  className={`text-[10px] font-medium ${
                    dragMode === "dismiss" && overCloseTarget
                      ? "text-red-100"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {dragMode === "dismiss"
                    ? overCloseTarget
                      ? "Release to remove"
                      : "Drop on × below"
                    : COMPANION_AI_CONFIG.bubbleLabel}
                </span>
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Circular Cross Button (appears only on long-press + drag) */}
      <AnimatePresence>
        {dragMode === "dismiss" && (
          <motion.div
            key="ai-dismiss-cross"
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
              <IconClose className="w-6 h-6" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Smooth Animated Full-Screen Human AI Modal */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="ai-fullscreen-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${COMPANION_AI_CONFIG.name} Full-Screen View`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="fixed inset-0 z-[100] bg-zinc-950/95 backdrop-blur-sm text-white flex flex-col"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.93, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 18 }}
              transition={{ type: "spring", stiffness: 320, damping: 28, mass: 0.85 }}
              className="flex-1 flex flex-col w-full h-full bg-zinc-950 overflow-hidden"
            >
              {/* Top Header Bar (no green Preview badge) */}
              <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/10 bg-zinc-950/90 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl border border-white/15 bg-zinc-900 overflow-hidden flex items-center justify-center shrink-0">
                    {hasAvatar ? (
                      <img
                        src={COMPANION_AI_CONFIG.avatarUrl}
                        alt={COMPANION_AI_CONFIG.name}
                        onError={() => setAvatarError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <svg
                        className="w-5 h-5 text-slate-200"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="8.5" r="4" />
                        <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
                      </svg>
                    )}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold tracking-tight truncate">
                      {COMPANION_AI_CONFIG.name}
                    </h2>
                    <p className="text-xs text-zinc-400 truncate">
                      {COMPANION_AI_CONFIG.tagline}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    sfx.playClick();
                    setIsOpen(false);
                  }}
                  aria-label="Close AI view"
                  className="p-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-zinc-200 transition-colors cursor-pointer active:scale-[0.98]"
                >
                  <IconClose className="w-4 h-4" />
                </button>
              </header>

              {/* Main Stage (Video + Audio) */}
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.06, duration: 0.24, ease: "easeOut" }}
                className="flex-1 relative flex items-center justify-center p-3 sm:p-6 overflow-hidden bg-zinc-950"
              >
                {!videoError && COMPANION_AI_CONFIG.previewVideoUrl ? (
                  <div className="relative w-full h-full max-w-4xl flex items-center justify-center rounded-2xl overflow-hidden border border-white/10 bg-black">
                    <video
                      ref={videoRef}
                      src={COMPANION_AI_CONFIG.previewVideoUrl}
                      poster={hasAvatar ? COMPANION_AI_CONFIG.avatarUrl : undefined}
                      playsInline
                      loop
                      controls
                      autoPlay
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onVolumeChange={(e) => setIsMuted(e.currentTarget.muted)}
                      onError={() => setVideoError(true)}
                      className="w-full h-full max-h-[calc(100vh-11rem)] object-contain"
                    />
                  </div>
                ) : (
                  /* Clean fallback stage until preview.mp4 is dropped into public/ai-preview/ */
                  <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-zinc-900/60 p-6 sm:p-8 text-center space-y-5">
                    <div className="w-24 h-24 mx-auto rounded-full border border-white/15 bg-zinc-800/90 flex items-center justify-center overflow-hidden">
                      {hasAvatar ? (
                        <img
                          src={COMPANION_AI_CONFIG.avatarUrl}
                          alt={COMPANION_AI_CONFIG.name}
                          onError={() => setAvatarError(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <svg
                          className="w-11 h-11 text-zinc-200"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <circle cx="12" cy="8.5" r="4" />
                          <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
                        </svg>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <h3 className="text-lg font-bold tracking-tight text-white">
                        {COMPANION_AI_CONFIG.name}
                      </h3>
                      <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                        {COMPANION_AI_CONFIG.tagline}
                      </p>
                    </div>

                    {/* Audio waveform indicator */}
                    <div className="flex items-center justify-center gap-1 h-7" aria-hidden="true">
                      {[12, 20, 14, 24, 18, 22, 13, 19, 11].map((h, idx) => (
                        <span
                          key={idx}
                          style={{ height: isPlaying && !isMuted ? `${h}px` : "4px" }}
                          className="w-1 rounded-full bg-zinc-300 transition-all duration-300"
                        />
                      ))}
                    </div>

                    {!COMPANION_AI_CONFIG.previewAudioUrl && (
                      <p className="text-[11px] font-mono text-zinc-500">
                        Add your video clip at <code className="text-zinc-300">frontend/public/ai-preview/preview.mp4</code>
                      </p>
                    )}
                  </div>
                )}

                {/* Optional separate audio track if provided */}
                {COMPANION_AI_CONFIG.previewAudioUrl && (
                  <audio
                    ref={audioRef}
                    src={COMPANION_AI_CONFIG.previewAudioUrl}
                    loop
                    autoPlay
                    className="hidden"
                  />
                )}
              </motion.div>

              {/* Bottom Action Bar */}
              <footer className="px-4 sm:px-6 py-3.5 border-t border-white/10 bg-zinc-950/95 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-100 transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    {isPlaying ? "Pause" : "Play"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-100 transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    {isMuted ? "Unmute Audio" : "Mute Audio"}
                  </button>
                </div>

                {hasWebsiteUrl ? (
                  <a
                    href={COMPANION_AI_CONFIG.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.playMechanicalClick()}
                    className="px-4 py-2.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-all active:scale-[0.98]"
                  >
                    <span>Open {COMPANION_AI_CONFIG.name} Website</span>
                    <IconExternalLink className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Set websiteUrl in frontend/lib/companionAi.ts"
                    className="px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 text-zinc-400 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-not-allowed"
                  >
                    <span>Website Link Soon</span>
                    <IconExternalLink className="w-3.5 h-3.5 opacity-60" />
                  </button>
                )}
              </footer>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
