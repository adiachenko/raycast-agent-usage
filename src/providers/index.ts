import { ExtensionPreferences, LimitProvider } from "../types";
import { antigravityProvider } from "./antigravity";
import { chatgptProvider } from "./chatgpt";
import { claudeProvider } from "./claude";
import { grokProvider } from "./grok";

const REGISTERED_PROVIDERS: ReadonlyArray<{
  provider: LimitProvider;
  isEnabled: (prefs: ExtensionPreferences) => boolean;
}> = [
  { provider: chatgptProvider, isEnabled: (prefs) => prefs.enableChatGPT },
  {
    provider: antigravityProvider,
    isEnabled: (prefs) => prefs.enableAntigravity,
  },
  { provider: grokProvider, isEnabled: (prefs) => prefs.enableGrok },
  { provider: claudeProvider, isEnabled: (prefs) => prefs.enableClaude },
];

export function getEnabledProviders(
  prefs: ExtensionPreferences,
): LimitProvider[] {
  return REGISTERED_PROVIDERS.filter((entry) => entry.isEnabled(prefs)).map(
    (entry) => entry.provider,
  );
}
