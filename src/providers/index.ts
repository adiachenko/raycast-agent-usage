import { ExtensionPreferences, LimitProvider } from "../types";
import { antigravityProvider } from "./antigravity";
import { chatgptProvider } from "./chatgpt";
import { claudeProvider } from "./claude";
import { grokProvider } from "./grok";

const REGISTERED_PROVIDERS: ReadonlyArray<{
  provider: LimitProvider;
  isEnabled: (prefs: ExtensionPreferences) => boolean;
}> = [
  {
    provider: antigravityProvider,
    isEnabled: (prefs) => prefs.enableAntigravity,
  },
  { provider: chatgptProvider, isEnabled: (prefs) => prefs.enableChatGPT },
  { provider: claudeProvider, isEnabled: (prefs) => prefs.enableClaude },
  { provider: grokProvider, isEnabled: (prefs) => prefs.enableGrok },
];

export function getEnabledProviders(
  prefs: ExtensionPreferences,
): LimitProvider[] {
  return REGISTERED_PROVIDERS.filter((entry) => entry.isEnabled(prefs))
    .map((entry) => entry.provider)
    .sort((a, b) => a.name.localeCompare(b.name));
}
