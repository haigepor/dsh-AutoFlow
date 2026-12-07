/** Unified overview rail: task contributions, runtime sections, and environment details. */
import {
  useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type FocusEvent, type ReactNode,
} from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconFlatListOutlineRegular, Tooltip,
  IconDragHandleOutlineRegular, isBehindModal, observeComposition, useRowDragPreview,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { panelElementId, toggleElementId } from './element-ids.ts'
import { ENVIRONMENT_SECTION_ID } from './sections.ts'
import type { SessionPanelProps, SessionPanelSectionOwnerProps } from './slots.ts'
import { presentationOf } from './visibility.ts'
import css from './SessionPanel.module.css'

/**
 * Collapse the overlay on Escape pressed inside it. A press anywhere else, a
 * modal above the page, and an input method composing text leave the overlay
 * open, as does a handler that already took the key. Escape returns focus to
 * the toggle.
 * @param panel - the overlay element.
 * @param open - whether the overlay shows; false detaches the listeners.
 * @param toggleId - id of the Session's toggle.
 * @param close - closes the overlay.
 */
function useOverlayDismissal(panel: { readonly current: HTMLElement | null }, open: boolean, toggleId: string, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const composition = observeComposition(document)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || composition.guards(event) || event.defaultPrevented || isBehindModal(panel.current)) return
      // Only the overlay's own keys close it: a press elsewhere belongs to whatever the reader used last.
      if (panel.current?.contains(document.activeElement) !== true) return
      event.preventDefault()
      close()
      document.getElementById(toggleId)?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      composition.dispose()
    }
  }, [panel, open, toggleId, close])
}

/**
 * Hand focus to the header toggle when a focused expanded panel is removed.
 * @param hidden - whether expanded content is absent.
 * @param toggleId - id of the Session's toggle.
 * @returns focus handlers for the panel element.
 */
function useFocusReturn(hidden: boolean, toggleId: string): {
  readonly onFocus: () => void
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void
} {
  const inside = useRef(false)
  useEffect(() => {
    if (!hidden || !inside.current) return
    inside.current = false
    document.getElementById(toggleId)?.focus({ preventScroll: true })
  }, [hidden, toggleId])
  return useMemo(() => ({
    onFocus: () => { inside.current = true },
    onBlur: (event) => {
      // Removal can report no next target; only a move to another element leaves the panel.
      if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) inside.current = false
    },
  }), [])
}

/** Where a dragged section would land: beside this section, on this side of it. */
interface DropTarget {
  readonly id: string
  readonly placement: 'before' | 'after'
}

/** The half of a section the pointer is over, which is the side a dropped section lands on. */
function sectionHalf(event: DragEvent<HTMLElement>): DropTarget['placement'] {
  const rect = event.currentTarget.getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/**
 * Whether at least two visible sections have drag handles. CSS hides empty
 * sections, so the answer is read from the page.
 * @param head - a section's title row.
 * @returns whether a drag can change the order.
 */
function canReorder(head: Element): boolean {
  const panel = head.closest('[data-session-panel]')
  /* v8 ignore next -- a title row renders only inside the panel. */
  if (panel === null) return false
  let movable = 0
  for (const section of panel.querySelectorAll('[data-session-panel-section]')) {
    if (section.querySelector('[data-session-panel-grip]') !== null && getComputedStyle(section).display !== 'none') movable += 1
  }
  return movable >= 2
}

/**
 * Let the reader reorder the sections by dragging a section's title row onto
 * another section. The drag is the browser's own, with an offscreen copy of
 * the title row as its image, and a drop moves the section through
 * `moveSection`: to the side of the target the pointer's half names, and
 * always before Environment, whose own title row is no drag source. A drag
 * does not start while fewer than two shown sections can move.
 * @param moveSection - moves a section beside another.
 * @returns the section being dragged, where it would land, and the handlers for a section and its title row.
 */
function useSectionReorder(moveSection: (id: string, target: string, placement: DropTarget['placement']) => void) {
  const preview = useRowDragPreview(css.dragPreview as string)
  const [dragged, setDragged] = useState<string>()
  const [target, setTarget] = useState<DropTarget>()
  const end = (): void => {
    setDragged(undefined)
    setTarget(undefined)
  }
  const placementOver = (id: string, event: DragEvent<HTMLElement>): DropTarget['placement'] =>
    id === ENVIRONMENT_SECTION_ID ? 'before' : sectionHalf(event)
  return {
    dragged,
    target,
    section: (id: string) => ({
      onDragOver: (event: DragEvent<HTMLElement>): void => {
        if (dragged === undefined) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const placement = placementOver(id, event)
        setTarget(current => dragged === id
          ? undefined
          : current?.id === id && current.placement === placement ? current : { id, placement })
      },
      onDragLeave: (event: DragEvent<HTMLElement>): void => {
        // Leaving a child for another part of the section also reports a leave, and browsers name no next
        // target for it; the pointer's position says whether the drag left the section.
        const rect = event.currentTarget.getBoundingClientRect()
        const inside = event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom
        if (!inside) setTarget(current => current?.id === id ? undefined : current)
      },
      onDrop: (event: DragEvent<HTMLElement>): void => {
        if (dragged === undefined) return
        event.preventDefault()
        moveSection(dragged, id, placementOver(id, event))
        end()
      },
    }),
    head: (id: string) => id === ENVIRONMENT_SECTION_ID
      ? {}
      : {
        draggable: true,
        onDragStart: (event: DragEvent<HTMLElement>): void => {
          if (!canReorder(event.currentTarget)) {
            event.preventDefault()
            return
          }
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('application/x-dsh-session-panel-section', id)
          setDragged(id)
          preview.start(event)
        },
        onDragEnd: (): void => {
          if (preview.clear()) end()
        },
      },
  }
}

/**
 * Render the Session's overview, or nothing for a subagent Session, whose own conversation
 * navigation lives in its lineage header and subagent catalog.
 * @param props - Session projections, visibility actions, section roster, slot renderers, and localized copy.
 * @returns the width probe and current overview presentation, or null for a subagent Session.
 */
export function SessionPanel(props: SessionPanelProps): ReactNode {
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null)
  const listedChild = props.useSessions(state => state.byId[props.sessionId]?.origin === 'subagent')
  if (addressedChild || listedChild) return null
  return <RootSessionPanel {...props} />
}

/**
 * Render the overview capsule or expanded rail, retaining an invisible width probe while hidden.
 * Full plugin sections mount only while expanded; lightweight indicators remain in the header and capsule.
 */
function RootSessionPanel({
  sessionId, useVisibility, useSections, useProbes, createProbeRef, closeOverlay, expand, collapse,
  moveSection, renderSlot, renderFactorySlot, useProjection, t,
}: SessionPanelProps): ReactNode {
  const probe = useId()
  const [probeRef] = useState(() => createProbeRef(sessionId, probe))
  const fits = useProbes(probes => probes.get(probe) === true)
  const presentation = useVisibility(visibility => presentationOf(fits, visibility, sessionId))
  const sections = useSections(entries => entries)
  const todos = useProjection('todos')
  const completed = todos?.filter(item => item.status === 'completed').length ?? 0
  const panel = useRef<HTMLElement>(null)
  const capsule = useRef<HTMLButtonElement>(null)
  const [environmentOpen, setEnvironmentOpen] = useState(false)
  const dismissOverlay = useCallback(() => { closeOverlay(sessionId) }, [closeOverlay, sessionId])
  const owner = useMemo((): SessionPanelSectionOwnerProps | undefined =>
    presentation === 'docked' || presentation === 'overlay' ? { presentation, dismissOverlay } : undefined,
  [presentation, dismissOverlay])
  useOverlayDismissal(panel, presentation === 'overlay', toggleElementId(sessionId), dismissOverlay)
  const focus = useFocusReturn(presentation === 'hidden' || presentation === 'capsule', toggleElementId(sessionId))
  const reorder = useSectionReorder(moveSection)
  const collapsePanel = (): void => {
    collapse(sessionId)
    requestAnimationFrame(() => { capsule.current?.focus({ preventScroll: true }) })
  }
  return (
    <>
      <span ref={probeRef} className={css.dockProbe} data-session-panel-probe="" />
      {presentation === 'capsule' && (
        <Tooltip label={t('panel.expand')} side="bottom">
          <button type="button" ref={capsule} id={panelElementId(sessionId)} className={css.capsule}
            data-conversation-rail-state="capsule" data-session-panel-capsule=""
            aria-label={t('panel.expand')} aria-describedby={`${panelElementId(sessionId)}-progress ${panelElementId(sessionId)}-summary`}
            aria-expanded={false} onClick={() => { expand(sessionId, probe) }}>
            <IconFlatListOutlineRegular size={16} />
            <span id={`${panelElementId(sessionId)}-progress`} className={css.capsulePrimary}>{todos != null && todos.length > 0
              ? t('panel.taskProgress', { completed, total: todos.length }) : t('panel.name')}</span>
            <span id={`${panelElementId(sessionId)}-summary`} className={css.summary}>{renderFactorySlot('conversation.session.panel.indicators', { panelShown: false, summary: true })}</span>
            <IconChevronDownOutlineRegular size={12} />
          </button>
        </Tooltip>
      )}
      {owner !== undefined && (
        <aside id={panelElementId(sessionId)} className={css.panel} aria-label={t('panel.name')} ref={panel}
          onFocus={focus.onFocus} onBlur={focus.onBlur} data-session-panel={owner.presentation}
          data-conversation-rail-state="expanded">
          <div className={css.panelHeader}>
            <h2 className={css.panelTitle}>{t('panel.name')}</h2>
            <Tooltip label={t('panel.collapse')} side="bottom">
              <Button size="sm" aria-label={t('panel.collapse')} onClick={collapsePanel}>
                <IconChevronUpOutlineRegular size={16} />
              </Button>
            </Tooltip>
          </div>
          <div className={css.content}>
            <div className={css.tasks}>{renderSlot('conversation.body.overlay', {})}</div>
            {sections.map((section) => {
              const titleId = `${panelElementId(sessionId)}-${section.id}`
              const environment = section.id === ENVIRONMENT_SECTION_ID
              return (
                <section key={section.id} className={css.section} aria-labelledby={titleId}
                  data-session-panel-section={section.id} data-environment-collapsed={environment && !environmentOpen ? '' : undefined}
                  data-dragging={reorder.dragged === section.id ? '' : undefined}
                  data-drop-target={reorder.target?.id === section.id ? reorder.target.placement : undefined}
                  {...reorder.section(section.id)}>
                  <div className={css.head} {...reorder.head(section.id)}>
                    {environment ? <button type="button" className={css.environmentToggle} aria-expanded={environmentOpen}
                      aria-controls={titleId + '-body'} onClick={() => { setEnvironmentOpen(value => !value) }}>
                      <span id={titleId} className={css.title}>{section.label}</span>
                      <IconChevronDownOutlineRegular size={12} />
                    </button> : <h3 id={titleId} className={css.title}>{section.label}</h3>}
                    <div className={css.actions}>{renderSlot('conversation.session.panel.section.actions', {}, { entryKey: section.id })}</div>
                    {!environment && <span className={css.grip} aria-hidden="true" data-session-panel-grip=""><IconDragHandleOutlineRegular size={14} /></span>}
                  </div>
                  <div id={titleId + '-body'} className={css.body} hidden={environment && !environmentOpen}>
                    {renderSlot('conversation.session.panel.section', owner, { only: section.id })}
                  </div>
                </section>
              )
            })}
          </div>
        </aside>
      )}
    </>
  )
}
