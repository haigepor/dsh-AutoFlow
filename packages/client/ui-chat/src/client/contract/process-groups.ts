/** Business data for Chat process groups; source Nodes remain in the Chat store. */
import type { MessageImageSource, NodeKey, NodeReference } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ToolCallBlock } from './snapshot.ts'

/** Process-group category ranked by distinct calls; `context` names a group whose members are all Context. */
export type ProcessActivity = 'read' | 'readImage' | 'search' | 'write' | 'edit' | 'commands' | 'code'
  | 'webSearch' | 'webFetch' | 'subagents' | 'plan' | 'questions' | 'tools' | 'context'

/** Categories a live tool call can report. */
export type RunningProcessActivity = Exclude<ProcessActivity, 'context'>

/** Category ranking by distinct calls, or by member count for an all-Context group, and the current live task detail. */
export interface ProcessActivitySummary {
  readonly counts: readonly { readonly kind: ProcessActivity; readonly count: number }[]
  readonly running: RunningProcessActivity | undefined
  readonly runningDetail: string
  /** Completed actions with evidence beyond the raw tool names. */
  readonly outcome?: 'passed' | 'retried' | 'failed' | 'editedTested' | 'tested' | 'dependencies' | 'structure' | 'analysis' | 'background' | 'jobs' | 'files' | 'commands' | 'integrationSearch'
  readonly amount?: number
  /** Distinct integration labels in first-use order. */
  readonly integrations?: readonly string[]
  /** Settled image results in call order. */
  readonly images?: readonly Extract<MessageImageSource, { attachment: object }>[]
  /** The group contains a failed result, including results from nested calls. */
  readonly hasToolError?: true
  /** Present only while the selected live activity has not reached tool/call. */
  readonly preparing?: true
}

/** One owner's disclosure inside a logical process, including its original transcript references. */
export interface LogicalProcessSection {
  readonly key: string
  readonly marker: NodeKey
  /** Owner rows and native Turn controls that sit outside the execution details. */
  readonly directMembers: ReadonlySet<NodeKey>
  readonly members: readonly NodeReference[]
  readonly hasToolError: boolean
}

/** Presentation facts for a native step run or an owner-defined process spanning multiple Turns. */
export interface ProcessGroupData {
  readonly turn: number
  readonly closed: boolean
  readonly summary: ProcessActivitySummary
  /** Latest tool in this group's event order, retained while later reasoning streams. */
  readonly lastTool?: ToolCallBlock
  /** Owner of the heading and summary for a logical process. */
  readonly logicalMarker?: NodeKey
  /** Sections in the order their first transcript nodes appear. */
  readonly logicalSections?: readonly LogicalProcessSection[]
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationGroupDataMap {
    chat: ProcessGroupData
  }
}
