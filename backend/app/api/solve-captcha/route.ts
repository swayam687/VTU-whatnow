import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const OCR_BASE = process.env.CAPTCHA_OCR_URL ?? "https://debugging-fyww.onrender.com";

// Warm ping. Render cold starts are 30-60s and the captcha dies at 60s,
// so this fires when the modal opens, long before an image exists.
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

    try {
        const res = await fetch(`${OCR_BASE}/predict-b64`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image_b64: b64 }),
            signal: AbortSignal.timeout(58_000),
        });
        const data = await res.json().catch(() => ({}));
        return NextResponse.json(data, { status: res.status });
    } catch (err) {
        return NextResponse.json(
            { detail: err instanceof Error ? err.message : "Solver unreachable" },
            { status: 502 }
        );
    }
}