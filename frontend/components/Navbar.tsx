"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { sfx } from "../lib/sfx";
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
              className="w-4 h-4 sm:w-4.5 sm:h-4.5 absolute"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.2}
                d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14zm-4 6v-7.5"
              />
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

        {/* Right Actions: Labs Badge + Single USN/Batch Badge + Settings Dropdown */}
        <div className="flex items-center gap-2 text-xs shrink-0">
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setChatOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              isObsidian
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                : "border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setLabsOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              isObsidian
                ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20"
                : "border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            Labs
          </button>
          {studentSession ? (
            <button
              onClick={() => {
                sfx.playMechanicalClick();
                onOpenAuth?.();
              }}
              title={`Signed in as ${studentSession.name} (${studentSession.usn})`}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold transition-all shrink-0 cursor-pointer ${
                isObsidian
                  ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20"
                  : "bg-cyan-50 border-cyan-200 text-cyan-800 hover:bg-cyan-100"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
              <span className="font-mono font-bold tracking-wide">{studentSession.usn}</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              {activeBatch && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setSettingsOpen((v) => !v);
                  }}
                  title="Active Batch (open settings to switch)"
                  className={`px-2.5 py-1.5 rounded-xl border font-mono text-[11px] font-bold tracking-wider transition-all cursor-pointer ${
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
                className={`absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border p-2 shadow-2xl backdrop-blur-xl z-50 space-y-1 animate-in fade-in zoom-in-95 duration-150 ${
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

      {/* PWA Install Modal */}
      <InstallAppModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
        isObsidian={isObsidian}
      />
    </header>
    <LabsModal isOpen={labsOpen} isObsidian={isObsidian} onClose={() => setLabsOpen(false)} />
    <InboxAndChatModal isOpen={chatOpen} isObsidian={isObsidian} studentSession={studentSession} onClose={() => setChatOpen(false)} />
    </>
  );
}
