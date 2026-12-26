import { NextRequest, NextResponse } from "next/server";

export const revalidate = 21600; // 6-hour Vercel cache

const LEETCODE_QUERY = `
  query userRadar($username: String!) {
    matchedUser(username: $username) {
      username
      profile { ranking }
      submitStats {
        acSubmissionNum {
          difficulty
          count
        }
      }
    }
    recentAcSubmissionList(username: $username, limit: 15) {
      title
      titleSlug
      timestamp
    }
  }
`;

export async function GET(req: NextRequest) {
  const user = (req.nextUrl.searchParams.get("user") || "").trim().replace(/^@/, "");
  if (!user || !/^[A-Za-z0-9_-]{1,40}$/.test(user)) {
    return NextResponse.json({ ok: false, error: "Invalid LeetCode username" }, { status: 400 });
  }

  try {
    const res = await fetch("https://leetcode.com/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Referer: "https://leetcode.com",
        "User-Agent": "VTU-WhatNow-Radar/1.0",
      },
      body: JSON.stringify({ query: LEETCODE_QUERY, variables: { username: user } }),
      next: { revalidate },
    });

    if (!res.ok) {
      return NextResponse.json({ ok: false, error: "LeetCode API unavailable" }, { status: res.status });
    }

    const json = await res.json();
    const matched = json?.data?.matchedUser;
    if (!matched) {
      return NextResponse.json({ ok: false, error: "LeetCode user not found" }, { status: 404 });
    }

    const ac: Array<{ difficulty: string; count: number }> =
      matched?.submitStats?.acSubmissionNum || [];
    const pick = (d: string) => Number(ac.find((x) => x.difficulty === d)?.count || 0);

    const recent = (Array.isArray(json?.data?.recentAcSubmissionList)
      ? json.data.recentAcSubmissionList
      : []
    ).map((s: { title?: string; titleSlug?: string; timestamp?: string }) => ({
      title: s.title || "",
      slug: s.titleSlug || "",
      url: s.titleSlug ? `https://leetcode.com/problems/${s.titleSlug}/` : "https://leetcode.com",
      timestamp: s.timestamp ? Number(s.timestamp) * 1000 : 0,
    }));

    return NextResponse.json(
      {
        ok: true,
        username: matched.username,
        ranking: Number(matched?.profile?.ranking || 0),
        totalSolved: pick("All"),
        easySolved: pick("Easy"),
        mediumSolved: pick("Medium"),
        hardSolved: pick("Hard"),
        recentSubmissions: recent,
      },
      { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=3600" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "Failed to reach LeetCode" }, { status: 502 });
  }
}
