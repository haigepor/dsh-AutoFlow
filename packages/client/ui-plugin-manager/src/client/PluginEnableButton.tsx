/** Shared action used by contributed plugin detail pages. */
import { useCallback, type ReactNode } from 'react'
import { Button, IconDisableOutlineRegular, IconEnableFillMedium, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, SlotFactoryMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './slot-contract.ts'
import unified from './UnifiedPluginDetail.module.css'

/**
 * @param props Plugin state, localized labels, and the profile update action.
 * @returns The shared enable or disable button for plugin details.
 */
export function PluginEnableButton({
  checked, disabled, label, onChange, primary, busy, title, t,
}: SlotFactoryMap['plugins.detail.toggle']['props'] & PropsLocale<'pluginManager'>): ReactNode {
  const toggle = useCallback(() => { onChange(!checked) }, [onChange, checked])
  let icon: ReactNode = <IconEnableFillMedium size={13} />
  if (busy) icon = <StateDot state="ongoing" />
  else if (checked) icon = <IconDisableOutlineRegular size={13} />
  return (
    <Button variant={!checked && primary ? 'primary' : 'outline'} size="md" className={unified.actionControl}
      role="switch" aria-checked={checked} aria-label={label} title={title} aria-busy={busy || undefined}
      disabled={busy || disabled} onClick={toggle} icon={icon}>
      {t(checked ? 'unifiedDisablePlugin' : 'unifiedEnablePlugin')}
    </Button>
  )
}
