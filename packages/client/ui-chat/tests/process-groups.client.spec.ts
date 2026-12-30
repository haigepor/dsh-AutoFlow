import { describe, expect, it, vi } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { ConversationTimelineSnapshot, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { ChatConversationViewNode, ChatNode } from '../src/client/contract/chat-nodes.ts'
import { ChatSnapshotBuilder } from '../src/client/conversation-nodes/chat-snapshot-builder.ts'
import { ProcessState } from '../src/client/conversation-nodes/process-groups.ts'
import { processActivity, processTools } from '../src/client/conversation-nodes/process-activity.ts'
import { hasSemanticProcessTitle, processTitle, stageHeading } from '../src/client/chat/step-process.ts'
import { ConversationGroupStore } from '../../ui-conversation/src/client/conversation/group-store.ts'
import type { ProcessGroupData } from '../src/client/contract/process-groups.ts'

const turn: TurnLocation = {
  turn: 1, status: 'open', steps: [], end: undefined,
  start: { type: 'turn/start', seq: SessionSeq(1), time: 1, data: { turn: 1 } },
  data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
}
const timeline: ConversationTimelineSnapshot = { turnOrder: [1], turns: new Map([[1, turn]]) }
const secondTurn: TurnLocation = {
  ...turn, turn: 2,
  start: { type: 'turn/start', seq: SessionSeq(10), time: 10, data: { turn: 2 } },
}
const twoTurns: ConversationTimelineSnapshot = { turnOrder: [1, 2], turns: new Map([[1, turn], [2, secondTurn]]) }

function assistant(text: string, response = ''): ChatNode<'assistant-step'> {
  return {
    key: 'assistant', id: 'assistant', kind: 'assistant-step', target: 'chat', anchorSeq: 2,
    location: { kind: 'turn', turn }, visibility: 'visible',
    data: {
      status: 'running', turn: 1, step: 1, time: 2,
      blocks: [{ kind: 'reasoning', text }, ...response === '' ? [] : [{ kind: 'text' as const, text: response }]],
    },
  }
}

function tool(key: string, seq: number, name = 'bash', owner = turn): ChatNode<'tool-call'> {
  return {
    key, id: key, kind: 'tool-call', target: 'chat', anchorSeq: seq,
    location: { kind: 'turn', turn: owner }, visibility: 'visible',
    data: { root: { phase: 'start' as const, args: PartialArguments.fromText('{"command":"pwd"}'), callId: key, name, argsRaw: '{"command":"pwd"}', turn: owner.turn, step: 1, time: seq, subCalls: [] } },
  }
}

function separator(seq: number, inTurn: boolean): ChatNode<'user'> | ChatNode<'steering'> {
  const user: ChatNode<'user'> = {
    key: `user:${seq}`, id: `user:${seq}`, kind: 'user', target: 'chat', anchorSeq: seq,
    location: inTurn ? { kind: 'turn', turn } : { kind: 'session' }, visibility: 'visible',
    // Neither location is the Step 1 that opens an exchange.
    groupTree: 'input',
    data: { kind: 'user', seq, time: seq, content: [{ type: 'text', text: 'continue' }], source: null },
  }
  return inTurn ? { ...user, kind: 'steering', data: { ...user.data, kind: 'steering', messageId: 'steer' as MessageId } } : user
}

function harness(nodes: readonly ChatConversationViewNode[], currentTimeline = timeline) {
  const builder = new ChatSnapshotBuilder()
  const state = new ProcessState()
  const store = new ConversationGroupStore<ProcessGroupData>()
  const commit = () => {
    const input = builder.groupInput()
    state.accept(input)
    const update = state.output()
    if (update !== null) store.prepareAndInstall(update, input.readNode)
    builder.publish()
    store.publish()
    return update
  }
  const snapshot = builder.replace({ nodes, timeline: currentTimeline })
  commit()
  return { builder, state, store, snapshot, commit }
}

function result(key: string, command: string, text: string, background = false): ChatNode<'tool-call'> {
  const argsRaw = JSON.stringify({ command, run_in_background: background })
  return { ...tool(key, 1), data: { root: {
    kind: 'tool-result', callId: key, name: 'bash', call: { name: 'bash', argsRaw },
    args: PartialArguments.fromText(argsRaw), seq: 2, time: 3, callTime: 2, isError: false,
    subCalls: [], content: [{ type: 'text', text }],
  } } }
}

function webCall(seq: number, name: string, values: Record<string, unknown> = {}, text = ''): ChatNode<'tool-call'> {
  const node = result(String(seq), '', text)
  const argsRaw = JSON.stringify(values)
  const root = { ...node.data.root, name, call: { name, argsRaw }, args: PartialArguments.fromText(argsRaw) }
  return { ...node, anchorSeq: seq, data: { root } }
}

describe('Definition-owned Chat process groups', () => {
  it('keeps a single plan row while search subjects change and checks survive repeated snapshots', () => {
    const message = separator(1, true)
    const open = (seq: number, name: string) => webCall(seq, 'browser_open', {
      url: 'https://example.org/search.html?q=' + encodeURIComponent(name),
    })
    const h = harness([
      { ...message, data: { ...message.data, content: [{ type: 'text', text: '核对 json.loads 和 csv.reader。' }] } },
      webCall(2, 'todo_write', { todos: [{ content: '核对数据交换接口', status: 'in_progress' }] }),
      open(3, 'json.loads'), webCall(4, 'browser_snapshot'),
    ])
    const t = ((key: string) => key) as Parameters<typeof processTitle>[1]
    const summary = () => {
      const groups = h.store.entries.filter(entry => entry.kind === 'group')
      expect(groups).toHaveLength(1)
      return { ...h.store.groupSource(groups[0]!.key).getSnapshot()!.data.summary, titleLanguage: 'zh' as const }
    }
    const append = (...upserts: ChatNode[]): void => {
      h.builder.apply({ upserts, timeline })
      h.commit()
    }
    expect(stageHeading(summary(), t, false)).toBe('搜索 json.loads')
    append(webCall(5, 'browser_click', {}, 'Clicked @e9.\nURL: https://example.org/search.html?q=json.loads\nTitle: Search'))
    expect(stageHeading(summary(), t, false)).toBe('搜索 json.loads')
    append(webCall(6, 'browser_snapshot', {}, 'URL: https://example.org/json.html#json.loads\nTitle: JSON'), webCall(7, 'browser_scroll'))
    expect(stageHeading(summary(), t, false)).toBe('核对 json.loads')
    append(open(8, 'csv.reader'), webCall(9, 'browser_snapshot'))
    expect(stageHeading(summary(), t, false)).toBe('搜索 csv.reader')
    append(webCall(10, 'browser_click', {}, 'Clicked @e8.\nURL: https://example.org/csv.html\nTitle: CSV'), webCall(11, 'browser_screenshot'))
    expect(stageHeading(summary(), t, false)).toBe('核对 csv.reader')
    expect(processTitle(summary(), t)).toBe('核对数据交换接口')
    append(open(12, 'private name'))
    expect(stageHeading(summary(), t, false)).toBe('核对数据交换接口')
  })

  it('recovers a named landing target after steering without using page prose', () => {
    const url = 'URL: https://example.org/library/zoneinfo.html#zoneinfo.ZoneInfo\nTitle: Time zones'
    const click = webCall(1, 'browser_click', {}, 'Clicked @e9 (arbitrary label).\n' + url)
    const userText = '核对 zoneinfo.ZoneInfo'
    const results = webCall(1, 'browser_snapshot', {}, 'URL: https://example.org/search?q=zoneinfo.ZoneInfo\nTitle: Search')
    expect(processTools([results], userText).summary.webFocus).toMatchObject({ subject: 'zoneinfo.ZoneInfo', action: 'search' })
    expect(processTools([webCall(0, 'browser_fill'), results], userText).summary.webFocus).toBeUndefined()
    expect(processTools([click], userText).summary.webFocus).toMatchObject({ subject: 'zoneinfo.ZoneInfo', action: 'check' })
    expect(processTools([click], 'something else').summary.webFocus).toBeUndefined()
    const page = webCall(2, 'browser_snapshot', {}, 'URL: https://example.org/\nTitle: Index\n' + url)
    expect(processTools([page], userText).summary.webFocus).toBeUndefined()
  })

  it('recovers a catalog search after a scroll and confirms a numeric permalink without quoting page text', () => {
    const message = separator(1, true)
    const results = webCall(4, 'browser_snapshot', {}, 'URL: https://example.org/search/?query=Jane%20Eyre\nTitle: Books')
    const open = (title: string) => webCall(5, 'browser_open', { url: 'https://example.org/1260' },
      'Opened built-in Sidebar Browser:\nURL: https://example.org/1260\nTitle: ' + title)
    const rows = [webCall(3, 'browser_scroll'), results]
    const userText = '核对 Jane Eyre 的作者'
    expect(processTools(rows, userText).summary.webFocus).toMatchObject({ action: 'search', subject: 'Jane Eyre' })
    expect(processTools([...rows, open('Unrelated\nJane Eyre')], userText).summary.webFocus).toBeUndefined()
    const h = harness([
      { ...message, data: { ...message.data, content: [{ type: 'text', text: userText }] } },
      note(1, 1000, 'browser_scroll', '点击后仍停在检索页；我会调整页面位置，再点同一匹配结果。'),
      ...rows, open('Jane Eyre: An Autobiography by Charlotte Brontë'), webCall(6, 'browser_snapshot'),
    ])
    const groups = h.store.entries.flatMap(entry => entry.kind === 'group'
      ? [h.store.groupSource(entry.key).getSnapshot()!.data.summary] : [])
    const t = ((key: string) => key) as Parameters<typeof processTitle>[1]
    expect(processTitle({ ...groups.at(-1)!, titleLanguage: 'zh' }, t)).toBe('核对 Jane Eyre')
  })

  it('deduplicates retries, changes the focus on a new query and never names private navigation', () => {
    const t = ((key: string) => key) as Parameters<typeof processTitle>[1]
    const search = webCall(1, 'web_search', { queries: ['site:example.org "线性代数"'] })
    const fetch = webCall(2, 'web_fetch', { url: 'https://example.org/library' })
    const retry = webCall(3, 'web_search', { queries: ['线性代数'] })
    const next = webCall(4, 'web_search', { queries: ['概率论'] })
    const summary = { ...processActivity([search, fetch, retry, next]), titleLanguage: 'zh' as const }
    expect(stageHeading(summary, t, false)).toBe('搜索 概率论')
    expect(processTitle(summary, t)).toBe('检索 线性代数 等 2 项')
    expect(processActivity([search, fetch]).webFocus?.action).toBe('check')
    for (const other of [
      webCall(3, 'browser_fill', { value: 'private field' }),
      webCall(3, 'browser_open', { url: 'https://example.org/account?q=private' }),
      webCall(3, 'browser_open', { url: 'https://example.org/search?q=private' }),
      webCall(3, 'web_search', { queries: ['password hunter2'] }),
      webCall(3, 'web_search', { queries: ['https://example.org/private'] }),
      webCall(3, 'edit'),
    ]) expect(processTools([search, fetch, other]).summary.webFocus).toBeUndefined()
  })

  it('identifies edit and write targets and waits for a whole streaming patch header', () => {
    for (const name of ['edit', 'write']) {
      const node = tool(name, 1, name)
      const args = PartialArguments.fromText('{"file_path":"src/main.ts"}')
      expect(processActivity([{ ...node, data: { root: { ...node.data.root, args } } }]).editPaths).toEqual(['src/main.ts'])
    }
    const patch = tool('patch', 2, 'apply_patch')
    const args = new PartialArguments()
    args.append('{"input":"*** Begin Patch\\n*** Update File: src/还在')
    const target = { ...patch, data: { root: { ...patch.data.root, args } } }
    expect(processActivity([target]).editPaths).toBeUndefined()
    args.append('编辑.ts\\n@@\\n+body')
    expect(processActivity([target]).editPaths).toEqual(['src/还在编辑.ts'])
  })

  it('lists distinct applied paths, not unapplied patch targets or diff contents', () => {
    const node = result('patch', '', '')
    const root = node.data.root
    if (!('kind' in root)) throw new Error('expected a result')
    const argsRaw = JSON.stringify({ input: '*** Begin Patch\n*** Add File: skipped.ts\n+body\n*** End Patch' })
    const meta = { diffs: [{ path: 'src/a.ts' }, { path: 'src/a.ts' }, { path: 'test/a.ts' }] }
    const applied = { ...root, name: 'apply_patch', call: { name: 'apply_patch', argsRaw }, args: PartialArguments.fromText(argsRaw), meta }
    expect(processActivity([{ ...node, data: { root: applied } }])).toMatchObject({
      editPaths: ['src/a.ts', 'test/a.ts'], outcome: 'files', amount: 2,
    })
  })

  it('reports only verified foreground test outcomes and matches retries by command', () => {
    const failure = result('1', 'pnpm test', '1 passed\n[exit code: 1]')
    const pass = result('2', 'pnpm test', '2 passed')
    expect(processActivity([failure]).outcome).toBe('failed')
    expect(processActivity([pass]).outcome).toBe('passed')
    expect(processActivity([failure, assistant('Retry with the corrected fixture.'), pass])).toMatchObject({
      outcome: 'retried',
    })
    expect(processActivity([failure, result('3', 'npm test', '2 passed')]).outcome).toBe('failed')
    expect(processActivity([result('4', 'pnpm test', '2 passed', true)]).outcome).toBe('background')
    expect(processActivity([result('5', 'pytest', '0 passed')]).outcome).toBe('tested')
    expect(processActivity([result('6', 'pytest', '2 passed, 1 failed')]).outcome).toBe('tested')
  })

  it('requires passing foreground Node results with no failures or cancellations', () => {
    const command = 'node --test --test-isolation=none checkout.test.mjs'
    const passed = 'ℹ tests 9\nℹ suites 0\nℹ pass 9\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0'
    expect(processActivity([result('a', command, passed)])).toMatchObject({ outcome: 'passed', settledSymbol: 'test' })
    expect(processActivity([result('b', command, passed.replaceAll('ℹ', '#'))]).outcome).toBe('passed')
    for (const text of ['ℹ pass 9', passed.replace('pass 9', 'pass 0'), passed.replace('cancelled 0', 'cancelled 1'), passed.replace('fail 0', 'fail 1')]) {
      expect(processActivity([result('c', command, text)]).outcome).toBe('tested')
    }
    expect(processActivity([result('d', command, 'failure\n[exit code: 1]')]).outcome).toBe('failed')
    expect(processActivity([result('e', command, passed, true)]).outcome).toBe('background')
  })

  it('recognizes project exploration across reasoning rows', () => {
    const summary = processActivity([result('1', 'ls', ''), assistant('Continuing.'), result('2', 'cat README.md', '')])
    expect(summary.outcome).toBe('structure')
    expect(processActivity([result('1', 'pwd', ''), result('2', 'date', '')])).toMatchObject({ outcome: 'commands', amount: 2 })
  })

  it.each([
    ['. ./env.ps1; & $dart analyze; & $flutter test --no-pub', 'test'],
    ['. ./env.ps1; & $flutter run --profile', 'build'],
    ['git status --short', 'repository'],
    ['Get-Content build.log', 'read'],
    ['echo "sample; flutter test"', undefined],
    ['node -e "console.log(\'flutter build\')"', undefined],
    ['adb -s phone shell input tap 12 18; Start-Sleep 1; & $adb exec-out screencap -p', 'capture'],
    ['pnpm run build:artifacts', 'build'],
    ['cd app && git -C "work tree" diff --stat', 'diff'],
    ['echo "example && git diff"', undefined],
    ['git grep widget', 'search'],
    ['curl https://example.invalid/report', 'webFetch'],
    ['Invoke-WebRequest -Uri https://example.invalid -OutFile report.txt', 'download'],
    ['adb shell dumpsys gfxinfo app', 'performance'],
    ['pnpm run typecheck', 'analysis'],
    ['flutter pub get', 'dependencies'],
    ['./gradlew assembleDebug', 'build'],
  ])('identifies the operation without certifying a compound command: %s', (command, symbol) => {
    const summary = processActivity([result('a', command, '3 passed')])
    expect(summary.settledSymbol).toBe(symbol)
    expect(summary.outcome).not.toBe('passed')
  })

  it.each([
    ['wait_agent', 'poll'],
    ['list_agents', 'subagents'],
    ['send_message', 'subagents'],
    ['mcp__github__get_file_contents', 'read'],
    ['mcp__github__search_code', 'search'],
    ['mcp__github__list_commits', 'repository'],
  ])('refines the live icon without regrouping %s', (name, symbol) => {
    expect(processActivity([tool('a', 1, name)])).toMatchObject({ running: 'tools', runningSymbol: symbol })
  })

  it('distinguishes integrations, commands and returned images while grouping repeated calls', () => {
    const picture = tool('pic', 1, 'read_image')
    const attachment = {
      attachmentId: brandString<AttachmentId>('test-image'), mediaType: 'image/png' as const,
      bytes: 68, width: 1, height: 1,
    }
    const summary = processActivity([
      tool('a', 2, 'mcp__github__search_code'), tool('b', 3, 'mcp__github__get_file'),
      tool('c', 4, 'mcp__playwright__browser_click'), tool('d', 5, 'pwsh'), tool('e', 6, 'job_output'),
      { ...picture, data: { root: {
        kind: 'tool-result', callId: 'pic', name: 'read_image', call: { name: 'read_image', argsRaw: '{}' },
        args: PartialArguments.EMPTY, seq: 7, time: 7, callTime: 1, isError: false,
        subCalls: [], content: [{ type: 'image', attachment }],
      } } },
    ])
    expect(summary.integrations).toEqual(['GitHub', 'Playwright'])
    expect(summary.images).toEqual([{ attachment }])
    expect(summary.counts).toContainEqual({ kind: 'commands', count: 2 })
  })

  it.each([
    ['<sig', ''],
    ['<signature>metadata.payload</signature>\n\n', ''],
    ['<signature>metadata.payload</signature>\n\n**Visible thought**\nMore detail', 'Visible thought More detail'],
    ['Ordinary reasoning', 'Ordinary reasoning'],
    ['earlier\n\n' + '👩‍💻'.repeat(170) + '最新', '…' + '👩‍💻'.repeat(157) + '最新'],
  ])('uses display-ready reasoning for the running group detail in %j', (text, expected) => {
    expect(processActivity([assistant(text)]).runningDetail).toBe(expected)
  })

  it.each([
    ['whitespace', '  one\t\n two  ', 'one two'],
    ['empty text', ' \t\n ', 'bash'],
    ['exact limit', 'x'.repeat(160), 'x'.repeat(160)],
    ['overflow', 'x'.repeat(161), `${'x'.repeat(159)}…`],
    ['space at cutoff', `${'x'.repeat(158)} \n yz`, `${'x'.repeat(158)}…`],
    ['combining marks', 'e\u0301'.repeat(161), `${'e\u0301'.repeat(159)}…`],
    ['emoji at limit', '👩‍💻'.repeat(160), '👩‍💻'.repeat(160)],
    ['emoji overflow', '👩‍💻'.repeat(161), `${'👩‍💻'.repeat(159)}…`],
    ['sealed unpaired surrogate', 'x'.repeat(159) + '\ud83d', 'x'.repeat(159) + '\ud83d'],
  ])('preserves normalized live detail for %s', (_label, command, expected) => {
    const node = tool('call', 2)
    const argsRaw = JSON.stringify({ command })
    const root = { ...node.data.root, argsRaw, args: PartialArguments.fromText(argsRaw) }
    expect(processActivity([{ ...node, data: { root } }]).runningDetail).toBe(expected)
  })

  it('names a group by its Context only when no tool or Assistant evidence exists', () => {
    const context: ChatNode<'context'> = {
      key: 'context', id: 'context', kind: 'context', target: 'chat', anchorSeq: 1,
      location: { kind: 'turn', turn }, visibility: 'visible',
      data: {
        kind: 'context', seq: 1, time: 1, content: [{ type: 'text', text: 'context' }], source: null,
        producer: { role: 'inject', label: null }, form: null,
      },
    }
    expect(processActivity([context, { ...context, key: 'second' }]).counts).toEqual([{ kind: 'context', count: 2 }])
    expect(processActivity([context, tool('call', 2)]).counts).toEqual([{ kind: 'commands', count: 1 }])
    expect(processActivity([context, assistant('thinking')]).counts).toEqual([])
  })

  it('keeps 160 graphemes when the bounded prefix splits a surrogate pair', () => {
    const command = '👩‍💻'.repeat(87) + '☀️' + 'a'.repeat(71) + '👩‍💻'
    expect(command).toHaveLength(513)
    const argsRaw = JSON.stringify({ command })
    const args = PartialArguments.fromText(argsRaw)
    const node: ChatNode<'tool-call'> = {
      ...tool('call', 2),
      data: { root: { phase: 'start', argsRaw, args, callId: 'call', name: 'bash', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    const prefix = vi.spyOn(args, 'textPrefix')
    const text = vi.spyOn(args, 'text')
    try {
      expect(processActivity([node]).runningDetail).toBe(command)
      expect(text).not.toHaveBeenCalled()
      expect(prefix.mock.calls.every(([, limit]) => limit <= 513)).toBe(true)
    } finally {
      prefix.mockRestore()
      text.mockRestore()
    }
  })

  it.each([false, true])('waits for a low surrogate across deltas before truncating (escaped=%s)', (escaped) => {
    const command = '👩‍💻'.repeat(87) + '☀️' + 'a'.repeat(71) + '👩‍💻'
    const args = new PartialArguments()
    args.append(`{"command":"${command.slice(0, 511)}${escaped ? '\\ud83d' : command[511]}`)
    const node: ChatNode<'tool-call'> = {
      ...tool('call', 2),
      data: { root: { phase: 'preparing', args, callId: 'call', name: 'bash', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    expect(processActivity([node]).runningDetail).toBe(command.slice(0, 511))
    args.append(escaped ? '\\udcbb' : command[512]!)
    expect(args.refresh()).toBe(true)
    expect(processActivity([node]).runningDetail).toBe(command)
    args.append('x"}')
    expect(args.refresh()).toBe(true)
    expect(processActivity([node]).runningDetail).toBe(`${command.slice(0, -5)}…`)
  })

  it.each(['"}', 'x"}'])('counts an unpaired surrogate once its continuation is known (%s)', (ending) => {
    const command = '👩‍💻'.repeat(87) + '☀️' + 'a'.repeat(71) + '👩‍\ud83d'
    const args = new PartialArguments()
    args.append(`{"command":"${command}`)
    const node: ChatNode<'tool-call'> = {
      ...tool('call', 2),
      data: { root: { phase: 'preparing', args, callId: 'call', name: 'bash', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    expect(processActivity([node]).runningDetail).toBe(command.slice(0, -1))
    args.append(ending)
    expect(args.refresh()).toBe(true)
    expect(processActivity([node]).runningDetail).toBe(`${command.slice(0, -4)}…`)
  })

  it('waits for the end of a streamed description before using it as a goal', () => {
    const args = new PartialArguments()
    const node: ChatNode<'tool-call'> = {
      ...tool('cmd', 2),
      data: { root: { phase: 'preparing', args, callId: 'cmd', name: 'pwsh', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    args.append('{"command":"node --test","description":"复现')
    args.refresh()
    expect(processActivity([node]).semanticTitle).toBeUndefined()
    args.append('换乘边界失败"}')
    args.refresh()
    expect(processActivity([node]).semanticTitle).toBe('复现换乘边界失败')
  })

  it('bounds grapheme traversal while allowing a later description to replace a long command', () => {
    const args = new PartialArguments()
    args.append(`{"command":"${'x'.repeat(1024)}`)
    const node: ChatNode<'tool-call'> = {
      ...tool('call', 2),
      data: { root: { phase: 'preparing', args, callId: 'call', name: 'bash', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    const segment = segmenter.segment.bind(segmenter)
    let visited = 0
    const spy = vi.spyOn(Intl.Segmenter.prototype, 'segment').mockImplementation((input) => {
      const segments = segment(input)
      const iterator = segments[Symbol.iterator]()
      segments[Symbol.iterator] = function* () {
        for (const part of iterator) {
          visited++
          yield part
        }
        return undefined
      }
      return segments
    })
    try {
      expect(processActivity([node]).runningDetail).toBe(`${'x'.repeat(159)}…`)
      expect(visited).toBeLessThanOrEqual(161)
      args.append('y'.repeat(1024))
      expect(args.refresh()).toBe(false)
      args.append('","description":"Run focused tests"}')
      expect(args.refresh()).toBe(true)
      spy.mockClear()
      expect(processActivity([node]).runningDetail).toBe('Run focused tests')
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('clears preparation from a closed group while retaining its recorded activity', () => {
    const preparing: ChatNode<'tool-call'> = {
      ...tool('call', 2, 'write'),
      data: { root: { phase: 'preparing', args: PartialArguments.EMPTY, callId: 'call', name: 'write', turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    const h = harness([preparing])
    const group = h.store.entries[0]!
    if (group.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(group.key)
    expect(source.getSnapshot()?.data.summary.preparing).toBe(true)
    h.builder.apply({ upserts: [separator(3, true)], timeline })
    h.commit()
    expect(source.getSnapshot()?.data).toEqual({
      turn: 1, closed: true,
      lastTool: preparing.data.root,
      toolRows: [0], failedRows: [],
      summary: { counts: [{ kind: 'write', count: 1 }], running: undefined, runningDetail: '' },
    })
  })

  it.each([
    ['read', 'read'], ['read_image', 'readImage'], ['write', 'write'], ['edit', 'edit'], ['apply_patch', 'edit'],
    ['run_code', 'code'], ['cua_run_code', 'code'],
    ['todo_write', 'plan'], ['create_goal', 'plan'], ['update_goal', 'plan'], ['get_goal', 'plan'],
    ['list_mcp_resources', 'tools'], ['list_mcp_resource_templates', 'tools'], ['read_mcp_resource', 'tools'],
  ] as const)('%s keeps its activity category through preparation, dispatch, and result', (name, kind) => {
    const started = tool('call', 2, name)
    const args = new PartialArguments()
    const preparing: ChatNode<'tool-call'> = {
      ...started,
      data: { root: { phase: 'preparing', args, callId: 'call', name, turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    const h = harness([preparing])
    const group = h.store.entries[0]!
    if (group.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(group.key)
    expect(source.getSnapshot()?.data.summary).toEqual({
      counts: [{ kind, count: 1 }], running: kind, preparing: true, runningDetail: '',
    })
    args.append('{}')
    h.builder.apply({ upserts: [{ ...preparing, data: { root: { ...preparing.data.root } } }], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.summary.runningDetail).toBe(name)
    h.builder.apply({ upserts: [started], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.summary).toEqual({ counts: [{ kind, count: 1 }], running: kind, runningDetail: 'pwd' })
    const settled: ChatNode<'tool-call'> = {
      ...started,
      data: { root: {
        kind: 'tool-result', callId: 'call', seq: 3, time: 3, callTime: 2,
        name, args: PartialArguments.fromText('{"command":"pwd"}'),
        call: { name, argsRaw: '{"command":"pwd"}' }, content: [], isError: false, subCalls: [],
      } },
    }
    h.builder.apply({ upserts: [settled], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.summary).toEqual({ counts: [{ kind, count: 1 }], running: undefined, runningDetail: '' })
  })

  it.each(['process', 'turn', 'input'] as const)('ends the group at a Node declared at %s, whatever its kind', (position) => {
    const h = harness([tool('before', 4), { ...tool('standalone', 5), groupTree: position }, tool('after', 8)])
    expect(h.store.entries.map(entry => entry.kind === 'group' ? 'group' : entry.key)).toEqual(['group', 'standalone', 'group'])
  })

  it('keeps live tool and reasoning detail before a Turn-level output until the Turn ends', () => {
    const image = { ...tool('image-output', 4), groupTree: 'turn' as const }
    const h = harness([assistant('Preparing the image'), tool('generate', 3, 'codex_image_generate'), image])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected process before image output')
    const source = h.store.groupSource(first.key)
    expect(source.getSnapshot()?.data.closed).toBe(false)
    expect(source.getSnapshot()?.data.summary.running).toBe('tools')
    expect(source.getSnapshot()?.members.map(member => member.key)).toEqual(['assistant', 'generate'])
    h.builder.apply({ upserts: [{ ...image, anchorSeq: 6 }, tool('result', 5, 'codex_image_result')], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.closed).toBe(false)
    expect(source.getSnapshot()?.members.map(member => member.key)).toEqual(['assistant', 'generate', 'result'])
    const ended: TurnLocation = { ...turn, status: 'closed',
      end: { type: 'turn/end', seq: SessionSeq(7), time: 7, data: { turn: 1, reason: { kind: 'completed' } } } }
    h.builder.apply({ upserts: [], timeline: { turnOrder: [1], turns: new Map([[1, ended]]) }, changedTurns: [1] })
    h.commit()
    expect(source.getSnapshot()?.data.closed).toBe(true)
    expect(source.getSnapshot()?.data.summary.running).toBeUndefined()
  })

  it('retains the latest tool for a feature-owned process status while reasoning continues', () => {
    const image = tool('image', 3, 'codex_image_generate')
    const h = harness([assistant('prepare'), image])
    const entry = h.store.entries[0]!
    if (entry.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(entry.key)
    expect(source.getSnapshot()?.data.lastTool).toBe(image.data.root)
    h.builder.apply({ upserts: [{ ...assistant('waiting for image'), key: 'later', id: 'later', anchorSeq: 4 }], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.lastTool).toBe(image.data.root)
    const query = tool('query', 5, 'codex_image_result')
    h.builder.apply({ upserts: [query], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.lastTool).toBe(query.data.root)
  })

  it('regroups when a Node changes its position without changing its kind', () => {
    const middle = tool('middle', 5)
    const h = harness([tool('before', 4), middle, tool('after', 8)])
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group'])
    h.builder.apply({ upserts: [{ ...middle, groupTree: 'process' }], timeline })
    h.commit()
    expect(h.store.entries.map(entry => entry.kind === 'group' ? 'group' : entry.key)).toEqual(['group', 'middle', 'group'])
  })

  it('keeps the Turn control as an independent root before the process it folds', () => {
    const control: ChatNode<'turn-process'> = {
      key: 'control', id: '1', kind: 'turn-process', target: 'chat', anchorSeq: 0.9,
      location: { kind: 'turn', turn }, visibility: 'visible', groupTree: 'turn',
      data: {
        turn: 1, controlAnchorSeq: 1, processStartSeq: 1, answerAnchorSeq: null,
        answerStep: null, inlineReasoning: false, messageCount: 0, toolCallCount: 1, subagentCount: 0,
      },
    }
    const h = harness([control, tool('first', 6), tool('after', 8)])
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['node', 'group'])
    expect(h.store.entries[0]).toEqual({ kind: 'node', key: control.key })
  })

  it('sorts a later-anchored Turn control before the process of a Turn without opening input', () => {
    // A Turn opened by a reply that declares no position: the control's own anchor follows the reply.
    const control: ChatNode<'turn-process'> = {
      key: 'control', id: '1', kind: 'turn-process', target: 'chat', anchorSeq: 6.9,
      location: { kind: 'turn', turn }, visibility: 'visible', groupTree: 'turn',
      data: {
        turn: 1, controlAnchorSeq: 6, processStartSeq: 1, answerAnchorSeq: null,
        answerStep: null, inlineReasoning: false, messageCount: 0, toolCallCount: 1, subagentCount: 0,
      },
    }
    const h = harness([tool('reply', 6), control, tool('after', 8)])
    expect(h.snapshot.order).toEqual(['control', 'reply', 'after'])
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['node', 'group'])
    expect(h.store.entries[0]).toEqual({ kind: 'node', key: control.key })
    const group = h.store.entries[1]!
    if (group.kind !== 'group') throw new Error('expected group')
    expect(h.store.groupSource(group.key).getSnapshot()?.members.map(member => member.key)).toEqual(['reply', 'after'])
  })

  it('retains a group through repeated prepends and a later append', () => {
    const b = tool('b', 4)
    const c = tool('c', 6)
    const h = harness([b, c])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    const a = tool('a', 3, 'read')
    h.builder.apply({ upserts: [a], timeline })
    h.commit()
    expect(h.store.entries).toEqual([first])
    expect(source.getSnapshot()?.members.map(member => member.key)).toEqual(['a', 'b', 'c'])

    const earlier = tool('earlier', 2)
    h.builder.replace({ nodes: [earlier, a, b, c], timeline })
    h.commit()
    expect(h.store.entries).toEqual([first])
    h.builder.apply({ upserts: [tool('later', 7)], timeline })
    h.commit()
    expect(h.store.entries).toEqual([first])
    expect(h.store.groupSource(first.key)).toBe(source)
    expect(source.getSnapshot()?.members.map(member => member.key)).toEqual(['earlier', 'a', 'b', 'c', 'later'])
  })

  it.each(['reply', 'steering'] as const)('keeps a %s boundary between newly loaded work and an existing group', (boundary) => {
    const h = harness([tool('retained', 4)])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    const previous = source.getSnapshot()
    const upserts = boundary === 'reply' ? [assistant('older thought', 'older reply')]
      : [assistant('older thought'), separator(3, true)]
    h.builder.apply({ upserts, timeline })
    h.commit()
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group', 'node', 'group'])
    expect(h.store.entries[2]).toEqual(first)
    expect(source.getSnapshot()).toBe(previous)
  })

  it('splits an extended group without reusing one identity for two groups', () => {
    const h = harness([tool('b', 4), tool('c', 6)])
    h.builder.apply({ upserts: [tool('a', 2)], timeline })
    h.commit()
    h.builder.apply({ upserts: [separator(5, true)], timeline })
    h.commit()
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group', 'node', 'group'])
    const groups = h.store.entries.filter(entry => entry.kind === 'group')
    expect(new Set(groups.map(group => group.key)).size).toBe(2)
    expect(groups.map(group => h.store.groupSource(group.key).getSnapshot()?.members.map(member => member.key)))
      .toEqual([['a', 'b'], ['c']])
  })

  it('resegments only the changed Turn without notifying historical Node or Group sources', () => {
    const h = harness([tool('history', 2), tool('live', 12, 'read', secondTurn)], twoTurns)
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    const previous = source.getSnapshot()
    const groupChanged = vi.fn()
    const nodeChanged = vi.fn()
    const stopGroup = source.subscribe(groupChanged)
    const stopNode = h.snapshot.nodes.source('history').subscribe(nodeChanged)
    try {
      h.builder.apply({ upserts: [tool('new', 13, 'bash', secondTurn)], timeline: twoTurns })
      const input = h.builder.groupInput()
      const readNode = vi.fn(input.readNode)
      const readTurn = vi.fn(input.readTurn)
      h.state.accept({ ...input, readNode, readTurn })
      const update = h.state.output()
      if (update === null) throw new Error('expected new group member')
      h.store.prepareAndInstall(update, input.readNode)
      h.builder.publish()
      h.store.publish()
      expect(new Set(readTurn.mock.calls.map(([turn]) => turn))).toEqual(new Set([2]))
      expect(readNode.mock.calls.map(([key]) => key)).not.toContain('history')
      expect(source.getSnapshot()).toBe(previous)
      expect(groupChanged).not.toHaveBeenCalled()
      expect(nodeChanged).not.toHaveBeenCalled()
    } finally {
      stopGroup()
      stopNode()
    }
  })

  it('closes only the ended Turn without reading another Turn or rebuilding roots', () => {
    const h = harness([tool('history', 2), tool('live', 12, 'bash', secondTurn)], twoTurns)
    const roots = h.store.entries
    const ended: TurnLocation = {
      ...secondTurn, status: 'closed',
      end: { type: 'turn/end', seq: SessionSeq(14), time: 14, data: { turn: 2, reason: { kind: 'completed' } } },
    }
    h.builder.apply({
      upserts: [], timeline: { turnOrder: [1, 2], turns: new Map([[1, turn], [2, ended]]) }, changedTurns: [2],
    })
    const input = h.builder.groupInput()
    const readNode = vi.fn(input.readNode)
    const readTurn = vi.fn(input.readTurn)
    h.state.accept({ ...input, readNode, readTurn })
    const update = h.state.output()
    if (update === null) throw new Error('expected closed group')
    h.store.prepareAndInstall(update, input.readNode)
    h.store.publish()
    expect(readTurn).not.toHaveBeenCalled()
    expect(readNode.mock.calls.map(([key]) => key)).toEqual(['live'])
    expect(update.entries).toBeUndefined()
    expect(h.store.entries).toBe(roots)
  })

  it('splits and rejoins one Turn when an unscoped separator enters and leaves its order', () => {
    const h = harness([tool('a', 2), tool('b', 4)])
    const boundary = separator(3, false)
    h.builder.apply({ upserts: [boundary], timeline })
    const split = h.builder.groupInput()
    if (split.kind !== 'apply') throw new Error('expected apply')
    expect(split.changedTurnOrders).toEqual([1])
    h.commit()
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group', 'node', 'group'])
    h.builder.apply({ upserts: [{ ...boundary, visibility: 'hidden' }], timeline })
    h.commit()
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group'])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    expect(h.store.groupSource(first.key).getSnapshot()?.members.map(member => member.key)).toEqual(['a', 'b'])
  })

  it('moves a group head between Turns in one atomic group update', () => {
    const h = harness([tool('moving', 2), tool('second', 12, 'bash', secondTurn)], twoTurns)
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    h.builder.apply({ upserts: [tool('moving', 2, 'bash', secondTurn)], timeline: twoTurns })
    h.commit()
    expect(h.store.entries).toEqual([first])
    expect(h.store.groupSource(first.key).getSnapshot()?.data.turn).toBe(2)
    expect(h.store.groupSource(first.key).getSnapshot()?.members.map(member => member.key)).toEqual(['moving', 'second'])
  })

  it('rereads only the changed group on a content update', () => {
    const h = harness([tool('history', 2, 'read'), separator(3, true), tool('live', 4)])
    const history = h.store.entries[0]!
    if (history.kind !== 'group') throw new Error('expected group')
    const previous = h.store.groupSource(history.key).getSnapshot()
    const live = tool('live', 4)
    h.builder.apply({
      upserts: [{ ...live, data: { root: { ...live.data.root, argsRaw: '{"command":"ls"}', args: PartialArguments.fromText('{"command":"ls"}') } } }],
      timeline,
    })
    const input = h.builder.groupInput()
    const readNode = vi.fn(input.readNode)
    h.state.accept({ ...input, readNode })
    const update = h.state.output()
    if (update === null) throw new Error('expected updated detail')
    h.store.prepareAndInstall(update, input.readNode)
    h.store.publish()
    expect(readNode.mock.calls.map(([key]) => key)).toEqual(['live'])
    expect(update.entries).toBeUndefined()
    expect(h.store.groupSource(history.key).getSnapshot()).toBe(previous)
    expect(h.state.output()).toBe(update)
  })

  it('rebuilds ranges while retaining unchanged groups and recomputing category order', () => {
    const a = tool('a', 2, 'read')
    const b = tool('b', 3)
    const c = tool('c', 4)
    const h = harness([a, b, c, separator(5, true), tool('later', 6)])
    const first = h.store.entries[0]!
    const last = h.store.entries[2]!
    if (first.kind !== 'group' || last.kind !== 'group') throw new Error('expected groups')
    const lastSnapshot = h.store.groupSource(last.key).getSnapshot()
    expect(h.store.groupSource(first.key).getSnapshot()?.data.summary.counts).toEqual([
      { kind: 'commands', count: 2 }, { kind: 'read', count: 1 },
    ])
    h.builder.apply({ upserts: [{ ...c, visibility: 'hidden' }], timeline })
    h.commit()
    expect(h.store.groupSource(first.key).getSnapshot()?.data.summary.counts).toEqual([
      { kind: 'read', count: 1 }, { kind: 'commands', count: 1 },
    ])
    expect(h.store.groupSource(last.key).getSnapshot()).toBe(lastSnapshot)
  })

  it('restores live detail when replacement removes a closing separator', () => {
    const a = tool('a', 2)
    const h = harness([a, separator(3, false)])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    expect(source.getSnapshot()?.data.closed).toBe(true)
    expect(source.getSnapshot()?.data.summary.runningDetail).toBe('')
    h.builder.replace({ nodes: [a], timeline })
    h.commit()
    expect(source.getSnapshot()?.data.closed).toBe(false)
    expect(source.getSnapshot()?.data.summary.running).toBe('commands')
    expect(source.getSnapshot()?.data.summary.runningDetail).toBe('pwd')
  })

  function note(step: number, time = step * 1000, name = 'bash', text = `working ${String(step)}`): ChatNode<'assistant-step'> {
    const base = assistant('thinking', text)
    const key = `note-${String(step)}`
    return { ...base, key, id: key, anchorSeq: step * 2, data: {
      ...base.data, step, time, status: 'settled',
      blocks: [...base.data.blocks, { kind: 'tool-call', callId: key, name, argsRaw: '{}' }],
    } }
  }

  it.each([
    ['我先识别清单里的书目，再逐项搜索官方渠道和网盘资源站上的相关资源。', '逐项搜索官方渠道和网盘资源站上的相关资源'],
    ['我会先打开这个本地展览页，按西馆和“星”筛选三场，逐场核对后再把适合两人周六的最低价场次加入对比。', '按西馆和“星”筛选三场'],
    ['我会重新打开该页面，只用快照和元素引用选择东馆、填写“海洋”并筛选；随后逐个查看详情。', '选择东馆并筛选'],
    ['我按「2027版」重新搜索：先确认合集，再收藏分享。', '按「2027版」重新搜索'],
    ['已确认部分链接；目前还在补查其余书目。', '补查其余书目'],
    ['I will search the catalog, then save the links.', 'search the catalog'],
    ['我会打开网页 https://example.org/private', undefined],
    ['我会搜索页面并输入验证码', undefined],
    ['通过浏览器不要选择旧页面', undefined],
    ['我先整理表格。', undefined],
  ])('attributes only the stated browser goal to its own run: %s', (text, goal) => {
    const h = harness([note(1, 1_000, 'browser_open', text), tool('open', 3, 'browser_open')])
    const summaries = () => h.store.entries.flatMap(entry => entry.kind === 'group'
      ? [h.store.groupSource(entry.key).getSnapshot()!.data.summary] : []).filter(item => item.counts.length)
    expect(summaries().at(-1)?.semanticTitle).toBe(goal)
    h.builder.apply({ upserts: [tool('snapshot', 4, 'browser_snapshot'), tool('wait', 5, 'browser_wait')], timeline })
    h.commit()
    expect(summaries().at(-1)?.semanticTitle).toBe(goal)
    h.builder.apply({ upserts: [separator(6, true), tool('next', 7, 'browser_open'), tool('inspect', 8, 'browser_snapshot')], timeline })
    h.commit()
    expect(summaries().at(-1)?.semanticTitle).toBeUndefined()
    expect(summaries().at(-1)?.browserAction).toBe('inspect')
  })

  it('keeps rapid updates with the work and breaks for a long wait, steering or a final reply', () => {
    const finish = assistant('', 'done')
    const { store } = harness([
      note(1), tool('a', 3), note(2), tool('b', 5), tool('c', 6), tool('d', 7), tool('e', 8),
      note(5), tool('f', 11), note(6, 601_000), tool('g', 13), separator(14, true), note(8, 602_000),
      tool('h', 17), { ...finish, anchorSeq: 18, data: { ...finish.data, status: 'settled', step: 9, time: 603_000 } },
    ])
    expect(store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-6', 'note-8', 'assistant'])
    const members = store.entries.flatMap(e => e.kind === 'group' ? store.groupSource(e.key).getSnapshot()!.members : [])
    expect(members.map(member => member.key)).toEqual(['note-1', 'a', 'note-2', 'b', 'c', 'd', 'e', 'note-5', 'f', 'note-6', 'g', 'note-8', 'h'])
  })

  it('never paints a short tool update as a standalone response during streaming', () => {
    const next = note(2)
    const h = harness([note(1), tool('a', 3)])
    const responses = () => h.store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : [])
    const members = () => h.store.entries.flatMap(e => e.kind === 'group'
      ? h.store.groupSource(e.key).getSnapshot()!.members.filter(m => m.key === next.key) : [])
    for (const blocks of [next.data.blocks.slice(0, -1), next.data.blocks]) {
      h.builder.apply({ upserts: [{ ...next, data: { ...next.data, status: 'running', blocks } }], timeline })
      h.commit()
      expect(responses()).toEqual(['note-1'])
      expect(members()).toEqual([{ key: next.key, kind: 'node', groupPart: 'reasoning' }])
    }
    h.builder.apply({ upserts: [next], timeline })
    h.commit()
    expect(responses()).toEqual(['note-1'])
    expect(members()).toEqual([{ key: next.key, kind: 'node' }])
  })

  it.each(['settled', 'interrupted'] as const)('releases pending prose once on a %s answer without tools', (status) => {
    const next = note(2)
    const data = { ...next.data, blocks: next.data.blocks.slice(0, -1) }
    const h = harness([note(1), tool('a', 3), { ...next, data: { ...data, status: 'running' } }])
    const responses = () => h.store.entries.filter(e => e.kind === 'node' && e.key === next.key)
    expect(responses()).toHaveLength(0)
    h.builder.apply({ upserts: [{ ...next, data: { ...data, status } }], timeline })
    h.commit()
    expect(responses()).toEqual([{ kind: 'node', key: next.key, groupPart: 'response' }])
  })

  it('streams substantial unannotated text in the body, then groups settled routine tool commentary', () => {
    const next = note(2, 2_000, 'bash', 'x'.repeat(161))
    const short = note(2)
    const h = harness([note(1), tool('a', 3), { ...short, data: {
      ...short.data, status: 'running', blocks: short.data.blocks.slice(0, -1),
    } }])
    h.builder.apply({ upserts: [{ ...next, data: { ...next.data, status: 'running', blocks: next.data.blocks.slice(0, -1) } }], timeline })
    h.commit()
    expect(h.store.entries.at(-1)).toEqual({ kind: 'node', key: next.key, groupPart: 'response' })
    h.builder.apply({ upserts: [next], timeline })
    h.commit()
    expect(h.store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : [])).toEqual(['note-1'])
  })

  it('respects explicit commentary and final_answer text phases during streaming and settlement', () => {
    const commentary: ChatNode<'assistant-step'> = {
      ...note(2, 2_000, 'bash', 'x'.repeat(200)),
      data: {
        ...note(2, 2_000, 'bash', 'x'.repeat(200)).data,
        status: 'running',
        blocks: [{ kind: 'text', text: 'x'.repeat(200), phase: 'commentary' }],
      },
    }
    const finalAnswer: ChatNode<'assistant-step'> = {
      ...note(3, 3_000, 'bash', 'Short final.'),
      data: {
        ...note(3, 3_000, 'bash', 'Short final.').data,
        status: 'running',
        blocks: [{ kind: 'text', text: 'Short final.', phase: 'final_answer' }],
      },
    }
    const h = harness([note(1), tool('a', 3), commentary])
    expect(h.store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : [])).toEqual(['note-1'])
    h.builder.apply({ upserts: [{ ...commentary, data: { ...commentary.data, status: 'settled' } }, finalAnswer], timeline })
    h.commit()
    expect(h.store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-3'])
    h.builder.apply({ upserts: [{ ...finalAnswer, data: { ...finalAnswer.data, status: 'settled' } }], timeline })
    h.commit()
    expect(h.store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-3'])
  })

  it('keeps early results, blockers and changes of plan visible, without repeating them or previewing work', () => {
    const result = '全量 522 项测试已通过。现在启动 profile 构建。'
    const { store } = harness([
      note(1), tool('a', 3), note(2, 2_000, 'bash', '接下来我会确认测试是否通过。'),
      tool('b', 5), note(3, 3_000, 'bash', result), tool('c', 7), note(4, 4_000, 'bash', result),
      tool('d', 9), note(5, 5_000, 'bash', '真机连接中断，无法继续采集。'),
      tool('e', 11), note(6, 6_000, 'bash', 'Switched to a local build because the runner is offline.'),
    ])
    expect(store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-3', 'note-5', 'note-6'])
  })

  it('requires both time and work before promoting routine progress and keeps repeated text in the group', () => {
    const { store } = harness([
      note(1), tool('a', 3), note(2, 481_000),
      ...Array.from({ length: 13 }, (_, i) => tool(`b${String(i)}`, 5 + i)),
      note(13, 482_000, 'bash', 'working  1。'), tool('c', 27), note(14, 483_000),
      ...Array.from({ length: 14 }, (_, i) => tool(`d${String(i)}`, 29 + i)), note(25, 485_000),
    ])
    expect(store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-14'])
  })

  it('keeps original titles and localizes mismatches and verified outcomes in the recorded language', () => {
    const t = (key: string) => key
    const summary = { ...processActivity([tool('call', 2)]), semanticTitle: 'Check event logs' }
    expect(processTitle(summary, t)).toBe('Check event logs')
    expect(processTitle({ ...summary, titleLanguage: 'zh', semanticTitle: '核对 Flutter 编译日志' }, t)).toBe('核对 Flutter 编译日志')
    expect(processTitle({ ...summary, titleLanguage: 'zh', outcome: 'passed' }, t)).toBe('测试通过')
    const localize = (semanticTitle: string) => processTitle({ ...summary, titleLanguage: 'zh', semanticTitle }, t)
    expect(localize('Wait for VM Service URL')).toBe('VM Service · 等待服务就绪')
    expect(localize('Capture initial idle window')).toBe('采集运行数据')
    expect(localize('Compute frame statistics')).toBe('检查性能数据')
    expect(localize('Inspect process exit')).toBe('排查进程退出原因')
    expect(processTitle({ ...summary, titleLanguage: 'en', semanticTitle: '检查日志' }, t)).toBe('Inspect logs')
    const languages = ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const
    expect(languages.map(titleLanguage => processTitle({ ...summary, titleLanguage }, t))).toEqual([
      'Check event logs', '检查运行日志', 'ログを確認', 'Revisar registros', 'Examiner les journaux',
      'Protokolle prüfen', 'Проверить журналы', 'Verificar logs',
    ])
  })

  it('derives semantic sub-headings in priority order: todo_write > tool description > reasoning heading', () => {
    const todoArgs = JSON.stringify({
      todos: [
        { content: '解包 APK 样本', status: 'completed' },
        { content: '反编译原生库并还原签名链路。', status: 'in_progress' },
      ],
    })
    const todoCall: ChatNode<'tool-call'> = {
      ...tool('todo-1', 2, 'todo_write'),
      data: { root: { phase: 'start', args: PartialArguments.fromText(todoArgs), callId: 'todo-1', name: 'todo_write', argsRaw: todoArgs, turn: 1, step: 1, time: 2, subCalls: [] } },
    }
    const descArgs = JSON.stringify({ command: 'nm -D libshield.so', description: '提取导出符号并定位鉴权入口。' })
    const describedCall: ChatNode<'tool-call'> = {
      ...tool('cmd-1', 3, 'bash'),
      data: { root: { phase: 'start', args: PartialArguments.fromText(descArgs), callId: 'cmd-1', name: 'bash', argsRaw: descArgs, turn: 1, step: 1, time: 3, subCalls: [] } },
    }
    const headedReasoning = assistant('**定位播放页主线程热点**\n先检查 Observer 订阅范围')

    expect(processActivity([headedReasoning]).semanticTitle).toBe('定位播放页主线程热点')
    expect(processActivity([headedReasoning, describedCall]).semanticTitle).toBe('提取导出符号并定位鉴权入口')
    expect(processActivity([headedReasoning, describedCall, todoCall])).toMatchObject({
      semanticTitle: '反编译原生库并还原签名链路', titleActivity: 'commands',
    })
    expect(processActivity([todoCall, result('list', 'ls -la', '')]).titleActivity).toBe('structure')
    expect(processActivity([todoCall, result('view', 'Get-Content README.md', '')]).titleActivity).toBe('read')
    expect(processActivity([todoCall, result('find', 'rg TODO', '')]).titleActivity).toBe('search')
    expect(processActivity([todoCall, tool('files', 4, 'glob')]).titleActivity).toBe('structure')
    expect(processActivity([describedCall, result('other', 'cat README.md', '')]).titleActivity).toBe('commands')
    expect(processActivity([tool('plain', 4, 'bash')]).semanticTitle).toBeUndefined()

    const t = ((key: string) => key) as Parameters<typeof processTitle>[1]
    const semanticSummary = processActivity([describedCall])
    expect(hasSemanticProcessTitle(semanticSummary)).toBe(true)
    expect(processTitle(semanticSummary, t)).toBe('提取导出符号并定位鉴权入口')
    const passedSummary = { ...semanticSummary, outcome: 'passed' as const }
    expect(hasSemanticProcessTitle(passedSummary)).toBe(false)
    expect(processTitle(passedSummary, t)).toBe('message.recap.passed')
    expect(processTitle({ ...passedSummary, semanticTitle: '运行原测试命令验证修复', testHeading: true, outcome: 'editedTested' }, t))
      .toBe('message.recap.editedTested')
    expect(processTitle({ ...passedSummary, semanticTitle: '运行公交计费测试复现失败', testHeading: true, outcome: 'failed' }, t))
      .toBe('运行公交计费测试复现失败')
    expect(processTitle({ ...passedSummary, semanticTitle: '原样重跑测试并确认通过', testHeading: true }, t))
      .toBe('原样重跑测试message.turnProcess.separatormessage.recap.passed')

    const absorbed = note(2, 2_000, 'bash', '已完成样本解包与目录核对。接下来查看符号表')
    expect(processActivity([absorbed]).semanticTitle).toBe('已完成样本解包与目录核对')
    expect(processActivity([absorbed], ['reasoning']).semanticTitle).toBeUndefined()
  })

  it('keeps each distinct active plan item with its work and does not repeat the title on a refresh', () => {
    const makeTodo = (key: string, seq: number, active: string): ChatNode<'tool-call'> => {
      const argsRaw = JSON.stringify({ todos: [{ content: active, status: 'in_progress' }] })
      return {
        ...tool(key, seq, 'todo_write'),
        data: { root: { phase: 'start', args: PartialArguments.fromText(argsRaw), callId: key, name: 'todo_write', argsRaw, turn: 1, step: 1, time: seq, subCalls: [] } },
      }
    }
    const { store } = harness([
      makeTodo('t1', 2, '解包样本并确认目录'),
      tool('c1', 3, 'bash'),
      makeTodo('t2', 4, '反编译原生加密库'),
      makeTodo('t3', 4.5, '反编译原生加密库'),
      tool('c2', 5, 'bash'),
    ])
    const groups = store.entries.filter(entry => entry.kind === 'group')
    expect(groups).toHaveLength(2)
    const first = store.groupSource(groups[0]!.key).getSnapshot()!
    expect(first.members.map(member => member.key)).toEqual(['t1', 'c1'])
    expect(first.data.summary.semanticTitle).toBe('解包样本并确认目录')
    const group = store.groupSource(groups[1]!.key).getSnapshot()!
    expect(group.members.map(member => member.key)).toEqual(['t2', 't3', 'c2'])
    expect(group.data.summary.semanticTitle).toBe('反编译原生加密库')
    expect(group.data.latestStep?.semanticTitle).toBeUndefined()
    expect(group.data.latestStep?.running).toBe('commands')
  })

  it('absorbs a single failed command, shows a change of plan after consecutive failures, and never groups a question', () => {
    const failed1 = { ...result('failed-1', 'check', 'error\n[exit code: 1]'), anchorSeq: 3 }
    const failed2 = { ...result('failed-2', 'check', 'error\n[exit code: 1]'), anchorSeq: 6 }
    const { store } = harness([
      note(1), failed1, note(2), tool('ok', 5), failed2, { ...failed2, key: 'failed-3', id: 'failed-3', anchorSeq: 7 },
      note(4, 3_000), tool('a', 9), note(5, 4_000, 'request_user_input'),
    ])
    expect(store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-4', 'note-5'])
  })

  it('keeps spot checks between edits together and separates a fresh investigation from its edit', () => {
    const { store } = harness([
      ...Array.from({ length: 12 }, (_, i) => tool(String(i), i + 2, i % 2 ? 'read' : 'edit')),
      tool('a', 14, 'grep'), tool('b', 15, 'read'), tool('c', 16, 'read'), tool('patch', 17, 'apply_patch'),
    ])
    expect(store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()?.members.length] : [])).toEqual([15, 1])
  })

  it.each([
    ['按新规则重算：剔除暂停站，扣除待定量。', '按新规则重算'],
    ['分组改为按站号奇偶统计：暂停站计入 0 库存。', '按站号奇偶统计'],
    ['不再按奇偶统计，先查清异常。', undefined],
  ])('changes the inspection goal on steering and separates the following test and retry: %s', (correction, expected) => {
    const command = 'node --test stock.test.mjs'
    const { store } = harness([
      note(1, 1000, 'glob', '我会按编号每批最多 4 份逐份用 `read` 核对 36 份快照，最后再给修复建议。'),
      tool('paths', 3, 'glob'), ...Array.from({ length: 32 }, (_, index) => tool(String(index), index + 4, 'read')),
      separator(36, true), note(19, 30000, 'read', correction),
      ...Array.from({ length: 4 }, (_, index) => tool('after' + String(index), index + 39, 'read')),
      { ...result('fail', command, 'not ok\n[exit code: 1]'), anchorSeq: 43 },
      tool('patch', 44, 'edit'),
      { ...result('retry', command, '# pass 6\n# fail 0\n# cancelled 0'), anchorSeq: 45 },
    ])
    const groups = store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()!.data] : []).filter(data => data.summary.counts.length)
    expect(groups.map(data => data.summary.semanticTitle)).toEqual(['核对 36 份快照', expected, undefined])
    expect(groups[2]?.failedRows).toEqual(['fail'])
    expect(groups[2]?.summary).toMatchObject({ outcome: 'retried', failureCount: 1 })
    expect(groups[2]?.summary.hasToolError).toBeUndefined()
  })

  it('starts a new group for edits after a substantial investigation', () => {
    const { store } = harness([
      { ...result('device', 'adb devices', 'ok'), anchorSeq: 2 },
      tool('docs', 3, 'grep'),
      { ...result('screen', 'adb shell wm size', 'ok'), anchorSeq: 4 },
      tool('read', 5, 'read'), tool('edit', 6, 'edit'),
      tool('query', 7, 'web_search'), tool('page', 8, 'web_fetch'),
    ])
    expect(store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()?.members.map(member => member.key)] : []))
      .toEqual([['device', 'docs', 'screen', 'read'], ['edit', 'query', 'page']])
  })

  it('keeps edits and their tests together after investigation without swallowing the response', () => {
    const investigation = assistant('**分析页面重绘的来源**')
    const { store } = harness([
      investigation, tool('read', 3, 'read'), tool('search', 4, 'grep'),
      tool('edit', 5, 'edit'), tool('write', 6, 'write'),
      { ...result('test', 'flutter test', '3 passed'), anchorSeq: 7 },
      { ...assistant('', '完成。'), id: 'answer', key: 'answer', anchorSeq: 8 },
    ])
    expect(store.entries.map((entry) => {
      if (entry.kind === 'node') return entry.key
      return store.groupSource(entry.key).getSnapshot()?.members.map(member => member.key)
    })).toEqual([['assistant', 'read', 'search', 'edit', 'write', 'test'], 'answer'])
  })

  it('keeps retries and polling with their work before a further revision', () => {
    const command = (key: string, seq: number, text: string) => ({ ...result(key, text, 'ok'), anchorSeq: seq })
    const edit = result('failed', '', '')
    const root = edit.data.root
    if (!('kind' in root)) throw new Error('expected a settled edit')
    const { store } = harness([
      { ...edit, data: { root: { ...root, name: 'apply_patch', call: { name: 'apply_patch', argsRaw: '{}' }, isError: true } } },
      command('initial', 2, 'flutter test'), tool('source', 3, 'read'),
      tool('patch', 4, 'apply_patch'), command('verify', 5, 'flutter test'),
      command('exists', 6, 'Test-Path report'), command('probe', 7, 'flutter test probe'),
      command('wait', 8, 'Start-Sleep 2'), tool('log', 9, 'read'),
      tool('write', 10, 'write'), command('rerun', 11, 'flutter test'),
    ])
    expect(store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()?.members.map(member => member.key)] : []))
      .toEqual([['failed', 'initial', 'source', 'patch', 'verify', 'exists', 'probe', 'wait', 'log'], ['write', 'rerun']])
  })

  it('keeps long waits with the build, then restores the build title when the group closes', () => {
    const build = { ...result('build', 'flutter build apk', 'started'), anchorSeq: 2 }
    const waits = Array.from({ length: 12 }, (_, i) => ({ ...result(`poll${String(i)}`, 'Start-Sleep 3', 'ok'), anchorSeq: i + 3 }))
    const { store } = harness([build, ...waits, tool('edit', 16, 'edit')])
    const groups = store.entries.flatMap(e => e.kind === 'group' ? [store.groupSource(e.key).getSnapshot()!] : [])
    expect(groups.map(group => group.members.length)).toEqual([13, 1])
    expect(groups[0]!.data.latestStep?.settledSymbol).toBe('build')
  })

  it('keeps analysis with edits and each generated asset with its own polls', () => {
    const { store } = harness([
      assistant('**定位页面重绘原因**'), tool('edit', 3, 'edit'),
      tool('first', 4, 'codex_image_generate'), tool('poll', 5, 'codex_image_result'),
      tool('next', 6, 'codex_image_generate'),
    ])
    expect(store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()?.members.map(member => member.key)] : []))
      .toEqual([['assistant', 'edit'], ['first', 'poll'], ['next']])
  })

  it('groups only the adjacent screenshot and references with the generation and its polls', () => {
    const capture = result('screen', 'adb exec-out screencap -p', 'ok')
    const { store } = harness([
      tool('edit', 2, 'edit'), { ...capture, anchorSeq: 3 }, tool('reference', 4, 'read_image'),
      tool('first', 5, 'codex_image_generate'), tool('poll', 6, 'codex_image_result'),
      tool('second-reference', 7, 'read_image'), tool('next', 8, 'codex_image_generate'),
    ])
    expect(store.entries.flatMap(entry => entry.kind === 'group'
      ? [store.groupSource(entry.key).getSnapshot()?.members.map(member => member.key)] : []))
      .toEqual([['edit'], ['screen', 'reference', 'first', 'poll'], ['second-reference', 'next']])
  })

  it('keeps long runs together until work changes without resetting the progress clock', () => {
    const tools = Array.from({ length: 115 }, (_, i) => tool(`t${String(i)}`, i + 3 + (i >= 32 ? 2 : 0), i < 32 ? 'bash' : 'edit'))
    const { store } = harness([note(1), ...tools.slice(0, 32), note(18, 5_000, 'edit'), ...tools.slice(32), note(65, 485_000)])
    const groups = store.entries.flatMap(e => e.kind === 'group' ? [store.groupSource(e.key).getSnapshot()!.members] : [])
    const rows = groups.map(group => group.filter(m => String(m.key).startsWith('t')))
    expect(rows.map(group => group.length).filter(Boolean)).toEqual([32, 83])
    expect(rows.flat().map(m => m.key)).toEqual(tools.map(t => t.key))
    expect(store.entries.flatMap(e => e.kind === 'node' && e.groupPart === 'response' ? [e.key] : []))
      .toEqual(['note-1', 'note-65'])
  })

  it('clears the group error badge after a single recovered tool failure, but keeps it for trailing or consecutive failures', () => {
    const failed = (key: string, seq: number): ChatNode<'tool-call'> => ({
      ...result(key, 'check', 'error'),
      anchorSeq: seq,
      data: { root: { ...(result(key, 'check', 'error').data.root as Extract<ChatNode<'tool-call'>['data']['root'], { kind: 'tool-result' }>), isError: true } },
    })
    const ok = (key: string, seq: number): ChatNode<'tool-call'> => ({ ...result(key, 'check', 'ok'), anchorSeq: seq })
    expect(processActivity([failed('f1', 1), ok('ok1', 2)]).hasToolError).toBeUndefined()
    expect(processActivity([failed('f1', 1), ok('ok1', 2)]).failureCount).toBe(1)
    expect(processActivity([ok('ok1', 1), failed('f1', 2)]).hasToolError).toBe(true)
    expect(processActivity([failed('f1', 1), failed('f2', 2), ok('ok1', 3)]).hasToolError).toBe(true)
  })

  it('splits reasoning from replies and starts later groups after tools and steering in one Step', () => {
    const { store } = harness([separator(0, true), assistant('think', 'progress'), tool('a', 3), separator(4, true), tool('b', 5)])
    expect(store.entries.map(entry => entry.kind)).toEqual(['node', 'group', 'node', 'group', 'node', 'group'])
    const groups = store.entries.filter(entry => entry.kind === 'group')
    expect(groups).toHaveLength(3)
    expect(store.groupSource(groups[0]!.key).getSnapshot()?.members).toEqual([
      { kind: 'node', key: 'assistant', groupPart: 'reasoning' },
    ])
    expect(store.entries[2]).toEqual({ kind: 'node', key: 'assistant', groupPart: 'response' })
    expect(store.groupSource(groups[1]!.key).getSnapshot()?.members.map(member => member.key)).toEqual(['a'])
    expect(store.groupSource(groups[2]!.key).getSnapshot()?.members.map(member => member.key)).toEqual(['b'])
  })

  it('updates live detail without replacing roots or members and closes on the first reply', () => {
    const h = harness([assistant('first thought')])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    const entries = h.store.entries
    const members = source.getSnapshot()!.members
    h.builder.apply({ upserts: [assistant('second thought')], timeline })
    expect(h.commit()?.entries).toBeUndefined()
    expect(h.store.entries).toBe(entries)
    expect(source.getSnapshot()!.members).toBe(members)
    expect(source.getSnapshot()!.data.summary.runningDetail).toBe('second thought')
    h.builder.apply({ upserts: [assistant('second thought', 'reply')], timeline })
    h.commit()
    expect(h.store.entries[0]).toEqual(first)
    expect(source.getSnapshot()!.data.closed).toBe(true)
    expect(h.store.entries[1]).toMatchObject({ kind: 'node', groupPart: 'response' })
    const closed = source.getSnapshot()
    const completed = assistant('second thought', 'settled reply')
    h.builder.apply({ upserts: [{ ...completed, data: { ...completed.data, status: 'settled' } }], timeline })
    expect(h.commit()).toBeNull()
    expect(source.getSnapshot()).toBe(closed)
  })

  it('keeps a no-Turn row between groups and repairs membership on replacement', () => {
    const a = tool('a', 2)
    const b = tool('b', 4)
    const h = harness([a, separator(3, false), b])
    expect(h.store.entries.map(entry => entry.kind)).toEqual(['group', 'node', 'group'])
    const removed = h.store.entries[2]!
    if (removed.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(removed.key)
    const head = h.store.entries[0]!
    if (head.kind !== 'group') throw new Error('expected group')
    h.builder.apply({ upserts: [{ ...b, visibility: 'hidden' }], timeline })
    h.commit()
    expect(h.store.entries).toHaveLength(2)
    expect(h.store.groupSource(head.key).getSnapshot()?.data.closed).toBe(true)
    expect(source.getSnapshot()).toBeUndefined()
    h.builder.replace({ nodes: [a, b], timeline })
    h.commit()
    expect(h.store.entries).toHaveLength(1)
    expect(source.getSnapshot()).toBeUndefined()
    expect(h.builder.groupInput().order).toHaveLength(2)
  })

  it('closes an active group on a lifecycle-only update', () => {
    const h = harness([tool('a', 2)])
    const first = h.store.entries[0]!
    if (first.kind !== 'group') throw new Error('expected group')
    const source = h.store.groupSource(first.key)
    const ended: TurnLocation = {
      ...turn, status: 'closed',
      end: { type: 'turn/end', seq: SessionSeq(3), time: 3, data: { turn: 1, reason: { kind: 'completed' } } },
    }
    h.builder.apply({ upserts: [], timeline: { turnOrder: [1], turns: new Map([[1, ended]]) }, changedTurns: [1] })
    expect(h.commit()?.entries).toBeUndefined()
    expect(source.getSnapshot()?.data.closed).toBe(true)
  })
})
