import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { ConversationContentProps, ConversationViewsProps, HeroSuggestionPrefillOutcome, InputZone } from '../contract/slots.ts'
import { HeroShell, WorkspaceChip, workspaceLabel } from './EmptyHero.tsx'
import css from './ConversationRoot.module.css'

function ConversationSessionView({ focus, renderSlot }: ConversationViewsProps) {
  return renderSlot('conversation.session', { focus })
}

function NoConversationWidthControls() {
  return null
}

/**
 * Render the shared Conversation body and its occurrence-selected local Components.
 * @param props - Factory input, standard Session sources, and Conversation seats.
 * @returns the Conversation view, Composer, and optional width controls.
 */
export function ConversationContent(props: ConversationContentProps) {
  if (props.readOnly !== undefined) {
    return (
      <div className={css.contentContainer} data-conversation-readonly="">
        <div className={clsx(css.body, css.embeddedBody)} data-content-phase="active">
          <div className={css.scrollBody} data-conversation-scroll="">
            {props.renderSlot('conversation.session', { view: 'chat', readOnly: props.readOnly })}
          </div>
        </div>
      </div>
    )
  }
  return <EditableConversationContent {...props} />
}

function EditableConversationContent(props: ConversationContentProps) {
  const {
    sessionId, phase, hero, useSession, useSessions, useSessionStatus,
    useWorkspaces, useInput, useComposerBlock, useWorkspaceMark, renderSlot, renderSlotChain,
    moveDraft, t, useFactorySlot, inputActions,
  } = props
  const session = useSession(snapshot => snapshot)
  const Views = useFactorySlot('views', ConversationSessionView)
  const WidthControls = useFactorySlot('widthControls', NoConversationWidthControls)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const bodyRail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rail = bodyRail.current
    if (body === null || rail === null) return
    const frame = body.closest('[data-app-frame]')
    let frameMode: 'sync' | 'instant' | null = null
    const setClearance = (value: string | null): void => {
      if (value === null) {
        if (body.style.getPropertyValue('--dsh-conversation-rail-clearance') !== '') {
          body.style.removeProperty('--dsh-conversation-rail-clearance')
        }
        return
      }
      if (body.style.getPropertyValue('--dsh-conversation-rail-clearance') !== value) {
        body.style.setProperty('--dsh-conversation-rail-clearance', value)
      }
    }
    const syncLayout = (): void => {
      const frameAnimating = frame !== null
        && frame.hasAttribute('data-animating')
        && !frame.hasAttribute('data-dragging')
        && !frame.hasAttribute('data-rightbar-instant')
      if (!frameAnimating) frameMode = null
      const wasDocked = body.hasAttribute('data-rail-docked')
      const expanded = rail.querySelector<HTMLElement>('[data-conversation-rail-state="expanded"]')
      const incomingNode = rail.querySelector<HTMLElement>('[data-conversation-rail-incoming]')
      const incomingRaw = incomingNode?.getAttribute('data-conversation-rail-incoming') ?? null
      const incomingWidth = incomingRaw === null ? 0 : Number(incomingRaw)
      const width = expanded !== null && body.getBoundingClientRect().width >= 920
        ? (expanded.offsetWidth || Math.round(expanded.getBoundingClientRect().width))
        : 0
      if (width > 0) {
        if (frameAnimating) {
          // If this frame transition started by crossing 920px (`sync`), keep the synced 500ms curve uninterrupted
          // without rewriting identical clearance; otherwise track 100cqi instantaneously with zero 1-frame RO lag.
          frameMode ??= wasDocked ? 'instant' : 'sync'
          if (frameMode === 'sync') {
            setClearance(`calc(${width}px + var(--dsh-conversation-rail-gap))`)
            body.setAttribute('data-rail-transition', 'sync')
          } else {
            setClearance('calc(var(--dsh-conversation-rail-width) + var(--dsh-conversation-rail-gap))')
            body.setAttribute('data-rail-transition', 'instant')
          }
        } else {
          setClearance(`calc(${width}px + var(--dsh-conversation-rail-gap))`)
          body.removeAttribute('data-rail-transition')
        }
        body.setAttribute('data-rail-docked', '')
      } else if (frameAnimating && Number.isFinite(incomingWidth) && incomingWidth > 0) {
        // Widening past 920px into a docked overview: reserve fixed target width once at t=0 on the frame's curve.
        frameMode = 'sync'
        setClearance(`calc(${incomingWidth}px + var(--dsh-conversation-rail-gap))`)
        body.setAttribute('data-rail-docked', '')
        body.setAttribute('data-rail-transition', 'sync')
      } else {
        // Keep the previous width while the new Session measures its overview.
        // A capsule or an empty slot must not inherit a stale reservation.
        const measuring = phase === 'settling' || (phase === 'active' && expanded === null
          && rail.querySelector('[data-session-panel-probe]') !== null
          && rail.querySelector('[data-conversation-rail-state]') === null)
        if (measuring) setClearance(null)
        else setClearance('0px')
        body.removeAttribute('data-rail-docked')
        if (frameAnimating) {
          frameMode ??= wasDocked ? 'sync' : 'instant'
          body.setAttribute('data-rail-transition', frameMode)
        } else {
          body.removeAttribute('data-rail-transition')
        }
      }
    }
    syncLayout()
    const resizeObserver = new ResizeObserver(syncLayout)
    resizeObserver.observe(rail)
    resizeObserver.observe(body)
    const mutationObserver = new MutationObserver(syncLayout)
    mutationObserver.observe(rail, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-conversation-rail-state', 'data-conversation-rail-incoming'],
    })
    const frameObserver = frame === null ? null : new MutationObserver(syncLayout)
    if (frame !== null && frameObserver !== null) {
      frameObserver.observe(frame, {
        attributes: true,
        attributeFilter: ['data-animating', 'data-dragging', 'data-center-target', 'data-rightbar-instant'],
      })
    }
    return () => {
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      frameObserver?.disconnect()
    }
  }, [body, phase, sessionId])
  const pendingInteraction = useSessionStatus(snapshot =>
    sessionId === undefined ? undefined : snapshot.get(sessionId)?.pendingInteraction)
  const inputState = useInput(s => s)
  const cwd = useSessions(s => sessionId === undefined ? undefined : s.byId[sessionId]?.cwd)
  const workspaces = useWorkspaces(s => s)
  // A plugin this package cannot import (ui-model-selection) says this session cannot
  // send; its reason is already localized by whoever raised it.
  const composerBlock = useComposerBlock(block => block)
  const marked = useWorkspaceMark(registered => registered)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<WorkspaceId | undefined>()
  const pickerAnchor = useRef<HTMLButtonElement>(null)

  // The body publishes the scrollport and composer sizes for View chrome and
  // the sibling rail. Scrollport-local values remain available to View consumers.
  // The viewport width includes padding, so the inset it sizes does not change it.
  // Callback ref, not an effect; stable identity prevents observer churn
  // while the first blank session fills the resident body outlet.
  const seatObserver = useRef<ResizeObserver | null>(null)
  const seatResizeRef = useCallback((seat: HTMLDivElement | null): void => {
    seatObserver.current?.disconnect()
    seatObserver.current = null
    const scroller = seat?.parentElement ?? null
    if (seat === null || scroller === null) return
    const content = scroller.closest<HTMLElement>('[data-conversation-content]')
    /* v8 ignore next -- the scroll body renders only inside the Conversation body. */
    if (content === null) return
    let width: number | undefined
    let composerHeight: number | undefined
    let viewportHeight: number | undefined
    seatObserver.current = new ResizeObserver(() => {
      if (composerHeight !== seat.offsetHeight) {
        composerHeight = seat.offsetHeight
        for (const target of [scroller, content]) target.style.setProperty('--dsh-composer-height', `${composerHeight}px`)
      }
      if (viewportHeight !== scroller.clientHeight) {
        viewportHeight = scroller.clientHeight
        for (const target of [scroller, content]) target.style.setProperty('--dsh-conversation-viewport-height', `${viewportHeight}px`)
      }
      // The body is an ancestor of the whole transcript: write its property only when the width changes,
      // not on every report of the composer's height.
      if (scroller.clientWidth === width) return
      width = scroller.clientWidth
      content.style.setProperty('--dsh-conversation-viewport-width', `${width}px`)
    })
    seatObserver.current.observe(seat)
    // The scrollport's border box: its end inset changes only the content box, and no published length depends on that.
    seatObserver.current.observe(scroller, { box: 'border-box' })
  }, [])

  const sessionWorkspace = sessionId === undefined
    ? undefined
    : workspaces.items.find(workspace => workspace.sessionIds.includes(sessionId))
  const pendingWorkspace = workspaces.items.find(
    workspace => workspace.workspaceId === pendingWorkspaceId,
  )

  // Clear the pending pick once the session lands in it, or when the picked
  // workspace disappears from a ready list (deleted from the sidebar).
  useEffect(() => {
    if (pendingWorkspaceId === undefined) return
    if (sessionWorkspace?.workspaceId === pendingWorkspaceId
      || (workspaces.phase === 'ready' && pendingWorkspace === undefined)) {
      setPendingWorkspaceId(undefined)
    }
  }, [pendingWorkspaceId, sessionWorkspace?.workspaceId, workspaces.phase, pendingWorkspace])

  const zone: InputZone | undefined =
    session === undefined || inputState === undefined ? undefined : { session, input: inputState }

  // Prefer a pending choice. Use the directory name only while workspace data loads. Once loaded, show
  // the placeholder for a missing workspace so a deleted name cannot reappear.
  const storedChipTitle = pendingWorkspace?.title
    ?? (sessionId === undefined
      ? undefined
      : sessionWorkspace?.title
        ?? (workspaces.phase === 'ready' || cwd === undefined || cwd === ''
          ? undefined
          : workspaceLabel(cwd)))
  const chipTitle = storedChipTitle === undefined
    ? undefined
    : workspaceDisplayTitle(storedChipTitle, t('workspace.defaultName'))

  const toggleWorkspacePicker = useCallback((): void => { setPickerOpen(open => !open) }, [])
  const heroWorkspaceRow = (
    <div className={css.heroWorkspaceRow} data-hero-workspace-row>
      <WorkspaceChip
        buttonRef={pickerAnchor}
        label={chipTitle}
        renderSlot={renderSlot}
        // A mark describes this Session, so it shows only while the control names this Session's workspace: not on
        // the placeholder, and not while a picked workspace is waiting for its own Session.
        marked={marked && sessionId !== undefined && chipTitle !== undefined && pendingWorkspace === undefined}
        menuOpen={pickerOpen}
        onClick={toggleWorkspacePicker}
        t={t}
      />
      {renderSlot('conversation.hero.workspace', {
        open: pickerOpen,
        anchorRef: pickerAnchor,
        selectedId: pendingWorkspaceId ?? sessionWorkspace?.workspaceId,
        onPick: (workspaceId) => {
          setPickerOpen(false)
          setPendingWorkspaceId(workspaceId)
          void props.onWorkspaceSelected(workspaceId, moveDraft).catch(() => {
            setPendingWorkspaceId(current => current === workspaceId ? undefined : current)
          })
        },
        onClose: () => { setPickerOpen(false) },
      })}
      {renderSlot('conversation.hero.agentPreset', {})}
      {sessionId === undefined ? null : <div className={css.heroOptions}>{renderSlot('conversation.hero.options', {})}</div>}
    </div>
  )

  // The placeholder chip ("Choose workspace") and the Workspace-trigger input travel
  // together: no workspace picked yet (cold start, no session at all), or a
  // blank session whose workspace vanished (deleted from the sidebar). The
  // bar is ONE session-maybe slot rendered unconditionally — inert is a prop,
  // not a different tree, so the textarea DOM survives the transition.
  const inert = sessionId === undefined || (hero && chipTitle === undefined)
  // A raised block is the same inert posture with the blocker's own reason:
  // one disabled textarea, never a second tree. The no-workspace state wins
  // when both hold — picking a workspace is the earlier prerequisite.
  const blocked = !inert && composerBlock !== undefined
  const inputBar = renderSlot('conversation.composer.bar', {
    variant: hero ? 'hero' : 'composer',
    occurrence: props.variant,
    ...(inert
      ? {
        disabled: true,
        placeholder: t('placeholder.workspace'),
        workspacePickerOpen: pickerOpen,
        onRequestWorkspace: () => { setPickerOpen(true) },
      }
      : blocked
        // `blocked`, not `disabled`: the bar refuses input either way, but a
        // block keeps the model seat live because choosing a model is how the
        // user clears it.
        ? { blocked: composerBlock, placeholder: composerBlock.reason }
        : hero ? { placeholder: t('placeholder.hero') } : {}),
  })

  // Suggestion cards prefill through the resident input actions and refocus
  // the composer within this body; without a Session the prerequisite is
  // workspace picking, so the fill routes to the picker instead.
  const prefillSuggestion = (text: string): HeroSuggestionPrefillOutcome => {
    if (inputActions === undefined) return 'workspace'
    if (inputState?.phase !== 'plain') return 'busy'
    inputActions.setDraft(text)
    body?.querySelector<HTMLElement>('[data-lexical-editor="true"]')?.focus()
    return 'ready'
  }

  const composerBar = (
    <div className={clsx(css.composerStack, hero && css.composerHero)}>
      {hero && (
        <HeroShell standalone={props.variant !== 'embedded'}
          t={t} headline={props.headline}
          renderSlot={renderSlot}
          belowHeadline={renderSlot('conversation.hero.suggestions', {
            draftPresent: (inputState?.draft ?? '') !== '',
            prefill: prefillSuggestion,
          })}
        />
      )}
      {hero && heroWorkspaceRow}
      {zone !== undefined && renderSlot('conversation.input.dock', zone)}
      {zone !== undefined && (
        <div className={css.composerContext} data-composer-context="">
          {renderSlot('conversation.input.context', zone)}
        </div>
      )}
      {inputBar}
    </div>
  )

  const composer = renderSlotChain(
    'conversation.composer',
    { sessionId, session, pendingInteraction },
    { fallback: composerBar, fallbackOnly: sessionId === undefined, overlay: true },
  )

  // Sticky wraps the whole chain output (fallback + elected overlay), not
  // only `.composerStack`: overlay:true renders those as siblings, and sticky
  // on the fallback alone would leave a business-owned takeover at the content
  // end off-screen when the user is not pinned to the floor.
  const composerSeat = (
    <div ref={seatResizeRef} className={css.composerSeat} data-composer-seat="" data-conversation-region="composer">
      {composer}
    </div>
  )

  return (
    <div className={css.contentContainer}>
      <div
        ref={setBody}
        className={clsx(css.body, props.variant === 'embedded' && css.embeddedBody)}
        data-conversation-content=""
        data-conversation-variant={props.variant}
        data-conversation-rail=""
        data-conversation-task-rail=""
        data-conversation-session={sessionId}
        data-conversation-region="chat"
        data-content-phase={phase}
      >
        {renderSlot('conversation.hero.frame', { hero: hero && props.variant !== 'embedded' }, {
          children: (
            <div className={css.scrollBody} data-conversation-scroll="">
              {sessionId === undefined ? null : <Views focus={props.focus} />}
              {composerSeat}
            </div>
          ),
        })}
        <div ref={bodyRail} className={css.bodyOverlay} data-conversation-body-rail="" data-conversation-body-overlay="">
          <div className={css.bodyOverlayStack}>
            {sessionId !== undefined && phase === 'active' && renderSlot('conversation.body.rail', {})}
          </div>
        </div>
        <WidthControls container={body} phase={phase} />
      </div>
    </div>
  )
}
