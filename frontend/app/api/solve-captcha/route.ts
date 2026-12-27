import { NextRequest, NextResponse } from "next/server";
import dns from "node:dns";

// This machine's Node resolver black-holes the connection on its default
// address order; forcing IPv4 first makes outbound fetch work.
dns.setDefaultResultOrder("ipv4first");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const OCR_BASE = process.env.CAPTCHA_OCR_URL ?? "https://debugging-fyww.onrender.com";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET() {
  try {
    await fetch(`${OCR_BASE}/docs`, {
      cache: "no-store",
      signal: AbortSignal.timeout(58_000),
    });
  } catch {
    /* a failed ping still wakes the container */
  }
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  let body: { image_b64?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON" }, { status: 400 });
  }

  const b64 = body.image_b64?.replace(/^data:image\/\w+;base64,/, "");
  if (!b64) return NextResponse.json({ detail: "image_b64 required" }, { status: 400 });

  let lastDetail = "Solver unreachable";

  // Two attempts: Render's proxy 502s while a container boots.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${OCR_BASE}/predict-b64`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_b64: b64 }),
        signal: AbortSignal.timeout(attempt === 0 ? 18_000 : 8_000),
      });

      if (res.status === 502 || res.status === 503 || res.status === 504) {
        lastDetail = `Solver returned ${res.status} - container still booting`;
        if (attempt === 0) await sleep(2_000);
        continue;
      }

      const data = await res.json().catch(() => null);
      if (!data) {
        lastDetail = `Solver returned non-JSON (HTTP ${res.status})`;
        if (attempt === 0) await sleep(2_000);
        continue;
      }
      return NextResponse.json(data, { status: res.status });
    } catch (err) {
      const cause = (err as { cause?: { message?: string } })?.cause?.message;
      lastDetail = cause ? `${(err as Error).message}: ${cause}` : String(err);
      if (attempt === 0) await sleep(2_000);
    }
  }

  console.error("[solve-captcha]", lastDetail);
  return NextResponse.json({ detail: lastDetail }, { status: 502 });
}
