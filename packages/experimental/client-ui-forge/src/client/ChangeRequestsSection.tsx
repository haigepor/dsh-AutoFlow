import { toolMissingText } from './forge-tools.ts'
/** Session panel section listing the Session's change requests, and its title control. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button, HoverCardGroup, IconCopyOutlineRegular, IconEllipsisOutlineRegular, IconSettingsOutlineRegular,
  IconWarningTriangleOutlineRegular, Menu, Modal, StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ForgeReadiness, MergeRequest } from '@deepseek-ai/dsh-experimental-forge/types'
import type { PanelDetailsProps } from '@deepseek-ai/dsh-client-ui-session-panel/client'
// Type-only: the `useMediaQuery` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type { ForgePanelChangeRequest, ForgePanelState } from '../types.ts'
import { ChangeRequestCard, type ChangeRequestActions } from './ChangeRequestCard.tsx'
import type { createChangeRequestsSectionStore } from './change-requests-store.ts'
import type { NS } from './locales.ts'
import { checkoutLabel } from './checkout.ts'
import type {} from './slots.ts'
import type { PanelSnapshot } from './source.ts'
import { defaultExpanded, needsAttention, type ChangeRequestEntry } from './status.ts'
import css from './Forge.module.css'

/** Business face of the change requests section. */
export interface ChangeRequestsSectionInjected {
  /** Panel snapshot of the Session and the active language; bound as `usePanel` and `useLocale`. */
  readonly hooks: {
    readonly panel: HostObservable<PanelSnapshot>
    readonly locale: HostObservable<string>
  }
  /**
   * Reinspect the checkout, probe sign-in, and poll the change requests;
   * settles once the Host has inspected and probed, after reporting a failure.
   */
  readonly refresh: () => Promise<void>
  /** Remove a change request from the Session, offering to undo it. */
  readonly remove: (entry: ChangeRequestEntry) => void
  /** Mark a draft ready for review; settles once the outcome is reported. */
  readonly markReady: (entry: ChangeRequestEntry) => Promise<void>
  /** Merge a change request as `request` describes; settles once the outcome is reported. */
  readonly merge: (entry: ChangeRequestEntry, request: MergeRequest) => Promise<void>
  /** Turn a change request's automatic merge on or off; settles once the outcome is reported. */
  readonly autoMerge: NonNullable<ChangeRequestActions['autoMerge']>
  /** Read the complete checks of an opened change request. */
  readonly readChecks: NonNullable<ChangeRequestActions['readChecks']>
  /** Rerun the failed checks or one check; settles once the outcome is reported. */
  readonly rerunChecks: NonNullable<ChangeRequestActions['rerunChecks']>
  /** Request reviews from more reviewers; settles once the outcome is reported. */
  readonly requestReviews: NonNullable<ChangeRequestActions['requestReviews']>
  /** List accounts a review can be requested from. */
  readonly reviewerCandidates: NonNullable<ChangeRequestActions['reviewerCandidates']>
  /** Bring the base branch's new commits into the head branch; settles once the outcome is reported. */
  readonly updateBranch: NonNullable<ChangeRequestActions['updateBranch']>
  /** Open a URL outside the app. */
  readonly openLink: (url: string) => void
  /** Copy text to the clipboard and report the outcome. */
  readonly copyText: (text: string) => void
  /** Open the GitHub CLI setup page. */
  readonly openGithubCli: () => void
  /** Open the changes view of a bound change request in the right sidebar. */
  readonly viewChanges: (entry: ChangeRequestEntry) => void
}

/** Full props of the change requests section. */
export type ChangeRequestsSectionProps =
  PropsRuntime<'conversation.session.panel.section'>
  & Pick<PropsRenderSlots<'forge.change-request.card.actions'>, 'renderSlot'>
  & PropsRenderFactories
  & InjectFace<ChangeRequestsSectionInjected>
  & PropsStore<ReturnType<typeof createChangeRequestsSectionStore>>
  & PropsLocale<typeof NS>

/** Business face of the section's title control. */
export interface ChangeRequestsActionsInjected {
  /** Panel snapshot of the Session; bound as `usePanel`. */
  readonly hooks: { readonly panel: HostObservable<PanelSnapshot> }
}

/** Full props of the section's title control. */
export type ChangeRequestsActionsProps =
  PropsRuntime<'conversation.session.panel.section.actions'>
  & InjectFace<ChangeRequestsActionsInjected>
  & PropsLocale<typeof NS>

type Translate = ChangeRequestsSectionProps['t']

/** Cards the list shows before its fold control holds the rest back. */
const FOLD_LIMIT = 3

/** Sign-in the repository's host still needs before its change requests show. */
interface SignInNeed {
  readonly host: string
  /** Forge family of the host's provider, whose tool a failed check may ask to install. */
  readonly forge: string
  readonly readiness: ForgeReadiness
}

function signInNeedOf(state: ForgePanelState): SignInNeed | null {
  const { repository, readiness } = state
  if (repository === null || readiness === null || readiness.state === 'ready') return null
  return { host: repository.host, forge: repository.forge, readiness }
}

/** Keep the full provider command selectable and out of the narrow status row. */
function SignInRow({ need, refresh, copyText, openGithubCli, t }: {
  readonly refresh: ChangeRequestsSectionInjected['refresh']
  readonly need: SignInNeed
  readonly copyText: (text: string) => void
  readonly openGithubCli: () => void
  readonly t: Translate
}): ReactNode {
  const [checking, setChecking] = useState(false)
  const retry = useCallback(async (): Promise<void> => {
    setChecking(true)
    try {
      await refresh()
    } finally {
      setChecking(false)
    }
  }, [refresh])
  const [open, setOpen] = useState(false)
  const [details, setDetails] = useState(false)
  const { host, readiness } = need
  const unavailable = readiness.state === 'unavailable' || readiness.state === 'tool-missing'
  const command = unavailable ? undefined : readiness.signIn?.command
  const label = t(unavailable ? 'signin.unavailable' : 'signin.title', { host })
  const detail = readiness.state === 'tool-missing'
    ? toolMissingText(t, need.forge, readiness.message ?? '') : command ?? readiness.message
  const view = t(command ? 'signin.view' : 'reason.show')
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const closeDetails = useCallback(() => { setDetails(false) }, [])
  const copyCommand = useCallback(() => { if (command) copyText(command) }, [command, copyText])
  const selectAction = useCallback((id: string) => {
    setOpen(false)
    if (id === 'view') setDetails(true)
    if (id === 'settings') openGithubCli()
    if (id === 'retry' && !checking) void retry()
  }, [openGithubCli, checking, retry])
  const primary = t(command ? 'signin.copy' : 'signin.manage')
  const row = useRef<HTMLDivElement>(null)
  const action = useRef<HTMLSpanElement>(null)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const container = row.current
    const text = action.current
    if (!container || !text || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      // Leave the warning, hostname and menu their columns even with a long translation.
      setWide(container.clientWidth >= 276 && text.scrollWidth <= container.clientWidth - 208)
    })
    observer.observe(container)
    observer.observe(text)
    return () => { observer.disconnect() }
  }, [])
  return (
    <div ref={row} role="status" className={css.signin} data-wide={wide} data-session-panel-row="" data-forge-signin={readiness.state} aria-busy={checking}>
      <span data-row-part="body">
        <span data-row-part="icon" className={css.statusTitle} aria-hidden="true">
          {checking ? <StateDot state="ongoing" /> : <IconWarningTriangleOutlineRegular size={16} />}
        </span>
        <Tooltip label={label} onlyWhenClipped delayMs={500} portal>
          <span tabIndex={0} data-row-part="content">{label}</span>
        </Tooltip>
      </span>
      <span data-row-part="trailing">
        <Tooltip label={primary} delayMs={500} portal>
          <button type="button" className={css.signinPrimary} aria-label={primary}
            onClick={() => { if (command) copyText(command); else openGithubCli() }}>
            <span className={css.signinIcon}>
              {command ? <IconCopyOutlineRegular size={16} /> : <IconSettingsOutlineRegular size={16} />}
            </span>
            <span ref={action} className={css.signinText}>{command ? t('signin.command') : primary}</span>
          </button>
        </Tooltip>
      </span>
      <span data-row-part="menu">
        <Menu open={open} onClose={closeMenu} portal align="end" autoFocus
          anchor={<button type="button" aria-label={t('reviewPage.more')} aria-haspopup="menu" aria-expanded={open}
            onClick={() => { setOpen(!open) }}><IconEllipsisOutlineRegular size={16} /></button>}
          items={[
            ...detail ? [{ id: 'view', label: view }] : [],
            ...command ? [{ id: 'settings', label: t('signin.manage') }] : [],
            { id: 'retry', label: t('retry'), disabled: checking },
          ]}
          onSelect={selectAction}
        />
      </span>
      {details && detail && (
        <Modal open title={view} closeLabel={t('review.close')} onClose={closeDetails}>
          <p className={css.signinCommand}>{detail}</p>
          {command && <Button onClick={copyCommand}>{primary}</Button>}
        </Modal>
      )}
    </div>
  )
}

/** One change request card, whose toggle records the reader's choice in the section's store. */
function CardRow({ entry, expanded, now, actions, locale, coarsePointer, store, t }: {
  readonly entry: ForgePanelChangeRequest
  readonly expanded: boolean
  readonly now: number
  readonly actions: ChangeRequestActions
  readonly locale: string
  readonly coarsePointer: boolean
  readonly store: ChangeRequestsSectionProps['actions']
  readonly t: Translate
}) {
  const url = entry.url
  const onToggle = useCallback((): void => { store.toggled(url, !expanded) }, [expanded, store, url])
  return (
    <ChangeRequestCard
      entry={entry}
      expanded={expanded}
      onToggle={onToggle}
      now={now}
      actions={actions}
      locale={locale}
      coarsePointer={coarsePointer}
      t={t}
    />
  )
}

/**
 * Render the Session's change request cards. The section shows while the
 * Session binds a change request or the repository's host needs sign-in, which
 * a status row above the cards says; a lost stream shows in the Environment
 * section instead. The list shows three cards and then the panel's fold
 * control, which shows the rest; the choice is kept per Session. A card starts
 * expanded when the Session binds exactly one change request; a card the user
 * expands or collapses keeps that choice in the Session's store, across
 * updates and while the panel is hidden. Viewing changes closes the panel's
 * overlay.
 * @param props - panel snapshot hooks, card actions, panel owner values, the media query hook, the store, and copy.
 * @returns the cards, or null with neither bound change requests nor a sign-in to complete.
 */
export function ChangeRequestsSection({
  usePanel, useLocale, dismissOverlay, refresh, remove, markReady, merge, autoMerge, readChecks,
  rerunChecks, requestReviews, reviewerCandidates, updateBranch, openLink, copyText, viewChanges, useStore, actions: store, renderSlot,
  renderFactorySlot, useMediaQuery, openGithubCli, t,
}: ChangeRequestsSectionProps): ReactNode {
  const snapshot = usePanel(current => current)
  const locale = useLocale(value => value)
  const coarsePointer = useMediaQuery('(pointer: coarse)')
  const chosen = useStore(current => current.expanded)
  const unfolded = useStore(current => current.unfolded)
  const renderDetails = useCallback(
    (details: PanelDetailsProps) => renderFactorySlot('conversation.session.panel.details', details), [renderFactorySlot],
  )
  const state = snapshot.state
  if (state === null) return null
  const signIn = signInNeedOf(state)
  if (signIn === null && state.changeRequests.length === 0) return null
  const actions: ChangeRequestActions = {
    openLink, copyLink: copyText, retry: () => { void refresh() }, remove, markReady, merge, autoMerge, readChecks,
    rerunChecks, requestReviews, reviewerCandidates, updateBranch,
    viewChanges: (entry) => {
      viewChanges(entry)
      dismissOverlay()
    },
    renderActions: owner => renderSlot('forge.change-request.card.actions', owner),
    renderDetails,
  }
  const defaults = defaultExpanded(state.changeRequests)
  const expanded = (url: string): boolean => chosen[url] ?? defaults.has(url)
  const now = Date.now()
  const foldable = state.changeRequests.length > FOLD_LIMIT + 1
  const shown = foldable && !unfolded ? state.changeRequests.slice(0, FOLD_LIMIT) : state.changeRequests
  const label = unfolded ? t('fold.less') : t('fold.more', { count: state.changeRequests.length - FOLD_LIMIT })
  return (
    <div className={css.cards} data-forge-panel="">
      {signIn !== null && (
        <SignInRow need={signIn} refresh={refresh} copyText={copyText} openGithubCli={openGithubCli} t={t} />
      )}
      {shown.length > 0 && (
        // Moving between cards swaps their hover cards without another dwell.
        <HoverCardGroup>
          <ul className={css.list}>
            {shown.map(entry => (
              <CardRow
                key={entry.url}
                entry={entry}
                expanded={expanded(entry.url)}
                now={now}
                actions={actions}
                locale={locale}
                coarsePointer={coarsePointer}
                store={store}
                t={t}
              />
            ))}
          </ul>
        </HoverCardGroup>
      )}
      {foldable && renderFactorySlot('conversation.session.panel.fold', {
        expanded: unfolded,
        label,
        name: t('fold.name', { label }),
        onToggle: () => { store.unfoldedSet(!unfolded) },
      })}
    </div>
  )
}

/**
 * Render the change request count beside the section title.
 * @param props - panel snapshot hook.
 * @returns the count, or null without bound change requests.
 */
export function ChangeRequestsActions({ usePanel, t }: ChangeRequestsActionsProps): ReactNode {
  const state = usePanel(snapshot => snapshot.state)
  if (!state) return null
  const signIn = signInNeedOf(state)
  const count = state.changeRequests.length
  const issues = state.changeRequests.filter(needsAttention).length
  const alert = signIn ? t(signIn.readiness.state !== 'unauthenticated' ? 'signin.readFailed' : 'hosts.state.unauthenticated')
    : issues ? t('header.alerts', { count: issues }) : null
  if (!alert) return count > 0 ? <span className={css.count}>{count}</span> : null
  return <>
    {count > 0 && <span className={css.openCount}>{count}</span>}
    <span className={css.collapsedSummary}><IconWarningTriangleOutlineRegular size={14} />{alert}</span>
  </>
}

/**
 * Show the checkout or its highest-priority warning while Environment is closed.
 * @param props - Forge snapshot and localized labels.
 * @returns A compact branch or warning, when available.
 */
export function EnvironmentActions({ usePanel, t }: ChangeRequestsActionsProps): ReactNode {
  const { state, disconnected } = usePanel(snapshot => snapshot)
  const label = state && checkoutLabel(state, undefined, t)
  const warning = disconnected ? t('connection.title') : state?.checkout.state === 'failed' ? t('checkout.failed')
    : label?.missing ? t('missing.title') : undefined
  const name = warning ?? label?.name
  if (!name) return null
  return <span className={css.collapsedSummary}>
    {warning && <IconWarningTriangleOutlineRegular size={14} />}
    <span className={css.envName}>{name}</span>
  </span>
}
