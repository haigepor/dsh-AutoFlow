/** Business data for Chat process groups; source Nodes remain in the Chat store. */
import type { MessageImageSource, NodeKey, NodeReference } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TitleLanguage } from '@deepseek-ai/dsh-commentary-guidance/shared'
import type { ToolCallBlock } from './snapshot.ts'

/** Process-group category ranked by distinct calls; `context` names a group whose members are all Context. */
export type ProcessActivity = 'read' | 'readImage' | 'search' | 'write' | 'edit' | 'commands' | 'code'
  | 'webSearch' | 'webFetch' | 'browser' | 'subagents' | 'plan' | 'questions' | 'tools' | 'context'

/** Browser actions have localized labels independent of scripts, form values and URLs. */
export type BrowserAction = 'open' | 'navigate' | 'snapshot' | 'eval' | 'screenshot' | 'click' | 'fill' | 'press'
  | 'select' | 'wait' | 'scroll' | 'tabs' | 'console' | 'hover' | 'drag'

/** Categories a live tool call can report. */
export type RunningProcessActivity = Exclude<ProcessActivity, 'context'>

/** More specific operations recognized from the arguments of a live tool. */
export type ProcessSymbol = RunningProcessActivity | 'thinking' | 'structure' | 'test' | 'diff' | 'download' | 'retry'
  | 'build' | 'poll' | 'device' | 'capture' | 'performance' | 'repository'
  | 'jobs' | 'stopJob' | 'skill' | 'present' | 'analysis' | 'dependencies'
  | 'generate' | 'retouch' | 'queued' | 'failed' | 'cancelled'

/** Category ranking by distinct calls, or by member count for an all-Context group, and the current live task detail. */
export interface ProcessActivitySummary {
  readonly counts: readonly { readonly kind: ProcessActivity; readonly count: number }[]
  readonly running: RunningProcessActivity | undefined
  readonly runningDetail: string
  /** Current mutation targets while editing, otherwise successfully edited paths in this group. */
  readonly editPaths?: readonly string[]
  /** Refines the live category without changing the tool counts or UI language. */
  readonly runningSymbol?: ProcessSymbol
  readonly settledSymbol?: ProcessSymbol
  readonly interrupted?: true
  /** Completed actions with evidence beyond the raw tool names. */
  readonly outcome?: 'passed' | 'retried' | 'failed' | 'editedTested' | 'tested' | 'dependencies' | 'structure' | 'analysis' | 'background' | 'jobs' | 'files' | 'commands' | 'integrationSearch'
  readonly amount?: number
  /** Distinct integration labels in first-use order. */
  readonly integrations?: readonly string[]
  /** Settled image results in call order. */
  readonly images?: readonly Extract<MessageImageSource, { attachment: object }>[]
  /** Human-readable intent heading extracted from plan milestones, tool descriptions, or reasoning headings. */
  readonly semanticTitle?: string
  /** The title describes a test command, even if later calls inspect its failure. */
  readonly testHeading?: true
  /** Step title preference recorded before this work, independent of the current UI language. */
  readonly titleLanguage?: TitleLanguage
  /** Work represented by the short title, independent of tool frequency. */
  readonly titleActivity?: RunningProcessActivity | 'structure'
  /** A single browser operation or a page inspection across multiple calls. */
  readonly browserAction?: BrowserAction | 'inspect'
  /** Current public search target and the distinct topics covered by this run. */
  readonly webFocus?: {
    readonly action: 'search' | 'check'
    readonly subject: string
    readonly first: string
    readonly count: number
  }
  /** Distinct failed calls, including nested calls. Interrupted calls are not failures. */
  readonly failureCount?: number
  /** A trailing or repeated failure warrants emphasis even in a collapsed group. */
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
  /** Ordered top-level tool rows and the rows containing failures for paging and filtering. */
  readonly toolRows?: readonly number[]
  readonly failedRows?: readonly string[]
  /** Last action shown on a multi-step disclosure, independent of totals and previous outcomes. */
  readonly latestStep?: ProcessActivitySummary
  /** Latest tool in this group's event order, retained while later reasoning streams. */
  readonly lastTool?: ToolCallBlock
  /** Original generation call when the latest activity is a result query. */
  readonly generation?: ToolCallBlock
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
