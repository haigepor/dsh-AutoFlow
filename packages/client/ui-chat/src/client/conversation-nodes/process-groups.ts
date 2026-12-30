/** Chat-owned segmentation and incremental summaries over materialized Node inputs. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ConversationGroupDefinition, ConversationGroupInput, GroupKey, GroupSnapshot,
  GroupUpdate, NodeKey, NodeReference, RenderEntry,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode, ChatNode } from '../contract/chat-nodes.ts'
import { hasFailedToolResult, isRunningTool } from '../contract/chat-nodes.ts'
import type { LogicalProcessSection, ProcessActivitySummary, ProcessGroupData } from '../contract/process-groups.ts'
import { assistantReplyPhase, hasAssistantReplyContent } from '../contract/assistant-content.ts'
import { isVisibleChatNode } from '../contract/chat-visibility.ts'
import { isAtOrOutside } from '../contract/group-tree.ts'
import {
  recordedLanguage, reportsMilestone, routineProgressDue,
} from '@deepseek-ai/dsh-commentary-guidance/shared'
import { progressRequest } from './progress-request.ts'
import { processActivity, processSymbol, processTools, todoMilestoneTitle } from './process-activity.ts'
import { commandStatus } from './process-recap.ts'

type ProcessInput = ConversationGroupInput<ChatConversationViewNode>
interface LanguageChange {
  seq: number
  language: ProcessActivitySummary['titleLanguage']
}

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

// Compare prose only; never normalize code examples or join distinct paragraphs.
function progressKey(text: string): string {
  return /[\n`]/u.test(text) ? text : text.replace(/[ \t]+/gu, ' ').replace(/[。.！!]$/u, '')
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

// An interactive request or generated asset has its own controls and result lifecycle.
function disclosureOwner(name: string): string {
  if (name === 'ask_user_question' || name === 'request_user_input') return name
  if (name.endsWith('_generate') || name.endsWith('_result')) return name.replace(/_(?:generate|result)$/u, '')
  return 'work'
}

// A few lookups between edits belong to the same task. A full investigation resets the stage.
const MIN_STAGE_CALLS = 4

// Prefer the first relevant action, not a later promise such as saving the results.
function browserGoal(text: string): string | undefined {
  const clauses = text.trim().split(/[。！？；;，\n]|：(?=先)|,? (?:and )?then /iu)
  let fallback: string | undefined
  for (const clause of clauses) {
    if (/[:/@\\`={}<>]|https?|token|password|secret|密码|密钥|暂不|不会|不要|无需|不再|\bnot\b/iu.test(clause)) continue
    const action = clause.trim().replace(/^(?:只|直接)?(?:用|使用|通过).{1,16}?(?=选择|切换到|筛选|搜索|核对|对比)/u, '')
    const match = /^(?:我会先|我先|我会|我(?=按)|再|然后|接着|接下来|目前还在|正在|下一步|(?=按|选择|切换到|搜索|筛选|核对|对比|比对))[： ]*(.{2,34})$/u.exec(action)
      ?? /^I(?:'ll|’ll| will) (?:now |first )?([^.!?]{3,60})[.!]?$/iu.exec(clause)
    // Keep the scope and the operation without copying a form value into the heading.
    const goal = match?.[1]?.trim().replace(/、(?:填写|输入|填入).+?(?=并(?:搜索|筛选|查询|核对))/u, '')
    if (!goal || /填写|输入|填入/u.test(goal)) continue
    if (/搜索|搜集|查询|补查|筛选|核对|对比|比对|\bsearch\b/iu.test(goal)) return goal
    if (/搜|查|网页|页面|链接|网站|浏览器|网盘|分享|\b(?:browse|page|website|links?|browser)\b/iu.test(goal)) fallback ??= goal
  }
  return fallback
}

// Use only the opening action. Later clauses often describe edits or checks that haven't started.
function inspectionGoal(text: string): string | undefined {
  const first = text.split(/[。！？；;，,：\n]/u, 1)[0]?.replace(/(?:用|使用)\s*`(?:read|glob|grep)`\s*/gu, '').trim()
  if (!first || /[:/@\\`={}<>]|https?|token|password|secret|密码|密钥|不|无需|禁止|填写|输入|\bnot\b/iu.test(first)) return undefined
  const action = first.replace(/^(?:我会|我将|我)?(?:先|继续)?(?:逐份|逐个|逐一|分批)?(?:重新)?/u, '').trim()
  return /^(?:.{0,8}(?:改为|改成|换成))?(按.{1,16}(?:重算|统计|汇总|分组|排序|筛选))$/u.exec(action)?.[1]
    ?? /^(?:按.{1,20}?)?((?:核对|复核|清点|审计|比对|排查|检查|读取|查阅|阅读).{2,26})$/u.exec(action)?.[1]
    ?? /^I(?:'ll|’ll| will) (?:now |first )?((?:inspect|review|read|compare|audit|check) [^.!?]{2,48})[.!]?$/iu.exec(first)?.[1]
}

function announcedGoal(text: string | undefined, tools: ReturnType<typeof processTools>): string | undefined {
  if (!text || tools.activePlan || tools.summary.webFocus) return undefined
  const { counts, semanticTitle } = tools.summary
  if (counts.some(row => row.kind === 'browser' || row.kind === 'webSearch' || row.kind === 'webFetch')) return browserGoal(text)
  if (!semanticTitle && counts.length && counts.every(row => row.kind === 'read' || row.kind === 'search')) return inspectionGoal(text)
  return undefined
}

function planTarget(node: ChatNode<'tool-call'>): string {
  const tool = node.data.root
  if (tool.name !== 'todo_write' || ('kind' in tool && tool.isError)) return ''
  return todoMilestoneTitle(tool.args, false)
}

function workStage(node: ChatNode<'tool-call'>) {
  const symbol = processSymbol(node.data.root)
  switch (symbol) {
    case 'edit': case 'write': return 'edit'
    case 'test': case 'build': case 'plan': case 'webSearch': return symbol
    case 'browser': case 'webFetch': return 'webSearch'
    case 'poll': case 'jobs': case 'stopJob': case 'retry': return 'continuation'
    default: return 'work'
  }
}

function failedOperation(node: ChatNode | undefined): boolean {
  if (node?.kind !== 'tool-call') return false
  const status = commandStatus(node.data.root)
  return toolFailed(node) || (status !== undefined && status.exitCode !== 0)
}

function toolName(node: ChatNode<'tool-call'>): string {
  const root = node.data.root
  return 'kind' in root ? root.call?.name ?? root.name : root.name
}

function resultTarget(node: ChatNode): string | undefined {
  return node.kind === 'tool-call' && toolName(node) === 'codex_image_result'
    ? node.data.root.args.text('taskId') : undefined
}

function sameSummary(left: ProcessActivitySummary, right: ProcessActivitySummary): boolean {
  return left.running === right.running && left.runningDetail === right.runningDetail
    && left.outcome === right.outcome && left.amount === right.amount
    && left.runningSymbol === right.runningSymbol && left.settledSymbol === right.settledSymbol
    && left.interrupted === right.interrupted
    && left.titleLanguage === right.titleLanguage
    && left.semanticTitle === right.semanticTitle && left.titleActivity === right.titleActivity
    && left.testHeading === right.testHeading
    && left.failureCount === right.failureCount && left.browserAction === right.browserAction
    && left.webFocus?.action === right.webFocus?.action && left.webFocus?.subject === right.webFocus?.subject
    && left.webFocus?.first === right.webFocus?.first && left.webFocus?.count === right.webFocus?.count
    && left.preparing === right.preparing && left.hasToolError === right.hasToolError
    && left.editPaths?.length === right.editPaths?.length
    && (left.editPaths?.every((path, index) => path === right.editPaths?.[index]) ?? true)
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
    || previous.processResult !== current.processResult
    || previous.processTaskId !== current.processTaskId
    || resultTarget(previous) !== resultTarget(current)
    || previous.turnProcessGroup?.key !== current.turnProcessGroup?.key
    || previous.turnProcessGroup?.sectionKey !== current.turnProcessGroup?.sectionKey
    || previous.turnProcessGroup?.sectionMember !== current.turnProcessGroup?.sectionMember
    || (previous.kind === 'tool-call' && current.kind === 'tool-call'
      && (toolName(previous) !== toolName(current) || workStage(previous) !== workStage(current)
        || planTarget(previous) !== planTarget(current)))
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
  private userText = ''
  private tools?: ReturnType<typeof processTools>
  snapshot: GroupSnapshot<ProcessGroupData>

  constructor(
    readonly key: GroupKey, readonly turn: number, readonly members: readonly NodeReference[],
    readonly language: ProcessActivitySummary['titleLanguage'],
    readonly goal: string | undefined,
  ) {
    this.snapshot = { key, members, data: { turn, closed: false, summary: { counts: [], running: undefined, runningDetail: '' } } }
  }

  refresh(input: ProcessInput, closed: boolean, userText = this.userText): void {
    const nodes = this.members.map(member => readNode(input, member.key))
    const inputChanged = userText !== this.userText
    this.userText = userText
    const unchanged = !inputChanged && nodes.length === this.nodes.length && nodes.every((node, index) => node === this.nodes[index])
    if (!this.tools || inputChanged || nodes.some((node, index) => {
      const prior = this.nodes[index]
      return prior?.kind !== node.kind || (node.kind === 'tool-call'
        && prior.kind === 'tool-call' && prior.data.root !== node.data.root)
    })) this.tools = processTools(nodes, this.userText)
    const previous = this.snapshot.data
    const announced = announcedGoal(this.goal, this.tools)
    const activity = unchanged && previous.closed === closed
      ? previous.summary
      : {
        ...processActivity(nodes, this.members.map(member => member.groupPart), this.tools),
        ...announced && { semanticTitle: announced },
        ...this.language && { titleLanguage: this.language },
      }
    const { preparing, runningSymbol: _runningSymbol, ...settled } = activity
    const reason = input.timeline.turns.get(this.turn)?.end?.data.reason.kind
    const interrupted = reason === 'aborted' || reason === 'interrupted'
    const summary = closed && (activity.running !== undefined || activity.runningDetail !== '' || preparing)
      ? { ...settled, running: undefined, runningDetail: '', ...interrupted && { interrupted: true as const } } : activity
    const last = nodes.findLast(node => node.kind === 'tool-call')
    const lastTool = last?.data.root
    const generation = last && toolName(last).endsWith('_result')
      ? nodes.findLast((node): node is ChatNode<'tool-call'> => node.kind === 'tool-call' && toolName(node).endsWith('_generate'))?.data.root
      : undefined
    const multiple = last !== undefined && nodes.some(node => node.kind === 'tool-call' && node !== last)
    let current = last
    if (summary.running !== undefined) {
      current = nodes.findLast((node): node is ChatNode<'tool-call'> => node.kind === 'tool-call' && isRunningTool(node.data.root)) ?? last
    }
    if (current && processSymbol(current.data.root) === 'plan' && summary.outcome === 'failed') {
      current = nodes.findLast((node): node is ChatNode<'tool-call'> => node.kind === 'tool-call' && workStage(node) !== 'plan') ?? current
    } else if (closed && last && !summary.interrupted && !failedOperation(last) && processSymbol(last.data.root) === 'poll') {
      // Waiting is useful live, but a completed group should identify the work we waited for.
      current = nodes.findLast((node): node is ChatNode<'tool-call'> => node.kind === 'tool-call' && workStage(node) !== 'continuation') ?? last
    }
    const latestStep = multiple && current ? {
      ...processActivity([current]),
      ...this.language && { titleLanguage: this.language },
      running: summary.running,
      runningDetail: summary.runningDetail,
      ...summary.runningSymbol && { runningSymbol: summary.runningSymbol },
      ...summary.preparing && { preparing: true as const },
      ...summary.interrupted && { interrupted: true as const },
    } : undefined
    this.nodes = nodes
    const stepChanged = previous.latestStep && latestStep
      ? !sameSummary(previous.latestStep, latestStep) : previous.latestStep !== latestStep
    if (previous.closed !== closed || previous.lastTool !== lastTool || previous.generation !== generation
      || this.tools.failedRows.some((key, i) => key !== previous.failedRows?.[i])
      || (previous.failedRows?.length ?? 0) !== this.tools.failedRows.length
      || stepChanged || !sameSummary(previous.summary, summary)) {
      this.snapshot = {
        key: this.key, members: this.members,
        data: {
          turn: this.turn, closed, summary,
          toolRows: this.tools.toolRows, failedRows: this.tools.failedRows,
          ...latestStep && { latestStep }, ...lastTool && { lastTool }, ...generation && { generation },
        },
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

  rebuild(input: ProcessInput, added: ReadonlySet<NodeKey>, languages: readonly LanguageChange[]): void {
    let language: ProcessActivitySummary['titleLanguage']
    this.deferred.clear()
    const roots = new Map<NodeKey, readonly RenderEntry[]>()
    const groups = new Map<GroupKey, ProcessGroup>()
    const membership = new Map<NodeKey, GroupKey>()
    const tasks = new Map<string, NodeReference[]>()
    const runs: {
      key: GroupKey
      members: NodeReference[]
      closed: boolean
      language: ProcessActivitySummary['titleLanguage']
      goal: string | undefined
      userText: string
    }[] = []
    let goal: string | undefined
    let userText = ''
    let plan = ''
    let pending: NodeReference[] = []
    let awaitingNote = false
    let lastNoteTime: number | undefined
    let lastNoteText = ''
    let phaseCalls = 0
    let groupCalls = 0
    let lookups = 0
    let stage: ReturnType<typeof workStage> | undefined
    let lastStep: number | undefined
    let consecutiveFailures = 0
    let owner: string | undefined
    const emit = (key: NodeKey, entry: RenderEntry): void => {
      roots.set(key, [...roots.get(key) ?? [], entry])
    }
    const flush = (closed: boolean): void => {
      const first = pending[0]
      if (first === undefined) return
      const retained = this.extendedGroup(pending, added)
      const key = retained?.key ?? brandString<GroupKey>(JSON.stringify(['process', first.key, first.groupPart ?? null]))
      runs.push({ key, members: pending, closed, language, goal, userText })
      goal = undefined
      plan = ''
      emit(first.key, { kind: 'group', key })
      pending = []
      owner = undefined
      groupCalls = 0
      lookups = 0
      stage = undefined
      lastStep = undefined
    }
    let previous: NodeKey | undefined
    let followed = false
    let logicalProcess: TurnGroups['logicalProcess']
    let conflictingMarkers = false
    const keys = input.readTurn(this.turn)
    for (const key of keys) {
      const position = readPosition(input, key)
      if (previous !== undefined && position.previous !== previous) {
        lastNoteTime = undefined
        flush(true)
      }
      previous = key
      followed = position.next !== undefined
      const node = readNode(input, key)
      if (key === keys[0] || node.kind === 'context') {
        const next = languages.findLast(change => change.seq <= node.anchorSeq)?.language
        if (next !== language && owner !== undefined) flush(true)
        language = next
      }
      if (node.turnProcessGroup !== undefined) {
        const group = node.turnProcessGroup
        if (logicalProcess !== undefined && (group.key !== logicalProcess.key || group.sectionKey !== logicalProcess.sectionKey)) {
          conflictingMarkers = true
        }
        logicalProcess = { ...group, marker: key }
      }
      if (node.kind === 'context') {
        const request = progressRequest(node.data.source)
        if (request && request !== 'progress-soft-check') awaitingNote = true
      }
      if (node.processResult) {
        if (node.processTaskId) tasks.set(node.processTaskId, pending)
        pending.push({ kind: 'node', key, groupPart: 'process-detail' })
        emit(key, { kind: 'node', key, groupPart: 'process-result' })
      } else if (isAtOrOutside(node, 'process')) {
        awaitingNote = false
        lastNoteTime = undefined
        // Turn-owned outputs can appear while their tools are still running.
        // Input and process separators close the preceding work; a Turn output does not.
        flush(node.groupTree !== 'turn')
        if (node.kind === 'user' || node.kind === 'steering') {
          for (const part of node.data.content) {
            if (part.type === 'text') userText += '\n' + part.text
          }
        }
        goal = undefined
        emit(key, { kind: 'node', key })
      } else if (node.kind === 'assistant-step') {
        const requested = awaitingNote
        awaitingNote = false
        const note = progressNote(node)
        const pendingReply = pendingProse(node)
        const text = note || pendingReply ? node.data.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('').trim() : ''
        if ((pendingReply || note) && lastNoteTime !== undefined && phaseCalls > 0 && consecutiveFailures < 2) {
          const elapsed = node.data.time - lastNoteTime
          const milestone = requested || (note && reportsMilestone(text))
            || routineProgressDue(phaseCalls, elapsed)
          const duplicate = pendingReply ? lastNoteText.startsWith(text) : progressKey(text) === progressKey(lastNoteText)
          if (duplicate || !milestone) {
            if (pendingReply) {
              this.deferred.add(key)
              if (reasoning(node)) pending.push({ kind: 'node', key, groupPart: 'reasoning' })
            } else pending.push({ kind: 'node', key })
            continue
          }
        }
        if (reasoning(node)) pending.push({ kind: 'node', key, groupPart: 'reasoning' })
        if (reply(node)) {
          lastNoteTime = note ? node.data.time : undefined
          lastNoteText = text
          phaseCalls = 0
          consecutiveFailures = 0
          flush(true)
          goal = note ? text : undefined
          emit(key, { kind: 'node', key, groupPart: 'response' })
        }
      } else {
        if (node.kind === 'tool-call') {
          const name = toolName(node)
          const target = resultTarget(node)
          const original = target && tasks.get(target)
          if (original && original !== pending) {
            // A poll can finish after another generation has already started.
            original.push({ kind: 'node', key })
            phaseCalls++
            continue
          }
          const next = disclosureOwner(name)
          if (owner === 'work' && name === 'codex_image_generate') {
            // Only take the adjacent reference images, not unrelated work before them.
            const boundary = pending.findLastIndex((member) => {
              const item = readNode(input, member.key)
              if (item.kind !== 'tool-call') return false
              const symbol = processSymbol(item.data.root)
              return symbol !== 'capture' && symbol !== 'readImage'
            })
            const references = pending.slice(boundary + 1)
            if (references.some(member => readNode(input, member.key).kind === 'tool-call')) {
              if (boundary >= 0) {
                pending = pending.slice(0, boundary + 1)
                flush(true)
                pending = references
              }
            } else flush(true)
          } else if (owner !== undefined && (owner !== next || name.endsWith('_generate'))) flush(true)
          if (next === 'work') {
            const step = node.location.kind === 'step' ? node.location.step.step : undefined
            const current = workStage(node)
            const target = planTarget(node)
            const changedPlan = target !== '' && target !== plan && groupCalls > 0
            const startsStage = groupCalls >= MIN_STAGE_CALLS && current !== 'work' && current !== 'plan'
              && (current !== 'test' || stage === 'work')
              && current !== 'continuation' && current !== stage
            if (changedPlan || ((step === undefined || step !== lastStep) && consecutiveFailures === 0 && startsStage)) flush(true)
            if (target) plan = target
            if (current === 'work') {
              if (++lookups >= MIN_STAGE_CALLS) stage = current
            } else if (current !== 'continuation' && current !== 'plan') {
              stage = current
              lookups = 0
            }
            lastStep = step
            groupCalls++
          }
          owner = next
          consecutiveFailures = failedOperation(node) ? consecutiveFailures + 1 : 0
          phaseCalls++
        }
        pending.push({ kind: 'node', key })
      }
    }
    flush(followed)
    const ended = input.timeline.turns.get(this.turn)?.status === 'closed'
    for (const run of runs) {
      const previous = this.groups.get(run.key)
      const group = previous !== undefined && previous.language === run.language && previous.goal === run.goal
        && sameMembers(previous.members, run.members)
        ? previous : new ProcessGroup(run.key, this.turn, run.members, run.language, run.goal)
      group.refresh(input, run.closed || ended, run.userText)
      groups.set(group.key, group)
      for (const member of run.members) membership.set(member.key, group.key)
    }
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
  private readonly languages: LanguageChange[] = []

  private recordLanguage(node: ChatNode): void {
    if (node.kind !== 'context') return
    const language = recordedLanguage(node.data.source)
    if (language === null || language === this.languages.at(-1)?.language) return
    this.languages.push({ seq: node.anchorSeq, language })
  }
  private order: readonly NodeKey[] = []
  private published = new Map<GroupKey, GroupSnapshot<ProcessGroupData>>()
  private pending: GroupUpdate<ProcessGroupData> | null = null

  /**
   * Consume one synchronous Builder input without retaining its readers.
   * @param input - projected Node changes, indexed positions, and Turn lifecycle.
   */
  accept(input: ProcessInput): void {
    if (input.kind === 'replace') {
      this.languages.length = 0
      for (const key of input.order) this.recordLanguage(readNode(input, key))
      const previousKeys = new Set(this.order)
      const added = new Set(input.order.filter(key => !previousKeys.has(key)))
      const turns = new Map<number, TurnGroups>()
      for (const key of input.order) {
        const turn = readPosition(input, key).turn
        if (turn === undefined || turns.has(turn)) continue
        const groups = this.turns.get(turn) ?? new TurnGroups(turn)
        groups.rebuild(input, added, this.languages)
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
      if (before === undefined) this.recordLanguage(after)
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
      groups.rebuild(input, added, this.languages)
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
          if (entry.groupPart === 'process-result' || node.kind === 'turn-error' || node.kind === 'turn-max-tokens') {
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
