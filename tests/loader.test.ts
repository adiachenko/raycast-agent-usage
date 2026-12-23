import { describe, expect, it, vi } from "vitest";
import { CACHE_TTL_MS, CacheStore } from "../src/cache";
import {
  createLoadingStates,
  loadProviders,
  readInitialStates,
  refreshProviders,
} from "../src/loader";
import { LimitProvider, ProviderLimits, ProviderState } from "../src/types";

function createMemoryCache(): CacheStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key),
    set: (key, data) => {
      map.set(key, data);
    },
  };
}

function makeProvider(
  id: LimitProvider["id"],
  name: string,
  fetchFn: () => Promise<ProviderLimits>,
): LimitProvider {
  return { id, name, icon: `providers/${id}.png`, fetch: fetchFn };
}

const T0 = Date.parse("2026-12-02T20:00:00Z");

describe("initial and loading states", () => {
  it("shows only fresh cached snapshots and marks expired or missing providers as loading", async () => {
    const store = createMemoryCache();
    const freshProvider = makeProvider("claude", "Claude", async () => ({
      session: { remainingPercent: 80, resetsAt: "2026-12-02T23:00:00Z" },
      weekly: null,
    }));
    const expiredProvider = makeProvider("grok", "Grok", async () => ({
      session: null,
      weekly: { remainingPercent: 91, resetsAt: "2026-12-06T18:40:56Z" },
    }));
    const uncachedProvider = makeProvider("chatgpt", "ChatGPT", async () => ({
      session: null,
      weekly: null,
    }));

    await loadProviders([expiredProvider], store, { nowMs: T0 });
    await loadProviders([freshProvider], store, { nowMs: T0 + 30_000 });

    const initial = readInitialStates(
      [freshProvider, expiredProvider, uncachedProvider],
      store,
      T0 + CACHE_TTL_MS,
    );

    expect(initial[0].isLoading).toBe(false);
    expect(initial[0].snapshot?.session?.remainingPercent).toBe(80);
    expect(initial[1].isLoading).toBe(true);
    expect(initial[1].snapshot).toBeNull();
    expect(initial[2].isLoading).toBe(true);
    expect(initial[2].snapshot).toBeNull();
  });

  it("resets all providers to loading without stale snapshots on manual refresh", () => {
    const providers = [
      makeProvider("claude", "Claude", async () => ({
        session: null,
        weekly: null,
      })),
      makeProvider("grok", "Grok", async () => ({
        session: null,
        weekly: null,
      })),
    ];

    const states = createLoadingStates(providers);

    expect(states.map((state) => ({
      id: state.providerId,
      isLoading: state.isLoading,
      snapshot: state.snapshot,
      error: state.error,
    }))).toEqual([
      { id: "claude", isLoading: true, snapshot: null, error: null },
      { id: "grok", isLoading: true, snapshot: null, error: null },
    ]);
  });
});

describe("loadProviders and refreshProviders", () => {
  it("reuses cached limits within 1 minute and refetches after TTL expires", async () => {
    const store = createMemoryCache();
    const fetchFn = vi
      .fn<() => Promise<ProviderLimits>>()
      .mockResolvedValueOnce({
        session: null,
        weekly: { remainingPercent: 91, resetsAt: "2026-12-06T18:40:56Z" },
      })
      .mockResolvedValueOnce({
        session: null,
        weekly: { remainingPercent: 84, resetsAt: "2026-12-06T18:40:56Z" },
      });

    const provider = makeProvider("grok", "Grok", fetchFn);

    const first = await loadProviders([provider], store, { nowMs: T0 });
    expect(first[0].isLoading).toBe(false);
    expect(first[0].snapshot?.weekly?.remainingPercent).toBe(91);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const withinTtl = await loadProviders([provider], store, {
      nowMs: T0 + CACHE_TTL_MS - 1,
    });
    expect(withinTtl[0].snapshot?.weekly?.remainingPercent).toBe(91);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const afterTtl = await loadProviders([provider], store, {
      nowMs: T0 + CACHE_TTL_MS,
    });
    expect(afterTtl[0].snapshot?.weekly?.remainingPercent).toBe(84);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("keeps a monthly limit when it is served from cache", async () => {
    const store = createMemoryCache();
    const provider = makeProvider("chatgpt", "ChatGPT", async () => ({
      session: null,
      weekly: null,
      monthly: { remainingPercent: 98, resetsAt: "2026-12-19T20:00:00Z" },
    }));

    await loadProviders([provider], store, { nowMs: T0 });
    const [cached] = readInitialStates([provider], store, T0 + 30_000);

    expect(cached.snapshot?.monthly).toEqual({
      remainingPercent: 98,
      resetsAt: "2026-12-19T20:00:00Z",
    });
  });

  it("streams each provider update as soon as it resolves without waiting for slower providers", async () => {
    const store = createMemoryCache();
    let resolveSlow!: (limits: ProviderLimits) => void;
    const slowPromise = new Promise<ProviderLimits>((resolve) => {
      resolveSlow = resolve;
    });

    const slowProvider = makeProvider("antigravity", "Antigravity", () => slowPromise);
    const fastProvider = makeProvider("claude", "Claude", async () => ({
      session: { remainingPercent: 75, resetsAt: "2026-12-02T23:00:00Z" },
      weekly: null,
    }));

    const updates: ProviderState[] = [];
    const pending = loadProviders([slowProvider, fastProvider], store, {
      nowMs: T0,
      onUpdate: (state) => updates.push(state),
    });

    await vi.waitFor(() => {
      expect(updates).toHaveLength(1);
    });
    expect(updates[0].providerId).toBe("claude");
    expect(updates[0].isLoading).toBe(false);
    expect(updates[0].snapshot?.session?.remainingPercent).toBe(75);

    resolveSlow({
      session: { remainingPercent: 50, resetsAt: "2026-12-03T01:00:00Z" },
      weekly: null,
    });

    await pending;
    expect(updates.map((state) => state.providerId)).toEqual([
      "claude",
      "antigravity",
    ]);
    expect(updates[1].snapshot?.session?.remainingPercent).toBe(50);
  });

  it("bypasses a fresh cache on explicit refresh and streams the updated state", async () => {
    const store = createMemoryCache();
    const fetchFn = vi
      .fn<() => Promise<ProviderLimits>>()
      .mockResolvedValueOnce({
        session: { remainingPercent: 70, resetsAt: "2026-12-02T22:00:00Z" },
        weekly: null,
      })
      .mockResolvedValueOnce({
        session: { remainingPercent: 62, resetsAt: "2026-12-02T22:00:00Z" },
        weekly: null,
      });

    const provider = makeProvider("antigravity", "Antigravity", fetchFn);

    await loadProviders([provider], store, { nowMs: T0 });
    const updates: ProviderState[] = [];
    const refreshed = await refreshProviders([provider], store, {
      nowMs: T0 + 5_000,
      onUpdate: (state) => updates.push(state),
    });

    expect(refreshed[0].snapshot?.session?.remainingPercent).toBe(62);
    expect(updates).toHaveLength(1);
    expect(updates[0].snapshot?.session?.remainingPercent).toBe(62);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns an error without stale cached data on failure and does not cache the error", async () => {
    const store = createMemoryCache();
    const fetchFn = vi
      .fn<() => Promise<ProviderLimits>>()
      .mockResolvedValueOnce({
        session: null,
        weekly: { remainingPercent: 100, resetsAt: "2026-12-09T16:00:00Z" },
      })
      .mockRejectedValueOnce(new Error("CLI timed out"))
      .mockResolvedValueOnce({
        session: null,
        weekly: { remainingPercent: 95, resetsAt: "2026-12-09T16:00:00Z" },
      });

    const provider = makeProvider("chatgpt", "ChatGPT", fetchFn);

    await loadProviders([provider], store, { nowMs: T0 });

    const failed = await loadProviders([provider], store, {
      nowMs: T0 + CACHE_TTL_MS,
    });
    expect(failed[0].isLoading).toBe(false);
    expect(failed[0].error).toBe("CLI timed out");
    expect(failed[0].snapshot).toBeNull();

    const recovered = await loadProviders([provider], store, {
      nowMs: T0 + CACHE_TTL_MS + 2_000,
    });
    expect(recovered[0].error).toBeNull();
    expect(recovered[0].snapshot?.weekly?.remainingPercent).toBe(95);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("isolates provider failures and recovers from corrupted cache entries", async () => {
    const store = createMemoryCache();
    store.set("limits:v1:chatgpt", "{not valid json");

    const healthy = makeProvider("chatgpt", "ChatGPT", async () => ({
      session: null,
      weekly: { remainingPercent: 100, resetsAt: "2026-12-09T16:00:00Z" },
    }));
    const failing = makeProvider("grok", "Grok", async () => {
      throw new Error("grok CLI not found");
    });

    const results = await loadProviders([healthy, failing], store, {
      nowMs: T0,
    });

    expect(results[0].error).toBeNull();
    expect(results[0].snapshot?.weekly?.remainingPercent).toBe(100);
    expect(results[1].snapshot).toBeNull();
    expect(results[1].error).toBe("grok CLI not found");
  });
});
