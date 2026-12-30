/** Display evidence for a single run. Never infer a passing test from a job launch. */
import { parseShellExitStatus } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { isSettledTool, type ChatNode } from '../contract/chat-nodes.ts'
import type { ProcessActivitySummary, RunningProcessActivity } from '../contract/process-groups.ts'
import type { ToolCallBlock } from '../contract/snapshot.ts'

type Recap = Pick<ProcessActivitySummary, 'outcome' | 'amount'>
type Task = RunningProcessActivity | 'test' | 'dependencies' | 'structure' | 'analysis' | 'jobs'

/** Direct Node test runner invocation, excluding unrelated options like --test-reporter. */
export const nodeTestCommand = /^node(?:\.exe)?\s+--test(?:\s|$)/iu

function passedTests(command: string, output: string): boolean {
  if (nodeTestCommand.test(command)) {
    return /^(?:ℹ|#) pass [1-9]\d*\r?\n(?:ℹ|#) fail 0\r?\n(?:ℹ|#) cancelled 0\s*$/mu.test(output)
      && !/^(?:ℹ|#) (?:fail|cancelled) [1-9]/mu.test(output)
  }
  return !/\b[1-9]\d* (?:failed|errors?)\b/i.test(output)
    && /\b(?:[1-9]\d* (?:passed|passing)|all tests passed|tests? passed: [1-9]\d*)\b/i.test(output)
}

/**
 * Classify tool calls for the process recap, distinguishing jobs from shell commands.
 * @param tool - call whose arguments identify the operation.
 * @param kind - activity reported by the tool name.
 * @returns the operation for the group heading and completed recap.
 */
export function taskOf(tool: ToolCallBlock, kind: RunningProcessActivity): Task {
  if (kind !== 'commands') return kind
  if (tool.name === 'job_output' || tool.name === 'job_kill') return 'jobs'
  const command = tool.args.textPrefix('command', 512)?.trim() ?? ''
  if (nodeTestCommand.test(command)) return 'test'
  const description = tool.args.textPrefix('description', 160)?.trim() ?? ''
  if (/^(?:(?:npm|pnpm|yarn|bun|flutter|dart|cargo|go|dotnet)\s+(?:run\s+)?test|(?:pnpm exec |npx )?(?:vitest|jest|pytest)|python -m pytest)\b/i.test(command)) return 'test'
  if (/^(?:flutter analyze|dart analyze|eslint|tsc\b)/i.test(command)
    || /^(?:run |re-run |capture )?(?:flutter )?analyze\b|静态分析/i.test(description)) return 'analysis'
  if (/^(?:flutter pub get|npm (?:i|install)|pnpm install)\b/i.test(command)
    || /^(?:resolve .*dependencies|inspect package_config)|依赖解析/i.test(description)) return 'dependencies'
  if (/^(?:ls|tree|Get-ChildItem)\b/i.test(command) || /^(?:list |outline |count files)|项目结构/i.test(description)) return 'structure'
  if (/^(?:cat|Get-Content|head|tail)\b/i.test(command) || /^(?:read |读取|查看文件)/i.test(description)) return 'read'
  if (/^(?:rg|grep|Select-String)\b/i.test(command) || /^(?:scan for |搜索|检索)/i.test(description)) return 'search'
  return kind
}

/** Read terminal evidence only for a foreground shell command.
 * @param tool - projected tool call or result.
 * @returns the parsed shell status when a single text result is available.
 */
export function commandStatus(tool: ToolCallBlock): ReturnType<typeof parseShellExitStatus> | undefined {
  if (!isSettledTool(tool) || (tool.name !== 'bash' && tool.name !== 'pwsh')
    || tool.args.value('run_in_background') === true) return undefined
  const output = tool.content.length === 1 ? tool.content[0] : undefined
  return output?.type === 'text' ? parseShellExitStatus(output.text) : undefined
}

/** Derive group titles from completed tool results in event order.
 * @param nodes - ordered group members.
 * @param classify - tool category lookup.
 * @param fileCount - distinct paths from successful mutations in this group.
 * @returns optional title evidence.
 */
export function processRecap(nodes: readonly ChatNode[], classify: (name: string) => RunningProcessActivity, fileCount: number): Recap {
  const tasks = new Set<Task>()
  let changedAfterTest = false
  let count = 0
  let background = 0
  let searched = false
  let test: Recap['outcome']
  let uncertified = false
  const failedCommands = new Set<string>()
  for (const node of nodes) {
    if (node.kind !== 'tool-call') continue
    const tool = node.data.root
    if (!isSettledTool(tool) || !tool.call) continue
    const kind = classify(tool.name)
    const task = taskOf(tool, kind)
    tasks.add(task)
    const asyncCall = tool.args.value('run_in_background') === true
    const shell = tool.name === 'bash' || tool.name === 'pwsh'
    const result = commandStatus(tool)
    const error = tool.isError || (result !== undefined && result.exitCode !== 0)
    if (shell) {
      count++
      if (asyncCall && !tool.isError) background++
    }
    if (task === 'test' && !asyncCall && !tool.isError) {
      changedAfterTest = false
      const command = tool.args.text('command')?.trim() ?? ''
      if (error) {
        failedCommands.add(command)
      } else if (result?.exitCode === 0 && !/[;&|><\n]/.test(command) && passedTests(command, result.output)) {
        const retried = failedCommands.delete(command)
        test = retried || test === 'retried' ? 'retried' : 'passed'
      } else {
        uncertified = true
        test = 'tested'
      }
    }
    if (!error && (kind === 'write' || kind === 'edit')) {
      changedAfterTest = true
    }
    if (!error && /^mcp__.+__search_code$/.test(tool.name)) searched = true
  }
  if (failedCommands.size) return { outcome: 'failed' }
  if (test && !changedAfterTest) {
    const outcome = uncertified || background ? 'tested' : test === 'passed' && fileCount ? 'editedTested' : test
    return { outcome, amount: fileCount }
  }
  if (fileCount && [...tasks].every(task => task === 'write' || task === 'edit')) return { outcome: 'files', amount: fileCount }
  if (searched && tasks.size === 1) return { outcome: 'integrationSearch' }
  if (tasks.size === 1 && tasks.has('jobs')) return { outcome: 'jobs' }
  if (count && count === background && tasks.size === 1 && !tasks.has('jobs')) return { outcome: 'background' }
  if (count && ![...tasks].some(task => !['read', 'search', 'structure', 'analysis', 'dependencies', 'commands', 'jobs'].includes(task))) {
    if (tasks.has('dependencies')) return { outcome: 'dependencies' }
    if (tasks.has('structure') && tasks.has('read')) return { outcome: 'structure' }
    if (tasks.has('analysis')) return { outcome: 'analysis' }
    if (count > 1 && tasks.size === 1 && tasks.has('commands')) return { outcome: 'commands', amount: count }
  }
  return {}
}
