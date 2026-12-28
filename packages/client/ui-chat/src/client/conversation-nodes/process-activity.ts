/** Tool-category and live-detail interpretation owned by Chat grouping. */
import { processRecap, taskOf } from './process-recap.ts'
import { liveReasoningPreview, reasoningText } from '../reasoning-text.ts'
import type { MessageImageSource, ToolArgs } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ProcessActivity, ProcessActivitySummary, ProcessSymbol, RunningProcessActivity } from '../contract/process-groups.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import { hasFailedToolResult, isRunningTool } from '../contract/chat-nodes.ts'
import type { ToolCallBlock } from '../contract/snapshot.ts'

/**
 * Classify a tool for the running status and the process group heading.
 * @param name - registered tool name without arguments.
 * @returns a localized activity category for the current operation.
 */
export function activity(name: string): RunningProcessActivity {
  if (name === 'read' || name === 'session_event_read') return 'read'
  if (name === 'read_image') return 'readImage'
  if (name === 'grep' || name === 'glob' || name.endsWith('_inspect')) return 'search'
  if (name === 'write') return 'write'
  if (name === 'edit' || name === 'apply_patch') return 'edit'
  if (['bash', 'pwsh', 'exec_command', 'write_stdin', 'job_output', 'job_kill'].includes(name) || name.startsWith('terminal_')) return 'commands'
  if (name === 'run_code' || name === 'cua_run_code') return 'code'
  if (name === 'web_search') return 'webSearch'
  if (name === 'web_fetch') return 'webFetch'
  if (name === 'subagent' || name.startsWith('subagent_')) return 'subagents'
  if (['todo_write', 'create_goal', 'update_goal', 'get_goal'].includes(name)) return 'plan'
  if (name === 'ask_user_question' || name === 'request_user_input') return 'questions'
  return 'tools'
}

const LIVE_TOOL_DETAIL_MAX_CHARS = 160
const SEMANTIC_TITLE_MAX_CHARS = 72
const LIVE_TOOL_DETAIL_PREFIX_CHARS = 512
const LIVE_TOOL_DETAIL_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const LIVE_TOOL_DETAIL_KEYS = [
  'title', 'description', 'objective', 'task', 'task_name', 'name', 'question', 'questions', 'prompt', 'message',
  'command', 'cmd', 'queries', 'query', 'pattern', 'url', 'uri', 'file_path', 'path', 'target', 'action', 'status',
] as const
const SEMANTIC_TOOL_KEYS = ['title', 'description', 'objective', 'task', 'task_name'] as const

interface NormalizedDetail {
  readonly text: string
  readonly truncated: boolean
}

function normalizeLiveToolText(text: string): NormalizedDetail {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= LIVE_TOOL_DETAIL_MAX_CHARS) return { text: normalized, truncated: false }
  const chars: string[] = []
  for (const { segment } of LIVE_TOOL_DETAIL_SEGMENTER.segment(normalized)) {
    if (chars.length === LIVE_TOOL_DETAIL_MAX_CHARS) {
      return {
        text: `${chars.slice(0, LIVE_TOOL_DETAIL_MAX_CHARS - 1).join('').trimEnd()}…`,
        truncated: true,
      }
    }
    chars.push(segment)
  }
  return { text: normalized, truncated: false }
}

function normalizeLiveToolDetail(value: unknown): string {
  const text = typeof value === 'string'
    ? value
    : Array.isArray(value) && value.every(item => typeof item === 'string')
      ? value.join(', ')
      : ''
  return normalizeLiveToolText(text).text
}

function argumentTextDetail(args: ToolArgs, key: string): string | undefined {
  let limit = LIVE_TOOL_DETAIL_PREFIX_CHARS
  while (true) {
    let prefix = args.textPrefix(key, limit)
    if (prefix === undefined) return undefined
    const last = prefix.charCodeAt(prefix.length - 1)
    if (last >= 0xd800 && last <= 0xdbff) {
      // The extra prefix read also observes a low surrogate arriving in a later delta.
      const extended = args.textPrefix(key, limit + 1) as string
      const next = extended.charCodeAt(prefix.length)
      if (next >= 0xdc00 && next <= 0xdfff) {
        prefix = extended
        limit++
      } else if (extended.length === prefix.length && !args.isSealed && !args.complete(key)) {
        prefix = prefix.slice(0, -1)
      }
    }
    const detail = normalizeLiveToolText(prefix)
    if (detail.truncated || !args.stringExceeds(key, limit)) return detail.text
    limit *= 2
  }
}

function questionDetail(value: unknown): string {
  if (!Array.isArray(value)) return ''
  for (const item of value) {
    if (item === null || typeof item !== 'object') continue
    const detail = normalizeLiveToolDetail(Reflect.get(item, 'question'))
    if (detail !== '') return detail
  }
  return ''
}

function liveReasoningDetail(nodes: readonly ChatNode[]): string {
  for (let nodeIndex = nodes.length - 1; nodeIndex >= 0; nodeIndex--) {
    const node = nodes[nodeIndex]
    if (node?.kind !== 'assistant-step' || node.data.status !== 'running') continue
    for (let blockIndex = node.data.blocks.length - 1; blockIndex >= 0; blockIndex--) {
      const block = node.data.blocks[blockIndex]
      if (block?.kind !== 'reasoning') continue
      const detail = liveReasoningPreview(reasoningText(block.text))
      if (detail !== '') return detail
    }
  }
  return ''
}

/**
 * One-line task detail from the argument view, read the same way while the
 * arguments stream and after dispatch: the first detail key present with text
 * so far or a closed value. Without one, the tool name stands in once no further
 * field can arrive; a field still to come is not named early.
 */
function liveToolDetail(name: string, args: ToolArgs): string {
  for (const key of LIVE_TOOL_DETAIL_KEYS) {
    if (!args.has(key)) continue
    const detail = key === 'questions'
      ? questionDetail(args.value(key))
      : argumentTextDetail(args, key) ?? normalizeLiveToolDetail(args.value(key))
    if (detail !== '') return detail
  }
  return args.closed() ? normalizeLiveToolDetail(name) : ''
}

function normalizeSemanticTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim().replace(/[.。:：;；]+$/u, '').trim()
  if (cleaned === '') return ''
  if (cleaned.length <= SEMANTIC_TITLE_MAX_CHARS) return cleaned
  const chars: string[] = []
  for (const { segment } of LIVE_TOOL_DETAIL_SEGMENTER.segment(cleaned)) {
    if (chars.length === SEMANTIC_TITLE_MAX_CHARS) {
      return `${chars.slice(0, SEMANTIC_TITLE_MAX_CHARS - 1).join('').trimEnd()}…`
    }
    chars.push(segment)
  }
  return cleaned
}

function todoMilestoneTitle(args: ToolArgs): string {
  const todos = args.value('todos')
  if (!Array.isArray(todos)) return ''
  let active = ''
  let completed = ''
  for (const item of todos) {
    if (item === null || typeof item !== 'object') continue
    const content: unknown = Reflect.get(item, 'content')
    const status: unknown = Reflect.get(item, 'status')
    if (typeof content !== 'string') continue
    const title = normalizeSemanticTitle(content)
    if (title === '') continue
    if (status === 'in_progress') active = title
    else if (status === 'completed') completed = title
  }
  return active || completed
}

function toolSemanticTitle(name: string, args: ToolArgs): string {
  for (const key of SEMANTIC_TOOL_KEYS) {
    if (!args.has(key)) continue
    const raw = argumentTextDetail(args, key) ?? normalizeLiveToolDetail(args.value(key))
    const title = normalizeSemanticTitle(raw)
    if (title !== '' && title.toLowerCase() !== name.toLowerCase()) return title
  }
  return ''
}

// Inspect invocations, not mentions in a title or a string printed by the shell.
// PowerShell commonly loads the SDK and assigns its executable before invoking it.
function commandSymbol(command: string, description: string): ProcessSymbol | undefined {
  // Quoted strings can contain command separators, including multiline code samples.
  const input = command.replace(/"[^"]*(?:"|$)|'[^']*(?:'|$)/gu, value => value.replace(/[;&|\n]/gu, ' '))
  if (/^(?:Wait-Process|Wait-Job|Start-Sleep|sleep)\b/iu.test(command)
    || /\bwhile\s*\(.*?\)[^{]*\{[\s\S]*\bStart-Sleep\b/iu.test(input)) return 'poll'

  let symbol: ProcessSymbol | undefined
  for (const statement of input.split(/[;\n]|\|\||&&/u)) {
    const invocation = statement.trimStart().replace(/^&\s+\$?/u, '')
    const git = /^git(?:\.exe)?\s+(?:-C\s+(?:"[^"]*"|'[^']*'|\S+)\s+)?(\w+)/iu.exec(invocation)?.[1]?.toLowerCase()
    if (git === 'diff' || git === 'show' || /^Compare-Object\b/iu.test(invocation)) return 'diff'
    if (git) {
      symbol ??= git === 'grep' ? 'search' : 'repository'
      continue
    }
    if (/^(?:curl(?:\.exe)?|Invoke-WebRequest|Invoke-RestMethod|wget)\s/iu.test(invocation)) {
      return /^wget\b|\s(?:-o|--output|-OutFile)\b/iu.test(invocation) ? 'download' : 'webFetch'
    }
    if (/^Connect-PSSession\b/iu.test(invocation)) return 'retry'
    const runner = /^(?:flutter|dart|cargo|dotnet|go|(?:npm|pnpm|bun|yarn)(?:\s+run)?)\s+(test|build)\b/iu.exec(invocation)
    if (runner) return runner[1]?.toLowerCase() === 'test' ? 'test' : 'build'
    if (/^(?:(?:pnpm exec|npx|python3? -m)\s+)?(?:vitest|jest|pytest|playwright test)\b/iu.test(invocation)) return 'test'
    if (/^(?:flutter\s+run\s+--profile|(?:gradlew?|\.[\\/]+gradlew)\s+(?:assemble|bundle|build))/iu.test(invocation)) return 'build'
    if (/^(?:(?:flutter|dart)\s+analyze|(?:(?:pnpm exec|npx)\s+)?(?:tsc|eslint))\b/iu.test(invocation)
      || /^(?:pnpm|npm|yarn)(?:\s+run)?\s+(?:typecheck|lint)\b/iu.test(invocation)) {
      symbol = 'analysis'
    } else if (/^(?:(?:flutter|dart)\s+pub\s+get|(?:pnpm|npm|yarn|bun)\s+(?:install|i|add)|pip3?\s+install)\b/iu.test(invocation)) {
      symbol = 'dependencies'
    } else if (/^(?:pwd|Get-Location|Get-ChildItem|ls|tree|dir)\b/iu.test(invocation)) {
      symbol ??= 'structure'
    } else if (/^adb(?:\.exe)?\s+/iu.test(invocation)) {
      if (/\b(?:exec-out|shell)\s+screencap\b/iu.test(invocation)) return 'capture'
      if (/\breconnect\b/iu.test(invocation)) return 'retry'
      if (/\bshell\s+dumpsys\s+gfxinfo\b/iu.test(invocation)) return 'performance'
      symbol = 'device'
    } else if (/^(?:dart|python|python3|node|pwsh)\s+.*\.(?:dart|py|[cm]?js|ps1)\b/iu.test(invocation)
      || /^[^;]*\.ps1['"]?\s+-Scenario\b/iu.test(invocation)) {
      if (/帧|耗时|时间线|抓数|性能|复测|\b(?:profiling|frames?|timeline|benchmark|metrics)\b/iu.test(description)) symbol = 'performance'
    } else if (/^(?:Select-String|rg|grep)\b/iu.test(invocation)) symbol ??= 'search'
    else if (/^(?:Get-Content|cat|head|tail)\b/iu.test(invocation)) symbol ??= 'read'
  }
  return symbol
}

/** Resolve a tool's visual operation once for both grouping and rendering.
 * @param tool - root or nested tool with its own arguments.
 * @returns the evidenced operation, never an inferred successful outcome.
 */
export function processSymbol(tool: ToolCallBlock): ProcessSymbol {
  const kind = activity(tool.name)
  if (tool.name === 'glob') return 'structure'
  if (tool.name === 'skill' || tool.name === 'present') return tool.name
  if (tool.name === 'job_kill') return 'stopJob'
  if (tool.name === 'job_output' && tool.args.value('wait') === true) return 'poll'
  if (tool.name === 'job_list' || tool.name === 'job_output') return 'jobs'
  if (tool.name === 'wait_agent') return 'poll'
  if (tool.name === 'send_message' || tool.name === 'list_agents' || tool.name === 'list_subagent_models') return 'subagents'
  if (tool.name === 'mcp__github__search_code') return 'search'
  if (tool.name === 'mcp__github__get_file_contents') return 'read'
  if (tool.name.startsWith('mcp__github__')) return 'repository'
  if (tool.name === 'mcp__playwright__browser_take_screenshot') return 'capture'
  if (tool.name.startsWith('mcp__playwright__browser_')) return 'browser'
  if (kind !== 'commands') return kind
  if (isRunningTool(tool) && tool.phase === 'preparing') return kind
  const command = tool.args.textPrefix('command', 512) ?? tool.args.textPrefix('cmd', 512) ?? ''
  const operation = commandSymbol(command.trimStart(), tool.args.textPrefix('description', 160) ?? '')
  if (operation) return operation
  const task = taskOf(tool, kind)
  if (task === 'read' || task === 'search' || task === 'structure' || task === 'test') return task
  if (task === 'analysis' || task === 'dependencies') return task
  return kind
}

function titleActivity(tool: ToolCallBlock): RunningProcessActivity | 'structure' {
  if (tool.name === 'glob') return 'structure'
  const kind = activity(tool.name)
  const task = taskOf(tool, kind)
  if (task === 'structure' || task === 'read' || task === 'search') return task
  return kind
}

function reasoningHeadingTitle(nodes: readonly ChatNode[]): string {
  for (let nodeIndex = nodes.length - 1; nodeIndex >= 0; nodeIndex--) {
    const node = nodes[nodeIndex]
    if (node?.kind !== 'assistant-step') continue
    for (let blockIndex = node.data.blocks.length - 1; blockIndex >= 0; blockIndex--) {
      const block = node.data.blocks[blockIndex]
      if (block?.kind !== 'reasoning') continue
      const lines = reasoningText(block.text).split(/\r?\n/)
      for (const line of lines) {
        const match = /^\s*\*\*([^*\n]{2,96})\*\*(?:\s|$)/.exec(line)
        if (match?.[1] === undefined) continue
        const title = normalizeSemanticTitle(match[1])
        if (title !== '') return title
      }
    }
  }
  return ''
}

function absorbedCommentaryTitle(nodes: readonly ChatNode[], groupParts?: readonly (string | undefined)[]): string {
  for (let nodeIndex = nodes.length - 1; nodeIndex >= 0; nodeIndex--) {
    if (groupParts?.[nodeIndex] === 'reasoning') continue
    const node = nodes[nodeIndex]
    if (node?.kind !== 'assistant-step' || node.data.status !== 'settled') continue
    const raw = node.data.blocks
      .flatMap(block => block.kind === 'text' ? [block.text] : [])
      .join('\n')
      .trim()
    if (raw === '') continue
    const firstLine = raw.split(/\r?\n/)[0] ?? ''
    const stripped = firstLine
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
      .replace(/^#+\s+/, '')
      .replaceAll('**', '')
      .replaceAll('`', '')
      .trim()
    const clause = stripped.split(/[。！？!?\n]/u)[0] ?? stripped
    const title = normalizeSemanticTitle(clause)
    if (title !== '') return title
  }
  return ''
}

/**
 * Rank categories by distinct call count, breaking ties by first appearance.
 * A group whose members are all Context reports one `context` category counting those members; Context beside other members adds no count.
 * @param nodes - process members, including recursive tools.
 * @param groupParts - optional per-member groupPart markers matching `nodes`.
 * @param tools - reusable tool fields for the same ordered tool roots and member kinds.
 * @returns all ranked categories and the latest running tool category and bounded task detail.
 */
export function processActivity(
  nodes: readonly ChatNode[],
  groupParts?: readonly (string | undefined)[],
  tools = processTools(nodes),
): ProcessActivitySummary {
  const { summary, fallbackActivity } = tools
  const semanticTitle = summary.semanticTitle || reasoningHeadingTitle(nodes) || absorbedCommentaryTitle(nodes, groupParts)
  return {
    ...summary,
    runningDetail: summary.running === undefined ? liveReasoningDetail(nodes) : summary.runningDetail,
    ...semanticTitle ? { semanticTitle } : {},
    ...semanticTitle && fallbackActivity ? { titleActivity: fallbackActivity } : {},
  }
}

/** Prefer recorded file identities. During generation read only complete patch headers, never the edited text as a path. */
function mutationPaths(tool: ToolCallBlock): string[] {
  const meta = isRunningTool(tool) ? undefined : tool.meta
  if (meta && typeof meta === 'object') {
    if ('path' in meta && typeof meta.path === 'string' && meta.path) return [meta.path]
    if ('diffs' in meta && Array.isArray(meta.diffs)) {
      const paths = meta.diffs.flatMap((diff: unknown) => {
        if (!diff || typeof diff !== 'object' || !('path' in diff)) return []
        return typeof diff.path === 'string' && diff.path ? [diff.path] : []
      })
      if (paths.length) return paths
    }
  }
  const { args } = tool
  if (tool.name !== 'apply_patch') {
    const key = args.has('file_path') ? 'file_path' : 'path'
    const path = args.complete(key) && args.text(key)
    return path ? [path] : []
  }
  const patch = args.complete('input') ? args.text('input') : args.textPrefix('input', 4096)
  if (!patch) return []
  const paths: string[] = []
  for (const match of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): ([^\r\n]+)\r?\n/gmu)) {
    const path = match[1]?.trim()
    if (path) paths.push(path)
  }
  return paths
}

/**
 * Collect tool-only fields separately so streaming assistant text can reuse settled results.
 * @param nodes - group members in display order.
 * @returns the stable summary and the activity to pair with a title when one is available.
 */
export function processTools(nodes: readonly ChatNode[]): {
  summary: ProcessActivitySummary
  fallbackActivity: RunningProcessActivity | 'structure' | undefined
} {
  const counts = new Map<ProcessActivity, number>()
  const seen = new Set<string>()
  const integrations = new Set<string>()
  const edited = new Set<string>()
  let currentEdit: ToolCallBlock | undefined
  const images: Extract<MessageImageSource, { attachment: object }>[] = []
  let running: RunningProcessActivity | undefined
  let runningSymbol: ProcessSymbol | undefined
  let runningDetail = ''
  let runningTime = -Infinity
  let preparing: boolean | undefined
  let todoTitle = ''
  let toolTitle = ''
  let describedTool: ToolCallBlock | undefined
  let latestWork: ToolCallBlock | undefined
  let consecutiveErrors = 0
  let repeatedError = false
  let lastSettledError = false
  const visit = (tool: ToolCallBlock): void => {
    if (seen.has(tool.callId)) return
    seen.add(tool.callId)
    const runningTool = isRunningTool(tool)
    const call = runningTool ? tool : tool.call
    if (call !== null) {
      if (call.name === 'todo_write') {
        const milestone = todoMilestoneTitle(tool.args)
        if (milestone !== '') todoTitle = milestone
      } else {
        const semantic = toolSemanticTitle(call.name, tool.args)
        if (semantic !== '') {
          toolTitle = semantic
          describedTool = tool
        }
      }
      const server = /^mcp__(.+?)__/.exec(call.name)?.[1]
      if (server) {
        const id = server.toLowerCase()
        integrations.add(id === 'github' ? 'GitHub' : id === 'playwright' ? 'Playwright' : server)
      }
      if (call.name === 'read_image' && !runningTool && !tool.isError) {
        for (const part of tool.content) {
          if (part.type === 'image') images.push({ attachment: part.attachment })
        }
      }
      const kind = activity(call.name)
      const mutation = kind === 'edit' || kind === 'write'
      if (mutation && !runningTool && !tool.isError) {
        for (const path of mutationPaths(tool)) edited.add(path)
      }
      if (kind !== 'plan') latestWork = tool
      if (runningTool && tool.time >= runningTime) {
        currentEdit = mutation ? tool : undefined
        running = kind
        runningSymbol = processSymbol(tool)
        preparing = tool.phase === 'preparing'
        runningDetail = liveToolDetail(tool.name, tool.args)
        runningTime = tool.time
      }
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
    for (const child of tool.subCalls) visit(child)
  }
  for (const node of nodes) {
    if (node.kind !== 'tool-call') continue
    const root = node.data.root
    visit(root)
    if (!isRunningTool(root)) {
      if (hasFailedToolResult(root)) {
        consecutiveErrors++
        if (consecutiveErrors >= 2) repeatedError = true
        lastSettledError = true
      } else {
        consecutiveErrors = 0
        lastSettledError = false
      }
    }
  }
  const hasToolError = lastSettledError || repeatedError
  if (nodes.length > 0 && nodes.every(node => node.kind === 'context')) counts.set('context', nodes.length)
  const semanticTitle = todoTitle || toolTitle
  const settledSymbol = latestWork && !isRunningTool(latestWork) ? processSymbol(latestWork) : undefined
  const interrupted = latestWork && !isRunningTool(latestWork) && latestWork.error?.code === 'interrupted'
  const titleTool = todoTitle ? latestWork : describedTool ?? latestWork
  const editPaths = currentEdit ? [...new Set(mutationPaths(currentEdit))] : [...edited]
  const summary: ProcessActivitySummary = {
    ...processRecap(nodes, activity, edited.size),
    ...editPaths.length ? { editPaths } : {},
    counts: [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
    running,
    runningDetail,
    ...runningSymbol && runningSymbol !== running ? { runningSymbol } : {},
    ...latestWork && settledSymbol && settledSymbol !== activity(latestWork.name) ? { settledSymbol } : {},
    ...integrations.size ? { integrations: [...integrations] } : {},
    ...images.length ? { images } : {},
    ...semanticTitle ? { semanticTitle } : {},
    ...interrupted && { interrupted: true },
    ...hasToolError && !interrupted ? { hasToolError: true } : {},
    ...preparing ? { preparing: true } : {},
  }
  return { summary, fallbackActivity: titleTool && titleActivity(titleTool) }
}
