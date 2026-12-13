// @vitest-environment jsdom
/** Todo region rendering and Session projection updates inside the shared rail. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { TodoDockProps } from '../src/client/skeleton/TodoPanel.tsx'
import { TodoDock, TodoPanel, todoDockEntry } from '../src/client/skeleton/TodoPanel.tsx'
import { NS, zh } from '../src/client/locales.ts'

const t: TodoDockProps['t'] = makeTranslate(zh, commonZh)

afterEach(cleanup)

const LIST: TodoItem[] = [
  { content: '搭骨架', status: 'completed' },
  { content: '写组件', status: 'in_progress' },
  { content: '补测试', status: 'pending' },
]

/** A parallel plan: three tasks running at once (concurrent subagents). */
const PARALLEL: TodoItem[] = [
  { content: '搭骨架', status: 'completed' },
  { content: '写组件', status: 'in_progress' },
  { content: '跑后台构建', status: 'in_progress' },
  { content: '读源码', status: 'in_progress' },
  { content: '补测试', status: 'pending' },
]

describe('TodoPanel', () => {
  it('renders nothing while the list is empty', () => {
    const { container } = render(<TodoPanel todos={[]} t={t} />)
    expect(container.innerHTML).toBe('')
  })

  it('shows the current step and the progress of the full plan', () => {
    render(<TodoPanel todos={LIST} t={t} />)
    expect(screen.getByRole('region', { name: '任务' })).toBeTruthy()
    expect(screen.getByRole('button').getAttribute('aria-description')).toBe('1 已完成 · 1 进行中 · 1 待处理')
    expect(screen.getByText('1/3')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByRole('button').textContent).toBe('写组件')
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })

  it('omits the completed segment while nothing is done yet', () => {
    render(<TodoPanel todos={[
      { content: '写组件', status: 'in_progress' },
      { content: '补测试', status: 'pending' },
    ]} t={t} />)
    expect(screen.getByRole('button').getAttribute('aria-description')).toBe('1 进行中 · 1 待处理')
    expect(screen.queryByText(/已完成/)).toBeNull()
  })

  it('expands to one row per unfinished item with its status glyph', () => {
    render(<TodoPanel todos={LIST} t={t} />)
    fireEvent.click(screen.getByRole('button'))
    const items = screen.getAllByRole('listitem')
    expect(items.map(li => li.getAttribute('data-status'))).toEqual(['in_progress', 'pending'])
    expect(screen.queryByText('搭骨架')).toBeNull()
    expect(screen.getByText('写组件')).toBeTruthy()
    expect(items.map(li => li.querySelector('[data-state]')?.getAttribute('data-state')))
      .toEqual(['ongoing', 'idle'])
    expect(screen.getAllByRole('img').map(node => node.getAttribute('aria-label')))
      .toEqual(['进行中', '待处理'])
  })

  it('keeps long task content available in full', () => {
    const content = 'A long task description with full implementation details '.repeat(12)
    render(<TodoPanel todos={[{ content, status: 'pending' }]} t={t} />)
    expect(screen.getByRole('button').textContent).toBe(content)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('listitem').textContent).toBe(content)
  })

  it('marks every parallel active item, and counts them all in the header', () => {
    render(<TodoPanel todos={PARALLEL} t={t} />)
    fireEvent.click(screen.getByRole('button'))
    const statuses = screen.getAllByRole('listitem').map(li => li.getAttribute('data-status'))
    expect(statuses.filter(s => s === 'in_progress')).toHaveLength(3)
    expect(screen.getByText('跑后台构建')).toBeTruthy()
    expect(screen.getByText('读源码')).toBeTruthy()
    expect(screen.getByRole('button').getAttribute('aria-description')).toBe('1 已完成 · 3 进行中 · 1 待处理')
  })

  it('removes the entire plan after completion', () => {
    render(<TodoPanel todos={[{ content: '都完了', status: 'completed' }]} t={t} />)
    expect(screen.queryByTestId('todo-panel')).toBeNull()
  })

  it('delegates Escape to the containing rail', () => {
    const onKeyDown = vi.fn()
    render(<div onKeyDown={onKeyDown}><TodoPanel todos={LIST} t={t} /></div>)
    fireEvent.keyDown(screen.getByRole('region', { name: '任务' }), { key: 'Escape' })
    expect(onKeyDown).toHaveBeenCalledOnce()
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })
})

/** Dock props stub: the adapter reads the 'todos' projection only; the rest of the owner share is unused. */
function dockProps(store: ReturnType<typeof createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>>): TodoDockProps {
  const useProjection = (_key: string, selector?: (v: unknown) => unknown) =>
    bindSnapshotSelector(store)(s => (selector ?? (v => v))(s.value))
  return { useProjection, t } as unknown as TodoDockProps
}

describe('TodoDock', () => {
  it('reads the host-computed todos projection and follows pushed updates', () => {
    const store = createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>({ value: undefined })
    render(<TodoDock {...dockProps(store)} />)
    expect(screen.queryByTestId('todo-panel')).toBeNull()
    act(() => { store.set({ value: LIST }) })
    expect(screen.getByRole('button').getAttribute('aria-description')).toBe('1 已完成 · 1 进行中 · 1 待处理')
    act(() => { store.set({ value: null }) })
    expect(screen.queryByTestId('todo-panel')).toBeNull()
  })

  it('registers in the Session body overlay', () => {
    expect(todoDockEntry.name).toBe('conversation-todo-dock')
    expect(todoDockEntry.inject).toEqual(['slots'])
    const register = vi.fn(() => () => undefined)
    const inject = vi.fn((_name: string, callback: () => () => void) => callback())
    todoDockEntry.apply({ slots: { inject, register } } as never)
    expect(inject).toHaveBeenCalledWith('conversation.body.overlay', expect.any(Function))
    expect(register).toHaveBeenCalledWith({ name: 'conversation.body.overlay', id: 'todo', order: 0, locale: NS }, TodoDock)
  })
})
