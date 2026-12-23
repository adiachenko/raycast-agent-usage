import { LimitWindow, ProviderId, ProviderSnapshot } from "./types";

export const CACHE_TTL_MS = 60_000;

export interface CacheStore {
  get(key: string): string | undefined;
  set(key: string, data: string): void;
}

function cacheKey(providerId: ProviderId): string {
  return `limits:v1:${providerId}`;
}

function isValidWindow(value: unknown): value is LimitWindow {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.remainingPercent === "number" &&
    Number.isFinite(record.remainingPercent) &&
    (record.resetsAt === null || typeof record.resetsAt === "string")
  );
}

function isValidSnapshot(
  value: unknown,
  providerId: ProviderId,
): value is ProviderSnapshot {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.providerId === providerId &&
    typeof record.providerName === "string" &&
    typeof record.fetchedAt === "number" &&
    Number.isFinite(record.fetchedAt) &&
    (record.session === null || isValidWindow(record.session)) &&
    (record.weekly === null || isValidWindow(record.weekly)) &&
    (record.monthly === undefined || isValidWindow(record.monthly))
  );
}

export function readCachedSnapshot(
  store: CacheStore,
  providerId: ProviderId,
): ProviderSnapshot | null {
  const raw = store.get(cacheKey(providerId));
  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidSnapshot(parsed, providerId) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCachedSnapshot(
  store: CacheStore,
  snapshot: ProviderSnapshot,
): void {
  store.set(cacheKey(snapshot.providerId), JSON.stringify(snapshot));
}

export function isSnapshotFresh(
  snapshot: ProviderSnapshot,
  nowMs = Date.now(),
  ttlMs = CACHE_TTL_MS,
): boolean {
  const ageMs = nowMs - snapshot.fetchedAt;
  return ageMs >= 0 && ageMs < ttlMs;
}
