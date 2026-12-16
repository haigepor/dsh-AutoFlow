/** Settings entry from the composer provider rail. */
import type { OwnerOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconPlusOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'

/**
 * Dismiss the picker before opening the model settings dialog.
 * @param props - translated name, dismissal and settings navigation.
 * @returns the provider rail's management action.
 */
export function ModelSettingsLink({ label, dismiss, openModels }:
  OwnerOf<'conversation.input.model.manage'> & { openModels: () => void }) {
  return <Tooltip label={label} side="left" portal>
    <button type="button" aria-label={label} onClick={() => { dismiss(); openModels() }}>
      <IconPlusOutlineRegular size={17} />
    </button>
  </Tooltip>
}
