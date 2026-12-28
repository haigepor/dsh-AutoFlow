/** Bounded input for one speculative or completed next-message request. */
import type { Message, ToolCallId, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'

/** Model-facing tool carrying one turn's guess at the user's next message. */
export const SUGGEST_TOOL_NAME = 'suggest_next_prompt'

/** @param message - derived message. @returns whether the user-role message is injected context. */
export function isSyntheticUserMessage(message: Message): boolean {
  if (message.role !== 'user') return false
  if (message.source && message.source.kind !== 'user') return true
  const raw = extractTextContent(message.content, { trim: true })
  return raw.startsWith('<system-reminder>') && raw.endsWith('</system-reminder>')
}

/** @param text - message. @param budget - character limit. @returns the opening and closing text. */
export function clipHeadTail(text: string, budget: number): string {
  if (text.length <= budget) return text
  if (budget <= 40) return text.slice(0, budget)
  const marker = '\n…\n'
  const usable = budget - marker.length
  const headLen = Math.floor(usable * 0.42)
  const tailLen = usable - headLen
  return `${text.slice(0, headLen).trimEnd()}${marker}${text.slice(text.length - tailLen).trimStart()}`
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch (error) {
    // Incomplete tool arguments provide no reliable path or command.
    return undefined
  }
}

// Bash and PowerShell return nonzero exits as text even when the tool itself succeeded.
// Only interpret their terminal markers; never copy stdout, job ids or stop reasons.
function commandStatus(message: ToolResultMessage): string {
  if (message.isError) return 'error'
  const block = message.content.at(-1)
  if (block?.type !== 'text') return 'returned'
  const text = block.text
  if (text.startsWith('started background job ')
    || /(?:^|\n)\[still running after \d+ms; moved to background job [^\n]+\]$/u.test(text)) return 'background'
  const exit = /\n\[exit code: (-?\d+|null)\]$/u.exec(text)
  const signal = /\n\[killed by signal: [^\n]+\]$/u.exec(text)
  const beforeExit = text.slice(0, exit?.index ?? signal?.index ?? text.length)
  if (/\n\[stopped: [^\n]+\]$/u.test(beforeExit)) return 'stopped'
  if (/\n\[timed out after \d+ms\]$/u.test(beforeExit)) return 'timed out'
  if (signal) return 'killed'
  return exit ? 'exit code: ' + exit[1] : 'returned'
}

/** Latest relevant tools only. Never retain raw tool results or the full patch. */
export class TurnActivity {
  private readonly files = new Set<string>()
  private readonly pendingEdits = new Map<ToolCallId, string[]>()
  private readonly commands = new Map<ToolCallId, string>()
  private readonly todos: string[] = []
  private count = 0
  private errors = 0

  private file(path: string): void {
    const name = clipHeadTail(path.trim(), 140)
    if (!name) return
    this.files.delete(name)
    this.files.add(name)
    if (this.files.size > 6) this.files.delete(this.files.values().next().value!)
  }

  /** @param id - tool call id. @param name - registered tool. @param raw - JSON arguments. */
  call(id: ToolCallId, name: string, raw: string): void {
    if (name === SUGGEST_TOOL_NAME) return
    this.count += 1
    if (!['edit', 'write', 'apply_patch', 'bash', 'pwsh', 'shell', 'todo_write'].includes(name)) return
    const args = parseJsonObject(raw)
    if (!args) return
    if (name === 'edit' || name === 'write' || name === 'apply_patch') {
      const path = args.path ?? args.file_path ?? args.Path
      const targets = typeof path === 'string' ? [path] : []
      if (name === 'apply_patch' && typeof args.input === 'string') {
        for (const match of args.input.matchAll(/^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/gm)) {
          targets.push(match[1]!)
        }
      }
      if (targets.length) this.pendingEdits.set(id, targets.slice(-6))
    } else if (name === 'todo_write' && Array.isArray(args.todos)) {
      this.todos.length = 0
      for (const item of args.todos) {
        if (item?.status !== 'completed' && typeof item?.content === 'string' && item.content.trim()) {
          this.todos.push(clipHeadTail(item.content.trim(), 120))
          if (this.todos.length === 3) break
        }
      }
    } else if (typeof args.command === 'string') {
      const command = args.command.replace(/\s+/g, ' ').trim()
      if (!command) return
      this.commands.set(id, clipHeadTail(command, 96))
      if (this.commands.size > 4) this.commands.delete(this.commands.keys().next().value!)
    }
  }

  /** @param message - tool outcome, including any terminal shell status. */
  result(message: ToolResultMessage): void {
    const targets = this.pendingEdits.get(message.toolCallId)
    if (targets) {
      this.pendingEdits.delete(message.toolCallId)
      if (!message.isError) for (const path of targets) this.file(path)
    }
    if (message.isError) this.errors += 1
    const command = this.commands.get(message.toolCallId)
    if (command) this.commands.set(message.toolCallId, command + ' [' + commandStatus(message) + ']')
  }

  /** @returns compact activity, with recent outcomes before file lists. */
  summary(): string {
    if (!this.count) return ''
    const lines = ['[Latest turn activity]']
    if (this.errors) lines.push('Tool errors: ' + this.errors)
    if (this.commands.size) lines.push('Commands run: ' + [...this.commands.values()].reverse().join(' | '))
    if (this.todos.length) lines.push('Unfinished todos: ' + this.todos.join('; '))
    if (this.files.size) lines.push('Modified files: ' + [...this.files].reverse().join(', '))
    if (lines.length === 1) lines.push('Tools executed: ' + this.count)
    return lines.join('\n')
  }
}

/** @param messages - derived messages. @returns activity since the most recent human request. */
export function summarizeLatestTurnActivity(messages: readonly Message[]): string {
  let start = messages.length
  while (start > 0) {
    const msg = messages[start - 1]!
    if (msg.role === 'user' && !isSyntheticUserMessage(msg)) break
    start--
  }
  const activity = new TurnActivity()
  for (let i = start; i < messages.length; i++) {
    const msg = messages[i]!
    if (msg.role === 'assistant') {
      for (const block of msg.content) {
        if (block.type === 'tool-call') activity.call(block.id, block.name, block.arguments)
      }
    } else if (msg.role === 'tool') activity.result(msg)
  }
  return activity.summary()
}

/** @param message - incoming message. @param limit - maximum excerpt length. @returns bounded human input, excluding injected context. */
export function requestText(message: Message, limit: number): string {
  if (message.role !== 'user' || isSyntheticUserMessage(message)) return ''
  return clipHeadTail(extractTextContent(message.content, { trim: true }), limit)
}

/** @param messages - derived history. @param maxChars - total input budget. @returns a bounded dialog and activity summary. */
export function tailOf(messages: readonly Message[], maxChars: number): string {
  return composeTail(messages, maxChars, summarizeLatestTurnActivity(messages))
}

/**
 * Reserve space for the task and latest correction before fitting the answer and older dialog.
 * @param messages - derived history, oldest first.
 * @param maxChars - total request budget.
 * @param activity - compact tool evidence.
 * @param requests - live turn's instructions in order, even after compaction.
 * @param reply - assistant text still being streamed, if any.
 * @returns the context to send, or empty when no dialog is available.
 */
export function composeTail(messages: readonly Message[], maxChars: number, activity: string, requests: readonly string[] = [], reply = ''): string {
  const users = [...requests]
  const earlier: string[] = []
  let sawUser = false
  let live = requests.length
  // Keep enough exchanges to resume a paused task without letting a long digression fill the input.
  for (let i = messages.length - 1; i >= 0 && earlier.length < 16; i--) {
    const msg = messages[i]!
    if (msg.role !== 'user' && msg.role !== 'assistant') continue
    // A steer can arrive after a provisional answer but before this turn ends.
    if (msg.role === 'assistant' && ((!sawUser && reply) || (sawUser && live > 0))) continue
    if (msg.role === 'user' && isSyntheticUserMessage(msg)) continue
    // Tool narration must not displace the user's goal or the answer it refers to.
    if (msg.role === 'assistant' && msg.content.some(block => block.type === 'tool-call')) continue
    const text = msg.role === 'assistant'
      ? extractTextContent(msg.content.filter(block => block.type === 'text' && block.phase !== 'commentary'), { trim: true })
      : extractTextContent(msg.content, { trim: true })
    if (!text) continue
    if (!sawUser && msg.role === 'assistant') {
      if (!reply) reply = text
      continue
    }
    if (msg.role === 'user') {
      sawUser = true
      const excerpt = clipHeadTail(text, maxChars)
      if (!users.length) {
        users.push(excerpt)
        continue
      }
      // Only the trailing live messages overlap. An earlier “continue” belongs to its own answer.
      if (live && requests[live - 1] === excerpt) {
        live--
        continue
      }
    }
    live = 0
    earlier.push(msg.role + ': ' + clipHeadTail(text, maxChars))
  }
  if (!reply && !users.length) return ''
  if (maxChars < 2 * 'assistant: '.length) {
    const newest = reply ? 'assistant: ' + reply : 'user: ' + users.at(-1)
    return newest.slice(0, maxChars)
  }
  const evidence = activity && maxChars > 400 ? activity.slice(0, Math.floor(maxChars / 4)) + '\n\n' : ''
  const budget = maxChars - evidence.length
  const requestSpace = reply ? Math.floor(budget * 0.4) : budget
  // Spend spare space from short instructions on longer ones, newest first.
  const lines: string[] = []
  let space = requestSpace
  for (let i = users.length - 1; i >= 0; i--) {
    const limit = Math.floor(space / (i + 1)) - 'user: \n'.length
    if (limit <= 0) break
    const line = 'user: ' + clipHeadTail(users[i]!, limit)
    lines.unshift(line)
    space -= line.length + 1
  }
  const separator = '[Current turn]'
  if (reply) {
    const previous = Math.min(Math.floor(budget / 3), earlier.join('\n').length + (earlier.length ? separator.length + 2 : 0))
    const limit = budget - previous - lines.join('\n').length - (lines.length ? 1 : 0)
    lines.push('assistant: ' + clipHeadTail(reply, limit - 'assistant: '.length))
  }
  let remaining = budget - lines.join('\n').length - separator.length - 1
  // Share the history allowance across messages rather than spending it on the latest reply.
  // Keep at least one short exchange together when the budget is tight.
  const slots = Math.min(earlier.length, Math.max(2, Math.floor(remaining / 100)))
  const history: string[] = []
  for (let i = 0; i < slots; i++) {
    const limit = Math.floor(remaining / (slots - i)) - 1
    if (limit < 40 && earlier[i]!.length > limit) break
    const part = clipHeadTail(earlier[i]!, limit)
    history.unshift(part)
    remaining -= part.length + 1
  }
  if (history.length) lines.unshift(...history, separator)
  return evidence + lines.join('\n')
}
