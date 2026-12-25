import { NextResponse } from "next/server";

export const revalidate = 21600; // 6-hour Vercel Edge cache

export interface NormalizedEvent {
  id: string;
  title: string;
  date: string;
  venue: string;
  category: "Hackathon" | "Workshop" | "Meetup";
  isFree: boolean;
  registerUrl: string;
}

function classifyCategory(title: string): "Hackathon" | "Workshop" | "Meetup" {
  const t = title.toLowerCase();
  if (t.includes("hack") || t.includes("buildathon") || t.includes("codeathon")) return "Hackathon";
  if (t.includes("workshop") || t.includes("bootcamp") || t.includes("hands-on") || t.includes("lab")) return "Workshop";
  return "Meetup";
}

function makeEventId(url: string, fallbackTitle: string): string {
  const slug = url.split("/events/")[1]?.split(/[?#]/)[0]?.replace(/\/$/, "");
  if (slug) return slug.slice(0, 120);
  return fallbackTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
}

export async function GET() {
  try {
    const res = await fetch("https://techsnap.in/events/city/bangalore/free-events", {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; VTUWhatNow/1.0)" },
      next: { revalidate },
    });
    if (!res.ok) {
      return NextResponse.json({ ok: false, events: [], error: "Techsnap feed unavailable" }, { status: 502 });
    }
    const html = await res.text();
    const matches = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];

    const events: NormalizedEvent[] = [];
    const seen = new Set<string>();

    for (const tag of matches) {
      const inner = tag.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "").trim();
      try {
        const parsed = JSON.parse(inner);
        const graph: Array<Record<string, unknown>> = Array.isArray(parsed?.["@graph"])
          ? parsed["@graph"]
          : [parsed];
        for (const node of graph) {
          if (node?.["@type"] !== "ItemList" || !Array.isArray(node.itemListElement)) continue;
          for (const entry of node.itemListElement as Array<Record<string, unknown>>) {
            const item = (entry?.item || entry) as Record<string, unknown>;
            const title = String(item?.name || "").trim();
            const registerUrl = String(item?.url || "").trim();
            if (!title || !registerUrl || seen.has(registerUrl)) continue;
            seen.add(registerUrl);
            const loc = item?.location as Record<string, unknown> | undefined;
            const venue = String(loc?.name || "Bengaluru, India").trim();
            const date = String(item?.startDate || "").trim();
            events.push({
              id: makeEventId(registerUrl, title),
              title,
              date,
              venue,
              category: classifyCategory(title),
              isFree: true,
              registerUrl,
            });
          }
        }
      } catch {
        // skip malformed JSON-LD block
      }
    }

    return NextResponse.json(
      { ok: true, count: events.length, events },
      { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=3600" } }
    );
  } catch {
    return NextResponse.json({ ok: false, events: [], error: "Failed to load events feed" }, { status: 502 });
  }
}
