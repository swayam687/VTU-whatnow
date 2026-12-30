import { getActiveBatchOrDefault, getBatchApiUrl, getBatchRenderApiUrl } from "./batches";

const RENDER_FALLBACK_KEY = "vtu_render_playwright_fallback";

/** Core fast API base (Vercel Python for 1RM25 once configured; Render for 1RM26). */
export function getCoreApiBase(): string {
  return getBatchApiUrl(getActiveBatchOrDefault());
}

/** Render backup API base (Admin Batch Scraper, Playwright fallback, and >4.5MB uploads). */
export function getRenderApiBase(): string {
  return getBatchRenderApiUrl(getActiveBatchOrDefault());
}

/** True when the active batch's core API is hosted on Vercel (zero-sleep). */
export function isUsingVercelCoreApi(): boolean {
  const base = getCoreApiBase().toLowerCase();
  return base.includes(".vercel.app") || base === "";
}

/** Cached flag synced from GET /api/settings/public (`vtu_use_render_playwright`). */
export function isRenderFallbackForced(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(RENDER_FALLBACK_KEY) === "true";
  } catch {
    return false;
  }
}

export function setRenderFallbackForced(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(RENDER_FALLBACK_KEY, enabled ? "true" : "false");
  } catch {
    // ignore
  }
}

/** Routes VTU CAPTCHA endpoints to Vercel (fast HTTP) normally, or Render when Admin toggles fallback ON. */
export function getCaptchaApiBase(): string {
  if (getActiveBatchOrDefault() === "1RM25" && isRenderFallbackForced()) {
    return getRenderApiBase();
  }
  return getCoreApiBase();
}

/** Uploads >4.5MB stay on Render to bypass Vercel's serverless body size limit. */
export function getUploadApiBase(): string {
  return getRenderApiBase();
}
