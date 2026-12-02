import { ExtensionPreferences, LimitProvider } from "../types";
import { antigravityProvider } from "./antigravity";
import { chatgptProvider } from "./chatgpt";
import { grokBotProvider } from "./grok-bot";

const REGISTERED_PROVIDERS: ReadonlyArray<{
  provider: LimitProvider;
  isEnabled: (prefs: ExtensionPreferences) => boolean;
}> = [
  { provider: chatgptProvider, isEnabled: (prefs) => prefs.enableChatGPT },
  {
    provider: antigravityProvider,
    isEnabled: (prefs) => prefs.enableAntigravity,
  },
  { provider: grokBotProvider, isEnabled: (prefs) => prefs.enableGrokBot },
];

export function getEnabledProviders(
  prefs: ExtensionPreferences,
): LimitProvider[] {
  return REGISTERED_PROVIDERS.filter((entry) => entry.isEnabled(prefs)).map(
    (entry) => entry.provider,
  );
}
