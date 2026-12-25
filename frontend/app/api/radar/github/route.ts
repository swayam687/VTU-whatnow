import { NextRequest, NextResponse } from "next/server";

export const revalidate = 21600; // 6-hour Vercel cache

interface GitHubRepo {
  language?: string | null;
  stargazers_count?: number;
}

interface GitHubEvent {
  type?: string;
  repo?: { name?: string };
  created_at?: string;
  payload?: { commits?: Array<{ message?: string }>; action?: string };
}

interface ContributionDay {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export async function GET(req: NextRequest) {
  const user = (req.nextUrl.searchParams.get("user") || "").trim().replace(/^@/, "");
  if (!user || !/^[A-Za-z0-9-]{1,39}$/.test(user)) {
    return NextResponse.json({ ok: false, error: "Invalid GitHub username" }, { status: 400 });
  }

  const headers: HeadersInit = {
    Accept: "application/vnd.github+json",
    "User-Agent": "VTU-WhatNow-Radar/1.0",
  };

  try {
    const profileRes = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}`, {
      headers,
      next: { revalidate },
    });
    if (profileRes.status === 404) {
      return NextResponse.json({ ok: false, error: "GitHub user not found" }, { status: 404 });
    }
    if (!profileRes.ok) {
      return NextResponse.json({ ok: false, error: "GitHub API unavailable" }, { status: profileRes.status });
    }
    const profile = await profileRes.json();

    const [reposRes, contribRes, eventsRes] = await Promise.all([
      fetch(`https://api.github.com/users/${encodeURIComponent(user)}/repos?per_page=30&sort=updated`, {
        headers,
        next: { revalidate },
      }).catch(() => null),
      fetch(`https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(user)}?y=last`, {
        next: { revalidate },
      }).catch(() => null),
      fetch(`https://api.github.com/users/${encodeURIComponent(user)}/events/public?per_page=5`, {
        headers,
        next: { revalidate },
      }).catch(() => null),
    ]);

    // Auto Tech Stack: top 3 languages across recent 30 repos + total stars
    let topLanguages: string[] = [];
    let totalStars = 0;
    if (reposRes && reposRes.ok) {
      const repos: GitHubRepo[] = await reposRes.json();
      const counts: Record<string, number> = {};
      for (const r of repos || []) {
        if (r.language) counts[r.language] = (counts[r.language] || 0) + 1;
        totalStars += Number(r.stargazers_count || 0);
      }
      topLanguages = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([lang]) => lang);
    }

    // Contribution grid + 30-day commit total
    let contributions: ContributionDay[] = [];
    let commits30d = 0;
    let totalLastYear = 0;
    if (contribRes && contribRes.ok) {
      const data = await contribRes.json();
      const days: ContributionDay[] = Array.isArray(data?.contributions) ? data.contributions : [];
      contributions = days.slice(-140); // last ~20 weeks for compact heatmap
      totalLastYear = Number(data?.total?.lastYear || 0);
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      commits30d = days.reduce((sum, d) => {
        const ts = Date.parse(d.date);
        return !Number.isNaN(ts) && ts >= cutoff ? sum + (Number(d.count) || 0) : sum;
      }, 0);
    }

    // Recent public push/PR activity
    let recentActivity: Array<{ type: string; repo: string; detail: string; createdAt: string }> = [];
    if (eventsRes && eventsRes.ok) {
      const events: GitHubEvent[] = await eventsRes.json();
      recentActivity = (Array.isArray(events) ? events : []).slice(0, 5).map((ev) => ({
        type: ev.type || "Event",
        repo: ev.repo?.name || "",
        detail:
          ev.type === "PushEvent"
            ? ev.payload?.commits?.[0]?.message || `Pushed ${ev.payload?.commits?.length || 1} commit(s)`
            : ev.type === "PullRequestEvent"
              ? `${ev.payload?.action || "updated"} pull request`
              : (ev.type || "Activity").replace("Event", ""),
        createdAt: ev.created_at || "",
      }));
    }

    return NextResponse.json(
      {
        ok: true,
        profile: {
          login: profile.login,
          name: profile.name || profile.login,
          avatarUrl: profile.avatar_url || "",
          bio: profile.bio || "",
          publicRepos: Number(profile.public_repos || 0),
          followers: Number(profile.followers || 0),
          url: profile.html_url || `https://github.com/${profile.login}`,
        },
        topLanguages,
        totalStars,
        contributions,
        commits30d,
        totalLastYear,
        recentActivity,
      },
      { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=3600" } }
    );
  } catch {
    return NextResponse.json({ ok: false, error: "Failed to reach GitHub API" }, { status: 502 });
  }
}
