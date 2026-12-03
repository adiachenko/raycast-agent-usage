import { describe, expect, it } from "vitest";
import {
  OrderStore,
  OrderableProvider,
  clearProviderOrder,
  moveProviderDown,
  moveProviderUp,
  readProviderOrder,
  sortByProviderOrder,
  writeProviderOrder,
} from "../src/order";
import { getEnabledProviders } from "../src/providers";

function createMemoryOrderStore(): OrderStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key),
    set: (key, data) => {
      map.set(key, data);
    },
    remove: (key) => map.delete(key),
  };
}

const ALL_ITEMS: OrderableProvider[] = [
  { providerId: "grok", providerName: "Grok" },
  { providerId: "chatgpt", providerName: "ChatGPT" },
  { providerId: "claude", providerName: "Claude" },
  { providerId: "antigravity", providerName: "Antigravity" },
];

describe("provider ordering", () => {
  it("lists enabled providers alphabetically by default", () => {
    const enabled = getEnabledProviders({
      enableAntigravity: true,
      enableChatGPT: true,
      enableClaude: true,
      enableGrok: true,
    });

    expect(enabled.map((provider) => provider.name)).toEqual([
      "Antigravity",
      "ChatGPT",
      "Claude",
      "Grok",
    ]);

    expect(
      sortByProviderOrder(ALL_ITEMS, []).map((item) => item.providerId),
    ).toEqual(["antigravity", "chatgpt", "claude", "grok"]);
  });

  it("places saved providers in custom order and appends unranked providers alphabetically", () => {
    const ordered = sortByProviderOrder(ALL_ITEMS, ["claude", "grok"]);

    expect(ordered.map((item) => item.providerId)).toEqual([
      "claude",
      "grok",
      "antigravity",
      "chatgpt",
    ]);
  });

  it("moves providers up and down across visible neighbors and ignores out-of-bounds moves", () => {
    const initialVisible = ["antigravity", "chatgpt", "claude", "grok"] as const;

    const movedUp = moveProviderUp(initialVisible, [], "claude");
    expect(movedUp).toEqual(["antigravity", "claude", "chatgpt", "grok"]);

    const movedDown = moveProviderDown(movedUp, movedUp, "claude");
    expect(movedDown).toEqual(["antigravity", "chatgpt", "claude", "grok"]);

    expect(moveProviderUp(initialVisible, [], "antigravity")).toEqual([]);
    expect(moveProviderDown(initialVisible, [], "grok")).toEqual([]);
  });

  it("preserves hidden disabled providers when reordering visible ones", () => {
    const saved = ["antigravity", "chatgpt", "claude", "grok"] as const;
    const visibleWithoutChatGPT = ["antigravity", "claude", "grok"] as const;

    const next = moveProviderUp(visibleWithoutChatGPT, saved, "claude");

    expect(next).toEqual(["claude", "chatgpt", "antigravity", "grok"]);
  });

  it("persists, resets, and recovers from corrupted or duplicate stored order", () => {
    const store = createMemoryOrderStore();

    writeProviderOrder(store, ["claude", "antigravity"]);
    expect(readProviderOrder(store)).toEqual(["claude", "antigravity"]);

    clearProviderOrder(store);
    expect(readProviderOrder(store)).toEqual([]);

    store.set("providerOrder:v1", "{bad json");
    expect(readProviderOrder(store)).toEqual([]);

    store.set("providerOrder:v1", JSON.stringify(["grok", "claude", "grok", 42]));
    expect(readProviderOrder(store)).toEqual(["grok", "claude"]);
  });
});
