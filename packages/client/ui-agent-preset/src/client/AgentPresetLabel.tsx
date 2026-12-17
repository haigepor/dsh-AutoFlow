/**
 * The session header's agent-preset label.
 *
 * The label selects this Session's preset without changing its history or
 * the new-task default. The Host waits for active work before rebinding.
 */

import { useCallback, useEffect, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconAgentPresetOutlineRegular, IconChevronDownOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
// Type-only: pulls the ui-conversation SlotMap merge (the header actions).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'
import { presetMenuItems, type AgentPresetSeatInjected } from './AgentPresetSeat.tsx'
import { showsPresetInCatalog } from './settings-store.ts'
import { presetDisplayText } from './locales.ts'
import { PresetMenu } from './PresetMenu.tsx'
import css from './AgentPresetLabel.module.css'
import pickerCss from './AgentPresetSeat.module.css'

/** Registration-side business face for the header label. */
export type AgentPresetLabelInjected = AgentPresetSeatInjected

/** Full component props. */
export type AgentPresetLabelProps =
  PropsRuntime<'conversation.session.header.actions'>
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<AgentPresetLabelInjected>

/**
 * Render this session's agent-preset name beside its title.
 * @param props - composed slot props.
 * @returns the preset menu, or null when the Session records no preset.
 */
export function AgentPresetLabel({
  sessionId, useSessions, useAgentPresetSeat, useDeveloperTools, load, select, dismissRefusal, t,
}: AgentPresetLabelProps) {
  const preset = useSessions((state) => {
    const values = state.byId[sessionId]?.projectionValues
    if (typeof values?.agentPreset !== 'string') return undefined
    // The composer chip names a started Session's preset while it can still change.
    return values.sessionListMetadata?.blank === false && values.agentPresetSelectable === true ? undefined : values.agentPreset
  })
  const state = useAgentPresetSeat(value => value)
  const developerTools = useDeveloperTools(value => value)
  const options = state.options.filter(option => showsPresetInCatalog(option, developerTools))
  const [open, setOpen] = useState(false)

  const close = useCallback(() => { setOpen(false) }, [])
  const choose = useCallback((id: string) => {
    setOpen(false)
    void select(id)
  }, [select])
  const dismiss = useCallback(() => { dismissRefusal(state.error) }, [dismissRefusal, state.error])

  useEffect(() => {
    // Deployments that compose no presets never label anything, so the roster
    // is only worth a request once a session reports one.
    if (preset !== undefined) void load()
  }, [preset, load])

  if (preset === undefined) return null

  const option = state.options.find(entry => entry.id === preset)
  const text = option === undefined ? undefined : presetDisplayText(option, t)
  return (
    <>
      <PresetMenu t={t} open={open} onClose={close} selectedId={preset}
        className={pickerCss.menuAnchor}
        items={presetMenuItems(options, t)}
        onSelect={choose}
        anchor={<button type="button" className={css.label} title={t('headerHint')}
          aria-haspopup="menu" aria-expanded={open} disabled={state.busy || options.length === 0}
          onClick={() => { setOpen(value => !value) }}>
          <IconAgentPresetOutlineRegular size={14} className={css.icon} />
          <span className={css.text}>{state.busy ? t('switching') : text?.name ?? preset}</span>
          <IconChevronDownOutlineRegular size={12} className={css.chevron} />
        </button>} />
      {state.error !== null && typeof state.error === 'object' && <Toast
        text={t('switchRefused', { name: presetDisplayText(state.error.preset, t).name, reason: state.error.reason })}
        holdMs={8000} onDone={dismiss} />}
    </>
  )
}
