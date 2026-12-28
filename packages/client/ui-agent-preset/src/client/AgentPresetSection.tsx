/** Preset selection settings: borderless two-column roster, fixed Humation avatars, Creator entry, and in-page details. */
import type { ReactNode } from 'react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  Button, IconChevronRightOutlineRegular, IconPlusOutlineRegular, Tag, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot, SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentPresetSectionState } from './section-store.ts'
import { isBuiltInPreset, presetDisplayText } from './locales.ts'
import { showsPresetInCatalog } from './settings-store.ts'
import { PresetDetailView } from './PresetDetailView.tsx'
import { PresetIllustration } from './PresetIllustration.tsx'
import css from './AgentPresetSection.module.css'

/** Settings actions and their shared controller state. */
export interface AgentPresetSectionInjected {
  hooks: {
    agentPresetSection: SnapshotStore<AgentPresetSectionState>
    /** Shared Coding Tools preference; off hides the built-in PTC and Minimal presets. */
    developerTools: ObservableSnapshot<boolean>
    /** Position of the switcher in started conversations on this client. */
    presetInHeader: ObservableSnapshot<boolean>
  }
  /** Stage the `cordis` preset and start a Creator-mode task; absent without a conversation flow. */
  startCreatorDraft?: () => void
  /** Move the switcher without changing the active or default preset. */
  setPresetInHeader: (value: boolean) => void
  load: () => Promise<void>
  /** Open one preset's declared composition in the read-only viewer. */
  view: (id: string) => Promise<void>
  /** Close the read-only viewer. */
  closeView: () => void
  makeDefault: (id: string) => Promise<void>
}

/** Props assembled by the settings renderer. */
export type AgentPresetSectionProps = PropsRuntime<'settings.section'> & PropsLocale<'settings.agentPreset'> & InjectFace<AgentPresetSectionInjected>

function PresetDescription({ text }: { text: string }): ReactNode {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [truncated, setTruncated] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    /* v8 ignore next -- the ref is attached before layout effects run. */
    if (el === null) return
    const measure = () => { setTruncated(el.scrollHeight > el.clientHeight) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [text])
  return (
    <Tooltip label={text} side="bottom" delayMs={400} disabled={!truncated} maxWidth={360}>
      <span ref={ref} className={css.itemDesc} title="">{text}</span>
    </Tooltip>
  )
}

/**
 * Render the borderless two-column preset roster and its in-page detail view.
 * @param props Settings actions, snapshot hooks and localized text.
 * @returns The preset settings section.
 */
export function AgentPresetSection({
  useAgentPresetSection, load, view, closeView, makeDefault, startCreatorDraft,
  close: closeSettings, useDeveloperTools, usePresetInHeader, setPresetInHeader, t,
}: AgentPresetSectionProps) {
  const state = useAgentPresetSection(value => value)
  const loading = state.status === 'idle' || state.status === 'loading'
  const initialLoading = loading && state.rows.length === 0
  const positionId = useId()
  const inHeader = usePresetInHeader(value => value)
  const developerTools = useDeveloperTools(enabled => enabled)
  const [detailId, setDetailId] = useState<string | null>(null)
  const returnFocusId = useRef<string | null>(null)
  const closeViewOnUnmount = useRef(closeView)
  const initialized = useRef(false)
  const creatorTitleId = useId()
  const creatorHintId = useId()

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void load()
  }, [load])
  useLayoutEffect(() => { closeViewOnUnmount.current = closeView }, [closeView])
  useEffect(() => () => { closeViewOnUnmount.current() }, [])

  // Restore focus to the preset row after returning from its detail view.
  useLayoutEffect(() => {
    if (detailId !== null || returnFocusId.current === null) return
    const id = returnFocusId.current
    returnFocusId.current = null
    /* v8 ignore next 4 -- the list row button is present when returning from detail view. */
    const target = [...document.querySelectorAll<HTMLElement>('[data-agent-preset-id]')]
      .find(node => node.dataset.agentPresetId === id)
      ?.querySelector<HTMLButtonElement>('button') ?? null
    if (target !== null) target.focus()
  }, [detailId])

  // Creator mode authors presets in conversation; it needs the flow to land a
  // session in and the self-referential preset on the roster.
  const creator = startCreatorDraft !== undefined && state.rows.some(row => row.id === 'cordis') ? startCreatorDraft : undefined
  const detailRow = detailId === null
    ? undefined
    : state.rows.find(row => row.id === detailId && showsPresetInCatalog(row, developerTools))

  const closeDetail = useCallback(() => {
    returnFocusId.current = detailId
    setDetailId(null)
    closeView()
  }, [closeView, detailId])
  const chooseDefault = useCallback(() => {
    if (detailId !== null) void makeDefault(detailId)
  }, [detailId, makeDefault])
  const retry = useCallback(() => { void load() }, [load])

  if (detailRow !== undefined) {
    const builtIn = isBuiltInPreset(detailRow)
    return (
      <section className={css.section} aria-busy={loading || state.saving}>
        <PresetDetailView
          key={detailRow.id}
          row={detailRow}
          builtIn={builtIn}
          saving={state.saving}
          pending={state.pendingId === detailRow.id}
          viewed={state.view}
          error={state.error}
          onBack={closeDetail}
          onMakeDefault={chooseDefault}
          onViewYaml={view}
          {...creator === undefined ? {} : {
            onEnterCreator: () => {
              closeSettings()
              creator()
            },
          }}
          t={t}
        />
      </section>
    )
  }

  const creatorItem = creator === undefined
    ? null
    : (
      <li className={css.item}>
        <button
          type="button"
          className={css.itemButton}
          aria-labelledby={creatorTitleId}
          aria-describedby={creatorHintId}
          disabled={state.saving}
          onClick={() => {
            closeSettings()
            creator()
          }}
        >
          <span className={css.creatorAvatar} aria-hidden="true">
            <IconPlusOutlineRegular size={20} />
          </span>
          <span className={css.itemMain}>
            <span className={css.itemTitleRow}>
              <span id={creatorTitleId} className={css.itemName}>{t('creatorDraft')}</span>
            </span>
            <span id={creatorHintId} className={css.itemDesc}>{t('creatorDraftHint')}</span>
          </span>
          <span className={css.itemChevron} aria-hidden="true">
            <IconChevronRightOutlineRegular size={14} />
          </span>
        </button>
      </li>
    )

  return (
    <section className={css.section} aria-busy={loading || state.saving}>
      <header className={css.pageHeader} data-settings-page-header>
        <h1 className={css.title}>{t('nav')}</h1>
      </header>
      <div className={css.positionRow}>
        <span id={positionId}>{t('switcherPosition')}</span>
        <div className={css.positions} role="radiogroup" aria-labelledby={positionId}>
          {(['header', 'composer'] as const).map(position => (
            <label key={position} className={css.position}>
              <input type="radio" name={positionId} value={position}
                checked={inHeader === (position === 'header')} onChange={() => { setPresetInHeader(position === 'header') }} />
              {t(position === 'header' ? 'showInHeader' : 'showInComposer')}
            </label>
          ))}
        </div>
      </div>
      {state.error === null ? null : (
        <div className={css.loadError}>
          <p className={css.error} role="alert">{state.error}</p>
          {state.status !== 'error' ? null : <Button variant="outline" onClick={retry}>{t('retryLoad')}</Button>}
        </div>
      )}
      {initialLoading ? (
        <>
          <span className={css.srOnly} role="status">{t('loading')}</span>
          <section className={css.group} data-agent-presets-skeleton aria-hidden="true">
            <div className={css.groupHeadRow}>
              <h3 className={css.groupHead}>{t('builtInGroup')}</h3>
            </div>
            <div className={css.items}>
              {[0, 1, 2, 3].map(index => (
                <div key={index} className={css.item} data-preset-skeleton-card>
                  <div className={css.itemButton}>
                    <span className={`${css.skeleton} ${css.skeletonAvatar}`} />
                    <span className={css.itemMain}>
                      <span className={`${css.skeleton} ${css.skeletonName}`} />
                      <span className={`${css.skeleton} ${css.skeletonLine}`} />
                      <span className={`${css.skeleton} ${css.skeletonShort}`} />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}
      {([true, false] as const).map((builtIn) => {
        const rows = state.rows.filter(row => isBuiltInPreset(row) === builtIn
          && showsPresetInCatalog(row, developerTools))
        const entry = builtIn ? null : creatorItem
        if (rows.length === 0 && entry === null) return null
        return (
          <section key={String(builtIn)} className={css.group}>
            <div className={css.groupHeadRow}>
              <h3 className={css.groupHead}>{t(builtIn ? 'builtInGroup' : 'customGroup')}</h3>
              {rows.length > 0 ? <span className={css.groupCount} aria-hidden="true">{rows.length}</span> : null}
            </div>
            <ul className={css.items}>
              {rows.map((row) => {
                const display = presetDisplayText(row, t)
                const pending = state.pendingId === row.id
                return (
                  <li key={row.id} data-agent-preset-id={row.id} className={css.item}>
                    <button
                      type="button"
                      className={css.itemButton}
                      onClick={() => {
                        closeView()
                        setDetailId(row.id)
                      }}
                    >
                      <span className={css.itemAvatar}>
                        <PresetIllustration id={row.id} size={48} />
                      </span>
                      <span className={css.itemMain}>
                        <span className={css.itemTitleRow}>
                          <span className={css.itemName} title={display.name}>{display.name}</span>
                          <code className={css.itemId} title={row.id}>{row.id}</code>
                          {pending ? (
                            <Tag tone="info"><span role="status">{t('switching')}</span></Tag>
                          ) : row.broken !== undefined ? (
                            <Tag tone="danger">{t('brokenBadge')}</Tag>
                          ) : row.isDefault ? (
                            <Tag tone="neutral">{t('defaultBadge')}</Tag>
                          ) : null}
                        </span>
                        {row.broken === undefined ? (
                          <PresetDescription text={display.description ?? t('noDescription')} />
                        ) : (
                          <span className={css.itemBrokenDesc} role="alert">{row.broken}</span>
                        )}
                      </span>
                      <span className={css.itemChevron} aria-hidden="true">
                        <IconChevronRightOutlineRegular size={14} />
                      </span>
                    </button>
                  </li>
                )
              })}
              {entry}
            </ul>
          </section>
        )
      })}
    </section>
  )
}
