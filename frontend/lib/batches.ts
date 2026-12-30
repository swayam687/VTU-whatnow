export type BatchId = "1RM25" | "1RM26";

export interface BatchConfig {
  id: BatchId;
  label: string;
  shortLabel: string;
  year: string;
  description: string;
  apiUrl: string;
}

function resolveSeniorsApiUrl(): string {
  // Prefer zero-sleep Vercel Python API for 1RM25 when configured
  if (process.env.NEXT_PUBLIC_VERCEL_API_URL_1RM25) {
    return process.env.NEXT_PUBLIC_VERCEL_API_URL_1RM25.replace(/\/+$/, "");
  }
  if (process.env.NEXT_PUBLIC_API_URL_1RM25) {
    return process.env.NEXT_PUBLIC_API_URL_1RM25.replace(/\/+$/, "");
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname || "localhost";
    if (host === "localhost" || host === "127.0.0.1") {
      return `http://${host}:8000`;
    }
  }
  return "https://vtu-whatnow.onrender.com";
}

function resolveSeniorsRenderApiUrl(): string {
  if (process.env.NEXT_PUBLIC_RENDER_API_URL_1RM25) {
    return process.env.NEXT_PUBLIC_RENDER_API_URL_1RM25.replace(/\/+$/, "");
  }
  if (process.env.NEXT_PUBLIC_RENDER_API_URL) {
    return process.env.NEXT_PUBLIC_RENDER_API_URL.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname || "localhost";
    if (host === "localhost" || host === "127.0.0.1") {
      return `http://${host}:8000`;
    }
  }
  return "https://vtu-whatnow.onrender.com";
}

function resolveJuniorsApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL_1RM26 || "https://vtu-whatnow-25.onrender.com";
}

export const BATCH_CONFIGS: Record<BatchId, BatchConfig> = {
  "1RM25": {
    id: "1RM25",
    label: "2025 Batch (Seniors)",
    shortLabel: "1RM25 • Seniors",
    year: "2025",
    description: "Sem 3+ results, branch rankings & 2025 scheme resources",
    get apiUrl() {
      return resolveSeniorsApiUrl();
    },
  },
  "1RM26": {
    id: "1RM26",
    label: "2026 Batch (Juniors)",
    shortLabel: "1RM26 • Juniors",
    year: "2026",
    description: "1st year results, branch rankings & junior portal",
    get apiUrl() {
      return resolveJuniorsApiUrl();
    },
  },
};

export const BATCH_LIST: BatchConfig[] = [BATCH_CONFIGS["1RM25"], BATCH_CONFIGS["1RM26"]];

export const ACTIVE_BATCH_STORAGE_KEY = "vtu_active_batch";

export function isValidBatchId(value: string | null | undefined): value is BatchId {
  return value === "1RM25" || value === "1RM26";
}

export function getActiveBatch(): BatchId | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_BATCH_STORAGE_KEY);
    if (raw) {
      const upper = raw.trim().toUpperCase();
      if (isValidBatchId(upper)) return upper;
    }
  } catch {
    // ignore
  }
  return null;
}

export function getActiveBatchOrDefault(): BatchId {
  return getActiveBatch() || "1RM25";
}

export function setActiveBatch(batch: BatchId): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_BATCH_STORAGE_KEY, batch);
    window.dispatchEvent(new CustomEvent("vtu:batch-changed", { detail: batch }));
  } catch {
    // ignore
  }
}

export function detectBatchFromUsn(input: string): BatchId | null {
  const clean = (input || "").trim().toUpperCase();
  if (clean.startsWith("1RM26")) return "1RM26";
  if (clean.startsWith("1RM25")) return "1RM25";
  return null;
}

export function getBatchApiUrl(batch?: BatchId | null): string {
  const target = batch || getActiveBatchOrDefault();
  return BATCH_CONFIGS[target].apiUrl;
}

/**
 * Always returns the Render backend URL (used for Admin Batch Scraper,
 * Playwright Chromium fallback when Admin toggles it ON, and >4.5MB file uploads).
 * Leaves 1RM26 untouched.
 */
export function getBatchRenderApiUrl(batch?: BatchId | null): string {
  const target = batch || getActiveBatchOrDefault();
  if (target === "1RM26") return resolveJuniorsApiUrl();
  return resolveSeniorsRenderApiUrl();
}
