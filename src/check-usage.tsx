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
import { isSnapshotFresh } from "./cache";
import { formatRemainingPercent, formatTimeUntilReset } from "./format";
import { loadProviders, readInitialStates, refreshProviders } from "./loader";
import { getEnabledProviders } from "./providers";
import { ExtensionPreferences, LimitWindow, ProviderState } from "./types";

const cache = new Cache();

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
) {
  const actions = (
    <ActionPanel>
      <Action
        title="Refresh Usage"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={onRefresh}
      />
      <Action
        title="Open Extension Preferences"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </ActionPanel>
  );

  if (!state.snapshot) {
    if (!state.error) {
      return null;
    }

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

  const sectionSubtitle = state.error ? `Cached · ${state.error}` : undefined;

  return (
    <List.Section
      key={state.providerId}
      title={state.providerName}
      subtitle={sectionSubtitle}
    >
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
    </List.Section>
  );
}

export default function CheckUsageCommand() {
  const preferences = getPreferenceValues<ExtensionPreferences>();
  const providers = useMemo(
    () => getEnabledProviders(preferences),
    [
      preferences.enableChatGPT,
      preferences.enableAntigravity,
      preferences.enableGrok,
      preferences.enableClaude,
    ],
  );

  const [states, setStates] = useState<ProviderState[]>(() =>
    readInitialStates(providers, cache),
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    states.some(
      (state) => !state.snapshot || !isSnapshotFresh(state.snapshot, nowMs),
    ),
  );
  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;

    if (providers.length === 0) {
      setStates([]);
      setIsLoading(false);
      return;
    }

    const initial = readInitialStates(providers, cache);
    const now = Date.now();
    const needsFetch = initial.some(
      (state) => !state.snapshot || !isSnapshotFresh(state.snapshot, now),
    );
    setStates(initial);
    setNowMs(now);

    if (!needsFetch) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    loadProviders(providers, cache, now)
      .then((nextStates) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        setStates(nextStates);
        setNowMs(Date.now());
        setIsLoading(false);
      })
      .catch(() => {
        if (requestIdRef.current === requestId) {
          setIsLoading(false);
        }
      });
  }, [providers]);

  const handleRefresh = useCallback(() => {
    if (providers.length === 0) {
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    refreshProviders(providers, cache)
      .then((nextStates) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        setStates(nextStates);
        setNowMs(Date.now());
        setIsLoading(false);
      })
      .catch(() => {
        if (requestIdRef.current === requestId) {
          setIsLoading(false);
        }
      });
  }, [providers]);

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
      {states.map((state) =>
        renderProviderSection(state, nowMs, handleRefresh),
      )}
    </List>
  );
}
