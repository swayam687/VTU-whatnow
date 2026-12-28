"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  AuthSession,
  ChatMessageItem,
  InboxItem,
  fetchChatMessages,
  fetchStudentInbox,
  getStoredStudentToken,
  markInboxRead,
  sendChatMessage,
} from "../lib/api";
import { sfx } from "../lib/sfx";

interface InboxAndChatModalProps {
  isOpen: boolean;
  isObsidian?: boolean;
  studentSession?: AuthSession | null;
  onClose: () => void;
}

const CARD_GAME_URL = "https://cardverse-v2.onrender.com";
const CARD_GAME_MSG = "I am on the card game! Hop on and join the room — it is public.";

export default function InboxAndChatModal({
  isOpen,
  isObsidian = true,
  studentSession,
  onClose,
}: InboxAndChatModalProps) {
  const [tab, setTab] = useState<"chat" | "inbox">("chat");
  const [room, setRoom] = useState<"ALL" | "BRANCH">("ALL");
  const [displayMode, setDisplayMode] = useState<"NAME" | "BRANCH" | "ANON">("NAME");
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [chatEnabled, setChatEnabled] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatErr, setChatErr] = useState<string | null>(null);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);

  const activeRoomKey = room === "ALL" ? "ALL" : (studentSession?.branch || "ALL").toUpperCase();

  const loadChat = async () => {
    const res = await fetchChatMessages(activeRoomKey);
    setChatEnabled(res.enabled);
    setMessages(res.messages);
  };

  const loadInbox = async () => {
    const token = studentSession?.token || getStoredStudentToken();
    if (!token) return;
    setInboxLoading(true);
    try {
      const res = await fetchStudentInbox(token);
      setInbox(res.items);
      if (res.unread_count > 0) {
        await markInboxRead(token);
      }
    } finally {
      setInboxLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (tab === "chat") {
      loadChat();
      const poll = () => {
        if (!document.hidden) loadChat();
      };
      const onVisibility = () => {
        if (!document.hidden) loadChat();
      };
      const iv = setInterval(poll, 4000);
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        clearInterval(iv);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    } else {
      loadInbox();
    }
  }, [isOpen, tab, activeRoomKey]);

  const handleSend = async (textOverride?: string, linkOverride?: string) => {
    const text = (textOverride ?? draft).trim();
    if (!text || sending) return;
    const token = studentSession?.token || getStoredStudentToken();
    if (!token) {
      setChatErr("Sign in with your USN to send messages.");
      return;
    }
    setSending(true);
    setChatErr(null);
    sfx.playMechanicalClick();
    try {
      const created = await sendChatMessage(token, {
        room: activeRoomKey,
        display_mode: displayMode,
        message: text,
        link_url: linkOverride,
      });
      setMessages((prev) => [...prev, created]);
      if (!textOverride) setDraft("");
    } catch (err: unknown) {
      setChatErr(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 340, damping: 28 }}
            className={`w-full max-w-lg max-h-[86vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
              isObsidian ? "bg-[#0c0e12] border-white/12 text-white" : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            {/* Header */}
            <div className={`px-4 py-3.5 border-b flex items-center justify-between gap-2 ${isObsidian ? "border-white/10" : "border-slate-200"}`}>
              <div className="flex items-center gap-1 p-1 rounded-xl border border-white/10 bg-white/[0.03]">
                {(["chat", "inbox"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setTab(t);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      tab === t
                        ? "bg-cyan-400 text-slate-950"
                        : isObsidian
                          ? "text-zinc-400 hover:text-white"
                          : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {t === "chat" ? "Live Chat" : "Inbox"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 rounded-lg text-xs font-mono border border-white/10 opacity-75 hover:opacity-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            {tab === "inbox" ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {!(studentSession?.token || getStoredStudentToken()) ? (
                  <p className="text-xs font-mono text-center py-8 opacity-60">
                    Sign in with your USN to view invites.
                  </p>
                ) : inboxLoading ? (
                  <p className="text-xs font-mono text-center py-8 opacity-60 animate-pulse">
                    Loading inbox...
                  </p>
                ) : inbox.length === 0 ? (
                  <p className="text-xs font-mono text-center py-8 opacity-60">
                    No invites yet — event, card-game &amp; bunk invites will show up here.
                  </p>
                ) : (
                  inbox.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 space-y-1.5 ${
                        isObsidian ? "border-white/10 bg-white/[0.02]" : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                          {item.direction === "sent" ? "Sent • " : ""}
                          {item.kind === "card_game" ? "Card Game" : item.kind === "bunk" ? "Bunk Check" : "Event Invite"}
                        </span>
                        <span className="text-[10px] font-mono opacity-60 flex items-center gap-1.5">
                          <span>
                            {item.from_name}{item.from_branch ? ` • ${item.from_branch}` : ""}
                          </span>
                          {item.direction === "sent" && (
                            <span className={item.read_at ? "text-emerald-400 font-bold" : "text-zinc-500"}>
                              {item.read_at ? "✓✓ Seen" : "✓ Sent"}
                            </span>
                          )}
                        </span>
                      </div>
                      <p className="text-xs font-medium leading-snug">{item.title}</p>
                      {item.link_url && (
                        <a
                          href={item.link_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-[11px] font-mono font-semibold text-emerald-400 hover:underline"
                        >
                          Join Room ↗
                        </a>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                {/* Room & Identity Bar */}
                <div className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono ${isObsidian ? "border-white/10 bg-white/[0.02]" : "border-slate-100 bg-slate-50"}`}>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setRoom("ALL")}
                      className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                        room === "ALL" ? "border-cyan-400 bg-cyan-400/15 text-cyan-400" : "border-white/10 opacity-60"
                      }`}
                    >
                      Whole College
                    </button>
                    {studentSession?.branch && (
                      <button
                        type="button"
                        onClick={() => setRoom("BRANCH")}
                        className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                          room === "BRANCH" ? "border-cyan-400 bg-cyan-400/15 text-cyan-400" : "border-white/10 opacity-60"
                        }`}
                      >
                        {studentSession.branch} Only
                      </button>
                    )}
                  </div>
                  <select
                    value={displayMode}
                    onChange={(e) => setDisplayMode(e.target.value as "NAME" | "BRANCH" | "ANON")}
                    className={`px-2 py-0.5 rounded-md border text-[11px] outline-none ${
                      isObsidian ? "bg-[#0c0e12] border-white/15 text-white" : "bg-white border-slate-200 text-slate-900"
                    }`}
                  >
                    <option value="NAME">Show Name</option>
                    <option value="BRANCH">Branch Only</option>
                    <option value="ANON">Anonymous (hidden from admin)</option>
                  </select>
                </div>

                {/* Messages */}
                <div className="flex-1 overflow-y-auto p-4 space-y-2.5 min-h-[220px]">
                  {!chatEnabled && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-mono text-amber-400">
                      Live chat is currently paused by the admin.
                    </div>
                  )}
                  {messages.length === 0 ? (
                    <p className="text-xs font-mono text-center py-8 opacity-50">
                      No messages in {activeRoomKey} yet. Say hi or invite friends to the card game!
                    </p>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-xl border px-3 py-2 space-y-1 ${
                          m.display_mode === "ANON"
                            ? isObsidian
                              ? "border-white/10 bg-white/[0.03]"
                              : "border-slate-200 bg-slate-50"
                            : isObsidian
                              ? "border-cyan-500/20 bg-cyan-500/[0.05]"
                              : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                          <span className={m.display_mode === "ANON" ? "text-zinc-400" : "text-cyan-400 font-semibold"}>
                            {m.sender_label}
                          </span>
                          <span className="opacity-45">
                            {m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed break-words">{m.message}</p>
                        {m.link_url && (
                          <a
                            href={m.link_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-block text-[11px] font-mono font-semibold text-emerald-400 hover:underline"
                          >
                            {m.link_url.includes("cardverse") ? "Join Card Game Room ↗" : "Open Link ↗"}
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* Built-in Card Game Preset + Composer */}
                <div className={`p-3 border-t space-y-2 ${isObsidian ? "border-white/10" : "border-slate-200"}`}>
                  <button
                    type="button"
                    disabled={!chatEnabled || sending}
                    onClick={() => handleSend(CARD_GAME_MSG, CARD_GAME_URL)}
                    className="w-full py-1.5 px-3 rounded-lg text-[11px] font-mono font-semibold border border-emerald-500/35 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50 transition-colors cursor-pointer text-left truncate"
                  >
                    Quick drop: &ldquo;{CARD_GAME_MSG}&rdquo; ↗
                  </button>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft}
                      disabled={!chatEnabled}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder={
                        !chatEnabled
                          ? "Chat paused by admin"
                          : displayMode === "ANON"
                            ? "Message anonymously..."
                            : "Type a message..."
                      }
                      maxLength={400}
                      className={`flex-1 px-3 py-2 rounded-xl border text-xs outline-none ${
                        isObsidian ? "bg-white/[0.04] border-white/15 text-white" : "bg-slate-50 border-slate-200 text-slate-900"
                      }`}
                    />
                    <button
                      type="button"
                      disabled={!chatEnabled || sending || !draft.trim()}
                      onClick={() => handleSend()}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-950 cursor-pointer"
                    >
                      Send
                    </button>
                  </div>
                  {chatErr && <p className="text-[11px] font-mono text-amber-400">{chatErr}</p>}
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
