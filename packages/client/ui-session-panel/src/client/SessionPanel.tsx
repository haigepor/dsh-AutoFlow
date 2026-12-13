/** Unified overview rail: task contributions, runtime sections, and environment details. */
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import { ActivitySection } from './ActivitySection.tsx'
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type DragEvent, type FocusEvent, type KeyboardEvent, type ReactNode,
} from 'react'
import {
  IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconChevronRightOutlineRegular, Tooltip,
  IconAgentPresetOutlineRegular, IconBranchOutlineRegular, IconCodeOutlineRegular, IconFlatListOutlineRegular,
  IconFolderOpenOutlineRegular, IconUsersOutlineRegular, IconDragHandleOutlineRegular, useRowDragPreview,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import { panelElementId, toggleElementId } from './element-ids.ts'
import { ENVIRONMENT_SECTION_ID } from './sections.ts'
import type { SessionPanelProps, SessionPanelSectionOwnerProps } from './slots.ts'
import { presentationOf } from './visibility.ts'
import { useSessionPanelMotion } from './useSessionPanelMotion.ts'
import css from './SessionPanel.module.css'

const NOOP = (): void => {}
const SECTION_ICONS = new Map([
  ['subagents', IconAgentPresetOutlineRegular],
  ['background-jobs', IconCodeOutlineRegular],
  ['change-requests', IconBranchOutlineRegular],
  ['shared-tasks', IconUsersOutlineRegular],
  [ENVIRONMENT_SECTION_ID, IconFolderOpenOutlineRegular],
])

/**
 * The first name that is not empty, which lets a heading fall through from the
 * Session's own title to its folder without printing a blank line.
 * @param names - candidate names, most specific first.
 * @returns the first name with text, or undefined when every candidate is empty.
 */
function firstNamed(...names: (string | undefined)[]): string | undefined {
  return names.find(name => name !== undefined && name !== '')
}

/**
 * Hand focus to the header toggle when a focused expanded panel is removed.
 * @param hidden - whether expanded content is absent.
 * @param toggleId - id of the Session's toggle.
 * @returns focus handlers for the panel element.
 */
function useFocusReturn(hidden: boolean, toggleId: string): {
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void
} {
  const inside = useRef(false)
  const lastSection = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!hidden || !inside.current) return
    inside.current = false
    document.getElementById(toggleId)?.focus({ preventScroll: true })
  }, [hidden, toggleId])
  return useMemo(() => ({
    onFocus: (event) => {
      inside.current = true
      lastSection.current = event.target.closest('section')
    },
    onBlur: (event) => {
      // Removal can report no next target; only a move to another element leaves the panel.
      if (event.relatedTarget !== null) {
        if (!event.currentTarget.contains(event.relatedTarget)) inside.current = false
        return
      }
      const panel = event.currentTarget
      const section = lastSection.current
      if (!section) return
      requestAnimationFrame(() => {
        if (!panel.isConnected || document.activeElement !== document.body || section.getClientRects().length) return
        const next = Array.from(panel.querySelectorAll<HTMLElement>('h3 button')).find(button =>
          (section.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) && button.getClientRects().length)
        const control = next ?? panel.querySelector<HTMLElement>('h2 button')
        control?.focus()
      })
    },
  }), [])
}

/** An absent preference leaves the section's initial disclosure unchanged. */
function readSectionPreference(key: string): boolean | undefined {
  try {
    const value = sessionStorage.getItem(key)
    return value === null ? undefined : value === 'true'
  } catch (error) {
    if (!(error instanceof DOMException)) throw error
    return undefined
  }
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
  return <RootSessionPanel key={props.sessionId} {...props} />
}

/**
 * Render the overview capsule or expanded rail, retaining an invisible width probe while hidden.
 * Plugin sections remain mounted until exit finishes; lightweight indicators remain in the header and capsule.
 */
function RootSessionPanel({
  sessionId, useSessions, useVisibility, useActivityItems, watchActivityItems, useMediaQuery,
  useContextMenu, useSections, useProbes, createProbeRef, expand, collapse,
  moveSection, renderSlot, renderFactorySlot, useProjection, t,
}: SessionPanelProps): ReactNode {
  const probe = useId()
  const [probeRef] = useState(() => createProbeRef(sessionId, probe))
  const anchor = useRef<HTMLSpanElement | null>(null)
  const attachProbe = useMemo(() => (element: HTMLSpanElement | null): void => {
    anchor.current = element
    probeRef(element)
  }, [probeRef])
  const fits = useProbes(probes => probes.get(probe) === true)
  const fitKnown = useProbes(probes => probes.has(probe))
  const expanded = useVisibility(visibility => visibility.expanded && !visibility.hidden)
  const presentation = useVisibility(visibility => presentationOf(fits, visibility))
  const sections = useSections(entries => entries)
  const itemsByActivity = useActivityItems(bySession => bySession.get(sessionId))
  const canHover = useMediaQuery('(hover: hover)')
  useEffect(() => watchActivityItems(sessionId), [sessionId, watchActivityItems])
  const [expandedSections, setExpandedSections] = useState<Readonly<Record<string, boolean>>>({})
  const setSectionExpanded = useCallback((id: string, next: boolean): void => {
    setExpandedSections(current => ({ ...current, [id]: next }))
  }, [])
  const cwd = useProjection('workingDirectory')
  const initialPath = useSessions(snapshot => snapshot.byId[sessionId]?.cwd)
  const sessionTitle = useSessions(snapshot => snapshot.byId[sessionId]?.displayTitle)
  const directory = cwd ?? initialPath
  const heading = firstNamed(sessionTitle?.trim(), directory && pathPartsOf(directory).name) ?? t('panel.name')
  const todos = useProjection('todos')
  const activeTask = todos?.find(item => item.status === 'in_progress') ?? todos?.find(item => item.status === 'pending')
  const completed = todos?.filter(item => item.status === 'completed').length ?? 0
  const panel = useRef<HTMLElement>(null)
  const { mounted, narrowingOut, incomingWidth } = useSessionPanelMotion(
    panel, anchor, fits, presentation === 'docked', expanded, sections,
  )
  // Split the saved order in place, including plugins dragged past Change requests.
  const project = sections.findIndex(section => section.id === 'change-requests' || section.id === ENVIRONMENT_SECTION_ID)
  const split = project < 0 ? sections.length : project
  const groups = [
    { name: 'activity', entries: sections.slice(0, split) },
    { name: 'project', entries: sections.slice(split) },
  ]
  const headingButton = useRef<HTMLButtonElement>(null)
  const restoreHeading = useRef(false)
  const [announcement, setAnnouncement] = useState('')
  const [preferences, setPreferences] = useState(() => new Map<string, boolean | undefined>(sections.map(({ id }) => [
    id, readSectionPreference(`dsh.sessionPanel.open:${sessionId}:${id}`),
  ])))
  const owner = useMemo((): SessionPanelSectionOwnerProps | undefined =>
    mounted ? { presentation: 'docked', dismissOverlay: NOOP } : undefined,
  [mounted])
  useLayoutEffect(() => {
    const publish = (width: number): void => {
      document.documentElement.style.setProperty(
        '--dsh-conversation-rail-clearance-global',
        width > 0 ? `calc(${width}px + var(--dsh-conversation-rail-gap))` : '0px',
      )
    }
    if (expanded && !fitKnown) return
    if (incomingWidth !== null) {
      publish(incomingWidth)
      return
    }
    const node = panel.current
    if (!mounted || narrowingOut || node === null) {
      publish(0)
      return
    }
    const syncWidth = (): void => {
      publish(node.offsetWidth || Math.round(node.getBoundingClientRect().width))
    }
    syncWidth()
    const observer = new ResizeObserver(syncWidth)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [expanded, fitKnown, mounted, narrowingOut, incomingWidth, sessionId])
  const focus = useFocusReturn(presentation === 'hidden' || presentation === 'capsule' || narrowingOut, toggleElementId(sessionId))
  const reorder = useSectionReorder(moveSection)
  const collapsePanel = (): void => {
    collapse(sessionId)
    document.getElementById(toggleElementId(sessionId))?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (presentation === 'docked' && restoreHeading.current) {
      restoreHeading.current = false
      headingButton.current?.focus({ preventScroll: true })
    }
  }, [presentation])
  const moveByKey = (event: KeyboardEvent, id: string, label: string): void => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const visible = Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-session-panel-section]') ?? [])
      .filter(node => node.querySelector('[data-session-panel-grip]') && getComputedStyle(node).display !== 'none')
    const index = visible.findIndex(node => node.dataset['sessionPanelSection'] === id)
    const up = event.key === 'ArrowUp'
    const next = index + (up ? -1 : 1)
    const target = visible[next]?.dataset['sessionPanelSection']
    if (index < 0 || target === undefined) return
    event.preventDefault()
    moveSection(id, target, up ? 'before' : 'after')
    setAnnouncement(t('section.moved', { label, position: next + 1, total: visible.length }))
    const grip = event.currentTarget.hasAttribute('data-session-panel-grip')
    requestAnimationFrame(() => {
      const moved = [...panel.current?.querySelectorAll<HTMLElement>('[data-session-panel-section]') ?? []]
        .find(section => section.dataset['sessionPanelSection'] === id)
      moved?.querySelector<HTMLElement>(grip ? '[data-session-panel-grip]' : 'h3 button')?.focus()
    })
  }
  return (
    <>
      <span ref={attachProbe} className={css.dockProbe} data-session-panel-probe=""
        data-conversation-rail-incoming={incomingWidth ?? undefined} />
      {!mounted && presentation === 'capsule' && (
        <Tooltip label={t('panel.expand')} side="bottom">
          <button type="button" id={panelElementId(sessionId)} className={css.capsule}
            data-conversation-rail-state="capsule" data-session-panel-capsule=""
            aria-label={t('panel.expand')} aria-describedby={`${panelElementId(sessionId)}-progress ${panelElementId(sessionId)}-summary`}
            aria-expanded={false} onClick={() => { restoreHeading.current = true; expand(sessionId, probe) }}>
            <span id={`${panelElementId(sessionId)}-progress`} className={css.capsulePrimary}>{activeTask && todos
              ? t('panel.taskProgress', { completed, total: todos.length }) : heading}</span>
            {activeTask && <span className={css.activeTask}>{activeTask.content}</span>}
            <span id={`${panelElementId(sessionId)}-summary`} className={css.summary}>{renderFactorySlot('conversation.session.panel.indicators', { panelShown: false, summary: true })}</span>
            <IconChevronDownOutlineRegular size={12} />
          </button>
        </Tooltip>
      )}
      {owner !== undefined && (
        <aside id={panelElementId(sessionId)} className={css.panel} aria-label={t('panel.name')} ref={panel}
          onFocus={focus.onFocus} onBlur={focus.onBlur} data-session-panel={owner.presentation}
          data-conversation-rail-state="expanded" inert={presentation !== 'docked' || narrowingOut}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented
              || reorder.dragged !== undefined || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
            event.stopPropagation()
            collapsePanel()
          }}>
          <span className={css.announcement} aria-live="polite">{announcement}</span>
          <div className={css.content} id={panelElementId(sessionId) + '-content'}>
            <div className={css.surface} data-panel-group="session">
              <h2 className={css.panelHeader}>
                <Tooltip label={[heading, directory].filter(Boolean).join(' · ')} delayMs={500} portal>
                  <button type="button" ref={headingButton} className={css.panelTitle} aria-label={t('panel.collapse')} aria-expanded
                    aria-controls={panelElementId(sessionId) + '-content'} onClick={collapsePanel}>
                    <span className={css.headingIcon} aria-hidden="true">
                      <IconFlatListOutlineRegular size={14} />
                    </span>
                    <span className={css.headingTitle} dir="auto">{heading}</span>
                    <IconChevronUpOutlineRegular size={14} />
                  </button>
                </Tooltip>
              </h2>
              <div className={css.tasks} data-panel-tasks="">{renderSlot('conversation.body.overlay', {})}</div>
            </div>
            {groups.map(({ name, entries }) => (
              <div className={css.surface} data-panel-group={name} key={name}>
                {entries.map((section) => {
                  const items = itemsByActivity?.get(section.id)
                  if (section.kind === 'activity' && !items?.length) return null
                  const titleId = `${panelElementId(sessionId)}-${section.id}`
                  const environment = section.id === ENVIRONMENT_SECTION_ID
                  const storageKey = `dsh.sessionPanel.open:${sessionId}:${section.id}`
                  const stored = preferences.has(section.id) ? preferences.get(section.id) : readSectionPreference(storageKey)
                  const open = stored ?? !environment
                  const toggle = (): void => {
                    setPreferences(current => new Map(current).set(section.id, !open))
                    try {
                      sessionStorage.setItem(storageKey, String(!open))
                    } catch (error) {
                      // Storage can be blocked by the browser. Keep this window's in-memory preference.
                      if (!(error instanceof DOMException)) throw error
                    }
                  }
                  const Icon = SECTION_ICONS.get(section.id) ?? IconFlatListOutlineRegular
                  const Chevron = open ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular
                  return (
                    <section key={section.id} className={css.section} aria-labelledby={titleId}
                      data-session-panel-section={section.id} data-section-open={open}
                      data-dragging={reorder.dragged === section.id ? '' : undefined}
                      data-drop-target={reorder.target?.id === section.id ? reorder.target.placement : undefined}
                      {...reorder.section(section.id)}>
                      <div className={css.head} {...reorder.head(section.id)}>
                        <h3 className={css.sectionHeading}>
                          <button type="button" className={css.sectionToggle} aria-expanded={open}
                            aria-controls={titleId + '-body'} onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); toggle() }}
                            onKeyDown={(event) => { moveByKey(event, section.id, section.label) }}>
                            <span data-panel-symbol="" aria-hidden="true">
                              <Icon size={14} />
                              <Chevron size={14} />
                            </span>
                            <span id={titleId} className={css.title}>{section.label}</span>
                          </button>
                        </h3>
                        <div className={css.actions}>{renderSlot('conversation.session.panel.section.actions', {}, { entryKey: section.id })}</div>
                        {!environment && <span className={css.grip} data-session-panel-grip="" tabIndex={0}
                          role="group" aria-label={t('section.move', { label: section.label })} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                          onKeyDown={(event) => { moveByKey(event, section.id, section.label) }}>
                          <IconDragHandleOutlineRegular size={14} />
                        </span>}
                      </div>
                      <div id={titleId + '-body'} className={css.body} hidden={!open}>
                        {section.kind === 'activity' && items !== undefined
                          ? <ActivitySection activityId={section.id} sectionTitle={section.label} items={items}
                            dismissOverlay={owner.dismissOverlay} canHover={canHover} fold={items.length > 5}
                            expanded={expandedSections[section.id] ?? false} onExpandedChange={setSectionExpanded}
                            renderSlot={renderSlot} useContextMenu={useContextMenu} t={t} />
                          : renderSlot('conversation.session.panel.section', owner, { only: section.id })}
                      </div>
                    </section>
                  )
                })}
              </div>
            ))}
          </div>
        </aside>
      )}
    </>
  )
}
