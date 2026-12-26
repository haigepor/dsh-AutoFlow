import type {
  AssistantBlock, AssistantMessageNode, CommandNode, CompactionSummaryNode,
  ConversationLocation, ConversationViewNode, ModelRetryNode, RunningToolCall,
  ToolCallBlock,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatGroupTree } from './group-tree.ts'

/** Final Chat render unit produced by a Chat business Definition. */
export interface ChatConversationViewNode extends ConversationViewNode {
  readonly target: 'chat'
  readonly anchorSeq: number
  readonly location: ConversationLocation
  readonly visibility: 'visible' | 'hidden'
  /**
   * Group-tree position, visible or hidden; absence joins the surrounding step
   * run. An `exchange` Node's Turn and every later Turn before the next opening
   * Turn form one exchange; the latest loaded exchange starts at the last loaded
   * opening Turn, or at the first loaded Turn when none is loaded.
   */
  readonly groupTree?: ChatGroupTree | undefined
  /** Render the process-detail part in the run and the process-result part outside both disclosures. */
  readonly processResult?: true
  /** Task whose later result queries belong to this step group. */
  readonly processTaskId?: string
  /** Use the owning Turn's step disclosure as its process control. */
  readonly compactTurnProcess?: true
  /**
   * Group marked Turns sharing this session-local key under one process disclosure.
   * The latest marker's renderer supplies `logical-process-heading` and
   * `logical-process-summary` parts. The heading renders inside the native button.
   * When all marked Turns supply a `sectionKey`, Turns sharing it form a section
   * with inline `logical-section-heading` and `logical-section-summary` from its latest marker.
   * The latest process marker may render `logical-process-actions` above the sections.
   * A `sectionMember` of `evidence` places the marker above the section's execution details.
   */
  readonly turnProcessGroup?: { readonly key: string; readonly sectionKey?: string; readonly sectionMember?: 'evidence' }
}

/** Merge-extensible payload registry keyed by final Chat renderer kind. */
export interface ChatNodeDataMap {}

/** Renderer kinds contributed by the currently installed Chat business modules. */
export type ChatNodeKind = Extract<keyof ChatNodeDataMap, string>

/** Final Chat Node narrowed to one registered renderer kind and payload. */
export type ChatNode<Kind extends ChatNodeKind = ChatNodeKind> = {
  [RegisteredKind in Kind]: ChatConversationViewNode & {
    readonly kind: RegisteredKind
    readonly data: ChatNodeDataMap[RegisteredKind]
  }
}[Kind]

/** Final Assistant row payload shared by streaming and settled states. */
export interface AssistantChatData {
  readonly status: 'running' | 'settled' | 'interrupted'
  readonly turn: number
  readonly step: number
  readonly blocks: readonly AssistantBlock[]
  readonly time: number
  readonly usage?: unknown
  /** Settled reply or interrupted prefix. Trajectory owns per-step timing. */
  readonly finalNode?: Omit<AssistantMessageNode, 'timing'>
}

/** Settled or interrupted Assistant payload with its durable presentation node. */
export type FinalAssistantChatData = AssistantChatData & {
  readonly finalNode: NonNullable<AssistantChatData['finalNode']>
}

/** Root Tool row payload; the root lifecycle owns all recursive subcalls. */
export interface ToolChatData {
  readonly root: ToolCallBlock
}

/** One manual command and its correlated compaction transaction. */
export interface ManualCompactionChatData {
  readonly command: CommandNode
  readonly compaction: CompactionSummaryNode | null
}

/** One durable retry chain rendered as a single row. */
export interface RetryChatData {
  readonly attempts: readonly ModelRetryNode[]
  readonly current: ModelRetryNode
  /** The latest retry has started and its Step is still open, so its request is in flight. */
  readonly inFlight: boolean
  /** The last retry started in the last Step of a Turn that ended with an error. */
  readonly failed: boolean
}

/** One provider/model route that contributed a billed request attempt. */
export interface TurnTokenUsageRoute {
  readonly provider: string
  readonly model: string
}

/** Exact provider-reported token accounting for every attempt in one completed Turn. */
export interface TurnTokenUsage {
  /** Sum of uncached prompt input across all attempts. */
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  /** Exact aggregate prompt plus output total across all attempts. */
  readonly totalTokens: number
  /** Present only when every attempt reported the bucket. */
  readonly cacheReadTokens?: number
  /** Present only when every attempt reported the bucket. */
  readonly cacheWriteTokens?: number
  /** Output subset, present only when every attempt reported it. */
  readonly reasoningTokens?: number
  /** Present only when every billed attempt has provider/model attribution. */
  readonly routes?: readonly TurnTokenUsageRoute[]
}

/** Turn-local footer row that owns actions and optional feature contributions. */
export interface TurnTailChatData {
  readonly turn: number
  readonly seq: number
  readonly time: number
  /** Last finalized content-bearing Assistant in this Turn. */
  readonly closing: FinalAssistantChatData | null
  /** Whether non-rendered later evidence makes the closing seq non-tail. */
  readonly branchUnavailable: boolean
  /** Exact per-Turn accounting; absent when the loaded evidence is incomplete. */
  readonly tokenUsage?: TurnTokenUsage
}

/** Turn-level process disclosure projected before the finalized answer. */
export interface TurnProcessChatData {
  readonly turn: number
  readonly controlAnchorSeq: number
  readonly processStartSeq: number
  readonly answerAnchorSeq: number | null
  readonly answerStep: number | null
  readonly inlineReasoning: boolean
  readonly messageCount: number
  readonly toolCallCount: number
  readonly subagentCount: number
}

/**
 * Test whether a Tool root has settled.
 * @param block - Tool root lifecycle value.
 * @returns whether the root carries its final result.
 */
export function isSettledTool(block: ToolCallBlock): block is Extract<ToolCallBlock, { kind: 'tool-result' }> {
  return 'kind' in block
}

/**
 * Test whether a Tool root is still running.
 * @param block - Tool root lifecycle value.
 * @returns whether the root lacks a final result.
 */
export function isRunningTool(block: ToolCallBlock): block is RunningToolCall {
  return !isSettledTool(block)
}

/**
 * Check a call's own result and the results of its nested calls.
 * @param block - Call tree in the loaded history.
 * @returns Whether at least one result failed.
 */
export function hasFailedToolResult(block: ToolCallBlock): boolean {
  return (isSettledTool(block) && block.isError) || block.subCalls.some(hasFailedToolResult)
}
