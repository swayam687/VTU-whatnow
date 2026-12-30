"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { sfx } from "../lib/sfx";
import { fetchStudentInbox } from "../lib/api";
import LabsModal from "./LabsModal";
import InboxAndChatModal from "./InboxAndChatModal";
import { IconKey, IconSettings, IconSun, IconMoon, IconDownload, IconShield } from "./Icons";
import InstallAppModal from "./InstallAppModal";
import { AuthSession } from "../lib/api";
import { BatchId } from "../lib/batches";
import { BatchSwitcher } from "./BatchSelector";

interface NavbarProps {
  currentView?: "dashboard" | "academics" | "backlogs" | "attendance" | "events";
  onSelectView?: (view: "dashboard" | "academics" | "backlogs" | "attendance" | "events") => void;
  isObsidian?: boolean;
  onToggleTheme?: () => void;
  studentSession?: AuthSession | null;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  activeBatch?: BatchId | null;
  onBatchChange?: (batch: BatchId) => void;
}

export default function Navbar({
  currentView = "dashboard",
  onSelectView,
  isObsidian = true,
  onToggleTheme,
  studentSession,
  onOpenAuth,
  onSignOut,
  activeBatch,
  onBatchChange,
}: NavbarProps) {
  const [muted, setMuted] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [labsOpen, setLabsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [hasUnreadChat, setHasUnreadChat] = useState(false);

  useEffect(() => {
    if (!studentSession?.token) {
      setHasUnreadChat(false);
      return;
    }
    const checkUnread = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchStudentInbox(studentSession.token)
        .then((res) => setHasUnreadChat(res.unread_count > 0))
        .catch(() => {});
    };
    const onVisibility = () => {
      if (!document.hidden) checkUnread();
    };
    checkUnread();
    const iv = setInterval(checkUnread, 30000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [studentSession?.token]);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMuted(sfx.isMuted);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: Event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    if (settingsOpen) {
      document.addEventListener("pointerdown", handleClickOutside);
    }
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, [settingsOpen]);

  const handleToggleMute = () => {
    const isNowMuted = sfx.toggleMute();
    setMuted(isNowMuted);
  };

  return (
    <>
    <header
      className={`sticky top-0 z-40 backdrop-blur-xl border-b transition-colors ${
        isObsidian
          ? "bg-[#08090a]/80 border-white/10 text-white"
          : "bg-white/80 border-slate-200/80 text-slate-900 shadow-sm"
      }`}
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
        {/* Brand Logo */}
        <Link
          href="/"
          onClick={() => sfx.playMechanicalClick()}
          className="flex items-center gap-2 group shrink-0"
        >
          <div
            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center font-bold text-sm shadow-xs transition-transform group-hover:scale-105 overflow-hidden relative shrink-0 ${
              isObsidian
                ? "bg-white/10 border border-white/15 text-white"
                : "bg-slate-900 text-white"
            }`}
          >
            <img
              src="/logo.png"
              alt="VTU WhatNow Logo"
              className="w-full h-full object-cover relative z-10"
              onError={(e) => {
                (e.target as HTMLElement).style.display = "none";
              }}
            />
            <svg
              className="w-4 h-4 sm:w-4.5 sm:h-4.5 absolute text-cyan-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M22 10 12 5 2 10l10 5 10-5z" />
              <path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" />
              <path d="M22 10v6" />
            </svg>
          </div>
          <div>
            <span className="font-extrabold text-sm sm:text-lg tracking-tight">
              VTU <span className="text-cyan-400">WhatNow</span>
            </span>
          </div>
        </Link>

        {/* View Switcher Tabs (Desktop) */}
        {onSelectView && (
          <nav
            className={`hidden lg:flex items-center gap-1 p-1 rounded-2xl border text-xs font-medium ${
              isObsidian
                ? "bg-white/5 border-white/10"
                : "bg-slate-100/80 border-slate-200/80"
            }`}
          >
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                onSelectView("dashboard");
              }}
              className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
                currentView === "dashboard"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow-sm"
                  : isObsidian
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Results
            </button>
            <button
              onClick={() => {
                sfx.playSonarChime();
                onSelectView("academics");
              }}
              className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
                currentView === "academics"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow-sm"
                  : isObsidian
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Hub
            </button>
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                onSelectView("backlogs");
              }}
              className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
                currentView === "backlogs"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow-sm"
                  : isObsidian
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Analytics
            </button>
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                onSelectView("attendance");
              }}
              className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
                currentView === "attendance"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow-sm"
                  : isObsidian
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Attendance
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                onSelectView("events");
              }}
              className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
                currentView === "events"
                  ? "bg-cyan-500 text-slate-950 font-bold shadow-sm"
                  : isObsidian
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Events
            </button>
          </nav>
        )}

        {/* Right Actions: Chat + Labs + Auth + Settings Dropdown */}
        <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setHasUnreadChat(false);
              setChatOpen(true);
            }}
            aria-label="Open Campus Chat and Inbox"
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              isObsidian
                ? "border-white/12 bg-white/[0.04] text-zinc-200 hover:border-emerald-400/50 hover:text-emerald-300"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <svg className="w-3.5 h-3.5 shrink-0 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span>Chat</span>
            {hasUnreadChat && (
              <span
                aria-label="Unread invites"
                className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setLabsOpen(true);
            }}
            aria-label="Open VTU WhatNow Labs"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              isObsidian
                ? "border-white/12 bg-white/[0.04] text-zinc-200 hover:border-cyan-400/50 hover:text-cyan-300"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <svg className="w-3.5 h-3.5 shrink-0 text-cyan-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.75 3h10.5A2 2 0 0 0 19 18l-5-9V3" />
              <path d="M8.5 15h7" />
            </svg>
            <span>Labs</span>
          </button>
          {!studentSession && (
            <div className="flex items-center gap-1.5">
              {activeBatch && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setSettingsOpen((v) => !v);
                  }}
                  title="Active Batch (open settings to switch)"
                  className={`hidden sm:inline-flex px-2.5 py-1.5 rounded-xl border font-mono text-[11px] font-bold tracking-wider transition-all cursor-pointer ${
                    isObsidian
                      ? "bg-white/5 border-white/10 text-cyan-300 hover:bg-white/10"
                      : "bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200"
                  }`}
                >
                  {activeBatch}
                </button>
              )}
              <button
                onClick={() => {
                  sfx.playMechanicalClick();
                  onOpenAuth?.();
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 font-bold text-xs rounded-xl active:scale-[0.98] transition-all shrink-0 cursor-pointer ${
                  isObsidian
                    ? "bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-sm shadow-cyan-500/20"
                    : "bg-slate-950 hover:bg-slate-900 text-white shadow-xs"
                }`}
              >
                <IconKey className={`w-3.5 h-3.5 ${isObsidian ? "" : "text-cyan-400"}`} />
                <span>Login</span>
              </button>
            </div>
          )}

          {/* Settings Icon Dropdown (Theme, Batch, Sound, Get App, Admin) */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                setSettingsOpen((prev) => !prev);
              }}
              aria-label="Settings"
              title="Settings & Theme"
              className={`p-2 rounded-xl border transition-all cursor-pointer ${
                settingsOpen
                  ? isObsidian
                    ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-300"
                    : "bg-slate-200 border-slate-300 text-slate-900"
                  : isObsidian
                    ? "bg-white/5 border-white/10 text-slate-300 hover:text-white hover:bg-white/10"
                    : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <IconSettings className="w-4 h-4" />
            </button>

            {settingsOpen && (
              <div
                className={`fixed right-3 top-14 sm:absolute sm:right-0 sm:top-auto sm:mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border p-2 shadow-2xl backdrop-blur-xl z-50 space-y-1 animate-in fade-in zoom-in-95 duration-150 ${
                  isObsidian
                    ? "bg-[#0d1117]/95 border-white/15 text-white"
                    : "bg-white/95 border-slate-200 text-slate-900"
                }`}
              >
                {/* Theme Toggle */}
                {onToggleTheme && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      onToggleTheme();
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      isObsidian ? "hover:bg-white/5" : "hover:bg-slate-100"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {isObsidian ? <IconMoon className="w-3.5 h-3.5 text-cyan-400" /> : <IconSun className="w-3.5 h-3.5 text-cyan-600" />}
                      <span>Appearance</span>
                    </span>
                    <span className="text-[11px] font-mono opacity-70">
                      {isObsidian ? "Dark" : "Light"}
                    </span>
                  </button>
                )}

                {/* Sound Toggle */}
                <button
                  type="button"
                  onClick={handleToggleMute}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    isObsidian ? "hover:bg-white/5" : "hover:bg-slate-100"
                  }`}
                >
                  <span>Sound Effects</span>
                  <span className="text-[11px] font-mono opacity-70">
                    {muted ? "Muted" : "On"}
                  </span>
                </button>

                {/* Batch Switcher */}
                {activeBatch && onBatchChange && (
                  <div className={`px-3 py-2 rounded-xl border space-y-1.5 ${isObsidian ? "bg-white/[0.03] border-white/10" : "bg-slate-50 border-slate-200"}`}>
                    <div className="text-[10px] font-mono uppercase tracking-wider opacity-60">
                      Switch Batch
                    </div>
                    <BatchSwitcher
                      activeBatch={activeBatch}
                      onChange={(b) => {
                        onBatchChange(b);
                        setSettingsOpen(false);
                      }}
                      isObsidian={isObsidian}
                      compact
                    />
                  </div>
                )}

                {/* Get App */}
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setSettingsOpen(false);
                    setIsInstallModalOpen(true);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    isObsidian ? "hover:bg-white/5 text-cyan-300" : "hover:bg-slate-100 text-cyan-700"
                  }`}
                >
                  <IconDownload className="w-3.5 h-3.5" />
                  <span>Install App (PWA)</span>
                </button>

                {/* Admin Portal */}
                <Link
                  href="/admin"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setSettingsOpen(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                    isObsidian ? "hover:bg-white/5 text-slate-300" : "hover:bg-slate-100 text-slate-700"
                  }`}
                >
                  <IconShield className="w-3.5 h-3.5" />
                  <span>Admin Portal</span>
                </Link>

                {studentSession && onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setSettingsOpen(false);
                      onSignOut();
                    }}
                    className="w-full flex items-center justify-center px-3 py-2 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer border-t border-white/10 pt-2"
                  >
                    Sign Out
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

    </header>
    {/* PWA Install Modal (outside sticky backdrop-blur header so fixed overlay isn't clipped) */}
    <InstallAppModal
      isOpen={isInstallModalOpen}
      onClose={() => setIsInstallModalOpen(false)}
      isObsidian={isObsidian}
    />
    <LabsModal isOpen={labsOpen} isObsidian={isObsidian} onClose={() => setLabsOpen(false)} />
    <InboxAndChatModal isOpen={chatOpen} isObsidian={isObsidian} studentSession={studentSession} onClose={() => setChatOpen(false)} />
    </>
  );
}
