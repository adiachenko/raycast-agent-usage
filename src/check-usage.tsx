import {
  Action,
  ActionPanel,
  Cache,
  Color,
  Icon,
  Keyboard,
  List,
  getPreferenceValues,
  openExtensionPreferences,
} from "@raycast/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatRemainingPercent, formatTimeUntilReset } from "./format";
import {
  createLoadingStates,
  loadProviders,
  readInitialStates,
  refreshProviders,
} from "./loader";
import {
  clearProviderOrder,
  moveProviderDown,
  moveProviderUp,
  readProviderOrder,
  sortAlphabetically,
  sortByProviderOrder,
  writeProviderOrder,
} from "./order";
import { getEnabledProviders } from "./providers";
import {
  ExtensionPreferences,
  LimitWindow,
  ProviderId,
  ProviderState,
} from "./types";

const cache = new Cache();

interface SectionOrderControls {
  canMoveUp: boolean;
  canMoveDown: boolean;
  canResetOrder: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onResetOrder: () => void;
}

function limitColor(remainingPercent: number): Color {
  if (remainingPercent >= 50) {
    return Color.Green;
  }
  if (remainingPercent >= 20) {
    return Color.Orange;
  }
  return Color.Red;
}

function buildWindowAccessories(
  window: LimitWindow,
  nowMs: number,
): List.Item.Accessory[] {
  const accessories: List.Item.Accessory[] = [
    {
      tag: {
        value: formatRemainingPercent(window.remainingPercent),
        color: limitColor(window.remainingPercent),
      },
    },
  ];

  const resetCountdown = formatTimeUntilReset(window.resetsAt, nowMs);
  if (resetCountdown) {
    accessories.push({
      text: `in ${resetCountdown}`,
      tooltip: window.resetsAt
        ? `Resets at ${new Date(window.resetsAt).toLocaleString()}`
        : undefined,
    });
  }

  return accessories;
}

function renderProviderSection(
  state: ProviderState,
  nowMs: number,
  onRefresh: () => void,
  orderControls: SectionOrderControls,
) {
  const hasOrderActions =
    orderControls.canMoveUp ||
    orderControls.canMoveDown ||
    orderControls.canResetOrder;

  const actions = (
    <ActionPanel>
      <Action
        title="Refresh Usage"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={onRefresh}
      />
      {hasOrderActions && (
        <ActionPanel.Section title="Order">
          {orderControls.canMoveUp && (
            <Action
              title="Move Provider up"
              icon={Icon.ArrowUp}
              shortcut={Keyboard.Shortcut.Common.MoveUp}
              onAction={orderControls.onMoveUp}
            />
          )}
          {orderControls.canMoveDown && (
            <Action
              title="Move Provider Down"
              icon={Icon.ArrowDown}
              shortcut={Keyboard.Shortcut.Common.MoveDown}
              onAction={orderControls.onMoveDown}
            />
          )}
          {orderControls.canResetOrder && (
            <Action
              title="Reset Order to Alphabetical"
              icon={Icon.ArrowCounterClockwise}
              onAction={orderControls.onResetOrder}
            />
          )}
        </ActionPanel.Section>
      )}
      <Action
        title="Open Extension Preferences"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </ActionPanel>
  );

  if (state.isLoading) {
    return (
      <List.Section key={state.providerId} title={state.providerName}>
        <List.Item
          id={`${state.providerId}-loading`}
          icon={state.providerIcon}
          title="Checking usage..."
          keywords={[state.providerName]}
          actions={actions}
        />
      </List.Section>
    );
  }

  if (state.error) {
    return (
      <List.Section key={state.providerId} title={state.providerName}>
        <List.Item
          id={`${state.providerId}-error`}
          icon={state.providerIcon}
          title="Unable to load usage"
          subtitle={state.error}
          keywords={[state.providerName]}
          accessories={[
            {
              icon: { source: Icon.ExclamationMark, tintColor: Color.Red },
              tooltip: state.error,
            },
          ]}
          actions={actions}
        />
      </List.Section>
    );
  }

  if (!state.snapshot) {
    return null;
  }

  return (
    <List.Section key={state.providerId} title={state.providerName}>
      {state.snapshot.session && (
        <List.Item
          id={`${state.providerId}-session`}
          icon={state.providerIcon}
          title="Session limit"
          keywords={[state.providerName, "session"]}
          accessories={buildWindowAccessories(state.snapshot.session, nowMs)}
          actions={actions}
        />
      )}
      {state.snapshot.weekly && (
        <List.Item
          id={`${state.providerId}-weekly`}
          icon={state.providerIcon}
          title="Weekly limit"
          keywords={[state.providerName, "weekly"]}
          accessories={buildWindowAccessories(state.snapshot.weekly, nowMs)}
          actions={actions}
        />
      )}
      {state.snapshot.monthly && (
        <List.Item
          id={`${state.providerId}-monthly`}
          icon={state.providerIcon}
          title="Monthly limit"
          keywords={[state.providerName, "monthly"]}
          accessories={buildWindowAccessories(state.snapshot.monthly, nowMs)}
          actions={actions}
        />
      )}
    </List.Section>
  );
}

export default function CheckUsageCommand() {
  const preferences = getPreferenceValues<ExtensionPreferences>();
  const providers = useMemo(
    () => getEnabledProviders(preferences),
    [
      preferences.enableAntigravity,
      preferences.enableChatGPT,
      preferences.enableClaude,
      preferences.enableGrok,
    ],
  );

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [states, setStates] = useState<ProviderState[]>(() =>
    readInitialStates(providers, cache, nowMs),
  );
  const [customOrder, setCustomOrder] = useState<ProviderId[]>(() =>
    readProviderOrder(cache),
  );
  const requestIdRef = useRef(0);

  const applyProviderState = useCallback(
    (requestId: number, nextState: ProviderState) => {
      if (requestIdRef.current !== requestId) {
        return;
      }
      setStates((current) =>
        current.map((state) =>
          state.providerId === nextState.providerId ? nextState : state,
        ),
      );
      setNowMs(Date.now());
    },
    [],
  );

  useEffect(() => {
    const requestId = ++requestIdRef.current;

    if (providers.length === 0) {
      setStates([]);
      return;
    }

    const now = Date.now();
    const initial = readInitialStates(providers, cache, now);
    setStates(initial);
    setNowMs(now);

    if (!initial.some((state) => state.isLoading)) {
      return;
    }

    void loadProviders(providers, cache, {
      nowMs: now,
      onUpdate: (nextState) => applyProviderState(requestId, nextState),
    });

    return () => {
      requestIdRef.current += 1;
    };
  }, [applyProviderState, providers]);

  const handleRefresh = useCallback(() => {
    if (providers.length === 0) {
      return;
    }

    const requestId = ++requestIdRef.current;
    setStates(createLoadingStates(providers));
    setNowMs(Date.now());

    void refreshProviders(providers, cache, {
      onUpdate: (nextState) => applyProviderState(requestId, nextState),
    });
  }, [applyProviderState, providers]);

  const alphabeticalStates = useMemo(
    () => sortAlphabetically(states),
    [states],
  );
  const orderedStates = useMemo(
    () => sortByProviderOrder(states, customOrder),
    [customOrder, states],
  );
  const visibleIds = useMemo(
    () => orderedStates.map((state) => state.providerId),
    [orderedStates],
  );
  const hasCustomOrder = orderedStates.some(
    (state, index) =>
      state.providerId !== alphabeticalStates[index]?.providerId,
  );

  const handleMoveUp = useCallback(
    (providerId: ProviderId) => {
      const next = moveProviderUp(visibleIds, customOrder, providerId);
      writeProviderOrder(cache, next);
      setCustomOrder(next);
    },
    [customOrder, visibleIds],
  );

  const handleMoveDown = useCallback(
    (providerId: ProviderId) => {
      const next = moveProviderDown(visibleIds, customOrder, providerId);
      writeProviderOrder(cache, next);
      setCustomOrder(next);
    },
    [customOrder, visibleIds],
  );

  const handleResetOrder = useCallback(() => {
    clearProviderOrder(cache);
    setCustomOrder([]);
  }, []);

  const isLoading = states.some((state) => state.isLoading);

  if (providers.length === 0) {
    return (
      <List>
        <List.EmptyView
          icon={Icon.Gauge}
          title="No Providers Enabled"
          description="Enable at least one provider in extension preferences."
          actions={
            <ActionPanel>
              <Action
                title="Open Extension Preferences"
                icon={Icon.Gear}
                onAction={openExtensionPreferences}
              />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Filter agents or usage..."
    >
      {orderedStates.map((state, index) =>
        renderProviderSection(state, nowMs, handleRefresh, {
          canMoveUp: index > 0,
          canMoveDown: index < orderedStates.length - 1,
          canResetOrder: hasCustomOrder,
          onMoveUp: () => handleMoveUp(state.providerId),
          onMoveDown: () => handleMoveDown(state.providerId),
          onResetOrder: handleResetOrder,
        }),
      )}
    </List>
  );
}
