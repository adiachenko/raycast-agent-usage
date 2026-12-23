import {
  CACHE_TTL_MS,
  CacheStore,
  isSnapshotFresh,
  readCachedSnapshot,
  writeCachedSnapshot,
} from "./cache";
import { LimitProvider, ProviderSnapshot, ProviderState } from "./types";

export interface LoadProvidersOptions {
  nowMs?: number;
  ttlMs?: number;
  onUpdate?: (state: ProviderState) => void;
}

export interface RefreshProvidersOptions {
  nowMs?: number;
  onUpdate?: (state: ProviderState) => void;
}

function formatError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return "Failed to fetch usage";
}

function buildProviderState(
  provider: LimitProvider,
  snapshot: ProviderSnapshot | null,
  error: string | null,
  isLoading: boolean,
): ProviderState {
  return {
    providerId: provider.id,
    providerName: provider.name,
    providerIcon: provider.icon,
    snapshot,
    error,
    isLoading,
  };
}

export function createLoadingStates(
  providers: readonly LimitProvider[],
): ProviderState[] {
  return providers.map((provider) =>
    buildProviderState(provider, null, null, true),
  );
}

export function readInitialStates(
  providers: readonly LimitProvider[],
  store: CacheStore,
  nowMs = Date.now(),
  ttlMs = CACHE_TTL_MS,
): ProviderState[] {
  return providers.map((provider) => {
    const cached = readCachedSnapshot(store, provider.id);
    if (cached && isSnapshotFresh(cached, nowMs, ttlMs)) {
      return buildProviderState(provider, cached, null, false);
    }
    return buildProviderState(provider, null, null, true);
  });
}

async function fetchProviderState(
  provider: LimitProvider,
  store: CacheStore,
  nowMs: number,
): Promise<ProviderState> {
  try {
    const limits = await provider.fetch();
    const snapshot: ProviderSnapshot = {
      providerId: provider.id,
      providerName: provider.name,
      session: limits.session,
      weekly: limits.weekly,
      monthly: limits.monthly,
      fetchedAt: nowMs,
    };
    writeCachedSnapshot(store, snapshot);
    return buildProviderState(provider, snapshot, null, false);
  } catch (error) {
    return buildProviderState(provider, null, formatError(error), false);
  }
}

export async function loadProviders(
  providers: readonly LimitProvider[],
  store: CacheStore,
  options: LoadProvidersOptions = {},
): Promise<ProviderState[]> {
  const { nowMs = Date.now(), ttlMs = CACHE_TTL_MS, onUpdate } = options;

  return Promise.all(
    providers.map(async (provider) => {
      const cached = readCachedSnapshot(store, provider.id);
      if (cached && isSnapshotFresh(cached, nowMs, ttlMs)) {
        const freshState = buildProviderState(provider, cached, null, false);
        onUpdate?.(freshState);
        return freshState;
      }
      const nextState = await fetchProviderState(provider, store, nowMs);
      onUpdate?.(nextState);
      return nextState;
    }),
  );
}

export async function refreshProviders(
  providers: readonly LimitProvider[],
  store: CacheStore,
  options: RefreshProvidersOptions = {},
): Promise<ProviderState[]> {
  const { nowMs = Date.now(), onUpdate } = options;

  return Promise.all(
    providers.map(async (provider) => {
      const nextState = await fetchProviderState(provider, store, nowMs);
      onUpdate?.(nextState);
      return nextState;
    }),
  );
}
