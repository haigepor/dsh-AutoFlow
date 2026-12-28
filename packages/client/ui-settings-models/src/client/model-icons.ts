/** Model-brand inference and selectable logo metadata for the settings model editors. */
import type { ModelModality } from '@deepseek-ai/dsh-llm/types'

/** One selectable brand logo, named by the provider route that owns the bundled artwork. */
export interface ModelIconChoice {
  /** Provider id accepted by ProviderBrandIcon. */
  readonly id: string
  /** Human-facing brand name. */
  readonly label: string
}

/** Vendor logos offered by the model icon override. */
export const MODEL_ICON_CHOICES: readonly ModelIconChoice[] = [
  { id: 'magpie', label: 'Magpie' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Claude' },
  { id: 'google', label: 'Gemini' },
  { id: 'xai', label: 'xAI' },
  { id: 'kimi-coding', label: 'Kimi' },
  { id: 'zhipu', label: 'Zhipu' },
  { id: 'qwen-token-plan', label: 'Qwen' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'minimax', label: 'MiniMax' },
  { id: 'meta', label: 'Meta' },
  { id: 'nvidia', label: 'NVIDIA' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'openrouter', label: 'OpenRouter' },
]

/** Model-id family prefixes copied from Magpie's model icon mapping. */
const FAMILY_RULES: ReadonlyArray<{ readonly prefixes: readonly string[]; readonly icon: string }> = [
  { prefixes: ['claude'], icon: 'anthropic' },
  { prefixes: ['gpt', 'o1', 'o3', 'o4', 'codex'], icon: 'openai' },
  { prefixes: ['gemini', 'gemma'], icon: 'google' },
  { prefixes: ['deepseek'], icon: 'deepseek' },
  { prefixes: ['grok'], icon: 'xai' },
  { prefixes: ['kimi', 'moonshot'], icon: 'kimi-coding' },
  { prefixes: ['glm', 'zhipu'], icon: 'zhipu' },
  { prefixes: ['qwen', 'qwq'], icon: 'qwen-token-plan' },
  { prefixes: ['mistral', 'codestral', 'devstral', 'magistral', 'pixtral'], icon: 'mistral' },
  { prefixes: ['minimax'], icon: 'minimax' },
  { prefixes: ['mimo', 'xiaomi'], icon: 'xiaomi' },
  { prefixes: ['step'], icon: 'openrouter' },
]

/** Families whose current products accept image input. */
const IMAGE_FAMILIES: readonly string[] = [
  'claude', 'gpt', 'gemini', 'gemma', 'grok', 'pixtral',
]

function normalizedId(modelId: string): string {
  const lower = modelId.trim().toLowerCase()
  const slash = lower.lastIndexOf('/')
  return slash === -1 ? lower : lower.slice(slash + 1)
}

/**
 * Infer a vendor logo from a model id, then a display name as a weak fallback.
 * @param modelId - wire model id, including optional vendor prefixes.
 * @param modelName - display name used only when the id has no family match.
 * @returns a provider id accepted by ProviderBrandIcon, or undefined.
 */
export function inferModelIcon(modelId: unknown, modelName?: unknown): string | undefined {
  const candidates = [typeof modelId === 'string' ? modelId : '', typeof modelName === 'string' ? modelName : '']
  for (const candidate of candidates) {
    const id = normalizedId(candidate)
    if (id === '') continue
    const rule = FAMILY_RULES.find(item => item.prefixes.some(prefix => id.startsWith(prefix)))
    if (rule !== undefined) return rule.icon
  }
  return undefined
}

/**
 * Infer the input modalities a new model most likely accepts. The result is a
 * conservative family default; an explicit provider catalog entry always wins.
 * @param modelId - wire model id.
 * @param modelName - optional display name.
 * @returns inferred modalities, or undefined when the family is unknown.
 */
export function inferModelInputModalities(modelId: unknown, modelName?: unknown): readonly ModelModality[] | undefined {
  const id = normalizedId(typeof modelId === 'string' ? modelId : '')
  const name = typeof modelName === 'string' ? modelName.toLowerCase() : ''
  if (id === '' && name === '') return undefined
  const acceptsImages = IMAGE_FAMILIES.some(prefix => id.startsWith(prefix))
    || /(?:^|[^a-z])(?:vl|vision|omni|multimodal)(?:[^a-z]|$)/.test(`${id} ${name}`)
    || id.includes('deepseek-v4.1-flash')
  if (!acceptsImages) return undefined
  return ['text', 'image']
}

/**
 * Apply inferred icon and input capabilities when the draft has no explicit
 * values. User edits always win; the function is safe to call on every id blur.
 * @param model - current model draft.
 * @param field - adapter-specific input field name.
 * @param modelId - newly entered model id.
 * @param modelName - optional display name.
 * @returns the same object when nothing changed, otherwise a patched draft.
 */
export function applyModelInference(
  model: Record<string, unknown>,
  field: 'input' | 'inputModalities',
  modelId: string,
  modelName?: string,
): Record<string, unknown> {
  const next = { ...model }
  if (typeof next['icon'] !== 'string' || next['icon'].length === 0) {
    const icon = inferModelIcon(modelId, modelName)
    if (icon !== undefined) next['icon'] = icon
  }
  const currentInput = next[field]
  if (!Array.isArray(currentInput) || currentInput.length === 0) {
    const modalities = inferModelInputModalities(modelId, modelName)
    if (modalities !== undefined) next[field] = [...modalities]
  }
  return next
}
