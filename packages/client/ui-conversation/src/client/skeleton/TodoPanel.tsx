import { useId, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// The domain's client-namespace pure-type outlet: one import edge delivers
// the `todos` projection-key merge (single source, no consumer-side restated
// declare) and the payload type. Type-only by construction — the outlet is
// free of host value imports, so no host Context merge enters this program.
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import {
  IconChecklistOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, StateDot, Tooltip,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { NS } from '../locales.ts'
import css from './TodoPanel.module.css'

export interface TodoPanelProps {
  /** The session's current plan (empty renders nothing) — selected by the dock adapter. */
  todos: readonly TodoItem[]
  /** The dock entry's locale seat, passed down as a plain prop. */
  t: TodoDockProps['t']
}

/** Local exhaustiveness helper — client packages do not depend on `dsh-llm`. */
/* v8 ignore next 3 -- closed-union backstop; only reached if status is forged */
function assertNever(value: never): never {
  throw new Error(`unreachable todo status: ${String(value)}`)
}

/** Map Todo lifecycle state onto the shared compact status language. */
function statusDotState(status: TodoItem['status']): StateDotState {
  switch (status) {
    case 'completed': return 'done'
    case 'in_progress': return 'ongoing'
    case 'pending': return 'idle'
    /* v8 ignore next -- closed TodoItem status union */
    default: return assertNever(status)
  }
}

/** Return the localized status announced beside one decorative marker. */
function statusLabel(status: TodoItem['status'], t: TodoPanelProps['t']): string {
  switch (status) {
    case 'completed': return t('todo.status.completed')
    case 'in_progress': return t('todo.status.inProgress')
    case 'pending': return t('todo.status.pending')
    /* v8 ignore next -- closed TodoItem status union */
    default: return assertNever(status)
  }
}

/** Header summary: "·"-joined per-status counts; zero-count segments are omitted as noise (a non-empty list keeps at least one). */
function progressLabel(todos: readonly TodoItem[], done: number, t: TodoPanelProps['t']): string {
  const active = todos.filter(item => item.status === 'in_progress').length
  const pending = todos.length - done - active
  return [
    ...done > 0 ? [t('todo.progress.done', { done })] : [],
    ...active > 0 ? [t('todo.progress.active', { active })] : [],
    ...pending > 0 ? [t('todo.progress.pending', { pending })] : [],
  ].join(' · ')
}

export function TodoPanel({ todos, t }: TodoPanelProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const remaining = todos.filter(item => item.status !== 'completed')
  const current = remaining.find(item => item.status === 'in_progress') ?? remaining[0]
  if (!current) return null
  const done = todos.length - remaining.length
  const summary = progressLabel(todos, done, t)
  const Chevron = open ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular
  return (
    <section data-testid="todo-panel" aria-label={t('todo.title')}>
      <div data-session-panel-row="">
        <Tooltip label={open ? summary : current.content} delayMs={500} portal>
          <button type="button" data-row-part="body" aria-expanded={open} aria-controls={id}
            aria-description={summary} onClick={() => { setOpen(value => !value) }}>
            <span data-row-part="icon" data-panel-symbol="" aria-hidden="true">
              <IconChecklistOutlineRegular size={16} />
              <Chevron size={16} />
            </span>
            <span data-row-part="content">{open ? t('todo.title') : current.content}</span>
          </button>
        </Tooltip>
        <span data-row-part="trailing" className={css.progress}>{done}/{todos.length}</span>
      </div>
      <ul className={css.list} id={id} hidden={!open}>
        {open && remaining.map(item => (
          <li key={item.content} data-session-panel-row="" data-status={item.status}>
            <Tooltip label={item.content} delayMs={500} portal>
              <span data-row-part="body" tabIndex={0}>
                <span data-row-part="icon" role="img" aria-label={statusLabel(item.status, t)}>
                  <StateDot state={statusDotState(item.status)} />
                </span>
                <span data-row-part="content">{item.content}</span>
              </span>
            </Tooltip>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Props for the projected todo dock. */
export type TodoDockProps = PropsRuntime<'conversation.body.overlay'> & PropsLocale<'conversation'>

/** Renders the current todo projection, or nothing when it is absent. */
export function TodoDock({ useProjection, t, sessionId }: TodoDockProps) {
  const todos = useProjection('todos')
  return <TodoPanel key={sessionId} todos={todos ?? []} t={t} />
}

/** Registers the projected todo dock. */
export const todoDockEntry = {
  name: 'conversation-todo-dock',
  inject: ['slots'],
  apply(ctx: Context): void {
    ctx.slots.inject('conversation.body.overlay', () =>
      ctx.slots.register({ name: 'conversation.body.overlay', id: 'todo', order: 0, locale: NS }, TodoDock))
  },
}
