import { NextResponse } from "next/server";

export const revalidate = 3600; // 1-hour Vercel Edge cache

const POTD_QUERY = `
  query questionOfToday {
    activeDailyCodingChallengeQuestion {
      date
      link
      question {
        title
        titleSlug
        difficulty
      }
    }
  }
`;

export async function GET() {
  try {
    const res = await fetch("https://leetcode.com/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Referer: "https://leetcode.com",
        "User-Agent": "VTU-WhatNow-PotD/1.0",
      },
      body: JSON.stringify({ query: POTD_QUERY }),
      next: { revalidate },
    });

    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: "LeetCode API unavailable" },
        { status: res.status }
      );
    }

    const json = await res.json();
    const challenge = json?.data?.activeDailyCodingChallengeQuestion;
    if (!challenge?.question?.titleSlug) {
      return NextResponse.json(
        { ok: false, error: "Daily challenge not found" },
        { status: 404 }
      );
    }

    const rawLink: string = challenge.link || `/problems/${challenge.question.titleSlug}/`;
    const link = rawLink.startsWith("http") ? rawLink : `https://leetcode.com${rawLink}`;

    return NextResponse.json(
      {
        ok: true,
        date: String(challenge.date || ""),
        link,
        title: String(challenge.question.title || ""),
        titleSlug: String(challenge.question.titleSlug || ""),
        difficulty: String(challenge.question.difficulty || "Medium"),
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=600",
        },
      }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Failed to reach LeetCode" },
      { status: 502 }
    );
  }
}
