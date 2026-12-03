/** Saved plugin mentions retain the shared AutoFlow reference-chip presentation. */
import { ReferenceChip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from './plugin-reference.ts'

/** @param props Parsed label and original mention text. @returns The plugin reference chip. */
export function PluginReference({ node, raw }: UserTextNodeProps<'plugin'>) {
  return <ReferenceChip appearance="plugin" label={node.data.label} title={raw} />
}
