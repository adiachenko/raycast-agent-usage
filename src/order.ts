import { ProviderId } from "./types";

const ORDER_STORAGE_KEY = "providerOrder:v1";

export interface OrderStore {
  get(key: string): string | undefined;
  set(key: string, data: string): void;
  remove(key: string): boolean;
}

export interface OrderableProvider {
  providerId: ProviderId;
  providerName: string;
}

export function readProviderOrder(store: OrderStore): ProviderId[] {
  const raw = store.get(ORDER_STORAGE_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const seen = new Set<string>();
    const order: ProviderId[] = [];
    for (const entry of parsed) {
      if (typeof entry === "string" && entry && !seen.has(entry)) {
        seen.add(entry);
        order.push(entry as ProviderId);
      }
    }
    return order;
  } catch {
    return [];
  }
}

export function writeProviderOrder(
  store: OrderStore,
  order: readonly ProviderId[],
): void {
  store.set(ORDER_STORAGE_KEY, JSON.stringify(order));
}

export function clearProviderOrder(store: OrderStore): void {
  store.remove(ORDER_STORAGE_KEY);
}

export function sortAlphabetically<T extends OrderableProvider>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) =>
    a.providerName.localeCompare(b.providerName),
  );
}

export function sortByProviderOrder<T extends OrderableProvider>(
  items: readonly T[],
  customOrder: readonly ProviderId[],
): T[] {
  if (customOrder.length === 0) {
    return sortAlphabetically(items);
  }

  const rank = new Map(customOrder.map((id, index) => [id, index]));
  return [...items].sort((a, b) => {
    const rankA = rank.get(a.providerId);
    const rankB = rank.get(b.providerId);

    if (rankA !== undefined && rankB !== undefined) {
      return rankA - rankB;
    }
    if (rankA !== undefined) {
      return -1;
    }
    if (rankB !== undefined) {
      return 1;
    }
    return a.providerName.localeCompare(b.providerName);
  });
}

function moveProviderByOffset(
  visibleIds: readonly ProviderId[],
  customOrder: readonly ProviderId[],
  providerId: ProviderId,
  offset: -1 | 1,
): ProviderId[] {
  const currentIndex = visibleIds.indexOf(providerId);
  const targetIndex = currentIndex + offset;
  if (
    currentIndex === -1 ||
    targetIndex < 0 ||
    targetIndex >= visibleIds.length
  ) {
    return [...customOrder];
  }

  const neighborId = visibleIds[targetIndex];
  const merged: ProviderId[] = [];
  const seen = new Set<ProviderId>();

  for (const id of customOrder) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }
  for (const id of visibleIds) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }

  const indexA = merged.indexOf(providerId);
  const indexB = merged.indexOf(neighborId);
  [merged[indexA], merged[indexB]] = [merged[indexB], merged[indexA]];
  return merged;
}

export function moveProviderUp(
  visibleIds: readonly ProviderId[],
  customOrder: readonly ProviderId[],
  providerId: ProviderId,
): ProviderId[] {
  return moveProviderByOffset(visibleIds, customOrder, providerId, -1);
}

export function moveProviderDown(
  visibleIds: readonly ProviderId[],
  customOrder: readonly ProviderId[],
  providerId: ProviderId,
): ProviderId[] {
  return moveProviderByOffset(visibleIds, customOrder, providerId, 1);
}
