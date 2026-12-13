/** Model picker artwork uses the same local assets and family rules as settings. */
import type { OwnerOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ProviderBrandIcon } from './ProviderBrandIcon.tsx'
import { inferModelIcon } from './model-icons.ts'

/**
 * Render a provider mark or a model's more specific family mark.
 * @param props - catalog identities and requested icon size.
 * @returns local artwork with a neutral fallback for unknown routes.
 */
export function CatalogIcon({ provider, model, size }: OwnerOf<'conversation.input.model.icon'>) {
  const family = model && inferModelIcon(model.id, model.name)
  return <ProviderBrandIcon provider={family ?? provider} size={size} />
}
