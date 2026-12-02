const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function clampRemainingPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function formatRemainingPercent(remainingPercent: number): string {
  return `${clampRemainingPercent(remainingPercent)}% left`;
}

export function formatTimeUntilReset(
  resetsAt: string | null,
  nowMs = Date.now(),
): string | null {
  if (!resetsAt) {
    return null;
  }

  const targetMs = Date.parse(resetsAt);
  if (!Number.isFinite(targetMs)) {
    return null;
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return null;
  }

  if (diffMs >= DAY_MS) {
    const days = Math.floor(diffMs / DAY_MS);
    const hours = Math.floor((diffMs % DAY_MS) / HOUR_MS);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }

  if (diffMs >= HOUR_MS) {
    const hours = Math.floor(diffMs / HOUR_MS);
    const minutes = Math.floor((diffMs % HOUR_MS) / MINUTE_MS);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }

  if (diffMs >= MINUTE_MS) {
    return `${Math.floor(diffMs / MINUTE_MS)}m`;
  }

  return "<1m";
}
