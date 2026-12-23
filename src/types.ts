export type ProviderId = "antigravity" | "chatgpt" | "claude" | "grok";

export interface LimitWindow {
  remainingPercent: number;
  resetsAt: string | null;
}

export interface ProviderLimits {
  session: LimitWindow | null;
  weekly: LimitWindow | null;
  monthly?: LimitWindow;
}

export interface ProviderSnapshot extends ProviderLimits {
  providerId: ProviderId;
  providerName: string;
  fetchedAt: number;
}

export interface ProviderState {
  providerId: ProviderId;
  providerName: string;
  providerIcon: string;
  snapshot: ProviderSnapshot | null;
  error: string | null;
  isLoading: boolean;
}

export interface LimitProvider {
  id: ProviderId;
  name: string;
  icon: string;
  fetch(): Promise<ProviderLimits>;
}

export interface ExtensionPreferences {
  enableAntigravity: boolean;
  enableChatGPT: boolean;
  enableClaude: boolean;
  enableGrok: boolean;
}
