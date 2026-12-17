/** Task notification modal, result links, and per-device notification and sound controls. */
import { useCallback, useMemo, useState } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  Menu,
  Modal,
  Switch,
  Toast,
  type MenuItem,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime, PropsLocale, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TaskSoundChoice, TaskSoundScenario, TaskSoundTiming } from '../types.ts'
import type { createTaskController } from './task-controller.ts'
import { describe, type CopyKey } from './task-copy.ts'
import { sources } from './task-inbox.ts'
import {
  isTaskSoundChoice,
  isTaskSoundPreset,
  TASK_SOUND_CHOICES,
  TASK_SOUND_SCENARIOS,
  TASK_SOUND_TIMINGS,
} from './task-sound.ts'
import css from './TaskNotifications.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { 'tasks.inbox': CopyKey }
}
type Shared = InjectFace<ReturnType<typeof createTaskController>> & PropsLocale<'tasks.inbox'>

const SCENARIO_LABEL: Record<TaskSoundScenario, CopyKey> = {
  attention: 'scenarioAttention',
  completed: 'scenarioCompleted',
  error: 'scenarioError',
  update: 'scenarioUpdate',
}

const PRESET_LABEL: Record<TaskSoundChoice, CopyKey> = {
  glass: 'presetGlass',
  pop: 'presetPop',
  tink: 'presetTink',
  chime: 'presetChime',
  basso: 'presetBasso',
  none: 'presetNone',
}

const TIMING_LABEL: Record<TaskSoundTiming, CopyKey> = {
  background: 'soundBackground',
  always: 'soundAlways',
}

/** @param props - live notifications and version-specific read actions. @returns the result list and transient feedback. */
export function TaskCenter({ useInbox, close, select, mark, dismiss, t, useSessions }: PropsRuntime<'shell.overlay'> & Shared) {
  const { open, entries, error, feedback } = useInbox(value => value)
  const sessions = useSessions(value => value.byId)
  const unread = entries.filter(item => item.unread)
  const items = [...unread.sort((a, b) => Number(a.outcome === 'completed') - Number(b.outcome === 'completed')),
    ...entries.filter(item => !item.unread)]
  const handleMarkAll = useCallback(() => { mark(unread.map(item => item.id)) }, [mark, unread])
  return <>
    {feedback && <Toast key={feedback} text={feedback} onDone={dismiss} />}
    <Modal open={open} title={t('center')} onClose={close} closeLabel={t('close')} className={css.dialog ?? ''}>
      <div className={css.actions}>
        <span>{unread.length} {t('unread')}</span>
        <Button variant="ghost" size="sm" disabled={!unread.length} onClick={handleMarkAll}>{t('readAll')}</Button>
      </div>
      {error && <div role="alert">{t(error)}</div>}
      {!items.length && <div className={css.empty}>{t('empty')}</div>}
      {items.map((item) => {
        const sessionTitle = item.sessionId ? sessions[item.sessionId]?.title : undefined
        return <button key={item.id} type="button" className={css.item} onClick={() => { select(item.id) }}>
          <span className={css.indicator} data-unread={item.unread} data-warning={item.outcome !== 'completed'} />
          <span className={css.info}><strong>{describe(t, item)}</strong>
            <span>{t(item.source)}{sessionTitle ? ` · ${sessionTitle}` : ''}</span>
          </span>
          <time>{new Date(item.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
        </button>
      })}
    </Modal>
  </>
}

type TaskSource = (typeof sources)[number]

function TaskSourceSwitchRow({ source, label, checked, onToggle }: {
  source: TaskSource
  label: string
  checked: boolean
  onToggle: (source: TaskSource, value: boolean) => void
}) {
  const handleChange = useCallback((value: boolean) => { onToggle(source, value) }, [onToggle, source])
  return <div className={css.row}>{label}<Switch label={label} checked={checked} onChange={handleChange} /></div>
}

function TaskScenarioSoundRow({
  scenario,
  label,
  choice,
  choiceLabel,
  previewLabel,
  menuItems,
  onSelectSound,
  onPreview,
}: {
  scenario: TaskSoundScenario
  label: string
  choice: TaskSoundChoice
  choiceLabel: string
  previewLabel: string
  menuItems: readonly MenuItem[]
  onSelectSound: (scenario: TaskSoundScenario, value: string) => void
  onPreview: (choice: TaskSoundChoice) => void
}) {
  const [open, setOpen] = useState(false)
  const playable = isTaskSoundPreset(choice)
  const handleToggle = useCallback(() => { setOpen(current => !current) }, [])
  const handleClose = useCallback(() => { setOpen(false) }, [])
  const handleSelect = useCallback((id: string) => {
    setOpen(false)
    onSelectSound(scenario, id)
  }, [onSelectSound, scenario])
  const handlePreview = useCallback(() => { onPreview(choice) }, [choice, onPreview])
  return (
    <div className={css.row}>
      <span>{label}</span>
      <div className={css.soundControl}>
        <Menu
          open={open}
          portal
          minWidthFromAnchor
          align="end"
          className={css.soundMenuAnchor ?? ''}
          listClassName={css.soundMenuList ?? ''}
          items={menuItems}
          selectedId={choice}
          onSelect={handleSelect}
          onClose={handleClose}
          anchor={(
            <Button
              variant="outline"
              size="sm"
              className={css.soundTrigger ?? ''}
              aria-label={label}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={handleToggle}
            >
              <span className={css.soundTriggerLabel}>{choiceLabel}</span>
              <IconChevronDownOutlineRegular className={css.soundChevron} size={14} aria-hidden="true" />
            </Button>
          )}
        />
        <Button
          variant="ghost"
          size="sm"
          className={css.previewButton ?? ''}
          disabled={!playable}
          aria-label={`${previewLabel} · ${label}`}
          title={previewLabel}
          onClick={handlePreview}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M3 2.25a.6.6 0 0 1 .9-.52l6 3.75a.6.6 0 0 1 0 1.04l-6 3.75a.6.6 0 0 1-.9-.52v-7.5Z" />
          </svg>
        </Button>
      </div>
    </div>
  )
}

/** @param props - shared notification preferences. @returns optional banners, numeric badges, sound presets, and source switches. */
export function TaskPreferences({ useInbox, preferences, previewSound, test, t }: PropsRuntime<'settings.general.group.notifications.item'> & Shared) {
  const { prefs, error } = useInbox(value => value)
  const handleBannersChange = useCallback((banners: boolean) => { preferences({ ...prefs, banners }) }, [preferences, prefs])
  const handlePrivateChange = useCallback((hidden: boolean) => { preferences({ ...prefs, private: hidden }) }, [preferences, prefs])
  const handleSoundChange = useCallback((sound: boolean) => { preferences({ ...prefs, sound }) }, [preferences, prefs])
  const handleSourceToggle = useCallback((source: TaskSource, value: boolean) => {
    preferences({ ...prefs, enabled: { ...prefs.enabled, [source]: value } })
  }, [preferences, prefs])
  const updateScenarioSound = useCallback((scenario: TaskSoundScenario, value: string): void => {
    if (!isTaskSoundChoice(value)) return
    preferences({ ...prefs, sounds: { ...prefs.sounds, [scenario]: value } })
    if (isTaskSoundPreset(value)) previewSound(value)
  }, [preferences, prefs, previewSound])
  const soundMenuItems = useMemo<MenuItem[]>(
    () => TASK_SOUND_CHOICES.map(option => ({ id: option, label: t(PRESET_LABEL[option]) })),
    [t],
  )
  return <div className={css.settings}>
    <div className={css.row}>
      <div className={css.info}>{t('banners')}<span>{t('description')}</span></div>
      <Switch label={t('banners')} checked={prefs.banners} onChange={handleBannersChange} />
    </div>
    <div className={css.row}>{t('badge')}
      <div role="group" aria-label={t('badge')} className={css.choices}>
        {(['number', 'dot', 'off'] as const).map(badge => <button type="button" key={badge} aria-pressed={prefs.badge === badge}
          onClick={() => { preferences({ ...prefs, badge }) }}>{t(badge)}</button>)}
      </div>
    </div>
    {prefs.banners && <div className={css.row}>{t('private')}
      <Switch label={t('private')} checked={prefs.private} onChange={handlePrivateChange} />
    </div>}
    <div className={css.row}>
      <div className={css.info}>{t('sound')}<span>{t('soundDesc')}</span></div>
      <Switch label={t('sound')} checked={prefs.sound} onChange={handleSoundChange} />
    </div>
    {prefs.sound && <div className={css.row}>{t('soundTiming')}
      <div role="group" aria-label={t('soundTiming')} className={css.choices}>
        {TASK_SOUND_TIMINGS.map(timing => <button type="button" key={timing} aria-pressed={prefs.soundTiming === timing}
          onClick={() => { preferences({ ...prefs, soundTiming: timing }) }}>{t(TIMING_LABEL[timing])}</button>)}
      </div>
    </div>}
    {prefs.sound && <div className={css.row}>
      <details className={css.categories}><summary>{t('soundScenarios')}<IconChevronDownOutlineRegular size={14}/></summary>
        {TASK_SOUND_SCENARIOS.map(scenario => (
          <TaskScenarioSoundRow
            key={scenario}
            scenario={scenario}
            label={t(SCENARIO_LABEL[scenario])}
            choice={prefs.sounds[scenario]}
            choiceLabel={t(PRESET_LABEL[prefs.sounds[scenario]])}
            previewLabel={t('soundPreview')}
            menuItems={soundMenuItems}
            onSelectSound={updateScenarioSound}
            onPreview={previewSound}
          />
        ))}
      </details>
    </div>}
    <div className={css.row}>
      <details className={css.categories}><summary>{t('types')}<IconChevronDownOutlineRegular size={14}/></summary>
        {sources.map(source => (
          <TaskSourceSwitchRow
            key={source}
            source={source}
            label={t(source)}
            checked={prefs.enabled[source]}
            onToggle={handleSourceToggle}
          />
        ))}
      </details>
      <Button variant="outline" size="sm" onClick={test}>{t('test')}</Button>
    </div>
    {error && <div role="alert">{t(error)}</div>}
  </div>
}
