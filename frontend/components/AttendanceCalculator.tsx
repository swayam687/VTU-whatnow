"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  AuthSession,
  AttendanceFriendResult,
  AttendanceShareCredential,
  AttendanceStudentSuggestion,
  createAttendanceShareInvite,
  fetchAttendanceShareInbox,
  logAttendanceCalculation,
  suggestAttendanceStudent,
  verifyAttendanceStudent,
} from "../lib/api";
import { BatchId } from "../lib/batches";
import { sfx } from "../lib/sfx";
import CountUp from "./CountUp";

interface AttendanceCalculatorProps {
  studentSession: AuthSession | null;
  isObsidian?: boolean;
  onOpenAuth?: () => void;
  inviteRefCode?: string | null;
  activeBatch?: BatchId | null;
}

const BRANCH_OPTIONS = ["CSE", "DS", "CY", "ISE", "AIML", "ECE", "EEE", "MECH", "CIVIL", "OTHER"];

const BLOCKED_PLACEHOLDER_NAMES = new Set([
  "guest",
  "anonymous",
  "anon",
  "unknown",
  "user",
  "student",
  "test",
  "testing",
  "demo",
  "asdf",
  "qwerty",
  "abc",
  "xyz",
  "none",
  "na",
  "nil",
  "null",
  "admin",
]);

function isProperStudentName(raw: string): boolean {
  const clean = raw.trim();
  if (clean.length < 2) return false;
  if (!/^[a-zA-Z][a-zA-Z\s.'-]*$/.test(clean)) return false;
  const lettersOnly = clean.replace(/[^a-zA-Z]/g, "");
  if (lettersOnly.length < 2) return false;
  if (new Set(lettersOnly.toLowerCase()).size < 2) return false;
  if (BLOCKED_PLACEHOLDER_NAMES.has(lettersOnly.toLowerCase())) return false;
  return true;
}

const MEME_TEXT_POOL = [
  "Vibe checking...",
  "Tiny nap...",
  "Trust the process. 💀",
  "Let me cook.",
  "Cooking fr fr.",
  "It's not that deep.",
  "Be patient, human.",
  "Blame the Wi-Fi.",
  "Almost-ish.",
  "Our developers said this would be quick.",
];

function pickShuffledMemes(count = 5): string[] {
  const pool = [...MEME_TEXT_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

interface CalcResult {
  valid: boolean;
  error?: string;
  attended: number;
  total: number;
  currentPct: number;
  targetPct: number;
  action: "skip" | "attend" | "maintain";
  classesCount: number;
  projectedPct: number;
}

function computeAttendanceOutcome(
  attended: number,
  total: number,
  targetPct: number
): CalcResult {
  if (!Number.isFinite(attended) || !Number.isFinite(total) || !Number.isFinite(targetPct)) {
    return {
      valid: false,
      error: "Enter valid numeric values.",
      attended: 0,
      total: 0,
      currentPct: 0,
      targetPct: 75,
      action: "maintain",
      classesCount: 0,
      projectedPct: 0,
    };
  }
  if (total <= 0) {
    return {
      valid: false,
      error: "Total classes held must be at least 1.",
      attended,
      total,
      currentPct: 0,
      targetPct,
      action: "maintain",
      classesCount: 0,
      projectedPct: 0,
    };
  }
  if (attended < 0 || attended > total) {
    return {
      valid: false,
      error: "Attended classes cannot exceed total classes held.",
      attended,
      total,
      currentPct: 0,
      targetPct,
      action: "maintain",
      classesCount: 0,
      projectedPct: 0,
    };
  }
  if (targetPct < 1 || targetPct > 99) {
    return {
      valid: false,
      error: "Target attendance must be between 1% and 99%.",
      attended,
      total,
      currentPct: (attended / total) * 100,
      targetPct,
      action: "maintain",
      classesCount: 0,
      projectedPct: 0,
    };
  }

  const currentPct = (attended / total) * 100;

  if (currentPct >= targetPct) {
    const rawMaxSkip = (100 * attended) / targetPct - total;
    const classesCount = Math.max(0, Math.floor(rawMaxSkip + 1e-9));
    const projectedPct = (attended / (total + classesCount)) * 100;
    return {
      valid: true,
      attended,
      total,
      currentPct,
      targetPct,
      action: classesCount > 0 ? "skip" : "maintain",
      classesCount,
      projectedPct,
    };
  }

  const classesCount = Math.max(
    1,
    Math.ceil((targetPct * total - 100 * attended) / (100 - targetPct) - 1e-9)
  );
  const projectedPct = ((attended + classesCount) / (total + classesCount)) * 100;
  return {
    valid: true,
    attended,
    total,
    currentPct,
    targetPct,
    action: "attend",
    classesCount,
    projectedPct,
  };
}

function getMoodInfo(calc: CalcResult) {
  if (!calc.valid) {
    return {
      label: "Waiting",
      quip: "Plug in your numbers to check your bunk budget.",
      tone: "neutral" as const,
    };
  }
  if (calc.action === "skip") {
    if (calc.classesCount >= 20) {
      return {
        label: "Bunk Legend",
        quip: "Sleep in guilt-free — you have serious buffer to spare.",
        tone: "emerald" as const,
      };
    }
    if (calc.classesCount >= 8) {
      return {
        label: "Safe Zone",
        quip: "Comfortable cushion. Take a break when you need one.",
        tone: "emerald" as const,
      };
    }
    return {
      label: "Careful Mode",
      quip: "A few skips left — spend them wisely.",
      tone: "cyan" as const,
    };
  }
  if (calc.action === "maintain") {
    return {
      label: "Tightrope",
      quip: "Right on the line. One skip and you dip below target.",
      tone: "amber" as const,
    };
  }
  return {
    label: "Lock-In Mode",
    quip: "Time to show up — every attended class brings you back.",
    tone: "rose" as const,
  };
}

export default function AttendanceCalculator({
  studentSession,
  isObsidian = true,
  onOpenAuth,
  inviteRefCode,
  activeBatch,
}: AttendanceCalculatorProps) {
  const [inputMode, setInputMode] = useState<"percentage" | "classes">("percentage");

  // Percentage mode inputs
  const [currentPctInput, setCurrentPctInput] = useState<string>("95");
  const [assumedTotalInput, setAssumedTotalInput] = useState<string>("100");

  // Exact classes mode inputs
  const [attendedInput, setAttendedInput] = useState<string>("57");
  const [totalClassesInput, setTotalClassesInput] = useState<string>("60");

  // Shared target %
  const [targetPctInput, setTargetPctInput] = useState<string>("75");

  // Identity (auto-filled when signed in, editable for guests)
  const [guestName, setGuestName] = useState<string>("");
  const [guestBranch, setGuestBranch] = useState<string>("DS");
  const [nameSuggestions, setNameSuggestions] = useState<AttendanceStudentSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState<boolean>(false);
  const suppressSuggestRef = useRef<boolean>(false);

  // Staged meme loading & reveal state
  const [revealPhase, setRevealPhase] = useState<"idle" | "loading" | "revealed">("idle");
  const [activeMemes, setActiveMemes] = useState<string[]>(() => MEME_TEXT_POOL.slice(0, 5));
  const [memeStepIdx, setMemeStepIdx] = useState<number>(0);
  const [revealedSnapshot, setRevealedSnapshot] = useState<CalcResult | null>(null);

  // Fun day simulator on the revealed card
  const [simSkips, setSimSkips] = useState<number>(0);
  const [simAttends, setSimAttends] = useState<number>(0);

  const [formError, setFormError] = useState<string>("");
  const [isVerifyingName, setIsVerifyingName] = useState<boolean>(false);
  const [loginPromptMsg, setLoginPromptMsg] = useState<string>("");

  // Private friend-share invite & inbox state
  const [myShares, setMyShares] = useState<AttendanceShareCredential[]>([]);
  const [friendResults, setFriendResults] = useState<AttendanceFriendResult[]>([]);
  const [loadingFriends, setLoadingFriends] = useState<boolean>(false);
  const [isSharing, setIsSharing] = useState<boolean>(false);
  const [shareStatusMsg, setShareStatusMsg] = useState<string>("");

  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const calcBtnRef = useRef<HTMLButtonElement | null>(null);
  const timersRef = useRef<number[]>([]);
  const calcRunIdRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    calcRunIdRef.current += 1;
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem("vtu_att_name");
      const savedBranch = localStorage.getItem("vtu_att_branch");
      if (savedName) {
        suppressSuggestRef.current = true;
        setGuestName(savedName);
      }
      if (savedBranch) setGuestBranch(savedBranch);

      const savedSharesRaw = localStorage.getItem("vtu_att_share_invites");
      if (savedSharesRaw) {
        const parsed = JSON.parse(savedSharesRaw);
        if (Array.isArray(parsed)) {
          setMyShares(
            parsed.filter(
              (item): item is AttendanceShareCredential =>
                Boolean(item && typeof item.share_code === "string" && typeof item.owner_token === "string")
            )
          );
        }
      }
    } catch {
      // ignore
    }
    return () => clearTimers();
  }, [clearTimers]);

  const refreshFriendInbox = useCallback(
    async (sharesOverride?: AttendanceShareCredential[]) => {
      const targetShares = sharesOverride ?? myShares;
      if (targetShares.length === 0 && !studentSession) return;
      setLoadingFriends(true);
      try {
        const rows = await fetchAttendanceShareInbox(targetShares);
        setFriendResults(rows);
      } finally {
        setLoadingFriends(false);
      }
    },
    [myShares, studentSession]
  );

  useEffect(() => {
    if (myShares.length > 0 || studentSession) {
      refreshFriendInbox(myShares);
    }
  }, [myShares, studentSession, refreshFriendInbox]);

  // Debounced DB lookup for "Is this you?" autocomplete (waits 2s after user stops typing)
  useEffect(() => {
    if (studentSession) {
      setNameSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    if (suppressSuggestRef.current) {
      suppressSuggestRef.current = false;
      return;
    }

    // Hide any prior suggestions while the user is still typing
    setNameSuggestions([]);
    setShowSuggestions(false);

    const clean = guestName.trim();
    if (clean.length < 3) {
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const matches = await suggestAttendanceStudent(clean);
        if (!active) return;
        if (matches.length > 0) {
          setNameSuggestions(matches);
          setShowSuggestions(true);
        } else {
          setNameSuggestions([]);
          setShowSuggestions(false);
        }
      } catch {
        if (!active) return;
        setNameSuggestions([]);
        setShowSuggestions(false);
      }
    }, 2000);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [guestName, studentSession]);

  const fireSparks = useCallback((color = "#22d3ee") => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = sparkCanvasRef.current;
    const btn = calcBtnRef.current;
    if (!canvas || !btn) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    const cx = btn.offsetLeft + btn.offsetWidth / 2;
    const cy = btn.offsetTop + btn.offsetHeight / 2;

    const particles = Array.from({ length: 14 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 14 + (Math.random() - 0.5) * 0.25;
      return {
        angle,
        maxDist: 28 + Math.random() * 24,
        start: performance.now(),
      };
    });

    const duration = 420;
    const tick = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        const elapsed = now - p.start;
        if (elapsed >= duration) continue;
        alive = true;
        const progress = elapsed / duration;
        const ease = 1 - Math.pow(1 - progress, 3);
        const r = ease * p.maxDist;
        const len = 8 * (1 - progress);
        const x1 = cx + Math.cos(p.angle) * r;
        const y1 = cy + Math.sin(p.angle) * r;
        const x2 = cx + Math.cos(p.angle) * (r + len);
        const y2 = cy + Math.sin(p.angle) * (r + len);

        ctx.strokeStyle = color;
        ctx.globalAlpha = 1 - progress;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (alive) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    requestAnimationFrame(tick);
  }, []);

  const effectiveName = studentSession?.name?.trim() || guestName.trim();
  const effectiveBranch = (studentSession?.branch?.trim() || guestBranch).toUpperCase();

  // Base calculation from current inputs
  const baseCalc = useMemo<CalcResult>(() => {
    const targetPct = parseFloat(targetPctInput);
    if (inputMode === "percentage") {
      const currPct = parseFloat(currentPctInput);
      const totalHeld = parseInt(assumedTotalInput, 10);
      if (!Number.isFinite(currPct) || currPct < 0 || currPct > 100) {
        return {
          valid: false,
          error: "Current attendance must be between 0% and 100%.",
          attended: 0,
          total: totalHeld || 100,
          currentPct: 0,
          targetPct: targetPct || 75,
          action: "maintain",
          classesCount: 0,
          projectedPct: 0,
        };
      }
      if (!Number.isFinite(totalHeld) || totalHeld < 1 || totalHeld > 2000) {
        return {
          valid: false,
          error: "Total classes held must be between 1 and 2000.",
          attended: 0,
          total: 0,
          currentPct: currPct,
          targetPct: targetPct || 75,
          action: "maintain",
          classesCount: 0,
          projectedPct: 0,
        };
      }
      const attended = Math.round((currPct / 100) * totalHeld);
      const res = computeAttendanceOutcome(attended, totalHeld, targetPct);
      return { ...res, currentPct: currPct };
    }

    const attended = parseInt(attendedInput, 10);
    const total = parseInt(totalClassesInput, 10);
    return computeAttendanceOutcome(attended, total, targetPct);
  }, [inputMode, currentPctInput, assumedTotalInput, attendedInput, totalClassesInput, targetPctInput]);

  // Hide previous revealed answer whenever inputs are changed
  const resetReveal = useCallback(() => {
    clearTimers();
    setRevealPhase("idle");
    setRevealedSnapshot(null);
    setSimSkips(0);
    setSimAttends(0);
  }, [clearTimers]);

  // Live calculation on the revealed card (supports +1 Skip / +1 Attend test buttons)
  const liveCalc = useMemo<CalcResult | null>(() => {
    if (!revealedSnapshot || !revealedSnapshot.valid) return null;
    if (simSkips === 0 && simAttends === 0) return revealedSnapshot;
    const simAttended = revealedSnapshot.attended + simAttends;
    const simTotal = revealedSnapshot.total + simSkips + simAttends;
    return computeAttendanceOutcome(simAttended, simTotal, revealedSnapshot.targetPct);
  }, [revealedSnapshot, simSkips, simAttends]);

  const mood = useMemo(() => (liveCalc ? getMoodInfo(liveCalc) : null), [liveCalc]);

  const approxDays = useMemo(() => {
    if (!liveCalc || !liveCalc.valid || liveCalc.classesCount === 0) return null;
    const days = liveCalc.classesCount / 6;
    if (days < 0.5) return null;
    return days >= 10 ? `${Math.round(days)} days` : `${days.toFixed(1)} days`;
  }, [liveCalc]);

  const nudgeCurrentPct = (delta: number) => {
    sfx.playMechanicalClick();
    resetReveal();
    const curr = parseFloat(currentPctInput);
    const next = Math.min(100, Math.max(0, (Number.isFinite(curr) ? curr : 75) + delta));
    setCurrentPctInput(String(Number(next.toFixed(1))));
  };

  const nudgeTargetPct = (delta: number) => {
    sfx.playMechanicalClick();
    resetReveal();
    const curr = parseFloat(targetPctInput);
    const next = Math.min(99, Math.max(1, (Number.isFinite(curr) ? curr : 75) + delta));
    setTargetPctInput(String(Number(next.toFixed(1))));
  };

  useEffect(() => {
    if (studentSession) {
      setLoginPromptMsg("");
    }
  }, [studentSession]);

  const handleCalculate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    setLoginPromptMsg("");
    if (!baseCalc.valid) {
      setFormError(baseCalc.error || "Please check your inputs.");
      return;
    }

    let nameToSave = effectiveName;
    let branchToSave = effectiveBranch || "-";
    const snapshot: CalcResult = { ...baseCalc };
    const modeAtSubmit = inputMode;

    // Require either a signed-in USN session OR a real student name present in the database
    if (!studentSession) {
      if (!isProperStudentName(guestName)) {
        sfx.playMechanicalClick();
        resetReveal();
        setLoginPromptMsg("Sign in with your USN to see your answer.");
        return;
      }

      setIsVerifyingName(true);
      const check = await verifyAttendanceStudent(guestName, guestBranch);
      setIsVerifyingName(false);

      if (check.error) {
        sfx.playMechanicalClick();
        resetReveal();
        setLoginPromptMsg("Sign in with your USN to see your answer.");
        return;
      }

      if (!check.exists || !check.name) {
        sfx.playMechanicalClick();
        resetReveal();
        setLoginPromptMsg("Sign in with your USN to see your answer.");
        return;
      }

      nameToSave = check.name;
      branchToSave = (check.branch || guestBranch || "OTHER").toUpperCase();
      suppressSuggestRef.current = true;
      setGuestName(nameToSave);
      setGuestBranch(branchToSave);

      try {
        localStorage.setItem("vtu_att_name", nameToSave);
        localStorage.setItem("vtu_att_branch", branchToSave);
      } catch {
        // ignore
      }
    }

    clearTimers();
    const runId = calcRunIdRef.current;
    sfx.playMechanicalClick();
    fireSparks(isObsidian ? "#22d3ee" : "#0891b2");

    const pickedMemes = pickShuffledMemes(5);
    setSimSkips(0);
    setSimAttends(0);
    setRevealedSnapshot(null);
    setActiveMemes(pickedMemes);
    setMemeStepIdx(0);
    setRevealPhase("loading");

    // Scroll down immediately to the loading meme stage
    const scrollTimer = window.setTimeout(() => {
      resultSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    timersRef.current.push(scrollTimer);

    const stepDuration = 2000;
    for (let i = 1; i < pickedMemes.length; i++) {
      const t = window.setTimeout(() => {
        if (calcRunIdRef.current !== runId) return;
        sfx.playGeigerTick();
        setMemeStepIdx(i);
      }, i * stepDuration);
      timersRef.current.push(t);
    }

    // Play fhaaaaaa meme voice when attendance <= 95% and user is checking skippable classes
    const shouldPlayMemeAudio = snapshot.currentPct <= 95 && snapshot.action === "skip";
    const memeAudioPromise = shouldPlayMemeAudio ? sfx.playMemeFhaEffect() : Promise.resolve();
    const minStagePromise = new Promise<void>((resolve) => {
      const t = window.setTimeout(() => resolve(), pickedMemes.length * stepDuration);
      timersRef.current.push(t);
    });

    // Reveal the answer only after BOTH meme audio & staged sequence complete, then log to admin
    Promise.all([minStagePromise, memeAudioPromise]).then(async () => {
      if (calcRunIdRef.current !== runId) return;

      setRevealedSnapshot(snapshot);
      setRevealPhase("revealed");
      sfx.playSonarChime();

      window.setTimeout(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 60);

      const isOwnInvite =
        Boolean(inviteRefCode) &&
        myShares.some((s) => s.share_code === inviteRefCode);

      try {
        await logAttendanceCalculation({
          student_name: nameToSave,
          branch: branchToSave,
          input_mode: modeAtSubmit,
          attended_classes: snapshot.attended,
          total_classes: snapshot.total,
          current_attendance: Number(snapshot.currentPct.toFixed(2)),
          target_attendance: Number(snapshot.targetPct.toFixed(2)),
          action: snapshot.action,
          classes_count: snapshot.classesCount,
          ref_code: !isOwnInvite && inviteRefCode ? inviteRefCode : null,
        });
      } catch {
        // Keep revealed answer smooth even if background logging fails
      }
    });
  };

  const handleShareWithFriend = async () => {
    if (!liveCalc || !liveCalc.valid || isSharing) return;
    sfx.playMechanicalClick();
    setIsSharing(true);
    setShareStatusMsg("");

    try {
      const res = await createAttendanceShareInvite({
        owner_name: effectiveName || "Guest",
        owner_branch: effectiveBranch || "-",
        target_attendance: Number(liveCalc.targetPct.toFixed(2)),
        owner_classes_count: liveCalc.classesCount,
        owner_action: liveCalc.action,
      });

      const nextCred: AttendanceShareCredential = {
        share_code: res.share_code,
        owner_token: res.owner_token,
      };
      const updatedShares = [nextCred, ...myShares].slice(0, 20);
      setMyShares(updatedShares);
      try {
        localStorage.setItem("vtu_att_share_invites", JSON.stringify(updatedShares));
      } catch {
        // ignore
      }

      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const batchSuffix = activeBatch ? `&b=${encodeURIComponent(activeBatch)}` : "";
      const shareUrl = `${origin}/?att_ref=${encodeURIComponent(res.share_code)}${batchSuffix}`;
      const targetStr = `${Math.round(liveCalc.targetPct)}%`;
      const shareText =
        liveCalc.action === "skip" && liveCalc.classesCount > 0
          ? `I just got to know how many more classes I can bunk before my attendance reaches ${targetStr} — know yours too!`
          : `I just checked my attendance buffer till ${targetStr} — check yours too!`;

      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          await navigator.share({
            title: "Bunk Check • VTU WhatNow",
            text: shareText,
            url: shareUrl,
          });
          setShareStatusMsg("Shared! Anyone who checks via your link will appear below.");
          sfx.playSonarChime();
          return;
        } catch (shareErr) {
          // If user cancelled native share or desktop share failed, fall back to clipboard
          if (shareErr instanceof Error && shareErr.name === "AbortError") {
            setShareStatusMsg("");
            return;
          }
        }
      }

      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
        setShareStatusMsg("Copied invite message & link! Results from friends show up below.");
        sfx.playSonarChime();
      } else {
        setShareStatusMsg(shareUrl);
      }
    } catch (err) {
      setShareStatusMsg(err instanceof Error ? err.message : "Could not create share link.");
    } finally {
      setIsSharing(false);
    }
  };

  const surfaceClass = isObsidian
    ? "bg-[#0c0e12] border-white/10 text-white"
    : "bg-white border-slate-200/90 text-slate-900 shadow-xs";

  const inputClass = isObsidian
    ? "bg-white/[0.04] border-white/15 text-white placeholder:text-slate-500 focus:border-cyan-400"
    : "bg-slate-50/70 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-900";

  const stepperBtnClass = isObsidian
    ? "bg-white/[0.05] hover:bg-white/10 border-white/10 text-slate-200"
    : "bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800";

  const mutedText = isObsidian ? "text-slate-400" : "text-slate-600";

  const moodBadgeClass =
    mood?.tone === "emerald"
      ? isObsidian
        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
        : "bg-emerald-50 text-emerald-800 border-emerald-200"
      : mood?.tone === "cyan"
        ? isObsidian
          ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
          : "bg-cyan-50 text-cyan-800 border-cyan-200"
        : mood?.tone === "amber"
          ? isObsidian
            ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
            : "bg-amber-50 text-amber-800 border-amber-200"
          : mood?.tone === "rose"
            ? isObsidian
              ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
              : "bg-rose-50 text-rose-800 border-rose-200"
            : isObsidian
              ? "bg-white/5 text-slate-300 border-white/10"
              : "bg-slate-100 text-slate-700 border-slate-200";

  const barColor =
    !liveCalc || !liveCalc.valid
      ? "bg-slate-400"
      : liveCalc.currentPct >= liveCalc.targetPct + 5
        ? "bg-emerald-500"
        : liveCalc.currentPct >= liveCalc.targetPct
          ? "bg-cyan-500"
          : "bg-rose-500";

  const activeMemeText = activeMemes[memeStepIdx] || activeMemes[0] || "Vibe checking...";

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-16">
      {/* Header */}
      <div className={`rounded-2xl border p-5 sm:p-6 ${surfaceClass}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Attendance Calculator
            </h1>
            <p className={`text-xs sm:text-sm mt-1 ${mutedText}`}>
              Enter your numbers and hit Calculate to reveal your bunk budget.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Attendance calculation mode"
            className={`inline-flex p-1 rounded-xl border self-start sm:self-auto ${isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-100 border-slate-200"
              }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "percentage"}
              onClick={() => {
                sfx.playMechanicalClick();
                setInputMode("percentage");
                setFormError("");
                resetReveal();
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer active:scale-[0.98] ${inputMode === "percentage"
                ? isObsidian
                  ? "bg-cyan-500 text-slate-950 font-bold"
                  : "bg-slate-900 text-white"
                : mutedText
                }`}
            >
              By Percentage
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "classes"}
              onClick={() => {
                sfx.playMechanicalClick();
                setInputMode("classes");
                setFormError("");
                resetReveal();
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer active:scale-[0.98] ${inputMode === "classes"
                ? isObsidian
                  ? "bg-cyan-500 text-slate-950 font-bold"
                  : "bg-slate-900 text-white"
                : mutedText
                }`}
            >
              By Exact Classes
            </button>
          </div>
        </div>
      </div>

      {/* Input Form Card */}
      <form
        onSubmit={handleCalculate}
        className={`relative overflow-hidden rounded-2xl border p-5 sm:p-6 space-y-5 ${surfaceClass}`}
      >
        <canvas
          ref={sparkCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full z-10"
        />

        {/* Identity */}
        <div
          className={`pb-4 border-b ${isObsidian ? "border-white/10" : "border-slate-200/80"
            }`}
        >
          {studentSession ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold">
                {studentSession.name}{" "}
                <span className={`font-mono text-xs ml-1.5 ${mutedText}`}>
                  {studentSession.branch} &middot; {studentSession.usn}
                </span>
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-medium ${mutedText}`}>
                  Who&apos;s checking?{" "}
                  {onOpenAuth && (
                    <>
                      (or{" "}
                      <button
                        type="button"
                        onClick={onOpenAuth}
                        className="text-cyan-500 hover:underline font-semibold cursor-pointer"
                      >
                        sign in
                      </button>
                      )
                    </>
                  )}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-7">
                  <label
                    htmlFor="att-student-name"
                    className="block text-xs font-semibold mb-1.5"
                  >
                    Name
                  </label>
                  <input
                    id="att-student-name"
                    type="text"
                    maxLength={80}
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="e.g. Swayam"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                  />
                </div>
                <div className="sm:col-span-5">
                  <label
                    htmlFor="att-student-branch"
                    className="block text-xs font-semibold mb-1.5"
                  >
                    Branch
                  </label>
                  <select
                    id="att-student-branch"
                    value={guestBranch}
                    onChange={(e) => setGuestBranch(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 cursor-pointer ${inputClass}`}
                  >
                    {Array.from(new Set([...BRANCH_OPTIONS, guestBranch])).map((b) => (
                      <option
                        key={b}
                        value={b}
                        className={isObsidian ? "bg-[#0c0e12] text-white" : "bg-white text-slate-900"}
                      >
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* "Is this you?" DB Auto-Complete Prompt */}
              {showSuggestions && nameSuggestions.length > 0 && (
                <div
                  className={`rounded-xl border p-2.5 flex flex-wrap items-center gap-2 ${isObsidian
                    ? "bg-cyan-500/10 border-cyan-500/30"
                    : "bg-cyan-50/80 border-cyan-200"
                    }`}
                >
                  <span
                    className={`text-xs font-semibold ${isObsidian ? "text-cyan-300" : "text-cyan-900"
                      }`}
                  >
                    Is this you?
                  </span>
                  {nameSuggestions.map((s) => (
                    <button
                      key={`${s.name}-${s.branch}`}
                      type="button"
                      onClick={() => {
                        sfx.playMechanicalClick();
                        suppressSuggestRef.current = true;
                        setGuestName(s.name);
                        setGuestBranch(s.branch || "OTHER");
                        setShowSuggestions(false);
                        setNameSuggestions([]);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all active:scale-[0.97] cursor-pointer ${isObsidian
                        ? "bg-[#0c0e12] border-cyan-500/40 text-white hover:bg-cyan-500 hover:text-slate-950"
                        : "bg-white border-cyan-300 text-slate-900 hover:bg-slate-900 hover:text-white"
                        }`}
                    >
                      {s.name}{" "}
                      <span className="font-mono opacity-75">({s.branch})</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowSuggestions(false)}
                    className={`ml-auto text-[11px] px-1.5 py-0.5 rounded cursor-pointer ${mutedText} hover:underline`}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Numeric Controls with Sliders & Steppers */}
        {inputMode === "percentage" ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="att-current-pct" className="text-xs font-semibold">
                  Current Attendance (%)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => nudgeCurrentPct(-1)}
                    aria-label="Decrease current attendance by 1%"
                    className={`w-8 h-8 rounded-lg border font-mono font-bold text-sm flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                  >
                    -
                  </button>
                  <input
                    id="att-current-pct"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={currentPctInput}
                    onChange={(e) => {
                      resetReveal();
                      const raw = e.target.value;
                      if (raw === "") {
                        setCurrentPctInput("");
                      } else {
                        const n = Math.round(Number(raw));
                        if (!Number.isNaN(n)) setCurrentPctInput(String(Math.min(100, Math.max(0, n))));
                      }
                    }}
                    className={`w-20 px-2.5 py-1.5 rounded-lg border font-mono tabular-nums text-sm font-bold text-center outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                  />
                  <button
                    type="button"
                    onClick={() => nudgeCurrentPct(1)}
                    aria-label="Increase current attendance by 1%"
                    className={`w-8 h-8 rounded-lg border font-mono font-bold text-sm flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                  >
                    +
                  </button>
                </div>
              </div>
              <input
                aria-label="Current attendance slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.min(100, Math.max(0, Math.round(parseFloat(currentPctInput) || 0)))}
                onChange={(e) => {
                  resetReveal();
                  setCurrentPctInput(String(Math.round(Number(e.target.value) || 0)));
                }}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="att-assumed-total"
                  className="block text-xs font-semibold mb-1.5"
                >
                  Total Classes Held
                </label>
                <input
                  id="att-assumed-total"
                  type="number"
                  min={1}
                  max={2000}
                  step={1}
                  value={assumedTotalInput}
                  onChange={(e) => {
                    resetReveal();
                    setAssumedTotalInput(e.target.value);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl border font-mono tabular-nums text-base font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                />
              </div>

              <div>
                <label htmlFor="att-target-pct" className="block text-xs font-semibold mb-1.5">
                  Till Attendance (%)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => nudgeTargetPct(-1)}
                    aria-label="Decrease target attendance by 1%"
                    className={`w-10 h-11 rounded-xl border font-mono font-bold text-base flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                  >
                    -
                  </button>
                  <input
                    id="att-target-pct"
                    type="number"
                    min={1}
                    max={99}
                    step="0.5"
                    value={targetPctInput}
                    onChange={(e) => {
                      resetReveal();
                      setTargetPctInput(e.target.value);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-xl border font-mono tabular-nums text-base font-semibold text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                  />
                  <button
                    type="button"
                    onClick={() => nudgeTargetPct(1)}
                    aria-label="Increase target attendance by 1%"
                    className={`w-10 h-11 rounded-xl border font-mono font-bold text-base flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="att-classes-attended"
                  className="block text-xs font-semibold mb-1.5"
                >
                  Classes Attended
                </label>
                <input
                  id="att-classes-attended"
                  type="number"
                  min={0}
                  max={5000}
                  step={1}
                  value={attendedInput}
                  onChange={(e) => {
                    resetReveal();
                    setAttendedInput(e.target.value);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl border font-mono tabular-nums text-base font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                />
              </div>

              <div>
                <label
                  htmlFor="att-classes-total"
                  className="block text-xs font-semibold mb-1.5"
                >
                  Total Classes Held
                </label>
                <input
                  id="att-classes-total"
                  type="number"
                  min={1}
                  max={5000}
                  step={1}
                  value={totalClassesInput}
                  onChange={(e) => {
                    resetReveal();
                    setTotalClassesInput(e.target.value);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl border font-mono tabular-nums text-base font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                />
              </div>
            </div>

            <div className="max-w-xs">
              <label htmlFor="att-target-pct-classes" className="block text-xs font-semibold mb-1.5">
                Till Attendance (%)
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => nudgeTargetPct(-1)}
                  aria-label="Decrease target attendance by 1%"
                  className={`w-10 h-11 rounded-xl border font-mono font-bold text-base flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                >
                  -
                </button>
                <input
                  id="att-target-pct-classes"
                  type="number"
                  min={1}
                  max={99}
                  step="0.5"
                  value={targetPctInput}
                  onChange={(e) => {
                    resetReveal();
                    setTargetPctInput(e.target.value);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl border font-mono tabular-nums text-base font-semibold text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cyan-500 ${inputClass}`}
                />
                <button
                  type="button"
                  onClick={() => nudgeTargetPct(1)}
                  aria-label="Increase target attendance by 1%"
                  className={`w-10 h-11 rounded-xl border font-mono font-bold text-base flex items-center justify-center transition-all active:scale-95 cursor-pointer ${stepperBtnClass}`}
                >
                  +
                </button>
              </div>
            </div>
          </div>
        )}

        {(formError || (!baseCalc.valid && baseCalc.error)) && (
          <div
            role="alert"
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium ${isObsidian
              ? "bg-rose-950/40 border-rose-500/30 text-rose-300"
              : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
          >
            {formError || baseCalc.error}
          </div>
        )}

        {!studentSession && loginPromptMsg && (
          <div
            role="alert"
            className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isObsidian
              ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
              : "bg-amber-50 border-amber-200 text-amber-950"
              }`}
          >
            <div className="text-xs leading-relaxed">
              <span className="font-semibold">{loginPromptMsg}</span>
            </div>
            {onOpenAuth && (
              <button
                type="button"
                onClick={() => {
                  sfx.playMechanicalClick();
                  onOpenAuth();
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold shrink-0 transition-all active:scale-[0.97] cursor-pointer ${isObsidian
                  ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950"
                  : "bg-slate-900 hover:bg-slate-800 text-white"
                  }`}
              >
                Login with USN
              </button>
            )}
          </div>
        )}

        <button
          ref={calcBtnRef}
          type="submit"
          disabled={!baseCalc.valid || isVerifyingName || revealPhase === "loading"}
          className={`w-full sm:w-auto px-6 py-3 rounded-xl text-sm font-bold transition-all cursor-pointer active:scale-[0.97] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 ${isObsidian
            ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950"
            : "bg-slate-900 hover:bg-slate-800 text-white"
            }`}
        >
          {isVerifyingName
            ? "Checking name..."
            : revealPhase === "loading"
              ? activeMemeText
              : "Calculate"}
        </button>
      </form>

      {/* Staged Meme Loading / Revealed Answer Section */}
      <div ref={resultSectionRef} className="scroll-mt-20">
        <AnimatePresence mode="wait">
          {revealPhase === "loading" && (
            <motion.div
              key="loading-meme"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className={`rounded-2xl border p-6 sm:p-8 space-y-4 ${surfaceClass}`}
            >
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full border-2 border-cyan-500 border-t-transparent animate-spin shrink-0" />
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeMemeText}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2 }}
                    className="text-base font-bold font-mono tracking-tight"
                  >
                    {activeMemeText}
                  </motion.div>
                </AnimatePresence>
              </div>

              <div
                className={`h-2 w-full rounded-full overflow-hidden ${isObsidian ? "bg-white/10" : "bg-slate-200"
                  }`}
              >
                <motion.div
                  className="h-full rounded-full bg-cyan-500"
                  initial={{ width: "10%" }}
                  animate={{
                    width: `${Math.round(((memeStepIdx + 1) / Math.max(1, activeMemes.length)) * 100)}%`,
                  }}
                  transition={{ duration: 0.45, ease: "easeOut" }}
                />
              </div>
            </motion.div>
          )}

          {revealPhase === "revealed" && liveCalc && liveCalc.valid && (
            <motion.div
              key="revealed-answer"
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 24 }}
              className={`rounded-2xl border p-6 sm:p-7 space-y-5 ${surfaceClass}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-semibold ${mutedText}`}>
                    {liveCalc.action === "attend"
                      ? "Classes Needed to Attend"
                      : "Classes You Can Skip"}
                  </span>
                  {mood && (
                    <span
                      className={`px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${moodBadgeClass}`}
                    >
                      {mood.label}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <CountUp
                    to={liveCalc.classesCount}
                    mode="roll"
                    easing="spring"
                    duration={0.65}
                    trigger="load"
                    className="text-5xl font-extrabold font-mono tracking-tight"
                  />
                  <span className={`text-base font-semibold ${mutedText}`}>
                    {liveCalc.classesCount === 1 ? "class" : "classes"}
                  </span>
                  {approxDays && (
                    <span className={`text-xs font-mono ${mutedText}`}>
                      (~{approxDays})
                    </span>
                  )}
                </div>

                <p className={`text-xs sm:text-sm mt-2.5 leading-relaxed ${mutedText}`}>
                  {liveCalc.action === "skip" ? (
                    <>
                      You can skip{" "}
                      <span className="font-semibold text-current">
                        {liveCalc.classesCount} {liveCalc.classesCount === 1 ? "class" : "classes"}
                      </span>{" "}
                      till you hit{" "}
                      <span className="font-mono tabular-nums font-semibold text-current">
                        {liveCalc.targetPct.toFixed(0)}%
                      </span>{" "}
                      ({liveCalc.attended}/{liveCalc.total + liveCalc.classesCount} ={" "}
                      <span className="font-mono tabular-nums">{liveCalc.projectedPct.toFixed(1)}%</span>
                      ).
                    </>
                  ) : liveCalc.action === "attend" ? (
                    <>
                      Attend{" "}
                      <span className="font-semibold text-current">
                        {liveCalc.classesCount} consecutive{" "}
                        {liveCalc.classesCount === 1 ? "class" : "classes"}
                      </span>{" "}
                      to climb to{" "}
                      <span className="font-mono tabular-nums font-semibold text-current">
                        {liveCalc.targetPct.toFixed(0)}%
                      </span>{" "}
                      ({liveCalc.attended + liveCalc.classesCount}/
                      {liveCalc.total + liveCalc.classesCount} ={" "}
                      <span className="font-mono tabular-nums">{liveCalc.projectedPct.toFixed(1)}%</span>
                      ).
                    </>
                  ) : (
                    <>
                      Right on the{" "}
                      <span className="font-mono tabular-nums font-semibold text-current">
                        {liveCalc.targetPct.toFixed(0)}%
                      </span>{" "}
                      line ({liveCalc.attended}/{liveCalc.total}).
                    </>
                  )}
                </p>

                {mood && <p className={`text-xs mt-1.5 italic ${mutedText}`}>{mood.quip}</p>}
              </div>

              {/* Animated Attendance Gauge */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span>Now: {liveCalc.currentPct.toFixed(1)}%</span>
                  <span className={mutedText}>Target: {liveCalc.targetPct.toFixed(0)}%</span>
                </div>
                <div
                  className={`relative h-3 w-full rounded-full overflow-hidden ${isObsidian ? "bg-white/10" : "bg-slate-200"
                    }`}
                >
                  <motion.div
                    className={`h-full rounded-full ${barColor}`}
                    initial={false}
                    animate={{ width: `${Math.min(100, Math.max(0, liveCalc.currentPct))}%` }}
                    transition={{ type: "spring", stiffness: 260, damping: 24 }}
                  />
                  <div
                    aria-hidden="true"
                    style={{ left: `${Math.min(99, Math.max(1, liveCalc.targetPct))}%` }}
                    className={`absolute top-0 bottom-0 w-0.5 ${isObsidian ? "bg-white" : "bg-slate-900"
                      }`}
                  />
                </div>
              </div>

              {/* Interactive "Test Your Luck" Day Simulator */}
              <div
                className={`pt-4 border-t space-y-2.5 ${isObsidian ? "border-white/10" : "border-slate-200/80"
                  }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Try simulating upcoming classes</span>
                  {(simSkips > 0 || simAttends > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setSimSkips(0);
                        setSimAttends(0);
                      }}
                      className="text-cyan-500 hover:underline font-medium cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setSimSkips((s) => s + 1);
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer ${stepperBtnClass}`}
                  >
                    +1 Skip class{simSkips > 0 ? ` (${simSkips})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setSimAttends((a) => a + 1);
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer ${stepperBtnClass}`}
                  >
                    +1 Attend class{simAttends > 0 ? ` (${simAttends})` : ""}
                  </button>
                </div>
              </div>

              {/* Share with a Friend */}
              <div
                className={`pt-4 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isObsidian ? "border-white/10" : "border-slate-200/80"
                  }`}
              >
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold">Want to bunk together?</div>
                  <div className={`text-[11px] ${mutedText}`}>
                    {shareStatusMsg || "Send your link to see how many classes your friend can skip."}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleShareWithFriend}
                  disabled={isSharing}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-[0.97] cursor-pointer shrink-0 disabled:opacity-50 ${isObsidian
                    ? "bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35"
                    : "bg-slate-900 hover:bg-slate-800 text-white"
                    }`}
                >
                  {isSharing ? "Creating link..." : "Share to Friend"}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Private Friend Bunk Inbox (visible only to the user who created share links) */}
      {(myShares.length > 0 || friendResults.length > 0) && (
        <div className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${surfaceClass}`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-bold tracking-tight">
                Friends Who Checked via Your Link
              </h2>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                Only you can see these results when friends check using your invite.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                refreshFriendInbox();
              }}
              disabled={loadingFriends}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0 ${stepperBtnClass}`}
            >
              {loadingFriends ? "Checking..." : "Refresh"}
            </button>
          </div>

          {friendResults.length === 0 ? (
            <div
              className={`rounded-xl border border-dashed p-4 text-center text-xs ${isObsidian ? "border-white/10 text-slate-400" : "border-slate-200 text-slate-500"
                }`}
            >
              No friends have checked on your link yet. Tap Refresh after they try it.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200/80 dark:border-white/10 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.03] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3">Friend</th>
                    <th className="py-2.5 px-3">Branch</th>
                    <th className="py-2.5 px-3 text-right">Current</th>
                    <th className="py-2.5 px-3 text-right">Till</th>
                    <th className="py-2.5 px-3 text-right">Bunk Budget</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                  {friendResults.map((fr) => (
                    <tr
                      key={fr.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors"
                    >
                      <td className="py-2.5 px-3 font-semibold">{fr.friend_name}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] opacity-80">{fr.branch}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {fr.current_attendance.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums opacity-80">
                        {fr.target_attendance.toFixed(0)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] border ${fr.action === "skip"
                            ? isObsidian
                              ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                              : "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : fr.action === "attend"
                              ? isObsidian
                                ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                              : isObsidian
                                ? "bg-white/5 text-slate-300 border-white/10"
                                : "bg-slate-100 text-slate-700 border-slate-200"
                            }`}
                        >
                          {fr.action === "skip"
                            ? `Can skip ${fr.classes_count}`
                            : fr.action === "attend"
                              ? `Needs ${fr.classes_count}`
                              : "0 (Exact)"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
