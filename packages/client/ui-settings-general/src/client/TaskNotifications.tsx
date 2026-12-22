/** Task notification modal, result links, and per-device notification and sound controls. */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconSpeakerOutlineMedium,
  IconSpeakerOutlineRegular,
  Menu,
  Modal,
  SegmentedTabs,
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
  isTaskSoundTiming,
  TASK_SOUND_CHOICES,
  TASK_SOUND_SCENARIOS,
  TASK_SOUND_TIMINGS,
} from './task-sound.ts'
import { GeneralRow } from './GeneralRow.tsx'
import row from './GeneralRow.module.css'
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

const PREVIEW_HIGHLIGHT_MS = 750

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
  return <div className={css.insetRow}>
    <span className={css.insetLabel}>{label}</span>
    <Switch label={label} checked={checked} onChange={handleChange} />
  </div>
}

function PreferencePicker({ label, value, valueLabel, items, onSelect }: {
  label: string
  value: string
  valueLabel: string
  items: readonly MenuItem[]
  onSelect: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const handleToggle = useCallback(() => { setOpen(current => !current) }, [])
  const handleClose = useCallback(() => { setOpen(false) }, [])
  const handleSelect = useCallback((id: string) => {
    setOpen(false)
    onSelect(id)
  }, [onSelect])
  return (
    <Menu
      open={open}
      portal
      minWidthFromAnchor
      align="end"
      listClassName={css.menuList ?? ''}
      items={items}
      selectedId={value}
      onSelect={handleSelect}
      onClose={handleClose}
      anchor={(
        <Button
          variant="outline"
          className={css.picker}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={handleToggle}
        >
          <span>{valueLabel}</span>
          <IconChevronDownOutlineRegular size={14} aria-hidden="true" />
        </Button>
      )}
    />
  )
}

function TaskScenarioSoundRow({
  scenario,
  label,
  choice,
  choiceLabel,
  previewLabel,
  playing,
  menuItems,
  onSelectSound,
  onPreview,
}: {
  scenario: TaskSoundScenario
  label: string
  choice: TaskSoundChoice
  choiceLabel: string
  previewLabel: string
  playing: boolean
  menuItems: readonly MenuItem[]
  onSelectSound: (scenario: TaskSoundScenario, value: string) => void
  onPreview: (scenario: TaskSoundScenario, choice: TaskSoundChoice) => void
}) {
  const playable = isTaskSoundPreset(choice)
  const handleSelect = useCallback((id: string) => { onSelectSound(scenario, id) }, [onSelectSound, scenario])
  const handlePreview = useCallback(() => { onPreview(scenario, choice) }, [choice, onPreview, scenario])
  return (
    <div className={css.insetRow} data-sound-scenario={scenario}>
      <span className={css.insetLabel}>{label}</span>
      <div className={css.soundPicker}>
        <Button
          variant="ghost"
          className={css.previewButton}
          disabled={!playable}
          aria-label={`${previewLabel} · ${label}`}
          aria-pressed={playing}
          title={previewLabel}
          onClick={handlePreview}
        >
          {playing ? <IconSpeakerOutlineMedium size={18} /> : <IconSpeakerOutlineRegular size={18} />}
        </Button>
        <PreferencePicker label={label} value={choice} valueLabel={choiceLabel} items={menuItems} onSelect={handleSelect} />
      </div>
    </div>
  )
}

/** @param props - shared notification preferences. @returns optional banners, numeric badges, sound presets, and source switches. */
export function TaskPreferences({ useInbox, preferences, previewSound, mark, test, t }: PropsRuntime<'settings.general.group.notifications.item'> & Shared) {
  const { prefs, entries, error } = useInbox(value => value)
  const [playingScenario, setPlayingScenario] = useState<TaskSoundScenario | null>(null)
  const playingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (playingTimer.current !== undefined) clearTimeout(playingTimer.current)
  }, [])

  const triggerPreview = useCallback((scenario: TaskSoundScenario, choice: TaskSoundChoice) => {
    if (!isTaskSoundPreset(choice)) return
    previewSound(choice)
    setPlayingScenario(scenario)
    if (playingTimer.current !== undefined) clearTimeout(playingTimer.current)
    playingTimer.current = setTimeout(() => {
      playingTimer.current = undefined
      setPlayingScenario(null)
    }, PREVIEW_HIGHLIGHT_MS)
  }, [previewSound])

  const unreadIds = useMemo(() => entries.filter(item => item.unread).map(item => item.id), [entries])
  const enabledSourceCount = useMemo(() => sources.filter(source => prefs.enabled[source]).length, [prefs.enabled])
  const activeSoundCount = useMemo(
    () => TASK_SOUND_SCENARIOS.filter(scenario => isTaskSoundPreset(prefs.sounds[scenario])).length,
    [prefs.sounds],
  )

  const badgeId = useId()
  const handleBadgeChange = useCallback((badge: typeof prefs.badge) => {
    preferences({ ...prefs, badge })
  }, [preferences, prefs])
  const handleBannersChange = useCallback((banners: boolean) => { preferences({ ...prefs, banners }) }, [preferences, prefs])
  const handlePrivateChange = useCallback((hidden: boolean) => { preferences({ ...prefs, private: hidden }) }, [preferences, prefs])
  const handleSoundChange = useCallback((sound: boolean) => { preferences({ ...prefs, sound }) }, [preferences, prefs])
  const handleTimingSelect = useCallback((value: string) => {
    if (!isTaskSoundTiming(value)) return
    preferences({ ...prefs, soundTiming: value })
  }, [preferences, prefs])
  const handleSourceToggle = useCallback((source: TaskSource, value: boolean) => {
    preferences({ ...prefs, enabled: { ...prefs.enabled, [source]: value } })
  }, [preferences, prefs])
  const updateScenarioSound = useCallback((scenario: TaskSoundScenario, value: string): void => {
    if (!isTaskSoundChoice(value)) return
    preferences({ ...prefs, sounds: { ...prefs.sounds, [scenario]: value } })
    if (isTaskSoundPreset(value)) triggerPreview(scenario, value)
    else if (playingScenario === scenario) setPlayingScenario(null)
  }, [playingScenario, preferences, prefs, triggerPreview])
  const handleMarkAllRead = useCallback(() => { mark(unreadIds) }, [mark, unreadIds])

  const soundMenuItems = useMemo<MenuItem[]>(
    () => TASK_SOUND_CHOICES.map(option => ({ id: option, label: t(PRESET_LABEL[option]) })),
    [t],
  )
  const timingMenuItems = useMemo<MenuItem[]>(
    () => TASK_SOUND_TIMINGS.map(option => ({ id: option, label: t(TIMING_LABEL[option]) })),
    [t],
  )

  const badgeOptions = useMemo(() => {
    const option = (value: typeof prefs.badge) => ({
      value, label: t(value), id: `${badgeId}-${value}`, panelId: `${badgeId}-${value}-panel`,
    })
    return [option('number'), option('dot'), option('off')] as const
  }, [badgeId, t])

  return <div className={css.settings}>
    <GeneralRow title={t('banners')} description={t('description')}>
      <Switch label={t('banners')} checked={prefs.banners} onChange={handleBannersChange} />
    </GeneralRow>
    {prefs.banners && <GeneralRow title={t('private')}>
      <Switch label={t('private')} checked={prefs.private} onChange={handlePrivateChange} />
    </GeneralRow>}
    <GeneralRow title={t('badge')} description={badgeOptions.map(({ value, id, panelId }) => (
      <div key={value} className={css.badgeHint} role="tabpanel" id={panelId} aria-labelledby={id}
        hidden={prefs.badge !== value}>
        {t(`badge_${value}`)}
      </div>
    ))}>
      <SegmentedTabs variant="segmented" label={t('badge')} items={badgeOptions} value={prefs.badge}
        className={css.badgeTabs} onChange={handleBadgeChange} />
    </GeneralRow>
    <GeneralRow title={t('sound')} description={t('soundDesc')}>
      <div className={css.soundHeaderCtrl}>
        {prefs.sound && <PreferencePicker label={t('soundTiming')} value={prefs.soundTiming}
          valueLabel={t(TIMING_LABEL[prefs.soundTiming])} items={timingMenuItems} onSelect={handleTimingSelect} />}
        <Switch label={t('sound')} checked={prefs.sound} onChange={handleSoundChange} />
      </div>
    </GeneralRow>

    {prefs.sound && <div className={css.disclosureRow}>
      <details>
        <summary className={row.row}>
          <span className={row.title}>{t('soundScenarios')}</span>
          <span className={css.summaryMeta}>{activeSoundCount}/{TASK_SOUND_SCENARIOS.length}</span>
          <IconChevronDownOutlineRegular className={css.summaryChevron} size={14} aria-hidden="true" />
        </summary>
        <div className={css.insetList}>
          {TASK_SOUND_SCENARIOS.map(scenario => (
            <TaskScenarioSoundRow
              key={scenario}
              scenario={scenario}
              label={t(SCENARIO_LABEL[scenario])}
              choice={prefs.sounds[scenario]}
              choiceLabel={t(PRESET_LABEL[prefs.sounds[scenario]])}
              previewLabel={t('soundPreview')}
              playing={playingScenario === scenario}
              menuItems={soundMenuItems}
              onSelectSound={updateScenarioSound}
              onPreview={triggerPreview}
            />
          ))}
        </div>
      </details>
    </div>}

    <div className={css.disclosureRow}>
      <details>
        <summary className={row.row}>
          <span className={row.title}>{t('types')}</span>
          <span className={css.summaryMeta}>{enabledSourceCount}/{sources.length}</span>
          <IconChevronDownOutlineRegular className={css.summaryChevron} size={14} aria-hidden="true" />
        </summary>
        <div className={css.insetList}>
          {sources.map(source => (
            <TaskSourceSwitchRow
              key={source}
              source={source}
              label={t(source)}
              checked={prefs.enabled[source]}
              onToggle={handleSourceToggle}
            />
          ))}
        </div>
      </details>
    </div>

    <div className={css.footerActions}>
      {unreadIds.length > 0 && (
        <Button variant="ghost" size="sm" onClick={handleMarkAllRead}>
          {t('readAll')}
        </Button>
      )}
      <Button variant="outline" onClick={test}>{t('test')}</Button>
    </div>

    {error && <div className={css.error} role="alert">{t(error)}</div>}
  </div>
}
