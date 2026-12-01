/** Right-Sidebar presentation of an existing subagent Conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type {
  ISessions, SessionListState, SessionReference,
} from '@deepseek-ai/dsh-api-session-controller/client'
import { subagentDisplayTitle } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarRightTabDefinition, SidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime, TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import { NS } from '../locales.ts'
import { SUBAGENT_CATALOG_KIND } from '../slots.ts'
import css from './SidebarChat.module.css'

/** Stable implementation identity for the Sidebar tab body. */
export const SUBAGENT_CHAT_ID = '@deepseek-ai/dsh-client-ui-subagent'

/** Resource-address prefix for an embedded Session chat. */
export const SUBAGENT_CHAT_ADDRESS = 'dsh-resource://subagentchat/session/'

/** Value retained by one live chat resource occurrence. */
export interface SubagentChatResource {
  readonly address: SubagentAddress
  readonly reference: SessionReference
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    sidebarChat: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    /** The originating catalog pane for an in-memory drill-down. */
    subagentchat: { catalogPaneId?: SidebarRightTabInfo['panel']['id']; readOnly?: boolean }
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    subagentchat: SubagentChatResource
  }

  interface SlotMap {
    /** Session-scoped Conversation occurrence hosted by one Sidebar chat tab. */
    'sidebar.chat.conversation': { kind: 'single'; scope: 'session'; owner: { readOnly?: boolean } }
  }
}

/**
 * Address one subagent Session together with the routing facts needed to restore it.
 * @param address - durable direct-parent subagent address.
 * @returns canonical Sidebar resource address.
 */
export function subagentChatAddress(address: SubagentAddress): string {
  const query = new URLSearchParams({
    parent: address.parentSessionId,
    mode: address.mode,
  })
  return `${SUBAGENT_CHAT_ADDRESS}${encodeURIComponent(address.childSessionId)}?${query}`
}

/**
 * Parse one canonical Sidebar chat resource address.
 * @param value - possible chat resource address.
 * @returns the encoded direct-parent address, or undefined for another or malformed resource.
 */
export function parseSubagentChatAddress(value: string): SubagentAddress | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch (_invalidUrl) {
    return undefined
  }
  if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== 'subagentchat') return undefined
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length !== 2 || parts[0] !== 'session') return undefined
  const parentSessionId = url.searchParams.get('parent')
  const mode = url.searchParams.get('mode')
  if (parentSessionId === null || parentSessionId === '' || (mode !== 'one-shot' && mode !== 'continuable' && mode !== 'unknown')) {
    return undefined
  }
  try {
    const childSessionId = decodeURIComponent(parts[1] as string)
    return {
      parentSessionId: parentSessionId as SessionId,
      childSessionId: childSessionId as SessionId,
      mode,
    }
  } catch (_invalidEncoding) {
    return undefined
  }
}

function sidebarChatTitle({ byId, projectionsBySession }: Readonly<SessionListState>, address: SubagentAddress): string | undefined {
  const entry = projectionsBySession[address.parentSessionId]?.values.subagentCatalog
    ?.find(row => row.id === address.childSessionId)
  const child = byId[address.childSessionId]
  return subagentDisplayTitle(child, entry?.label || child?.projectionValues?.subagent?.label)
}

/** Resolve the chip from live catalog and title metadata, including restored tabs. */
function SidebarChatTitle({ useSessions, useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>) {
  const { tab } = useTabInfo()
  const address = parseSubagentChatAddress(tab.contentId)
  return useSessions(state => address === undefined ? undefined : sidebarChatTitle(state, address)) ?? tab.title
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

function isAbortRequested(signal: AbortSignal): boolean {
  return signal.aborted
}

function subagentChatResourceProvider(sessions: ISessions): ResourceProvider<'subagentchat'> {
  return {
    protocol: 'subagentchat',
    async *open(resourceAddress, { signal }) {
      const address = parseSubagentChatAddress(resourceAddress)
      if (address === undefined) throw new Error(`ui-subagent: invalid chat resource address "${resourceAddress}"`)
      if (isAbortRequested(signal)) return
      const reference = sessions.retain(address, { source: 'sidebarChat', signal })
      try {
        yield { ok: true, value: { address, reference } }
        await waitForAbort(signal)
      } finally {
        reference.release()
      }
    },
  }
}

/** Fixed Chat selection used by an embedded Conversation occurrence. */
export function FixedChatConversationView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

/** Props supplied to the child-Session Conversation host. */
export type ConversationSlotPanelProps = PropsRuntime<'sidebar.chat.conversation'> & PropsRenderFactories
  & PropsLocale<typeof NS> & InjectFace<{ retryHistory(sessionId: SessionId): void }>

/** Render the shared Conversation content for one explicitly provided child Session. */
export function ConversationSlotPanel({
  sessionId, useSession, useConversation, useSessions, renderFactorySlot, retryHistory, t, readOnly,
}: ConversationSlotPanelProps) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const settling = (shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true)
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'
  return (
    <>
      {session.openState === 'error' && (
        <div className={css.recovery}>
          <Button size="sm" variant="ghost" onClick={() => { retryHistory(sessionId) }}>
            {t('sidebar.chat.retryHistory')}
          </Button>
        </div>
      )}
      {renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero, ...(readOnly ? { readOnly: {} } : {}) }, {
        slots: { views: FixedChatConversationView },
      })}
    </>
  )
}

/** Props supplied to the parent-Session Sidebar tab body. */
export type SidebarChatTabProps =
  PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'sidebar.chat.conversation'> & PropsLocale<typeof NS>

/** Bind a chat resource's child reference around its Conversation slot. */
export function SidebarChatTab({ useResource, useTabInfo, SessionProvider, renderSlot, t }: SidebarChatTabProps) {
  const { tab } = useTabInfo()
  const resource = useResource<'subagentchat'>(tab.contentId)
  const { params } = tab.navigation
  const catalogPaneId = params !== undefined && 'catalogPaneId' in params ? params.catalogPaneId : undefined
  const loading = resource.status === 'loading'
  return (
    <div className={css.root} data-sidebar-chat="">
      {catalogPaneId !== undefined && (
        <div className={css.navigation}>
          <Button size="sm" variant="ghost" onClick={() => {
            tab.actions.openTab(SUBAGENT_CATALOG_KIND, { paneId: catalogPaneId, ...(params !== undefined && 'readOnly' in params && params.readOnly ? { params: { childReadOnly: true } } : {}) })
            tab.actions.close()
          }}>
            <IconChevronLeftOutlineRegular size={14} />
            {t('back')}
          </Button>
        </div>
      )}
      {resource.status !== 'live' && (
        <p className={resource.value === undefined ? css.initialNotice : css.notice} role={loading ? 'status' : 'alert'}>
          {t(loading ? 'sidebar.chat.loading' : 'sidebar.chat.unavailable')}
        </p>
      )}
      {resource.value !== undefined && (
        <SessionProvider session={resource.value.reference}>
          {renderSlot('sidebar.chat.conversation', { ...(params !== undefined && 'readOnly' in params && params.readOnly ? { readOnly: true } : {}) })}
        </SessionProvider>
      )}
    </div>
  )
}

/**
 * Register the chat resource owner and its right-Sidebar presentation.
 * @param ctx - Client root carrying Sessions, resources, Slots, and Sidebar registries.
 * @param t - Chat namespace translator used for fallback tab titles.
 */
export function registerSidebarChat(ctx: Context, t: TranslateNS<typeof NS>): void {
  ctx.effect(
    () => ctx.resources.register(subagentChatResourceProvider(ctx.sessions)),
    'ui-subagent: Sidebar chat resources',
  )
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: SUBAGENT_CHAT_ID,
    kind: 'subagentchat',
    patterns: [`${SUBAGENT_CHAT_ADDRESS}**`],
    priority: 'builtin',
    canOpen: address => parseSubagentChatAddress(address) !== undefined,
    title: (value) => {
      const address = parseSubagentChatAddress(value)
      return address === undefined
        ? t('sidebar.chat')
        : sidebarChatTitle(ctx.sessions.list.getSnapshot(), address) ?? address.childSessionId
    },
  } satisfies SidebarRightTabDefinition), 'ui-subagent: Sidebar chat type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: SUBAGENT_CHAT_ID,
  }, SidebarChatTitle)), 'ui-subagent: Sidebar chat title')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: SUBAGENT_CHAT_ID,
    locale: NS,
    children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } },
  }, SidebarChatTab)), 'ui-subagent: Sidebar chat body')
  ctx.effect(() => ctx.slots.inject('sidebar.chat.conversation', () => ctx.slots.register({
    name: 'sidebar.chat.conversation',
    locale: NS,
    inject: () => ({
      retryHistory(sessionId: SessionId) {
        void ctx.sessions.using(sessionId, { source: 'sidebarChat' }, () => {}).catch((error: unknown) => {
          console.error('[ui-subagent] history retry failed:', error)
        })
      },
    }),
  }, ConversationSlotPanel)), 'ui-subagent: Sidebar Conversation')
}
