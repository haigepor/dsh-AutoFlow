/** Command descriptions from the loaded Session window. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-jobs/types'

type Events = NonNullable<ReturnType<Context['sessions']['binding']>>['eventSource']
type Window = ReturnType<Events['getSnapshot']>
interface History {
  readonly labels: ReadonlyMap<string, string>
}

function description(raw: string): string | undefined {
  let args: unknown
  try {
    args = JSON.parse(raw)
  } catch (error) {
    // Invalid tool arguments can still be present in replayed calls.
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  return typeof args === 'object' && args !== null && 'description' in args && typeof args.description === 'string'
    ? args.description.trim() || undefined : undefined
}

/** Keep job titles across turns, matching shell calls to registrations within one turn.
 * @param events - retained event window of one Session.
 * @returns a reader that skips token frames and rebuilds after prepends or missed revisions.
 */
export function commandHistory(events: Events): { getSnapshot: () => History; subscribe: (listener: () => void) => () => void } {
  let revision: number | undefined
  let current: History = { labels: new Map() }
  const calls = new Map<string, string | undefined>()
  const getSnapshot = (): History => {
    const window: Window = events.getSnapshot()
    if (window.revision === revision) return current
    const incremental = revision !== undefined && window.revision === revision + 1
      && (window.change.kind === 'append' || window.change.kind === 'settle-assistant')
    revision = window.revision
    if (!incremental) calls.clear()
    const entries = !incremental ? window.entries : window.change.kind === 'append' ? window.change.entries : []
    let labels = incremental ? undefined : new Map<string, string>()
    for (const { event } of entries) {
      if (event.type === 'turn/start') {
        calls.clear()
      } else if (event.type === 'tool/call' && (event.data.name === 'pwsh' || event.data.name === 'bash')) {
        calls.set(event.data.callId, description(event.data.arguments))
      } else if (event.type === 'job/registered') {
        const call = event.data.toolCall?.callId
        const label = call === undefined ? undefined : calls.get(call)
        if (label) {
          labels ??= new Map(current.labels)
          labels.set(event.data.jobId, label)
        }
      }
    }
    if (labels) current = { labels }
    return current
  }
  return { getSnapshot, subscribe: (listener: () => void) => events.subscribe(listener) }
}
