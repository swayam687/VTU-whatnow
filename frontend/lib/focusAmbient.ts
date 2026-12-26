/**
 * Deterministic ambient focus presence seeded by the current 10-minute IST bucket.
 * Identical for every user at the same moment and stable across refreshes.
 */

function hashInt(n: number): number {
  let x = (n ^ 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

export function getAmbientFocusCount(date: Date = new Date()): number {
  const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
  const istDate = new Date(istMs);
  const hour = istDate.getUTCHours();
  const bucket10Min = Math.floor(istMs / (10 * 60 * 1000));

  let min = 2;
  let max = 5;

  if (hour >= 3 && hour < 7) {
    // Late night / early morning: quietest
    min = 0;
    max = 2;
  } else if (hour >= 19 || hour < 1) {
    // Prime evening study window
    min = 4;
    max = 8;
  } else {
    // Daytime / 1 AM - 3 AM wind-down
    min = 2;
    max = 5;
  }

  const span = max - min + 1;
  return min + (hashInt(bucket10Min) % span);
}
