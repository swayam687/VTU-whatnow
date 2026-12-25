import { NextRequest, NextResponse } from "next/server";

export const revalidate = 21600; // 6-hour Vercel cache

export async function GET(req: NextRequest) {
  const user = (req.nextUrl.searchParams.get("user") || "").trim().replace(/^@/, "");
  if (!user || !/^[A-Za-z0-9._-]{1,40}$/.test(user)) {
    return NextResponse.json({ ok: false, error: "Invalid Codeforces handle" }, { status: 400 });
  }

  try {
    const res = await fetch(
      `https://codeforces.com/api/user.info?handles=${encodeURIComponent(user)}`,
      { next: { revalidate } }
    );
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: "Codeforces API unavailable" }, { status: res.status });
    }
    const json = await res.json();
    const info = json?.status === "OK" ? json?.result?.[0] : null;
    if (!info) {
      return NextResponse.json({ ok: false, error: "Codeforces user not found" }, { status: 404 });
    }

    return NextResponse.json(
      {
        ok: true,
        handle: info.handle,
        rating: Number(info.rating || 0),
        maxRating: Number(info.maxRating || 0),
        rank: info.rank || "unrated",
        maxRank: info.maxRank || "unrated",
      },
      { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=3600" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "Failed to reach Codeforces" }, { status: 502 });
  }
}
