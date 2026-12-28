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
import type { PresetDisplaySource } from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { presetMenuItems, type AgentPresetSeatInjected } from './AgentPresetSeat.tsx'
import { showsPresetInCatalog } from './settings-store.ts'
import { presetDisplayText } from './locales.ts'
import { PresetMenu } from './PresetMenu.tsx'
import css from './AgentPresetLabel.module.css'
import pickerCss from './AgentPresetSeat.module.css'

/** Registration-side business face for the header label. */
export type AgentPresetLabelInjected = AgentPresetSeatInjected & {
  /** Read display metadata scoped to a Session if its full roster is unavailable. */
  readLabel: (sessionId: SessionId) => Promise<PresetDisplaySource | null>
}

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
  sessionId, useSessions, usePresetInHeader, useAgentPresetSeat, useDeveloperTools, load, select, dismissRefusal, readLabel, t,
}: AgentPresetLabelProps) {
  const inHeader = usePresetInHeader(value => value)
  const state = useAgentPresetSeat(value => value)
  const rosterFailed = typeof state.error === 'string' && state.options.length === 0
  const choice = useSessions((snapshot) => {
    const values = snapshot.byId[sessionId]?.projectionValues
    if (values?.sessionListMetadata?.blank === false) {
      if (!inHeader && !rosterFailed) return undefined
      if (values.agentPreset == null && values.agentPresetSelectable === true) return null
    }
    return values?.agentPreset ?? undefined
  })
  // Imported tasks may have a composed preset but no recorded choice yet.
  const preset = choice === null ? state.current || undefined : choice
  const developerTools = useDeveloperTools(value => value)
  const options = state.options.filter(option => showsPresetInCatalog(option, developerTools))
  const [open, setOpen] = useState(false)

  const close = useCallback(() => { setOpen(false) }, [])
  const choose = useCallback((id: string) => {
    setOpen(false)
    void select(id)
  }, [select])
  const dismiss = useCallback(() => { dismissRefusal(state.error) }, [dismissRefusal, state.error])
  const [sessionLabel, setSessionLabel] = useState<{ preset: string; source: PresetDisplaySource | null }>()

  useEffect(() => {
    // Deployments that compose no presets never label anything, so the roster
    // is only worth a request once a session reports one.
    if (choice !== undefined && (inHeader || !rosterFailed)) void load()
  }, [choice, inHeader, load, rosterFailed])

  useEffect(() => {
    if (preset === undefined || !rosterFailed) return
    let active = true
    void readLabel(sessionId).then((source) => {
      if (active) setSessionLabel({ preset, source })
    }, () => {
      // A failed label read keeps the recorded id.
    })
    return () => { active = false }
  }, [preset, readLabel, rosterFailed, sessionId])

  if (preset === undefined) return null

  const option = state.options.find(entry => entry.id === preset)
  let text: ReturnType<typeof presetDisplayText> | undefined
  if (option !== undefined) {
    text = presetDisplayText(option, t)
  } else if (rosterFailed && sessionLabel?.preset === preset && sessionLabel.source !== null) {
    text = presetDisplayText(sessionLabel.source, t)
  }
  return (
    <>
      <PresetMenu t={t} open={open} onClose={close} selectedId={preset}
        className={pickerCss.menuAnchor}
        items={presetMenuItems(options, t)}
        onSelect={choose}
        anchor={<button type="button" className={css.label} title={text?.description ?? t('headerHint')}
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
