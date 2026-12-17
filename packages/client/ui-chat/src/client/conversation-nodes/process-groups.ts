/** Chat-owned segmentation and incremental summaries over materialized Node inputs. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ConversationGroupDefinition, ConversationGroupInput, GroupKey, GroupSnapshot,
  GroupUpdate, NodeKey, NodeReference, RenderEntry,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode, ChatNode } from '../contract/chat-nodes.ts'
import { hasFailedToolResult } from '../contract/chat-nodes.ts'
import type { LogicalProcessSection, ProcessActivitySummary, ProcessGroupData } from '../contract/process-groups.ts'
import { assistantReplyPhase, hasAssistantReplyContent } from '../contract/assistant-content.ts'
import { isVisibleChatNode } from '../contract/chat-visibility.ts'
import { isAtOrOutside } from '../contract/group-tree.ts'
import { progressRequest } from './progress-request.ts'
import { processActivity } from './process-activity.ts'
import { commandStatus } from './process-recap.ts'

type ProcessInput = ConversationGroupInput<ChatConversationViewNode>

function turnOf(node: ChatNode): number | undefined {
  const location = node.location
  return location.kind === 'turn' || location.kind === 'step' ? location.turn.turn : undefined
}

function reasoning(node: ChatNode): boolean {
  return node.kind === 'assistant-step'
    && node.data.blocks.some(block => block.kind === 'reasoning' && block.text.trim() !== '')
}

function reply(node: ChatNode): boolean {
  return node.kind === 'assistant-step' && hasAssistantReplyContent(node.data.blocks)
}

// A text delta can precede either a tool call or the final answer. Reserve short
// ambiguous replies until settlement, but let substantial answers stream in place.
const SHORT_NOTE_LIMIT = 160

function shortProse(node: ChatNode): boolean {
  if (node.kind !== 'assistant-step' || !reply(node)) return false
  let length = 0
  for (const block of node.data.blocks) {
    if (block.kind === 'text') length += block.text.length
    else if (block.kind !== 'reasoning' && block.kind !== 'tool-call') return false
    if (length > SHORT_NOTE_LIMIT) return false
  }
  return true
}

function pendingProse(node: ChatNode): boolean {
  if (node.kind !== 'assistant-step' || node.data.status !== 'running' || !reply(node)) return false
  const phase = assistantReplyPhase(node.data.blocks)
  if (phase === 'final_answer') return false
  if (phase === 'commentary') return true
  return shortProse(node)
}

/** Only committed commentary or routine prose followed by work can share the surrounding run. */
function progressNote(node: ChatNode): boolean {
  if (node.kind !== 'assistant-step' || node.data.status !== 'settled' || !reply(node)) return false
  const blocks = node.data.blocks
  const phase = assistantReplyPhase(blocks)
  if (phase === 'final_answer') return false
  const hasInteractiveTool = blocks.some(block => block.kind === 'tool-call'
    && (block.name === 'ask_user_question' || block.name === 'request_user_input'))
  if (hasInteractiveTool) return false
  if (phase === 'commentary') return true
  return blocks.some(block => block.kind === 'tool-call')
    && blocks.every(block => block.kind === 'reasoning' || block.kind === 'text' || block.kind === 'tool-call')
}

// A visual group may fill up before a new progress update is warranted.
const PHASE_CALLS = 20
const PHASE_MS = 300_000
const LONG_WAIT_MS = 480_000
const SPLIT_AT_TOOL_CHANGE = 32
const GROUP_CALL_LIMIT = 48

function failedOperation(node: ChatNode | undefined): boolean {
  if (node?.kind !== 'tool-call') return false
  const status = commandStatus(node.data.root)
  return toolFailed(node) || (status !== undefined && status.exitCode !== 0)
}

function toolName(node: ChatNode<'tool-call'>): string {
  const root = node.data.root
  return 'kind' in root ? root.call?.name ?? root.name : root.name
}

function sameSummary(left: ProcessActivitySummary, right: ProcessActivitySummary): boolean {
  return left.running === right.running && left.runningDetail === right.runningDetail
    && left.outcome === right.outcome && left.amount === right.amount
    && left.preparing === right.preparing && left.hasToolError === right.hasToolError
    && left.integrations?.length === right.integrations?.length
    && (left.integrations?.every((name, index) => name === right.integrations?.[index]) ?? true)
    && left.images?.length === right.images?.length
    && (left.images?.every((image, index) => image.attachment === right.images?.[index]?.attachment) ?? true)
    && left.counts.length === right.counts.length && left.counts.every((value, index) =>
    value.kind === right.counts[index]?.kind && value.count === right.counts[index].count)
}

function sameMembers(left: readonly NodeReference[], right: readonly NodeReference[]): boolean {
  return left.length === right.length && left.every((value, index) =>
    value.key === right[index]?.key && value.groupPart === right[index].groupPart)
}

function sameSections(left: readonly LogicalProcessSection[] | undefined, right: readonly LogicalProcessSection[] | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.length === right.length && left.every((section, index) => {
    const other = right[index]
    return other !== undefined && section.key === other.key && section.marker === other.marker
      && section.hasToolError === other.hasToolError && sameMembers(section.members, other.members)
      && section.directMembers.size === other.directMembers.size && [...section.directMembers].every(key => other.directMembers.has(key))
  })
}

function toolFailed(node: ChatNode | undefined): boolean {
  return node?.kind === 'tool-call' && hasFailedToolResult(node.data.root)
}

function structureChanged(previous: ChatNode | undefined, current: ChatNode): boolean {
  if (!isVisibleChatNode(current) && (previous === undefined || !isVisibleChatNode(previous))) return false
  return previous === undefined || previous.kind !== current.kind
    || turnOf(previous) !== turnOf(current)
    || isVisibleChatNode(previous) !== isVisibleChatNode(current)
    || previous.groupTree !== current.groupTree
    || previous.turnProcessGroup?.key !== current.turnProcessGroup?.key
    || previous.turnProcessGroup?.sectionKey !== current.turnProcessGroup?.sectionKey
    || previous.turnProcessGroup?.sectionMember !== current.turnProcessGroup?.sectionMember
    || failedOperation(previous) !== failedOperation(current)
    || progressNote(previous) !== progressNote(current)
    || reasoning(previous) !== reasoning(current) || reply(previous) !== reply(current)
}

function readNode(input: ProcessInput, key: NodeKey): ChatNode {
  const node = input.readNode(key) as ChatNode | undefined
  if (node === undefined) throw new Error(`Chat grouping input is missing Node ${key}`)
  return node
}

/** One group's members and cached summary, refreshed together when its content changes. */
class ProcessGroup {
  private nodes: readonly ChatNode[] = []
  snapshot: GroupSnapshot<ProcessGroupData>

  constructor(readonly key: GroupKey, readonly turn: number, readonly members: readonly NodeReference[]) {
    this.snapshot = { key, members, data: { turn, closed: false, summary: { counts: [], running: undefined, runningDetail: '' } } }
  }

  refresh(input: ProcessInput, closed: boolean): void {
    const nodes = this.members.map(member => readNode(input, member.key))
    const unchanged = nodes.length === this.nodes.length && nodes.every((node, index) => node === this.nodes[index])
    const previous = this.snapshot.data
    const activity = unchanged && previous.closed === closed ? previous.summary : processActivity(nodes)
    const { preparing, ...settled } = activity
    const summary = closed && (activity.running !== undefined || activity.runningDetail !== '' || preparing)
      ? { ...settled, running: undefined, runningDetail: '' } : activity
    const lastTool = nodes.findLast(node => node.kind === 'tool-call')?.data.root
    this.nodes = nodes
    if (previous.closed !== closed || previous.lastTool !== lastTool || !sameSummary(previous.summary, summary)) {
      this.snapshot = {
        key: this.key, members: this.members,
        data: { turn: this.turn, closed, summary, ...lastTool === undefined ? {} : { lastTool } },
      }
    }
  }
}

/** One Turn's grouping result and member lookup; summaries stay with their groups. */
class TurnGroups {
  private groups = new Map<GroupKey, ProcessGroup>()
  readonly deferred = new Set<NodeKey>()
  private membership = new Map<NodeKey, GroupKey>()
  private roots = new Map<NodeKey, readonly RenderEntry[]>()
  logicalProcess: { readonly key: string; readonly marker: NodeKey; readonly sectionKey?: string } | undefined

  constructor(readonly turn: number) {}

  references(key: NodeKey): readonly RenderEntry[] {
    return this.roots.get(key) ?? []
  }

  snapshot(key: GroupKey): GroupSnapshot<ProcessGroupData> {
    const group = this.groups.get(key)
    if (group === undefined) throw new Error(`Chat grouping references missing group ${key}`)
    return group.snapshot
  }

  refresh(input: ProcessInput, changed: ReadonlySet<NodeKey>): GroupSnapshot<ProcessGroupData>[] {
    const dirty = new Set<GroupKey>()
    for (const node of changed) {
      const group = this.membership.get(node)
      if (group !== undefined) dirty.add(group)
    }
    const ended = input.timeline.turns.get(this.turn)?.status === 'closed'
    if (ended) {
      for (const group of this.groups.values()) {
        if (!group.snapshot.data.closed) dirty.add(group.key)
      }
    }
    const upserts: GroupSnapshot<ProcessGroupData>[] = []
    for (const key of dirty) {
      const group = this.groups.get(key) as ProcessGroup
      const previous = group.snapshot
      group.refresh(input, previous.data.closed || ended)
      if (group.snapshot !== previous) upserts.push(group.snapshot)
    }
    return upserts
  }

  rebuild(input: ProcessInput, added: ReadonlySet<NodeKey>): void {
    this.deferred.clear()
    const roots = new Map<NodeKey, readonly RenderEntry[]>()
    const groups = new Map<GroupKey, ProcessGroup>()
    const membership = new Map<NodeKey, GroupKey>()
    let pending: NodeReference[] = []
    let awaitingNote = false
    let lastNoteTime: number | undefined
    let lastNoteText = ''
    let phaseCalls = 0
    let consecutiveFailures = 0
    let calls = 0
    let lastTool: string | undefined
    const emit = (key: NodeKey, entry: RenderEntry): void => {
      roots.set(key, [...roots.get(key) ?? [], entry])
    }
    const flush = (closed: boolean): void => {
      const first = pending[0]
      if (first === undefined) return
      const retained = this.extendedGroup(pending, added)
      const key = retained?.key ?? brandString<GroupKey>(JSON.stringify(['process', first.key, first.groupPart ?? null]))
      const previous = this.groups.get(key)
      const group = previous !== undefined && sameMembers(previous.members, pending)
        ? previous : new ProcessGroup(key, this.turn, pending)
      group.refresh(input, closed || input.timeline.turns.get(this.turn)?.status === 'closed')
      groups.set(group.key, group)
      emit(first.key, { kind: 'group', key: group.key })
      for (const member of pending) membership.set(member.key, group.key)
      pending = []
      calls = 0
      lastTool = undefined
    }
    let previous: NodeKey | undefined
    let followed = false
    let logicalProcess: TurnGroups['logicalProcess']
    let conflictingMarkers = false
    for (const key of input.readTurn(this.turn)) {
      const position = readPosition(input, key)
      if (previous !== undefined && position.previous !== previous) {
        lastNoteTime = undefined
        flush(true)
      }
      previous = key
      followed = position.next !== undefined
      const node = readNode(input, key)
      if (node.turnProcessGroup !== undefined) {
        const group = node.turnProcessGroup
        if (logicalProcess !== undefined && (group.key !== logicalProcess.key || group.sectionKey !== logicalProcess.sectionKey)) {
          conflictingMarkers = true
        }
        logicalProcess = { ...group, marker: key }
      }
      if (node.kind === 'context' && progressRequest(node.data.source)) awaitingNote = true
      if (isAtOrOutside(node, 'process')) {
        awaitingNote = false
        lastNoteTime = undefined
        // Turn-owned outputs can appear while their tools are still running.
        // Input and process separators close the preceding work; a Turn output does not.
        flush(node.groupTree !== 'turn')
        emit(key, { kind: 'node', key })
      } else if (node.kind === 'assistant-step') {
        const nextTool = node.data.blocks.find(block => block.kind === 'tool-call')
        if (nextTool && (calls >= GROUP_CALL_LIMIT || (calls >= SPLIT_AT_TOOL_CHANGE && nextTool.name !== lastTool))) {
          flush(true)
        }
        const note = progressNote(node)
        const pendingReply = pendingProse(node)
        const text = note || pendingReply ? node.data.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('').trim() : ''
        if ((pendingReply || note) && lastNoteTime !== undefined && phaseCalls > 0 && consecutiveFailures < 2) {
          const elapsed = node.data.time - lastNoteTime
          const milestone = awaitingNote || (elapsed >= PHASE_MS && phaseCalls >= PHASE_CALLS)
          const duplicate = pendingReply ? lastNoteText.startsWith(text) : text === lastNoteText
          if (duplicate || (!milestone && elapsed < LONG_WAIT_MS)) {
            if (pendingReply) {
              this.deferred.add(key)
              if (reasoning(node)) pending.push({ kind: 'node', key, groupPart: 'reasoning' })
            } else pending.push({ kind: 'node', key })
            continue
          }
        }
        if (reasoning(node)) pending.push({ kind: 'node', key, groupPart: 'reasoning' })
        if (reply(node)) {
          awaitingNote = false
          lastNoteTime = note ? node.data.time : undefined
          lastNoteText = text
          phaseCalls = 0
          consecutiveFailures = 0
          flush(true)
          emit(key, { kind: 'node', key, groupPart: 'response' })
        }
      } else {
        if (node.kind === 'tool-call') {
          if (calls >= GROUP_CALL_LIMIT) flush(true)
          lastTool = toolName(node)
          consecutiveFailures = failedOperation(node) ? consecutiveFailures + 1 : 0
          phaseCalls++
          calls++
        }
        pending.push({ kind: 'node', key })
      }
    }
    flush(followed)
    this.groups = groups
    this.membership = membership
    this.roots = roots
    this.logicalProcess = conflictingMarkers ? undefined : logicalProcess
  }

  private extendedGroup(members: readonly NodeReference[], added: ReadonlySet<NodeKey>): ProcessGroup | undefined {
    // Reuse identity only while the complete old group remains between newly visible members.
    const offset = members.findIndex(member => !added.has(member.key))
    const first = members[offset]
    if (first === undefined) return undefined
    const key = this.membership.get(first.key)
    const previous = key === undefined ? undefined : this.groups.get(key)
    if (previous === undefined || offset + previous.members.length > members.length) return undefined
    for (let index = 0; index < previous.members.length; index++) {
      const before = previous.members[index] as NodeReference
      const after = members[offset + index] as NodeReference
      if (before.key !== after.key || before.groupPart !== after.groupPart) return undefined
    }
    for (let index = offset + previous.members.length; index < members.length; index++) {
      if (!added.has((members[index] as NodeReference).key)) return undefined
    }
    return previous
  }
}

function readPosition(input: ProcessInput, key: NodeKey) {
  const position = input.readPosition(key)
  if (position === undefined) throw new Error(`Chat grouping order is missing position for Node ${key}`)
  return position
}

interface LogicalProcess {
  readonly key: GroupKey
  readonly turn: number
  readonly members: NodeReference[]
  readonly sections: Map<string, { marker: NodeKey; directMembers: Set<NodeKey>; members: NodeReference[]; hasToolError: boolean }>
  marker: NodeKey
  closed: boolean
  unsectioned: boolean
  hasToolError: boolean
}

/** Session-local Turn results; ordinary updates never read other Turns' Node contents. */
export class ProcessState {
  private turns = new Map<number, TurnGroups>()
  private order: readonly NodeKey[] = []
  private published = new Map<GroupKey, GroupSnapshot<ProcessGroupData>>()
  private pending: GroupUpdate<ProcessGroupData> | null = null

  /**
   * Consume one synchronous Builder input without retaining its readers.
   * @param input - projected Node changes, indexed positions, and Turn lifecycle.
   */
  accept(input: ProcessInput): void {
    if (input.kind === 'replace') {
      const previousKeys = new Set(this.order)
      const added = new Set(input.order.filter(key => !previousKeys.has(key)))
      const turns = new Map<number, TurnGroups>()
      for (const key of input.order) {
        const turn = readPosition(input, key).turn
        if (turn === undefined || turns.has(turn)) continue
        const groups = this.turns.get(turn) ?? new TurnGroups(turn)
        groups.rebuild(input, added)
        turns.set(turn, groups)
      }
      this.turns = turns
      this.order = input.order
      const { entries, groups } = this.rootEntries(input)
      this.published = groups
      this.pending = {
        entries,
        groups: { kind: 'replace', snapshots: [...groups.values()] },
      }
      return
    }

    const regroup = new Set(input.changedTurnOrders)
    const added = new Set<NodeKey>()
    const changed = new Map<number, Set<NodeKey>>()
    let logicalToolFailureChanged = false
    const touch = (turn: number): Set<NodeKey> => {
      let keys = changed.get(turn)
      if (keys === undefined) {
        keys = new Set()
        changed.set(turn, keys)
      }
      return keys
    }
    for (const change of input.changes) {
      const before = change.previous as ChatNode | undefined
      const after = change.current as ChatNode
      const turn = turnOf(after)
      if (before === undefined || !isVisibleChatNode(before)) added.add(after.key as NodeKey)
      const released = turn !== undefined && this.turns.get(turn)?.deferred.has(after.key as NodeKey) && !pendingProse(after)
      if (released || structureChanged(before, after)) {
        const previousTurn = before === undefined ? undefined : turnOf(before)
        if (previousTurn !== undefined) regroup.add(previousTurn)
        if (turn !== undefined) regroup.add(turn)
      }
      if (turn !== undefined) {
        touch(turn).add(after.key as NodeKey)
        if (this.turns.get(turn)?.logicalProcess !== undefined && toolFailed(before) !== toolFailed(after)) {
          logicalToolFailureChanged = true
        }
      }
    }
    for (const turn of input.changedTurns) touch(turn)

    const upserts: GroupSnapshot<ProcessGroupData>[] = []
    for (const turn of regroup) {
      const groups = this.turns.get(turn) ?? new TurnGroups(turn)
      groups.rebuild(input, added)
      if (input.readTurn(turn).length === 0) this.turns.delete(turn)
      else this.turns.set(turn, groups)
    }
    for (const [turn, keys] of changed) {
      if (!regroup.has(turn)) upserts.push(...this.turns.get(turn)?.refresh(input, keys) ?? [])
    }
    const reordered = input.order !== this.order || regroup.size > 0 || logicalToolFailureChanged
      || input.changedTurns.some(turn => this.turns.get(turn)?.logicalProcess !== undefined)
    this.order = input.order
    if (reordered) {
      const { entries, groups } = this.rootEntries(input)
      const visible = [...groups.values()].filter(group => this.published.get(group.key) !== group)
      const removes = [...this.published.keys()].filter(key => !groups.has(key))
      this.published = groups
      this.pending = { entries, groups: { kind: 'apply', upserts: visible, removes } }
      return
    }
    const visible = upserts.filter(group => this.published.has(group.key))
    for (const group of visible) this.published.set(group.key, group)
    this.pending = visible.length > 0 ? { groups: { kind: 'apply', upserts: visible, removes: [] } } : null
  }

  private rootEntries(input: ProcessInput) {
    const entries: RenderEntry[] = []
    const groups = new Map<GroupKey, GroupSnapshot<ProcessGroupData>>()
    const logical = new Map<string, LogicalProcess>()
    for (const key of input.order) {
      const turn = readPosition(input, key).turn
      if (turn === undefined) {
        entries.push({ kind: 'node', key })
        continue
      }
      const turnGroups = this.turns.get(turn)
      if (turnGroups === undefined) throw new Error(`Chat grouping order is missing Turn ${turn}`)
      const references = turnGroups.references(key)
      const marker = turnGroups.logicalProcess
      if (marker === undefined) {
        for (const entry of references) {
          entries.push(entry)
          if (entry.kind === 'group') groups.set(entry.key, turnGroups.snapshot(entry.key))
        }
        continue
      }
      let process = logical.get(marker.key)
      if (process === undefined) {
        const groupKey = brandString<GroupKey>(JSON.stringify(['logical-process', marker.key]))
        process = { key: groupKey, turn, marker: marker.marker, closed: true, members: [], sections: new Map(),
          unsectioned: false, hasToolError: false }
        logical.set(marker.key, process)
        entries.push({ kind: 'group', key: groupKey })
      }
      if (key === marker.marker) process.marker = key
      process.closed &&= input.timeline.turns.get(turn)?.status === 'closed'
      let section = marker.sectionKey === undefined ? undefined : process.sections.get(marker.sectionKey)
      if (marker.sectionKey === undefined) process.unsectioned = true
      else if (section === undefined) {
        section = { marker: marker.marker, directMembers: new Set(), members: [], hasToolError: false }
        process.sections.set(marker.sectionKey, section)
      }
      if (section !== undefined && key === marker.marker) section.marker = key
      if (section !== undefined) {
        const node = readNode(input, key)
        if (node.turnProcessGroup?.sectionMember === 'evidence' || node.kind === 'turn-process' || node.kind === 'turn-tail') {
          section.directMembers.add(key)
        }
      }
      for (const entry of references) {
        let members: readonly NodeReference[]
        let failed: boolean
        if (entry.kind === 'group') {
          const group = turnGroups.snapshot(entry.key)
          members = group.members
          failed = group.data.summary.hasToolError === true
        } else {
          const node = readNode(input, entry.key)
          // A workflow disclosure must leave native recovery and limit messages visible.
          if (node.kind === 'turn-error' || node.kind === 'turn-max-tokens') {
            entries.push(entry)
            continue
          }
          members = [entry]
          failed = toolFailed(node)
        }
        process.members.push(...members)
        process.hasToolError ||= failed
        if (section !== undefined) {
          section.members.push(...members)
          section.hasToolError ||= failed
        }
      }
    }
    for (const { key, turn, marker, closed, members, sections, unsectioned, hasToolError } of logical.values()) {
      const previous = this.published.get(key)
      const unchangedMembers = previous !== undefined && sameMembers(previous.members, members)
      const logicalSections = unsectioned ? undefined : [...sections].map(([sectionKey, section]) => ({ key: sectionKey, ...section }))
      const unchangedSections = sameSections(previous?.data.logicalSections, logicalSections)
      const retainedSections = unchangedSections ? previous?.data.logicalSections : logicalSections
      groups.set(key, unchangedMembers && previous.data.turn === turn
        && previous.data.closed === closed && previous.data.logicalMarker === marker && unchangedSections
        && (previous.data.summary.hasToolError === true) === hasToolError ? previous : {
          key, members: unchangedMembers ? previous.members : members,
          data: { turn, closed, logicalMarker: marker,
            ...retainedSections === undefined ? {} : { logicalSections: retainedSections },
            summary: { counts: [], running: undefined, runningDetail: '', ...hasToolError ? { hasToolError: true } : {} } },
        })
    }
    return { entries, groups }
  }

  /**
   * Read pending output without advancing State.
   * @returns the repeatable update for the last input batch.
   */
  output(): GroupUpdate<ProcessGroupData> | null { return this.pending }
}

/** Chat's registered business grouping; presentation modes never enter its State. */
export const processGroupDefinition: ConversationGroupDefinition<ChatConversationViewNode, ProcessState, ProcessGroupData>
  & { readonly target: 'chat' } = {
    kind: 'process-groups', target: 'chat',
    create: () => new ProcessState(),
    update: (context, input) => { context.state.accept(input); return context.state },
    buildGroups: context => context.state.output(),
  }
