/** One model's vendor mark, with an optional explicit icon overriding id inference. */
import type { ReactNode } from 'react'
import { IconDataOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ProviderBrandIcon } from './ProviderBrandIcon.tsx'
import { inferModelIcon } from './model-icons.ts'

/**
 * Render a model brand mark from its explicit icon or id/name family.
 * @param props - model fields and requested display size.
 * @returns a bundled provider mark, or the neutral data glyph when unknown.
 */
export function ModelBrandIcon({ model, size = 18 }: {
  model: { id?: unknown; name?: unknown; icon?: unknown }
  size?: number
}): ReactNode {
  const icon = typeof model.icon === 'string' && model.icon.length > 0
    ? model.icon
    : inferModelIcon(model.id, model.name)
  return icon === undefined
    ? <IconDataOutlineRegular size={size} />
    : <ProviderBrandIcon provider={icon} size={size} />
}
