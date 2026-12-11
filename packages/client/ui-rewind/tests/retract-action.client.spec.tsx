// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { EMPTY_CHAT_SNAPSHOT, type ChatNode, type ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import { zh } from '../src/client/locales.ts'
import { RetractAction, type RetractActionProps, type RewindTarget } from '../src/client/RetractAction.tsx'

afterEach(cleanup)

const SID = 'session-1' as SessionId
const MID = 'message-1' as MessageId

/** One visible durable user message at a Turn. */
function userNode(key: string, messageId: string, turn: number): ChatNode {
  return {
    kind: 'user', key, id: key, target: 'chat', anchorSeq: turn * 10,
    visibility: 'visible', location: { kind: 'turn', turn: { turn } },
    data: { messageId },
  } as ChatNode
}

/** The divider after inherited history; everything earlier belongs to the source Session. */
const INHERITED = {
  kind: 'inherited-history', key: 'inherited', id: 'inherited', target: 'chat', anchorSeq: 5,
  visibility: 'visible', location: { kind: 'session' }, data: {},
} as ChatNode

function actionProps(over: {
  turn?: number
  messageId?: MessageId
  request?: (target: RewindTarget) => void
  /** Newer messages listed after the target, newest last. */
  newer?: readonly ChatNode[]
  /** Place the inherited-history divider after the target. */
  seeded?: boolean
} = {}) {
  const target = userNode('user-1', String(over.messageId ?? MID), over.turn ?? 2)
  const nodes = [target, ...over.newer ?? [], ...over.seeded === true ? [INHERITED] : []]
  const byKey = new Map(nodes.map(node => [node.key, node]))
  const snapshot: ChatSnapshot = {
    ...EMPTY_CHAT_SNAPSHOT,
    order: nodes.map(node => node.key),
    nodes: {
      ...EMPTY_CHAT_SNAPSHOT.nodes,
      get: (key: string) => byKey.get(key),
      values: () => nodes,
    },
  }
  return {
    sessionId: SID,
    messageId: over.messageId ?? MID,
    text: 'hello',
    request: over.request ?? vi.fn(),
    useInFlightIds: (selector: (ids: ReadonlySet<SessionId>) => unknown) => selector(new Set()),
    useAccess: () => true,
    useSessions: (selector: (state: { byId: Record<string, unknown> }) => unknown) => selector({ byId: { [SID]: {} } }),
    useChat: (selector: (value: ChatSnapshot) => unknown) => selector(snapshot),
    t: makeTranslate(zh),
  } as RetractActionProps
}

describe('RetractAction', () => {
  it('renders only for a recent turn-opening message and requests re-editing', () => {
    const request = vi.fn()
    const props = actionProps({ request })
    render(<RetractAction {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh.action }))
    expect(request).toHaveBeenCalledWith({ sessionId: SID, messageId: MID, text: 'hello' })
  })

  it('omits the control on the first turn', () => {
    const { container: first } = render(<RetractAction {...actionProps({ turn: 1 })} />)
    expect(first.querySelector('button')).toBeNull()
  })

  it('omits the control once five newer messages pushed it out of the window', () => {
    const newer = Array.from({ length: 5 }, (_, index) => userNode(`newer-${String(index)}`, `m-${String(index)}`, index + 3))
    const { container } = render(<RetractAction {...actionProps({ newer })} />)
    expect(container.querySelector('button')).toBeNull()
  })

  it('omits the control on inherited history', () => {
    const older = userNode('older', 'm-older', 3)
    const { container } = render(<RetractAction {...actionProps({ newer: [older], seeded: true })} />)
    expect(container.querySelector('button')).toBeNull()
  })
})
