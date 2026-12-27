"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { sfx } from "../lib/sfx";
import {
  fetchAuthStatus,
  loginOrRegisterStudent,
  submitUsnDispute,
  setStoredStudentSession,
  refreshOnDemandCaptcha,
  cancelOnDemandCaptcha,
  submitLoginGateCaptcha,
  loginFaculty,
  setStoredFacultySession,
  AuthStatus,
  AuthSession,
} from "../lib/api";
import { solveCaptcha, warmCaptchaSolver } from "../lib/captchaSolver";
import {
  BatchId,
  detectBatchFromUsn,
  getActiveBatchOrDefault,
  setActiveBatch,
} from "../lib/batches";
import { BatchSwitcher } from "./BatchSelector";
import { IconClose, IconEye, IconEyeOff } from "./Icons";

interface StudentAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (session: AuthSession) => void;
  isObsidian?: boolean;
  initialUsn?: string;
}

type OnDemandState = "idle" | "connecting" | "captcha_ready" | "extracting" | "success";

interface CharScramble {
  char: string;
  isLocked: boolean;
}

function cleanErrorMessage(rawMsg: string): string {
  if (!rawMsg) return "Please try again.";
  const lower = rawMsg.toLowerCase();
  if (
    lower.includes("under load") ||
    lower.includes("serving 5") ||
    lower.includes("wait 1 minute")
  ) {
    return "Service is under load. Server is currently serving 5 users. Please wait 1 minute.";
  }
  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed") ||
    lower.includes("err_failed") ||
    lower.includes("bad gateway") ||
    lower.includes("service unavailable")
  ) {
    return "Backend server is waking up. Please wait 10-15 seconds and try again.";
  }
  if (
    lower.includes("browser logs") ||
    lower.includes("playwright") ||
    lower.includes("target page") ||
    lower.includes("dbus") ||
    lower.includes("chrome-headless") ||
    lower.includes("traceback") ||
    lower.includes("exception in asgi") ||
    lower.includes("timed out") ||
    lower.includes("unresponsive") ||
    lower.includes("internal server error")
  ) {
    return "VTU examination servers are currently busy. Please try again.";
  }
  return rawMsg;
}

/**
 * Sequential character-by-character scramble animation (same high-tech decrypting as StudentDetailModal):
 * Staggers locks smoothly with natural character sequence progression.
 */
function useSequentialUSNScramble(targetUsn: string | null, isActive: boolean) {
  const [displayChars, setDisplayChars] = useState<CharScramble[]>([]);
  const [isScrambleComplete, setIsScrambleComplete] = useState(false);

  useEffect(() => {
    if (!isActive || !targetUsn) {
      setDisplayChars([]);
      setIsScrambleComplete(false);
      return;
    }

    const cleanUsn = targetUsn.trim().toUpperCase() || "VTU ACCESS";
    const len = cleanUsn.length;
    const TOTAL_MS = 1400;

    const charSequences: string[][] = [];
    const lockTimes: number[] = [];

    for (let i = 0; i < len; i++) {
      const ch = cleanUsn[i];
      let seq: string[] = [];

      if (ch >= "0" && ch <= "9") {
        const targetDigit = parseInt(ch, 10);
        if (targetDigit === 0) {
          seq = ["7", "8", "9", "0"];
        } else {
          for (let d = 0; d <= targetDigit; d++) {
            seq.push(String(d));
          }
        }
      } else if (ch >= "A" && ch <= "Z") {
        const targetCode = ch.charCodeAt(0);
        if (ch === "A") {
          seq = ["Y", "Z", "A"];
        } else {
          for (let code = 65; code <= targetCode; code++) {
            seq.push(String.fromCharCode(code));
          }
        }
      } else {
        seq = [ch];
      }

      charSequences.push(seq);

      const minLock = 250;
      const maxLock = 1300;
      const lockT = len <= 1 ? TOTAL_MS : minLock + (i / (len - 1)) * (maxLock - minLock);
      lockTimes.push(lockT);
    }

    setDisplayChars(charSequences.map((seq) => ({ char: seq[0], isLocked: false })));
    setIsScrambleComplete(false);

    const startTime = performance.now();
    let animId: number;
    let lastTick = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;

      if (now - lastTick >= 28 || elapsed >= TOTAL_MS) {
        lastTick = now;

        const nextChars: CharScramble[] = [];
        let allLocked = true;

        for (let i = 0; i < len; i++) {
          const isLocked = elapsed >= lockTimes[i];
          if (isLocked) {
            nextChars.push({ char: cleanUsn[i], isLocked: true });
          } else {
            allLocked = false;
            const seq = charSequences[i];
            const progress = Math.max(0, Math.min(1, elapsed / lockTimes[i]));
            const seqIdx = Math.min(seq.length - 1, Math.floor(progress * seq.length));
            nextChars.push({ char: seq[seqIdx], isLocked: false });
          }
        }

        setDisplayChars(nextChars);

        if (elapsed >= TOTAL_MS || allLocked) {
          setIsScrambleComplete(true);
          sfx.playSonarChime();
          return;
        }
      }

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animId);
    };
  }, [targetUsn, isActive]);

  return { displayChars, isScrambleComplete };
}

export default function StudentAuthModal({
  isOpen,
  onClose,
  onSuccess,
  isObsidian = true,
  initialUsn = "",
}: StudentAuthModalProps) {
  // Smart USN Pre-filling:
  // On first visit: active batch prefix ('1RM25' or '1RM26')
  // On returning visit: saved 'last_usn_<batch>' from localStorage
  const getInitialUsn = () => {
    const active = getActiveBatchOrDefault();
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(`last_usn_${active}`);
      if (saved && saved.trim()) return saved.trim().toUpperCase();
    }
    return initialUsn && initialUsn.trim() ? initialUsn.trim().toUpperCase() : active;
  };

  const [modalBatch, setModalBatch] = useState<BatchId>(getActiveBatchOrDefault);
  const [mode, setMode] = useState<"auth" | "dispute">("auth");
  const [portalTab, setPortalTab] = useState<"student" | "faculty">("student");
  const [facultyUsername, setFacultyUsername] = useState("faculty");
  const [facultyPassword, setFacultyPassword] = useState("");
  const [showFacultyPassword, setShowFacultyPassword] = useState(false);
  const [usn, setUsn] = useState(getInitialUsn);
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [checkingUsn, setCheckingUsn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disputeSuccess, setDisputeSuccess] = useState<string | null>(null);
  const [agreedToPrivacy, setAgreedToPrivacy] = useState(false);
  const usnInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);


  // Pre-fill USN and place cursor at end on open
  useEffect(() => {
    if (isOpen) {
      setModalBatch(getActiveBatchOrDefault());
      const candidateUsn = getInitialUsn();
      setUsn(candidateUsn);
      setPassword("");
      setError(null);
      setAgreedToPrivacy(false);
      if (candidateUsn.length >= 7) {
        handleCheckUsn(candidateUsn);
      } else {
        setAuthStatus(null);
      }
      setTimeout(() => {
        if (usnInputRef.current) {
          usnInputRef.current.focus();
          const len = candidateUsn.length;
          usnInputRef.current.setSelectionRange(len, len);
        }
      }, 60);
    }
  }, [isOpen, initialUsn]);

  // On-demand live VTU extraction & distributed login gate state
  const [onDemandState, setOnDemandState] = useState<OnDemandState>("idle");
  const [onDemandSessionId, setOnDemandSessionId] = useState<string | null>(null);
  const [captchaBase64, setCaptchaBase64] = useState<string | null>(null);
  const [captchaInput, setCaptchaInput] = useState("");
  const [refreshingCaptcha, setRefreshingCaptcha] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [captchaTimeLeft, setCaptchaTimeLeft] = useState(60);
  const [gateMessage, setGateMessage] = useState("Please solve this captcha to verify your session and update campus records.");
  const [failCount, setFailCount] = useState(0);
  const [bypassedToast] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  // 1-minute server underload queue timer
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);
  const [extractedStudent, setExtractedStudent] = useState<{
    name: string;
    branch: string;
    totalMarks: number;
    maxMarks: number;
    percentage: number;
  } | null>(null);

  // Sequential character-by-character decryption scramble animation
  const isDecryptingActive = onDemandState === "connecting" || onDemandState === "extracting";
  const { displayChars } = useSequentialUSNScramble(
    usn.trim().toUpperCase() || "VTU ACCESS",
    isDecryptingActive
  );

  // Photo verification state for disputes & password reset
  const [selfieBase64, setSelfieBase64] = useState<string | null>(null);
  const [selfiePreview, setSelfiePreview] = useState<string | null>(null);
  const [photoFileName, setPhotoFileName] = useState<string | null>(null);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const captchaInputRef = useRef<HTMLInputElement | null>(null);
  // Auto-solver
  const [autoSolveState, setAutoSolveState] = useState<"idle" | "solving" | "solved" | "failed">("idle");
  const [autoSolveConfidence, setAutoSolveConfidence] = useState<number | null>(null);
  const solvingRef = useRef(false);

  const runAutoSolve = useCallback(async () => {
    if (!captchaBase64 || solvingRef.current) return;
    solvingRef.current = true;
    setAutoSolveState("solving");
    setAutoSolveConfidence(null);
    try {
      const r = await solveCaptcha(captchaBase64);
      if (r.text) {
        setCaptchaInput(r.text);
        setAutoSolveConfidence(r.confidence);
        setAutoSolveState("solved");
      } else {
        setAutoSolveState("failed");
      }
    } catch (err) {
      console.error('[auto-solve]', err);
      setAutoSolveState('failed');
    } finally {
      solvingRef.current = false;
    }
  }, [captchaBase64]);

  // Wake the solver as soon as the modal opens, before any image exists.
  useEffect(() => {
    if (isOpen) warmCaptchaSolver();
  }, [isOpen]);

  // Every path that sets a new captcha (initial, refresh, wrong-attempt reload)
  // lands here, so one effect covers all of them.
  useEffect(() => {
    if (onDemandState === "captcha_ready" && captchaBase64) runAutoSolve();
  }, [onDemandState, captchaBase64, runAutoSolve]);
  const retryTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Clear pending retry timeout on unmount
  useEffect(() => {
    return () => {
      if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
    };
  }, []);

  // Ticker timer for slow VTU connection wait
  useEffect(() => {
    let timer: NodeJS.Timeout | null = null;
    if (onDemandState === "connecting" || onDemandState === "extracting") {
      timer = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [onDemandState]);

  // Autofocus captcha input when ready
  useEffect(() => {
    if (onDemandState === "captcha_ready" && captchaInputRef.current) {
      setTimeout(() => {
        captchaInputRef.current?.focus();
      }, 100);
    }
  }, [onDemandState]);

  // 60s captcha session expiry countdown (matches backend OnDemandScraperManager._cleanup_expired)
  useEffect(() => {
    if (onDemandState !== "captcha_ready") return;
    const timer = setInterval(() => {
      setCaptchaTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [onDemandState, captchaBase64]);

  // Immediately release the Playwright slot if the user closes or refreshes the tab
  useEffect(() => {
    if (!onDemandSessionId) return;
    const handleUnload = () => {
      cancelOnDemandCaptcha(onDemandSessionId);
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [onDemandSessionId]);

  useEffect(() => {
    if (onDemandState !== "captcha_ready" || captchaTimeLeft > 0) return;
    if (onDemandSessionId) {
      cancelOnDemandCaptcha(onDemandSessionId);
    }
    setOnDemandSessionId(null);
    setCaptchaBase64(null);
    setCaptchaInput("");
    setOnDemandState("idle");
    setError("Captcha session expired. Please request a new captcha to continue.");
  }, [onDemandState, captchaTimeLeft, onDemandSessionId]);

  const resetForm = () => {
    setError(null);
    setDisputeSuccess(null);
    setPassword("");
    setNewPassword("");
    setShowPassword(false);
    setShowNewPassword(false);
    setSelfieBase64(null);
    setSelfiePreview(null);
    setPhotoFileName(null);
    setProcessingPhoto(false);
    setAgreedToPrivacy(false);
    setOnDemandState("idle");
    setOnDemandSessionId(null);
    setCaptchaBase64(null);
    setCaptchaInput("");
    setElapsedSeconds(0);
    setCaptchaTimeLeft(60);
    setExtractedStudent(null);
    setMode("auth");
  };

  const handleClose = () => {
    sfx.playMechanicalClick();
    if (onDemandSessionId) {
      cancelOnDemandCaptcha(onDemandSessionId);
    }
    resetForm();
    onClose();
  };

  // Check USN status on blur or when user finishes typing 7+ chars
  const handleCheckUsn = async (candidateUsn: string, isRetry = false) => {
    const clean = candidateUsn.trim().toUpperCase();
    if (clean.length < 5) return;
    setCheckingUsn(true);
    setError(null);
    try {
      const status = await fetchAuthStatus(clean);
      setAuthStatus(status);
      if (!status.exists) {
        setError(null);
      }
    } catch {
      // Network or backend unavailable (e.g. Render spinning up)
      // Auto-retry once after 2.5 seconds if modal is still open and still on this USN
      if (!isRetry) {
        if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = setTimeout(() => {
          if (clean.length >= 7) {
            handleCheckUsn(clean, true);
          }
        }, 2500);
      }
    } finally {
      setCheckingUsn(false);
    }
  };

  // -------------------------------------------------------------
  // Live On-Demand Captcha Flow
  // -------------------------------------------------------------

  const handleRefreshCaptcha = async () => {
    if (!onDemandSessionId || refreshingCaptcha) return;
    setRefreshingCaptcha(true);
    sfx.playMechanicalClick();
    try {
      if (portalTab === "faculty") {
        const res = await loginFaculty(facultyUsername, facultyPassword);
        if (res.require_captcha && res.session_id) {
          setOnDemandSessionId(res.session_id);
          if (res.captcha_base64) setCaptchaBase64(res.captcha_base64);
          setCaptchaInput("");
          setCaptchaTimeLeft(60);
          setError(null);
        }
      } else {
        const res = await refreshOnDemandCaptcha(onDemandSessionId);
        if (res.ok && res.captcha_base64) {
          setCaptchaBase64(res.captcha_base64);
          setCaptchaInput("");
        } else {
          setError(cleanErrorMessage(res.message || "Could not reload captcha. Please try again."));
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reload captcha";
      setError(cleanErrorMessage(msg));
    } finally {
      setRefreshingCaptcha(false);
    }
  };

  const handleSubmitCaptcha = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onDemandSessionId) {
      setError("Session expired. Please request a new captcha.");
      setOnDemandState("idle");
      return;
    }
    if (!captchaInput.trim()) {
      setError("Please enter the captcha characters.");
      return;
    }

    setError(null);
    setOnDemandState("extracting");
    setElapsedSeconds(0);
    sfx.playMechanicalClick();

    if (portalTab === "faculty") {
      try {
        const res = await loginFaculty(
          facultyUsername,
          facultyPassword,
          onDemandSessionId,
          captchaInput.trim()
        );
        if (res.ok && res.token) {
          setStoredFacultySession({
            token: res.token,
            username: res.faculty?.username || facultyUsername,
            name: res.faculty?.name || "Faculty Member",
            department: res.faculty?.department || "CSE",
          });
          sfx.playMechanicalClick();
          handleClose();
          window.location.href = "/faculty";
          return;
        } else {
          if (res.session_id) {
            setOnDemandSessionId(res.session_id);
          }
          if (res.captcha_base64) {
            setCaptchaBase64(res.captcha_base64);
          }
          if (res.message) {
            setGateMessage(res.message);
          }
          setCaptchaInput("");
          setError(cleanErrorMessage(res.message || "Incorrect captcha code. Please try again."));
          setOnDemandState("captcha_ready");
          return;
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Faculty verification failed";
        setError(cleanErrorMessage(msg));
        setOnDemandState("captcha_ready");
        return;
      }
    }

    try {
      const res = await submitLoginGateCaptcha(
        onDemandSessionId,
        captchaInput.trim(),
        usn.trim().toUpperCase(),
        password.trim()
      );

      if (res.ok && res.auth_response) {
        // Marksheet parsed and student authenticated
        const session = res.auth_response;
        setStoredStudentSession(session);
        if (typeof window !== "undefined") {
          localStorage.setItem("last_usn", session.usn);
        }
        sfx.playMechanicalClick();
        onSuccess(session);

        // Directly close modal and enter portal without flashing the login form!
        handleClose();
      } else {
        // Failed attempt
        const newFailCount = res.fail_count !== undefined ? res.fail_count : failCount + 1;
        setFailCount(newFailCount);

        if (newFailCount >= 3 || res.reason === "max_attempts_exceeded") {
          // 3 wrong attempts finished: prompt user to refresh and login again
          setError("⚠️ You have completed 3 wrong attempts. Please refresh the captcha or return to login and try again.");
          setOnDemandState("captcha_ready");
          setCaptchaInput("");
          return;
        }

        if (res.session_id) {
          setOnDemandSessionId(res.session_id);
        }
        if (res.new_captcha_base64) {
          setCaptchaBase64(res.new_captcha_base64);
        }
        if (res.message) {
          setGateMessage(res.message);
        }
        setCaptchaInput("");
        setError(cleanErrorMessage(res.message || `Captcha code was incorrect. (${newFailCount}/3 attempts)`));
        setOnDemandState("captcha_ready");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Verification request failed";
      setError(cleanErrorMessage(msg));
      setOnDemandState("idle");
    }
  };

  const handleFacultyLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!facultyUsername.trim() || !facultyPassword.trim()) {
      setError("Faculty username and password are required.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await loginFaculty(facultyUsername, facultyPassword);
      if (res.require_captcha && res.session_id) {
        setOnDemandSessionId(res.session_id);
        if (res.captcha_base64) setCaptchaBase64(res.captcha_base64);
        setGateMessage(res.message || "Faculty verification: please solve this VTU captcha to continue.");
        setFailCount(0);
        setCaptchaInput("");
        setOnDemandState("captcha_ready");
        sfx.playSonar();
        setLoading(false);
        return;
      }
      if (res.ok && res.token) {
        setStoredFacultySession({
          token: res.token,
          username: res.faculty?.username || facultyUsername,
          name: res.faculty?.name || "Faculty Member",
          department: res.faculty?.department || "CSE",
        });
        sfx.playMechanicalClick();
        handleClose();
        window.location.href = "/faculty";
        return;
      }
      setError(res.message || "Faculty login failed.");
      setLoading(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Faculty authentication failed.";
      setError(cleanErrorMessage(msg));
      setLoading(false);
    }
  };


  // -------------------------------------------------------------
  // Standard Auth & Dispute Handlers
  // -------------------------------------------------------------

  const handleStandardAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usn.trim()) {
      setError("Please enter your USN.");
      return;
    }
    if (!password.trim() || password.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }
    if (!agreedToPrivacy) {
      setError("Please check and agree to the Privacy Policy to sign in.");
      return;
    }

    setLoading(true);
    setError(null);
    // Instantly transition to decrypting scramble animation so the user is never left waiting on the form
    setOnDemandState("connecting");
    setElapsedSeconds(0);
    sfx.playMechanicalClick();

    const cleanUsn = usn.trim().toUpperCase();
    const cleanPassword = password.trim();

    let challenge: {
      ok?: boolean;
      status?: string;
      token?: string;
      usn?: string;
      name?: string;
      branch?: string;
      login_count?: number;
      require_captcha?: boolean;
      session_id?: string;
      captcha_base64?: string;
      message?: string;
      server_busy?: boolean;
      retry_after?: number;
    } | null = null;

    try {
      challenge = await loginOrRegisterStudent(cleanUsn, cleanPassword);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Establishing session with VTU servers...";
      if (
        msg.toLowerCase().includes("under load") ||
        msg.toLowerCase().includes("serving 5") ||
        msg.toLowerCase().includes("wait 1 minute")
      ) {
        setCooldownSeconds(60);
        setError("Service is under load. Server is currently serving 5 users. Please wait 1 minute.");
      } else {
        setError(cleanErrorMessage(msg));
      }
      setOnDemandState("idle");
      setLoading(false);
      sfx.playMechanicalClick();
      return;
    }

    if (challenge && challenge.server_busy) {
      setCooldownSeconds(challenge.retry_after || 60);
      setError(challenge.message || "Service is under load. Server is currently serving 5 users. Please wait 1 minute.");
      setOnDemandState("idle");
      setLoading(false);
      sfx.playMechanicalClick();
      return;
    }

    // Case 1: Direct Authentication (no captcha needed when no crowdsource target active or No-Captcha Mode is ON)
    if (challenge && challenge.ok && (challenge.status || challenge.token)) {
      const session: AuthSession = {
        ok: true,
        status: (challenge.status as "registered" | "authenticated") || "authenticated",
        token: challenge.token || "",
        usn: challenge.usn || cleanUsn,
        name: challenge.name || cleanUsn,
        branch: challenge.branch || "ENG",
        login_count: challenge.login_count || 1,
      };
      setStoredStudentSession(session);
      if (typeof window !== "undefined") {
        localStorage.setItem("last_usn", session.usn);
      }
      sfx.playMechanicalClick();
      onSuccess(session);
      handleClose();
      return;
    }

    // Case 2: Live Captcha Challenge arrived
    if (challenge && challenge.require_captcha && challenge.session_id) {
      setOnDemandSessionId(challenge.session_id);
      if (challenge.captcha_base64) {
        setCaptchaBase64(challenge.captcha_base64);
      }
      setGateMessage(challenge.message || "Please solve this captcha to verify your session and update campus records.");
      setFailCount(0);
      setCaptchaInput("");
      setOnDemandState("captcha_ready");
      sfx.playSonar();
      setLoading(false);
      return;
    }

    // Fallback if challenge was inconclusive
    setError(
      cleanErrorMessage(challenge?.message || "Authentication attempt could not be completed. Please try again.")
    );
    setOnDemandState("idle");
    setLoading(false);
  };

  // Resilient multi-tier client-side photo compression for ID Card / Selfie verification
  // Supports Android, iOS Safari (HEIC auto-transcode via JPEG accept), Canvas & FileReader fallbacks
  const processImageFile = async (file: File): Promise<string> => {
    const MAX_DIM = 1200; // 1200px keeps College ID text/hall-ticket legible while base64 payload is <200KB
    const JPEG_QUALITY = 0.78;

    // Method 1: Modern createImageBitmap (hardware accelerated, orientation-aware, low memory)
    if (typeof window !== "undefined" && "createImageBitmap" in window) {
      try {
        const bitmap = await createImageBitmap(file);
        let { width, height } = bitmap;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(width, 1);
        canvas.height = Math.max(height, 1);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          bitmap.close();
          const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
          if (dataUrl && dataUrl.startsWith("data:image/jpeg")) {
            return dataUrl;
          }
        }
      } catch (bitmapErr) {
        console.warn("createImageBitmap failed, falling back to Image element:", bitmapErr);
      }
    }

    // Method 2: HTMLImageElement with URL.createObjectURL (broad cross-browser support)
    try {
      const result = await new Promise<string>((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          try {
            let { width, height } = img;
            if (width > MAX_DIM || height > MAX_DIM) {
              if (width > height) {
                height = Math.round((height * MAX_DIM) / width);
                width = MAX_DIM;
              } else {
                width = Math.round((width * MAX_DIM) / height);
                height = MAX_DIM;
              }
            }
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(width, 1);
            canvas.height = Math.max(height, 1);
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("Unable to create canvas context"));
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
            resolve(dataUrl);
          } catch (canvasErr) {
            reject(canvasErr);
          }
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("Image element could not decode this photo format"));
        };
        img.src = url;
      });
      return result;
    } catch (objUrlErr) {
      console.warn("createObjectURL failed, falling back to FileReader:", objUrlErr);
    }

    // Method 3: FileReader base64 fallback (handles legacy environments & direct string payloads)
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const rawDataUrl = e.target?.result as string;
        if (!rawDataUrl) {
          reject(new Error("Empty file content"));
          return;
        }

        const img = new Image();
        img.onload = () => {
          try {
            let { width, height } = img;
            if (width > MAX_DIM || height > MAX_DIM) {
              if (width > height) {
                height = Math.round((height * MAX_DIM) / width);
                width = MAX_DIM;
              } else {
                width = Math.round((width * MAX_DIM) / height);
                height = MAX_DIM;
              }
            }
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(width, 1);
            canvas.height = Math.max(height, 1);
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(img, 0, 0, width, height);
              resolve(canvas.toDataURL("image/jpeg", JPEG_QUALITY));
              return;
            }
          } catch {
            // fall through
          }
          if (rawDataUrl.length < 5_000_000) {
            resolve(rawDataUrl);
          } else {
            reject(new Error("Photo exceeds size limit. Please choose a smaller image."));
          }
        };
        img.onerror = () => {
          // If browser cannot render, but raw payload is within backend limit (<5MB), send raw
          if (rawDataUrl.length < 5_000_000) {
            resolve(rawDataUrl);
          } else {
            reject(new Error("Image format not supported. Please select a JPG or PNG file."));
          }
        };
        img.src = rawDataUrl;
      };
      reader.onerror = () => reject(new Error("Could not read file from device storage."));
      reader.readAsDataURL(file);
    });
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessingPhoto(true);
    setError(null);
    setPhotoFileName(file.name || "verification_photo.jpg");

    try {
      const compressedDataUrl = await processImageFile(file);
      setSelfieBase64(compressedDataUrl);
      setSelfiePreview(compressedDataUrl);
      sfx.playMechanicalClick();
    } catch (err: unknown) {
      console.error("Photo processing error:", err);
      setError("Unable to process photo. Please take a photo directly or select a standard JPG or PNG.");
    } finally {
      setProcessingPhoto(false);
    }
  };

  const onFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Clear input value so selecting the same photo triggers onChange again
    e.target.value = "";
    if (file) {
      handlePhotoFile(file);
    }
  };

  const handleDisputeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usn.trim()) {
      setError("Please enter your USN.");
      return;
    }
    if (!newPassword.trim() || newPassword.length < 4) {
      setError("New password must be at least 4 characters.");
      return;
    }
    if (!selfieBase64) {
      setError("Please take a photo or upload an image (ID card or selfie) to verify ownership.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await submitUsnDispute(usn.trim(), newPassword.trim(), selfieBase64);
      setDisputeSuccess(res.message);
      sfx.playMechanicalClick();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to submit dispute";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && onDemandState !== "connecting" && onDemandState !== "extracting") {
          handleClose();
        }
      }}
    >
      <div
        className={`w-full max-w-[440px] rounded-2xl border shadow-2xl overflow-hidden transition-colors duration-200 ${
          isObsidian
            ? "bg-[#0b0d11] border-white/10 text-white"
            : "bg-white border-slate-200 text-slate-900"
        }`}
      >
        {/* Modal Header */}
        <div
          className={`flex items-start justify-between gap-3 px-5 pt-5 pb-4 sm:px-6 sm:pt-6 ${
            isObsidian ? "border-b border-white/[0.06]" : ""
          }`}
        >
          <div className="flex items-start gap-3.5 min-w-0">
            {!isObsidian && (
              <span
                className="w-10 h-10 rounded-xl shrink-0 border border-amber-200/70 bg-amber-50 text-amber-600 flex items-center justify-center mt-0.5"
                aria-hidden="true"
              >
                <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </span>
            )}
            <div className="min-w-0">
              {isObsidian && mode === "auth" && portalTab === "student" && onDemandState === "idle" && (
                <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-cyan-400 font-semibold mb-1.5">
                  Student Access
                </p>
              )}
              <h2 className="font-bold text-lg sm:text-[20px] tracking-tight leading-snug">
                {onDemandState === "captcha_ready"
                  ? portalTab === "faculty"
                    ? "Faculty Captcha Verification"
                    : "Solve VTU Security Captcha"
                  : onDemandState === "connecting"
                    ? "Connecting to VTU"
                    : onDemandState === "extracting"
                      ? "Extracting Marksheet"
                      : onDemandState === "success"
                        ? "Registration Complete"
                        : portalTab === "faculty"
                          ? "Faculty Portal Access"
                          : mode === "auth"
                            ? "Student Access Portal"
                            : "Claim USN / Reset Password"}
              </h2>
              <p className={`text-xs mt-1 leading-relaxed ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                {onDemandState === "captcha_ready"
                  ? "Type the characters from the official VTU image"
                  : onDemandState === "connecting"
                    ? "Connecting directly to VTU examination servers"
                    : onDemandState === "extracting"
                      ? "Parsing subjects, grades, and computing rankings"
                      : onDemandState === "success"
                        ? "Your marksheet has been saved and secured"
                        : portalTab === "faculty"
                          ? "Elevated access for university faculty & academic audits"
                          : mode === "auth"
                            ? "Enter your USN and password to view your full rank and marksheet."
                            : "Submit photo proof (ID Card / Admit Card / Selfie) for verification"}
              </p>
            </div>
          </div>
          {onDemandState !== "connecting" && onDemandState !== "extracting" && (
            <button
              onClick={handleClose}
              aria-label="Close modal"
              className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                isObsidian
                  ? "hover:bg-white/10 text-zinc-500 hover:text-white"
                  : "hover:bg-slate-100 text-slate-400 hover:text-slate-700"
              }`}
            >
              <IconClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="px-5 pb-5 pt-2 sm:px-6 sm:pb-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {bypassedToast && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs sm:text-sm leading-relaxed space-y-1 animate-in fade-in">
              <p className="flex items-start gap-1.5 font-medium">
                <span className="shrink-0 mt-0.5">⚠️</span>
                <span>{bypassedToast}</span>
              </p>
            </div>
          )}

          {/* Cooldown / High Load Timer Banner */}
          {cooldownSeconds > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs sm:text-sm leading-relaxed space-y-1.5 animate-in fade-in">
              <div className="flex items-center justify-between font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                  <span className="font-semibold text-amber-200">Service Under High Load</span>
                </span>
                <span className="font-mono text-xs px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-100 border border-amber-500/30 font-semibold tabular-nums">
                  0:{String(cooldownSeconds).padStart(2, "0")}
                </span>
              </div>
              <p className="text-zinc-300 text-xs leading-normal">
                Server is currently serving 5 active users. Please wait 1 minute before requesting a new verification session.
              </p>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs sm:text-sm leading-relaxed space-y-2 animate-in fade-in">
              <p className="flex items-start gap-1.5">
                <span className="shrink-0 mt-0.5">⚠️</span>
                <span>{cleanErrorMessage(error)}</span>
              </p>
              {error.toLowerCase().includes("selfie") && mode === "auth" && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setMode("dispute");
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 font-semibold text-xs transition-colors cursor-pointer"
                >
                  <span>📸 Send Selfie Verification Now →</span>
                </button>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* STAGE 1: CONNECTING & GENERATING CAPTCHA (DECRYPTING SCRAMBLE)            */}
          {/* ========================================================================= */}
          {onDemandState === "connecting" ? (
            <div className="py-6 px-1 space-y-5 text-center animate-in fade-in duration-200">
              {/* Rotating beacon */}
              <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border border-cyan-500/30 animate-spin border-t-cyan-400" />
                <div className="w-10 h-10 rounded-full bg-slate-900 border border-cyan-500/40 flex items-center justify-center font-mono font-bold text-xs text-cyan-300 shadow-lg shadow-cyan-950/40">
                  VTU
                </div>
              </div>

              {/* Status Header */}
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 font-mono text-[11px] font-medium tracking-wide">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
                  <span>DECRYPTING VTU GATEWAY & SECURITY RECORD</span>
                </div>
                <h3 className="font-semibold text-base sm:text-lg tracking-tight text-white">
                  Verifying Campus Records...
                </h3>
              </div>

              {/* The Sequential Scramble Box */}
              <div className="flex flex-col items-center justify-center space-y-2">
                <div className="inline-flex items-center gap-1 sm:gap-1.5 px-4 py-2 rounded-xl bg-slate-950/90 border border-cyan-500/40 shadow-xl shadow-cyan-950/50 max-w-fit">
                  {displayChars.map((item, idx) => (
                    <span
                      key={idx}
                      className={`inline-block w-5 sm:w-6 text-center font-mono font-bold text-base sm:text-lg tabular-nums tracking-wider transition-colors duration-100 ${item.isLocked
                          ? "text-cyan-300 font-extrabold"
                          : "text-amber-400 font-medium animate-pulse"
                        }`}
                    >
                      {item.char}
                    </span>
                  ))}
                </div>
                <span className="text-[11px] font-mono text-zinc-400">
                  Handshaking official examination portal
                </span>
              </div>

              {/* Slow VTU Portal Notice */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-white/10 text-left space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-zinc-400">Connection Latency</span>
                  <span className="font-semibold text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20">
                    {elapsedSeconds}s / 30s
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  VTU examination servers take 15–30 seconds to connect and stream the verification challenge. Please keep this window open.
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOnDemandState("idle");
                    setError(null);
                  }}
                  className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                >
                  Cancel Connection
                </button>
              </div>
            </div>

          ) : onDemandState === "captcha_ready" ? (
            /* ========================================================================= */
            /* STAGE 2: CAPTCHA SOLVING SCREEN                                          */
            /* ========================================================================= */
            <form onSubmit={handleSubmitCaptcha} className="space-y-4 animate-in fade-in duration-200">
              <div className={`p-3 rounded-xl border text-xs leading-relaxed ${isObsidian ? "bg-white/[0.02] border-white/10 text-zinc-300" : "bg-zinc-50 border-zinc-200 text-zinc-700"
                }`}>
                {gateMessage}
                {failCount > 0 && (
                  <span className="block mt-1 font-mono text-[11px] text-amber-400">
                    Attempt {failCount}/3
                  </span>
                )}
              </div>

              {/* Captcha Image Container with High Contrast & Hairline Border */}
              <div className="p-3.5 rounded-2xl bg-zinc-950 border border-white/15 flex flex-col items-center justify-center space-y-2.5 shadow-inner">
                <div className="p-2 bg-white rounded-xl shadow-md border border-zinc-200">
                  {captchaBase64 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`data:image/png;base64,${captchaBase64}`}
                      alt="VTU Security Captcha"
                      className="h-14 sm:h-16 mx-auto object-contain select-none"
                    />
                  ) : (
                    <div className="h-14 w-44 flex items-center justify-center text-xs text-zinc-400 font-mono">
                      Loading Captcha...
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border ${captchaTimeLeft <= 15
                        ? "bg-rose-500/15 border-rose-500/40 text-rose-400 animate-pulse"
                        : captchaTimeLeft <= 30
                          ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                          : "bg-white/5 border-white/10 text-zinc-300"
                      }`}
                  >
                    <span>⏱</span>
                    <span>
                      Expires in {Math.floor(captchaTimeLeft / 60)}:
                      {String(captchaTimeLeft % 60).padStart(2, "0")}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleRefreshCaptcha}
                    disabled={refreshingCaptcha}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors cursor-pointer"
                  >
                    <span>{refreshingCaptcha ? "⏳" : "🔄"}</span>
                    <span>{refreshingCaptcha ? "Refreshing..." : "Cannot read? Refresh Captcha"}</span>
                  </button>
                </div>
              </div>

              {failCount >= 3 ? (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-center space-y-3 animate-in fade-in">
                  <div className="flex items-center justify-center gap-2 text-amber-400 font-bold text-sm">
                    <span>⚠️</span>
                    <span>3 Wrong Attempts Completed</span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed px-2">
                    You have reached the maximum of 3 incorrect captcha attempts. Please refresh the captcha to generate a new image or return to the login screen.
                  </p>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setFailCount(0);
                        setError(null);
                        handleRefreshCaptcha();
                      }}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-600 text-slate-950 shadow-md shadow-cyan-500/20 transition-all cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <span>🔄</span>
                      <span>Refresh Captcha & Try Again</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOnDemandState("idle");
                        setFailCount(0);
                        setError(null);
                      }}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white transition-all cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <span>←</span>
                      <span>Return to Login</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Captcha Input Field */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className={`block text-xs font-medium ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                        Enter Captcha Code
                      </label>
                      {autoSolveState === "solving" && (
                        <span className="text-[10px] font-mono text-cyan-400 animate-pulse">solving…</span>
                      )}
                      {autoSolveState === "solved" && autoSolveConfidence !== null && (
                        <button
                          type="button"
                          onClick={runAutoSolve}
                          title="Click to re-run the solver"
                          className={`text-[10px] font-mono ${autoSolveConfidence >= 0.85
                              ? "text-emerald-400"
                              : autoSolveConfidence >= 0.6
                                ? "text-amber-400"
                                : "text-rose-400"
                            }`}
                        >
                          auto · {(autoSolveConfidence * 100).toFixed(0)}%
                        </button>
                      )}
                      {autoSolveState === "failed" && (
                        <button
                          type="button"
                          onClick={runAutoSolve}
                          className="text-[10px] font-mono text-slate-400 underline"
                        >
                          solve
                        </button>
                      )}
                      <span className="text-[11px] font-mono text-cyan-400 font-medium">
                        Case-Sensitive (a-z & A-Z)
                      </span>
                    </div>
                    <input
                      ref={captchaInputRef}
                      type="text"
                      value={captchaInput}
                      onChange={(e) => setCaptchaInput(e.target.value)}
                      placeholder="e.g. 5k9P2x"
                      maxLength={10}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className={`w-full px-4 py-3 text-lg font-mono text-center tracking-widest rounded-xl border outline-none transition-all ${isObsidian
                          ? "bg-white/5 border-white/10 text-white focus:border-cyan-400 focus:bg-white/[0.08]"
                          : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-cyan-500 focus:bg-white"
                        }`}
                      required
                    />
                  </div>

                  {/* Submit Buttons */}
                  <button
                    type="submit"
                    disabled={!captchaInput.trim()}
                    className="w-full py-3.5 px-4 rounded-xl text-sm font-semibold tracking-wide bg-emerald-500 hover:bg-emerald-600 active:scale-[0.99] text-white shadow-lg shadow-emerald-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Verify Captcha & Continue →
                  </button>
                </>
              )}

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOnDemandState("idle");
                    setError(null);
                  }}
                  className={`text-xs transition-colors cursor-pointer ${isObsidian ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-800"
                    }`}
                >
                  ← Back to details
                </button>
              </div>
            </form>

          ) : onDemandState === "extracting" ? (
            /* ========================================================================= */
            /* STAGE 3: EXTRACTING & SECURING ACCOUNT (DECRYPTING SCRAMBLE)              */
            /* ========================================================================= */
            <div className="py-6 px-1 space-y-5 text-center animate-in fade-in duration-200">
              <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border border-emerald-500/30 animate-spin border-t-emerald-400" />
                <div className="w-10 h-10 rounded-full bg-slate-900 border border-emerald-500/40 flex items-center justify-center font-mono font-bold text-xs text-emerald-300 shadow-lg shadow-emerald-950/40">
                  VTU
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-mono text-[11px] font-medium tracking-wide">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                  <span>PARSING OFFICIAL RESULT LEDGER</span>
                </div>
                <h3 className="font-semibold text-base sm:text-lg tracking-tight text-white">
                  Verifying Captcha & Extracting Marksheet
                </h3>
              </div>

              {/* The Sequential Scramble Box */}
              <div className="flex flex-col items-center justify-center space-y-2">
                <div className="inline-flex items-center gap-1 sm:gap-1.5 px-4 py-2 rounded-xl bg-slate-950/90 border border-emerald-500/40 shadow-xl shadow-emerald-950/50 max-w-fit">
                  {displayChars.map((item, idx) => (
                    <span
                      key={idx}
                      className={`inline-block w-5 sm:w-6 text-center font-mono font-bold text-base sm:text-lg tabular-nums tracking-wider transition-colors duration-100 ${item.isLocked
                          ? "text-emerald-300 font-extrabold"
                          : "text-amber-400 font-medium animate-pulse"
                        }`}
                    >
                      {item.char}
                    </span>
                  ))}
                </div>
                <span className="text-[11px] font-mono text-zinc-400">
                  Computing SGPA credits and authenticating profile
                </span>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/60 border border-white/10 text-left space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-zinc-400">Processing Stage</span>
                  <span className="font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                    {elapsedSeconds}s elapsed
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Submitting solution to VTU examination server and verifying security checksum.
                </p>
              </div>
            </div>

          ) : onDemandState === "success" ? (
            /* ========================================================================= */
            /* STAGE 4: REGISTRATION / AUTHENTICATION SUCCESS                            */
            /* ========================================================================= */
            <div className="py-5 space-y-4 text-center animate-in zoom-in-95 duration-200">
              <div className="w-16 h-16 mx-auto rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-3xl text-emerald-400">
                ✓
              </div>

              <div className="space-y-1">
                <h3 className="font-bold text-lg text-emerald-400">Authentication Verified!</h3>
                <p className={`text-xs ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                  Entering your student portal...
                </p>
              </div>

              {extractedStudent && (
                <div className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${isObsidian ? "bg-white/[0.02] border-white/10 text-zinc-300" : "bg-zinc-50 border-zinc-200 text-zinc-800"
                  }`}>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">University Seat Number:</span>
                    <span className="font-mono font-bold">{usn.trim().toUpperCase()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Total Marks Scored:</span>
                    <span className="font-semibold">{extractedStudent.totalMarks} / {extractedStudent.maxMarks}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Overall Percentage:</span>
                    <span className="font-semibold text-emerald-400">{extractedStudent.percentage}%</span>
                  </div>
                </div>
              )}

              <p className="text-xs text-zinc-400 animate-pulse">
                Redirecting to dashboard...
              </p>
            </div>

          ) : disputeSuccess ? (
            /* ========================================================================= */
            /* DISPUTE SUCCESS SCREEN                                                   */
            /* ========================================================================= */
            <div className="text-center py-6 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-2xl text-emerald-400">
                ✓
              </div>
              <h3 className="font-semibold text-base">Claim Submitted!</h3>
              <p className={`text-xs sm:text-sm px-4 ${isObsidian ? "text-zinc-400" : "text-zinc-600"}`}>
                {disputeSuccess}
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDisputeSuccess(null);
                    setMode("auth");
                  }}
                  className="px-5 py-2.5 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white transition-colors cursor-pointer"
                >
                  Return to Login
                </button>
              </div>
            </div>

          ) : mode === "auth" ? (
            <div className="space-y-4">
              {/* Tab Switcher: Underline tabs (dark) / Clean pill track (light) */}
              <div
                className={
                  isObsidian
                    ? "flex items-center gap-5 border-b border-white/10"
                    : "flex items-center p-1 rounded-xl bg-slate-100/90 border border-slate-200/70"
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setPortalTab("student");
                    setError(null);
                  }}
                  className={
                    isObsidian
                      ? `inline-flex items-center gap-1.5 pb-2.5 -mb-px text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                          portalTab === "student"
                            ? "text-white border-cyan-400"
                            : "text-zinc-500 border-transparent hover:text-zinc-300"
                        }`
                      : `flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                          portalTab === "student"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-500 hover:text-slate-800"
                        }`
                  }
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M5 20a7 7 0 0 1 14 0" />
                  </svg>
                  <span>Student Login</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setPortalTab("faculty");
                    setError(null);
                  }}
                  className={
                    isObsidian
                      ? `inline-flex items-center gap-1.5 pb-2.5 -mb-px text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                          portalTab === "faculty"
                            ? "text-white border-cyan-400"
                            : "text-zinc-500 border-transparent hover:text-zinc-300"
                        }`
                      : `flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                          portalTab === "faculty"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-500 hover:text-slate-800"
                        }`
                  }
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 10h18M5 10v8M9 10v8M15 10v8M19 10v8M3 18h18M12 4l9 6H3l9-6z" />
                  </svg>
                  <span>Faculty Portal</span>
                </button>
              </div>

              {portalTab === "faculty" ? (
                /* ========================================================================= */
                /* FACULTY LOGIN FORM                                                        */
                /* ========================================================================= */
                <form onSubmit={handleFacultyLoginSubmit} className="space-y-4">
                  <div>
                    <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                      Target Batch Portal
                    </label>
                    <BatchSwitcher
                      activeBatch={modalBatch}
                      onChange={(b) => setModalBatch(b)}
                      isObsidian={isObsidian}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                      Faculty Username
                    </label>
                    <input
                      type="text"
                      value={facultyUsername}
                      onChange={(e) => setFacultyUsername(e.target.value)}
                      placeholder="e.g. faculty"
                      className={`w-full px-3.5 py-2.5 text-sm font-mono tracking-wider rounded-xl border outline-none transition-all ${isObsidian
                          ? "bg-white/5 border-white/10 text-white focus:border-cyan-400 focus:bg-white/[0.08]"
                          : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-cyan-500 focus:bg-white"
                        }`}
                      required
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showFacultyPassword ? "text" : "password"}
                        value={facultyPassword}
                        onChange={(e) => setFacultyPassword(e.target.value)}
                        placeholder="Faculty access password"
                        className={`w-full px-3.5 py-2.5 text-sm rounded-xl border outline-none pr-10 transition-all ${isObsidian
                            ? "bg-white/5 border-white/10 text-white focus:border-cyan-400 focus:bg-white/[0.08]"
                            : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-cyan-500 focus:bg-white"
                          }`}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowFacultyPassword(!showFacultyPassword)}
                        className={`absolute right-3 top-2.5 p-1 rounded-lg transition-colors cursor-pointer ${isObsidian ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-800"
                          }`}
                      >
                        {showFacultyPassword ? <IconEyeOff className="w-4 h-4" /> : <IconEye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className={`p-3 rounded-xl border text-xs ${isObsidian
                      ? "bg-cyan-950/30 border-cyan-500/30 text-cyan-300"
                      : "bg-cyan-50 border-cyan-200 text-cyan-900"
                    }`}>
                    <p className="flex items-center gap-1.5 font-semibold">
                      <span>ℹ️</span>
                      <span>Elevated Academic Access</span>
                    </p>
                    <p className="text-[11px] opacity-80 mt-1">
                      Faculty accounts can inspect all student records (including hidden profiles), failure rankings, and stream CSV marksheet exports.
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 rounded-xl text-sm font-semibold tracking-wide bg-cyan-600 hover:bg-cyan-700 active:scale-[0.99] text-white shadow-md shadow-cyan-600/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <span className="animate-spin text-base">⏳</span>
                        <span>Connecting to VTU Security Gate...</span>
                      </>
                    ) : (
                      <span>Verify &amp; Enter Faculty Portal →</span>
                    )}
                  </button>
                </form>
              ) : (
                /* ========================================================================= */
                /* STREAMLINED SINGLE-VIEW LOGIN / REGISTRATION FORM                         */
                /* ========================================================================= */
                <form onSubmit={handleStandardAuthSubmit} className="space-y-4">

                  {/* USN Field */}
                  <div>
                    <label
                      className={`block mb-1.5 ${
                        isObsidian
                          ? "text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-400"
                          : "text-xs font-semibold text-slate-700"
                      }`}
                    >
                      University Seat Number (USN)
                    </label>
                    <div className="relative">
                      {!isObsidian && (
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">
                          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="5" width="18" height="14" rx="2" />
                            <path d="M7 10h4M7 14h6" />
                          </svg>
                        </span>
                      )}
                      <input
                        ref={usnInputRef}
                        type="text"
                        value={usn}
                        onChange={(e) => {
                          const val = e.target.value.toUpperCase();
                          setUsn(val);
                          const detected = detectBatchFromUsn(val);
                          if (detected && detected !== modalBatch) {
                            setActiveBatch(detected);
                            setModalBatch(detected);
                          }
                          if (val.length >= 7) {
                            handleCheckUsn(val);
                          } else {
                            setAuthStatus(null);
                          }
                        }}
                        onBlur={() => {
                          if (usn.trim().length >= 5) {
                            handleCheckUsn(usn);
                          }
                        }}
                        placeholder={`e.g. ${modalBatch}CS001`}
                        maxLength={10}
                        className={`w-full text-sm font-mono tracking-wider outline-none transition-colors ${
                          isObsidian
                            ? "px-0 py-2.5 bg-transparent border-0 border-b border-white/15 focus:border-cyan-400 text-white placeholder:text-zinc-600 rounded-none"
                            : "pl-10 pr-3.5 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/15 text-slate-900 placeholder:text-slate-400"
                        }`}
                        required
                      />
                      {checkingUsn && (
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full border-2 border-cyan-500/30 border-t-cyan-400 animate-spin" aria-hidden="true" />
                      )}
                    </div>

                    {/* Auth / Student Status Indicator */}
                    {authStatus?.exists ? (
                      authStatus.is_hidden ? (
                        <div className="mt-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 space-y-1.5 text-xs">
                          <div className="flex items-center gap-1.5 font-bold">
                            <span>USN Deleted / Hidden</span>
                          </div>
                          <p className="text-[11px] leading-relaxed opacity-95">
                            USN deleted. Please request admin to add this USN data again or submit a selfie verification.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              sfx.playMechanicalClick();
                              setMode("dispute");
                              setError(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 font-semibold text-[11px] transition-colors cursor-pointer"
                          >
                            <span>Send Selfie Verification →</span>
                          </button>
                        </div>
                      ) : (
                        <div className="mt-2 text-[11px] flex flex-wrap items-center gap-1.5">
                          <span className={`font-semibold ${authStatus.is_claimed ? (isObsidian ? "text-amber-400" : "text-amber-700") : (isObsidian ? "text-emerald-400" : "text-emerald-700")}`}>
                            {authStatus.name} ({authStatus.branch})
                          </span>
                          <span className={isObsidian ? "text-zinc-600" : "text-slate-300"}>•</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full border ${
                              authStatus.is_claimed
                                ? isObsidian
                                  ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                  : "border-amber-200 bg-amber-50 text-amber-700"
                                : isObsidian
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {authStatus.is_claimed ? "Claimed · Password protected" : "Unclaimed · Create password"}
                          </span>
                        </div>
                      )
                    ) : authStatus && !authStatus.exists ? (
                      <div className="mt-2 text-[11px] text-cyan-500 font-medium">
                        New USN · Automatic VTU marksheet registration
                      </div>
                    ) : checkingUsn ? (
                      <div className="mt-2 text-[11px] flex items-center gap-1.5 text-zinc-400">
                        <span>Checking USN records...</span>
                      </div>
                    ) : usn.trim().length >= 7 ? (
                      <div className="mt-2 text-[11px] flex items-center justify-between text-zinc-400">
                        <span>Backend connecting...</span>
                        <button
                          type="button"
                          onClick={() => handleCheckUsn(usn)}
                          className="text-cyan-400 hover:underline font-medium cursor-pointer"
                        >
                          Check Name ↻
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Password Field */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        className={`block ${
                          isObsidian
                            ? "text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-400"
                            : "text-xs font-semibold text-slate-700"
                        }`}
                      >
                        Password
                      </label>
                      {authStatus?.is_claimed && (
                        <button
                          type="button"
                          onClick={() => {
                            sfx.playMechanicalClick();
                            setMode("dispute");
                            setError(null);
                          }}
                          className="text-[11px] text-cyan-500 hover:underline font-medium cursor-pointer"
                        >
                          Forgot password / Claim USN →
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      {!isObsidian && (
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">
                          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="8" cy="15" r="4" />
                            <path d="M10.85 12.15 19 4M18 5l2 2M15 8l2 2" />
                          </svg>
                        </span>
                      )}
                      <input
                        ref={passwordInputRef}
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          authStatus?.is_claimed
                            ? "Enter your account password"
                            : authStatus && !authStatus.exists
                              ? "Create new password"
                              : "Create a password (min 4 chars)"
                        }
                        minLength={4}
                        className={`w-full pr-10 text-sm outline-none transition-colors ${
                          isObsidian
                            ? "px-0 py-2.5 bg-transparent border-0 border-b border-white/15 focus:border-cyan-400 text-white placeholder:text-zinc-600 rounded-none"
                            : "pl-10 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/15 text-slate-900 placeholder:text-slate-400"
                        }`}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md transition-colors cursor-pointer ${
                          isObsidian ? "text-zinc-500 hover:text-white" : "text-slate-400 hover:text-slate-700"
                        }`}
                      >
                        {showPassword ? <IconEyeOff className="w-4 h-4" /> : <IconEye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Privacy Policy Agreement Checkbox */}
                  <div className="pt-0.5">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none text-xs leading-relaxed">
                      <input
                        type="checkbox"
                        checked={agreedToPrivacy}
                        onChange={(e) => setAgreedToPrivacy(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-cyan-500 focus:ring-cyan-400 cursor-pointer accent-cyan-500 shrink-0"
                      />
                      <span className={isObsidian ? "text-zinc-300" : "text-slate-600"}>
                        I have read and agree to the{" "}
                        <a
                          href="/privacy"
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-cyan-500 hover:underline font-semibold"
                        >
                          Privacy Policy
                        </a>
                      </span>
                    </label>
                  </div>

                  {/* Submit Button */}
                  <div className="space-y-2 pt-0.5">
                    <button
                      type="submit"
                      disabled={loading || cooldownSeconds > 0 || !agreedToPrivacy || !usn.trim() || password.length < 4}
                      className={`w-full py-3 px-4 rounded-xl text-sm font-semibold tracking-tight active:scale-[0.99] transition-colors disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        isObsidian
                          ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950 disabled:bg-white/[0.05] disabled:border disabled:border-white/12 disabled:text-zinc-400"
                          : "bg-slate-900 hover:bg-slate-800 text-white disabled:bg-slate-100 disabled:text-slate-400"
                      }`}
                    >
                      {cooldownSeconds > 0 ? (
                        <span>Please wait ({cooldownSeconds}s)</span>
                      ) : loading ? (
                        <>
                          <div className="w-3.5 h-3.5 rounded-full border-2 border-slate-400 border-t-white dark:border-slate-600 dark:border-t-slate-950 animate-spin" />
                          <span>Signing in...</span>
                        </>
                      ) : (
                        <span>
                          {authStatus?.is_claimed
                            ? "Sign In & View Results →"
                            : authStatus && !authStatus.is_claimed
                              ? "Claim USN & Create Password →"
                              : "Login →"}
                        </span>
                      )}
                    </button>
                    {!agreedToPrivacy && (
                      <p className={`text-[11px] text-center font-mono ${isObsidian ? "text-zinc-500" : "text-slate-400"}`}>
                        Accept privacy policy to continue
                      </p>
                    )}
                  </div>

                  {/* Dispute Link */}
                  <div className={`pt-3 border-t text-center ${isObsidian ? "border-white/[0.07]" : "border-slate-100"}`}>
                    <button
                      type="button"
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setMode("dispute");
                        setError(null);
                      }}
                      className={`text-xs ${isObsidian ? "text-zinc-400 hover:text-zinc-200" : "text-slate-500 hover:text-slate-800"} cursor-pointer`}
                    >
                      Forgot password or not your USN?{" "}
                      <span className="text-cyan-500 hover:underline font-semibold">
                        Claim USN with photo verification →
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            /* ========================================================================= */
            /* DISPUTE / OWNERSHIP FORM                                                  */
            /* ========================================================================= */
            <form onSubmit={handleDisputeSubmit} className="space-y-4 animate-in fade-in">
              <div className={`p-3 rounded-xl border text-xs leading-relaxed ${isObsidian ? "bg-amber-500/10 border-amber-500/20 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-800"
                }`}>
                📸 <strong>Account Verification:</strong> Forgot your password or is your USN claimed by someone else? Take a photo or upload your College ID Card, Admit Card, or Selfie. The admin will verify your identity and activate your new password.
              </div>

              {/* USN Field */}
              <div>
                <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                  Your USN
                </label>
                <input
                  type="text"
                  value={usn}
                  onChange={(e) => setUsn(e.target.value.toUpperCase())}
                  placeholder="e.g. 1DB22CS001"
                  maxLength={10}
                  className={`w-full px-3.5 py-2.5 text-sm font-mono tracking-wider rounded-xl border outline-none transition-all ${isObsidian
                      ? "bg-white/5 border-white/10 text-white focus:border-emerald-500"
                      : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-emerald-500"
                    }`}
                  required
                />
              </div>

              {/* New Password */}
              <div>
                <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                  Set New Password (activated upon admin approval)
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Create new password (min 4 chars)"
                    minLength={4}
                    className={`w-full px-3.5 py-2.5 pr-10 text-sm rounded-xl border outline-none transition-all ${isObsidian
                        ? "bg-white/5 border-white/10 text-white focus:border-emerald-500"
                        : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-emerald-500"
                      }`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-3 top-3 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                  >
                    {showNewPassword ? <IconEyeOff className="w-4 h-4" /> : <IconEye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Photo Verification Upload (Camera or Gallery) */}
              <div>
                <label className={`block text-xs font-medium mb-1.5 ${isObsidian ? "text-zinc-300" : "text-zinc-700"}`}>
                  Proof Photo (College ID Card, Admit Card, or Selfie)
                </label>

                {/* Hidden native inputs: Camera direct & Gallery/Files selector */}
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/*"
                  capture="environment"
                  onChange={onFileInputChange}
                  className="hidden"
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*"
                  onChange={onFileInputChange}
                  className="hidden"
                />

                {/* Dual mobile-friendly triggers */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={processingPhoto}
                    onClick={() => {
                      sfx.playMechanicalClick();
                      cameraInputRef.current?.click();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${isObsidian
                        ? "bg-white/5 border-white/10 hover:bg-white/10 text-white"
                        : "bg-zinc-100 border-zinc-300 hover:bg-zinc-200 text-zinc-800"
                      } disabled:opacity-50`}
                  >
                    <span>📷</span>
                    <span>Take Photo</span>
                  </button>

                  <button
                    type="button"
                    disabled={processingPhoto}
                    onClick={() => {
                      sfx.playMechanicalClick();
                      galleryInputRef.current?.click();
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${isObsidian
                        ? "bg-white/5 border-white/10 hover:bg-white/10 text-white"
                        : "bg-zinc-100 border-zinc-300 hover:bg-zinc-200 text-zinc-800"
                      } disabled:opacity-50`}
                  >
                    <span>📁</span>
                    <span>Upload from Files</span>
                  </button>
                </div>

                {/* Processing State */}
                {processingPhoto && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs flex items-center gap-2">
                    <span className="animate-spin text-sm">⏳</span>
                    <span>Compressing &amp; preparing photo for instant upload...</span>
                  </div>
                )}

                {/* Photo Preview and Info Card */}
                {selfiePreview && !processingPhoto && (
                  <div className={`mt-2.5 p-2.5 rounded-xl border flex items-center justify-between gap-3 ${isObsidian ? "bg-white/[0.04] border-white/10" : "bg-zinc-50 border-zinc-200"
                    }`}>
                    <div className="flex items-center gap-3 overflow-hidden">
                      <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-emerald-500/40 shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={selfiePreview}
                          alt="Photo Verification Preview"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-emerald-400 flex items-center gap-1">
                          <span>✓</span>
                          <span>Photo ready</span>
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate max-w-[160px]">
                          {photoFileName || "verification_photo.jpg"}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelfieBase64(null);
                        setSelfiePreview(null);
                        setPhotoFileName(null);
                      }}
                      className="text-xs text-rose-400 hover:text-rose-300 px-2 py-1 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {/* Submit Dispute */}
              <button
                type="submit"
                disabled={loading || processingPhoto || !selfieBase64}
                className="w-full py-3 px-4 rounded-xl text-sm font-semibold tracking-wide bg-amber-600 hover:bg-amber-700 active:scale-[0.99] text-white shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <span className="animate-spin text-sm">⏳</span>
                    <span>Submitting Claim...</span>
                  </>
                ) : processingPhoto ? (
                  <span>Processing Photo...</span>
                ) : (
                  <span>Submit Verification to Admin</span>
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setMode("auth");
                    setError(null);
                  }}
                  className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  ← Back to standard login
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
