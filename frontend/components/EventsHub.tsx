"use client";

import React, { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  AuthSession,
  CampusEvent,
  EventRsvpGroup,
  Student,
  fetchEventRsvps,
  sendEventSquadInvite,
  toggleEventRsvp,
} from "../lib/api";
import Identicon from "./Identicon";
import { sfx } from "../lib/sfx";

interface EventsHubProps {
  students: Student[];
  studentSession: AuthSession | null;
  isObsidian?: boolean;
  onOpenAuth?: () => void;
}

type EventFilter = "All" | "Hackathons" | "Workshops" | "Friends Going" | "Needs Squad";

const FILTERS: EventFilter[] = ["All", "Hackathons", "Workshops", "Friends Going", "Needs Squad"];
const ROLE_TAGS = ["Frontend", "Backend", "AI/ML", "Design", "Any"];

function formatEventDate(raw: string): string {
  if (!raw) return "Upcoming";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function EventsHub({
  students,
  studentSession,
  isObsidian = true,
  onOpenAuth,
}: EventsHubProps) {
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [rsvps, setRsvps] = useState<Record<string, EventRsvpGroup>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<EventFilter>("All");
  const [inviteEvent, setInviteEvent] = useState<CampusEvent | null>(null);
  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [roleChoice, setRoleChoice] = useState<string>("Frontend");

  const loadData = async () => {
    setLoading(true);
    try {
      const [evRes, rsvpRes] = await Promise.all([
        fetch("/api/events/bengaluru").then((r) => r.json()).catch(() => ({ events: [] })),
        fetchEventRsvps().catch(() => ({})),
      ]);
      setEvents(Array.isArray(evRes?.events) ? evRes.events : []);
      setRsvps(rsvpRes || {});
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filtered = useMemo(() => {
    return events.filter((ev) => {
      const group = rsvps[ev.id];
      if (filter === "Hackathons") return ev.category === "Hackathon";
      if (filter === "Workshops") return ev.category === "Workshop";
      if (filter === "Friends Going") return Boolean(group && group.going_count > 0);
      if (filter === "Needs Squad") return Boolean(group && group.squad_count > 0);
      return true;
    });
  }, [events, rsvps, filter]);

  const handleRsvp = async (ev: CampusEvent, status: "GOING" | "LOOKING_FOR_SQUAD") => {
    sfx.playMechanicalClick();
    if (!studentSession?.token) {
      onOpenAuth?.();
      return;
    }
    try {
      await toggleEventRsvp(studentSession.token, ev.id, status, status === "LOOKING_FOR_SQUAD" ? roleChoice : undefined);
      const updated = await fetchEventRsvps().catch(() => rsvps);
      setRsvps(updated);
    } catch {
      // keep UI calm
    }
  };

  const inviteMatches = useMemo(() => {
    const q = inviteQuery.trim().toLowerCase();
    if (!q) return [];
    return students
      .filter((s) => s.usn !== studentSession?.usn && (`${s.name} ${s.usn}`).toLowerCase().includes(q))
      .slice(0, 6);
  }, [students, inviteQuery, studentSession?.usn]);

  const handleSendInvite = async (toUsn: string) => {
    if (!inviteEvent || !studentSession?.token) return;
    setInviteMsg(null);
    try {
      await sendEventSquadInvite(studentSession.token, {
        event_id: inviteEvent.id,
        event_title: inviteEvent.title,
        to_usn: toUsn,
      });
      setInviteMsg(`Invite sent to ${toUsn}.`);
      sfx.playSonar();
    } catch (err: unknown) {
      setInviteMsg(err instanceof Error ? err.message : "Failed to send invite.");
    }
  };

  const cardCls = isObsidian
    ? "rounded-2xl border border-white/10 bg-[#0c0e12]/90 p-4 flex flex-col gap-3"
    : "rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-cyan-500 font-semibold">
            Bengaluru • Free Open Data
          </p>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight mt-0.5">
            Hackathons, Workshops &amp; Squad Finder
          </h1>
          <p className={`text-xs mt-1 ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
            Live free tech events in Bengaluru. See which batchmates are going and team up in one click.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono">
          <span className={isObsidian ? "text-zinc-500" : "text-slate-500"}>Squad role:</span>
          <select
            value={roleChoice}
            onChange={(e) => setRoleChoice(e.target.value)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs outline-none ${
              isObsidian ? "bg-[#0c0e12] border-white/15 text-white" : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            {ROLE_TAGS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const active = filter === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => {
                sfx.playMechanicalClick();
                setFilter(f);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                active
                  ? isObsidian
                    ? "bg-cyan-400 text-slate-950 border-cyan-400"
                    : "bg-slate-900 text-white border-slate-900"
                  : isObsidian
                    ? "bg-white/[0.03] border-white/10 text-zinc-400 hover:text-white"
                    : "bg-white border-slate-200 text-slate-600 hover:text-slate-900"
              }`}
            >
              {f}
            </button>
          );
        })}
      </div>

      {/* Event Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`${cardCls} h-44 animate-pulse`}>
              <div className={`h-4 w-24 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200"}`} />
              <div className={`h-5 w-3/4 rounded ${isObsidian ? "bg-white/10" : "bg-slate-200"}`} />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className={`${cardCls} text-center py-10 text-xs font-mono opacity-60`}>
          No events match this filter right now.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((ev, idx) => {
            const grp = rsvps[ev.id];
            const myUsn = studentSession?.usn?.toUpperCase();
            const isGoing = Boolean(myUsn && grp?.going.some((p) => p.usn.toUpperCase() === myUsn));
            const isSquad = Boolean(myUsn && grp?.looking_for_squad.some((p) => p.usn.toUpperCase() === myUsn));
            const stacked = [...(grp?.going || []), ...(grp?.looking_for_squad || [])].slice(0, 4);

            return (
              <motion.article
                key={ev.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.2) }}
                className={cardCls}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-400 font-semibold">
                      Free
                    </span>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${isObsidian ? "border-white/10 text-zinc-400" : "border-slate-200 text-slate-600"}`}>
                      {ev.category}
                    </span>
                  </div>
                  <span className={`text-[11px] font-mono ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                    {formatEventDate(ev.date)}
                  </span>
                </div>

                <div>
                  <h2 className="font-bold text-sm sm:text-[15px] leading-snug tracking-tight">
                    {ev.title}
                  </h2>
                  <p className={`text-xs mt-1 truncate ${isObsidian ? "text-zinc-400" : "text-slate-500"}`}>
                    {ev.venue}
                  </p>
                </div>

                {/* Stacked Batchmate Avatars */}
                {stacked.length > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="flex -space-x-2">
                      {stacked.map((p) => (
                        <div key={p.usn} title={`${p.name} (${p.status === "LOOKING_FOR_SQUAD" ? `Needs squad • ${p.role_tag || "Any"}` : "Going"})`}>
                          <Identicon usn={p.usn} percentage={80} totalBacklogs={0} customPixelArt={p.avatar_pixel_art} size={24} />
                        </div>
                      ))}
                    </div>
                    <span className={`text-[11px] font-mono ${isObsidian ? "text-zinc-400" : "text-slate-600"}`}>
                      {grp?.going_count || 0} going
                      {(grp?.squad_count || 0) > 0 ? ` • ${grp.squad_count} need squad` : ""}
                    </span>
                  </div>
                )}

                {/* Actions */}
                <div className="mt-auto pt-2 flex flex-wrap items-center gap-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => handleRsvp(ev, "GOING")}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      isGoing
                        ? "bg-emerald-500 text-slate-950 border-emerald-500"
                        : isObsidian
                          ? "border-white/15 text-zinc-200 hover:border-emerald-400"
                          : "border-slate-300 text-slate-800 hover:border-slate-900"
                    }`}
                  >
                    {isGoing ? "Going" : "I'm Going"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRsvp(ev, "LOOKING_FOR_SQUAD")}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      isSquad
                        ? "bg-cyan-400 text-slate-950 border-cyan-400"
                        : isObsidian
                          ? "border-white/15 text-zinc-200 hover:border-cyan-400"
                          : "border-slate-300 text-slate-800 hover:border-slate-900"
                    }`}
                  >
                    {isSquad ? "Seeking Squad" : "Find Squad"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!studentSession?.token) {
                        onOpenAuth?.();
                        return;
                      }
                      setInviteEvent(ev);
                      setInviteQuery("");
                      setInviteMsg(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                      isObsidian ? "border-white/10 text-zinc-400 hover:text-white" : "border-slate-200 text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Invite Friend
                  </button>
                  <a
                    href={ev.registerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto text-[11px] font-mono font-semibold text-cyan-400 hover:underline whitespace-nowrap"
                  >
                    Read More &amp; Register ↗
                  </a>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      {/* Invite Friend Modal */}
      <AnimatePresence>
        {inviteEvent && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className={`w-full max-w-sm rounded-2xl border p-5 space-y-3 shadow-2xl ${
                isObsidian ? "bg-[#0c0e12] border-white/15 text-white" : "bg-white border-slate-200 text-slate-900"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-mono uppercase text-cyan-400">Invite Batchmate</p>
                  <h3 className="text-sm font-bold leading-snug mt-0.5">{inviteEvent.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInviteEvent(null)}
                  className="text-xs font-mono opacity-60 hover:opacity-100 cursor-pointer"
                >
                  Close
                </button>
              </div>
              <input
                type="text"
                value={inviteQuery}
                onChange={(e) => setInviteQuery(e.target.value)}
                placeholder="Search name or USN..."
                autoFocus
                className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                  isObsidian ? "bg-white/[0.04] border-white/15 text-white" : "bg-slate-50 border-slate-200 text-slate-900"
                }`}
              />
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {inviteMatches.map((m) => (
                  <button
                    key={m.usn}
                    type="button"
                    onClick={() => handleSendInvite(m.usn)}
                    className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between text-xs cursor-pointer ${
                      isObsidian ? "border-white/10 hover:border-cyan-400" : "border-slate-200 hover:border-slate-900"
                    }`}
                  >
                    <span className="font-semibold truncate">{m.name}</span>
                    <span className="font-mono text-[10px] opacity-60 shrink-0 ml-2">{m.usn}</span>
                  </button>
                ))}
              </div>
              {inviteMsg && <p className="text-xs font-mono text-emerald-400">{inviteMsg}</p>}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
