import { describe, expect, it, vi } from "vitest";
import { CACHE_TTL_MS, CacheStore } from "../src/cache";
import { loadProviders, refreshProviders } from "../src/loader";
import { LimitProvider, ProviderLimits } from "../src/types";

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

    const provider = makeProvider("grok-bot", "Grok Bot", fetchFn);

    const first = await loadProviders([provider], store, T0);
    expect(first[0].snapshot?.weekly?.remainingPercent).toBe(91);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const withinTtl = await loadProviders(
      [provider],
      store,
      T0 + CACHE_TTL_MS - 1,
    );
    expect(withinTtl[0].snapshot?.weekly?.remainingPercent).toBe(91);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const afterTtl = await loadProviders([provider], store, T0 + CACHE_TTL_MS);
    expect(afterTtl[0].snapshot?.weekly?.remainingPercent).toBe(84);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("bypasses a fresh cache on explicit refresh", async () => {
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

    await loadProviders([provider], store, T0);
    const refreshed = await refreshProviders([provider], store, T0 + 5_000);

    expect(refreshed[0].snapshot?.session?.remainingPercent).toBe(62);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("keeps stale cached data on failure without caching the error", async () => {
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

    await loadProviders([provider], store, T0);

    const failed = await loadProviders([provider], store, T0 + CACHE_TTL_MS);
    expect(failed[0].error).toBe("CLI timed out");
    expect(failed[0].snapshot?.weekly?.remainingPercent).toBe(100);

    const recovered = await loadProviders(
      [provider],
      store,
      T0 + CACHE_TTL_MS + 2_000,
    );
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
    const failing = makeProvider("grok-bot", "Grok Bot", async () => {
      throw new Error("grok CLI not found");
    });

    const results = await loadProviders([healthy, failing], store, T0);

    expect(results[0].error).toBeNull();
    expect(results[0].snapshot?.weekly?.remainingPercent).toBe(100);
    expect(results[1].snapshot).toBeNull();
    expect(results[1].error).toBe("grok CLI not found");
  });
});
