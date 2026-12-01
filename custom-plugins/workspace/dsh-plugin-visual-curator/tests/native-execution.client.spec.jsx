// @vitest-environment jsdom
import * as React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createNativeExecution } from '../src/client/native-execution.tsx'
import { en, zh } from '../src/client/workbench-locale.ts'

usePinnedBrowserLanguages('zh-CN')
let runtime
afterEach(async () => { await runtime?.dispose(); runtime = undefined })

async function mount(tasks, readOnly = false) {
  const r = await SlotTestRuntime.create()
  runtime = r
  const id = await r.sessions.add({ id: 'batch-root' })
  await r.sessions.setProjection(id, 'visualCuratorBatchAgent', tasks)
  const reference = r.sessions.retain(id)
  const locale = new LocaleRuntime(r.ctx)
  r.ctx.provide('locale', locale)
  r.slots.installLocale(locale)
  locale.register('visualCuratorEntry', { en, zh })
  r.slots.registerFactory({ name: 'conversation.embedded-session', scope: 'root', children: { 'conversation.embedded-session.body': { kind: 'single', scope: 'session' } }, inject: () => ({ retain: target => r.sessions.retain(target) }) },
    ({ targetSessionId, turn, interactive, expandProcess }) => <div data-testid="native-reader" data-session={targetSessionId} data-turn={turn} data-interactive={String(interactive)} data-expanded-process={String(expandProcess)} />)
  const Layer = createNativeExecution(React)
  await r.root.declare({ 'conversation.view.frame': { kind: 'hoc', scope: 'session' } }, ({ SessionProvider, renderSlot }) => <SessionProvider session={reference}>
    {renderSlot('conversation.view.frame', { view: 'chat', readOnly }, { children: <p>Original native main history</p> })}
  </SessionProvider>)
  r.slots.register({ name: 'conversation.view.frame', id: 'execution', locale: 'visualCuratorEntry' }, Layer)
  return r.renderRoot()
}

const tasks = [
  { taskId: 'planning', label: 'Image 1 planning', stage: 'planning', status: 'completed', imageVersionId: 'image-1', imageIndex: 1, childSessionId: 'worker-one', turn: 2 },
  { taskId: 'review', label: 'Image 1 review', stage: 'reviewing', status: 'completed', imageVersionId: 'cropped-image-1', imageIndex: 1, childSessionId: 'worker-two', turn: 4 },
  { taskId: 'other', label: 'Image 2 planning', stage: 'planning', status: 'completed', imageVersionId: 'image-2', imageIndex: 2, childSessionId: 'worker-one', turn: 6 },
]

describe('Host-dispatched native execution entry', () => {
  it('shows original native worker history without custom tabs, selectors or a source caption', async () => {
    const view = await mount(tasks)
    const reader = () => view.getByTestId('native-reader')
    expect(reader().getAttribute('data-session')).toBe('worker-one')
    expect(reader().getAttribute('data-turn')).toBe('6')
    expect(reader().getAttribute('data-interactive')).toBe('false')
    expect(reader().getAttribute('data-expanded-process')).toBe('true')
    expect(view.queryByText('Original native main history')).toBeNull()
    expect(view.queryByRole('navigation', { name: '批次记录' })).toBeNull()
    expect(view.queryByRole('button', { name: '执行记录' })).toBeNull()
    expect(view.queryByRole('button', { name: '主会话' })).toBeNull()
    expect(view.queryByRole('combobox')).toBeNull()
    expect(view.container.querySelector('.vc-native-execution-source')).toBeNull()
  })

  it('prefers the actual active worker to completed history without issuing a task', async () => {
    const view = await mount([{ ...tasks[0], status: 'claimed' }, ...tasks.slice(1)])
    expect(view.getByTestId('native-reader').getAttribute('data-session')).toBe('worker-one')
    expect(view.getByTestId('native-reader').getAttribute('data-turn')).toBe('2')
    expect(view.getByTestId('native-reader').getAttribute('data-interactive')).toBe('false')
  })

  it.each(['claimed', 'completed'])('never embeds a Host retrieval operation in its own parent (%s)', async status => {
    const host = { taskId: 'host-page', label: 'Source page', stage: 'retrieving', status, childSessionId: 'batch-root', turn: 0 }
    const view = await mount([host, ...tasks, { ...host, taskId: 'latest-host-page' }])
    expect(view.getByTestId('native-reader').getAttribute('data-session')).toBe('worker-one')
    expect(view.getByTestId('native-reader').getAttribute('data-turn')).toBe('6')
    expect(view.container.querySelector('[data-vc-native-worker="batch-root"]')).toBeNull()
  })

  it('waits for a real worker when the board contains only Host operations', async () => {
    const view = await mount([{ taskId: 'host-only', label: 'Source page', stage: 'retrieving', status: 'claimed', childSessionId: 'batch-root' }])
    expect(view.queryByTestId('native-reader')).toBeNull()
    expect(view.getByRole('status').textContent).toBe('尚无子代理执行记录。')
  })

  it.each([{ value: null }, { value: [] }])('keeps normal main history or shows pending worker history without synthesizing replies (%j)', async ({ value }) => {
    const view = await mount(value)
    expect(view.queryByTestId('native-reader')).toBeNull()
    if (value === null) expect(view.getByText('Original native main history')).toBeDefined()
    if (value !== null) expect(view.getByRole('status').textContent).toBe('尚无子代理执行记录。')
  })

  it('leaves explicitly read-only native views unchanged', async () => {
    const view = await mount(tasks, true)
    expect(view.getByText('Original native main history')).toBeDefined()
    expect(view.queryByRole('button', { name: '执行记录' })).toBeNull()
  })
})
