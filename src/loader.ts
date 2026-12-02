import {
  CACHE_TTL_MS,
  CacheStore,
  isSnapshotFresh,
  readCachedSnapshot,
  writeCachedSnapshot,
} from "./cache";
import { LimitProvider, ProviderSnapshot, ProviderState } from "./types";

function formatError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return "Failed to fetch usage";
}

export function readInitialStates(
  providers: readonly LimitProvider[],
  store: CacheStore,
): ProviderState[] {
  return providers.map((provider) => ({
    providerId: provider.id,
    providerName: provider.name,
    providerIcon: provider.icon,
    snapshot: readCachedSnapshot(store, provider.id),
    error: null,
  }));
}

async function fetchProviderState(
  provider: LimitProvider,
  store: CacheStore,
  fallbackSnapshot: ProviderSnapshot | null,
  nowMs: number,
): Promise<ProviderState> {
  try {
    const limits = await provider.fetch();
    const snapshot: ProviderSnapshot = {
      providerId: provider.id,
      providerName: provider.name,
      session: limits.session,
      weekly: limits.weekly,
      fetchedAt: nowMs,
    };
    writeCachedSnapshot(store, snapshot);
    return {
      providerId: provider.id,
      providerName: provider.name,
      providerIcon: provider.icon,
      snapshot,
      error: null,
    };
  } catch (error) {
    return {
      providerId: provider.id,
      providerName: provider.name,
      providerIcon: provider.icon,
      snapshot: fallbackSnapshot,
      error: formatError(error),
    };
  }
}

export async function loadProviders(
  providers: readonly LimitProvider[],
  store: CacheStore,
  nowMs = Date.now(),
  ttlMs = CACHE_TTL_MS,
): Promise<ProviderState[]> {
  return Promise.all(
    providers.map(async (provider) => {
      const cached = readCachedSnapshot(store, provider.id);
      if (cached && isSnapshotFresh(cached, nowMs, ttlMs)) {
        return {
          providerId: provider.id,
          providerName: provider.name,
          providerIcon: provider.icon,
          snapshot: cached,
          error: null,
        };
      }
      return fetchProviderState(provider, store, cached, nowMs);
    }),
  );
}

export async function refreshProviders(
  providers: readonly LimitProvider[],
  store: CacheStore,
  nowMs = Date.now(),
): Promise<ProviderState[]> {
  return Promise.all(
    providers.map((provider) => {
      const cached = readCachedSnapshot(store, provider.id);
      return fetchProviderState(provider, store, cached, nowMs);
    }),
  );
}
