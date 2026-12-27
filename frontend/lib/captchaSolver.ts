export interface SolveResult {
  text: string;
  confidence: number;
  length: number;
}

let warmPromise: Promise<void> | null = null;

/** Fire-and-forget container wake. Idempotent per page load. */
export function warmCaptchaSolver(): void {
  if (warmPromise) return;
  warmPromise = fetch("/api/solve-captcha", { cache: "no-store" })
    .then(() => undefined)
    .catch(() => undefined);
}

/**
 * 30s cap: the captcha expires at 60s and the student still has to review and
 * submit. A slow answer is worthless, so fail fast and let them type.
 */
export async function solveCaptcha(base64: string, timeoutMs = 30_000): Promise<SolveResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch("/api/solve-captcha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_b64: base64 }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || `HTTP ${res.status}`);
    }
    const data = await res.json();
    return {
      text: String(data.text ?? ""),
      confidence: Number(data.confidence ?? 0),
      length: Number(data.length ?? 0),
    };
  } finally {
    clearTimeout(timer);
  }
}
