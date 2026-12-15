/**
 * Product names for wire protocols shown in the catalog and route pickers. The pickers
 * show these instead of the schema identifiers (`openai-completions`), which
 * are what `settings.yaml` carries and what the option values stay.
 */

import type { ModelsKey } from './locales.ts'

/** The protocols this page names, keyed by their schema identifier. */
const PROTOCOL_LABEL_KEYS: Readonly<Record<string, { full: ModelsKey; short: ModelsKey }>> = {
  'openai-completions': { full: 'protocolOpenAiCompletions', short: 'shortOpenAiCompletions' },
  'openai-responses': { full: 'protocolOpenAiResponses', short: 'shortOpenAiResponses' },
  'openai-codex-responses': { full: 'protocolOpenAiResponses', short: 'shortOpenAiResponses' },
  'azure-openai-responses': { full: 'protocolOpenAiResponses', short: 'shortOpenAiResponses' },
  'anthropic-messages': { full: 'protocolAnthropicMessages', short: 'shortAnthropicMessages' },
  'deepseek-messages': { full: 'protocolDeepSeekMessages', short: 'shortDeepSeekMessages' },
  'google-generative-ai': { full: 'protocolGemini', short: 'shortGemini' },
}

/**
 * The display text for one protocol identifier.
 * @param t - section copy.
 * @param protocol - the schema identifier of the protocol.
 * @param format - compact catalog name or full picker name.
 * @returns the product name this page knows the protocol by; a protocol the
 * adapter adds before this page names it shows its identifier, the spelling
 * `settings.yaml` needs anyway.
 */
export function protocolLabel(t: (key: ModelsKey) => string, protocol: string, format: 'full' | 'short' = 'full'): string {
  const keys = PROTOCOL_LABEL_KEYS[protocol]
  return keys === undefined ? protocol : t(keys[format])
}
