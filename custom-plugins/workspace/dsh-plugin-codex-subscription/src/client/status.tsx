/** One loading summary above the image card; original reasoning and calls stay in the shared disclosure. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import { imageSessionAddress } from './resource.ts'
import { recordedImageTask, selectImageTask } from './model.ts'
import { imageStatusFrame } from './status-schedule.ts'
import type { ImageCopyKey } from './locales.ts'

/** Shared process-seat props and the image namespace's localized copy. */
export type ImageProcessStatusProps = Pick<PropsRuntime<'conversation.chat.process.status'>,
  'sessionId' | 'useResource' | 'tool' | 'generation' | 'renderLabel' | 'closed' | 'fallback' | 'renderLeadingIcon'> & PropsLocale<'codexImages'>

const PHRASES = ['phraseImagine', 'phraseInspiration', 'phraseDescribe', 'phraseDraw', 'phraseWait', 'phrasePatience'] as const satisfies readonly ImageCopyKey[]

/** Create the inline status from the shell's shared React and icon implementations.
 * @param React Shared React runtime.
 * @param ui Existing image-file icon primitive.
 * @returns A process-header renderer with task-local phrases and owned timer cleanup.
 */
export function createImageProcessStatus(React: typeof import('react'), ui: Pick<typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), 'FileTypeIcon'>) {
  function Phrase({ value }: { value: string }) {
    const [frame, setFrame] = React.useState({ current: value, previous: '' })
    if (frame.current !== value) setFrame({ current: value, previous: frame.current })
    return <span key={value} className="ci-status-copy" data-before={frame.previous || undefined}>
      <span>{value}</span>
    </span>
  }
  return function ImageProcessStatus({ sessionId, tool, generation, renderLabel, closed, fallback, renderLeadingIcon, useResource, t }: ImageProcessStatusProps) {
    const resource = useResource<'codex-images'>(imageSessionAddress(sessionId))
    const view = resource.value?.sessionId === sessionId ? resource.value : undefined
    const result = 'kind' in tool ? tool : undefined
    const saved = React.useMemo(() => result ? recordedImageTask(result.meta, result.content, result.time) : undefined, [result])
    const name = 'phase' in tool ? tool.name : tool.call?.name ?? tool.name
    const requested = name === 'codex_image_result' ? tool.args.text('taskId') : undefined
    const original = React.useMemo(() => generation && 'kind' in generation
      ? recordedImageTask(generation.meta, generation.content, generation.time) : undefined, [generation])
    const linked = original && original.taskId === requested ? original : undefined
    const task = selectImageTask(view, tool.callId, requested, saved ?? linked)
    const queryFailed = name === 'codex_image_result' && result?.isError === true
    const preparing = !task && !result && name === 'codex_image_generate'
    const active = !closed && !queryFailed && resource.status !== 'failed' && (task?.state === 'sent' || preparing)
    const taskId = task?.taskId, createdAt = task?.createdAt
    const [now, setNow] = React.useState(Date.now)
    React.useEffect(() => {
      if (!active || taskId === undefined || createdAt === undefined) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const update = () => {
        clearTimeout(timer)
        if (document.hidden) return
        const time = Date.now(); setNow(time)
        timer = setTimeout(update, Math.max(1, imageStatusFrame(taskId, createdAt, time).nextAt - time))
      }
      document.addEventListener('visibilitychange', update)
      update()
      return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update) }
    }, [active, taskId, createdAt])
    if (name !== 'codex_image_generate' && name !== 'codex_image_result') return fallback
    const state = task?.state
    let symbol: Parameters<typeof renderLeadingIcon>[1]
    let title: string
    const source = generation && (linked || task?.callId === generation.callId) ? generation : tool
    const description = source.args.text('description')?.replace(/\s+/gu, ' ').trim()
    if (state === 'succeeded') {
      title = t('succeeded')
      symbol = 'readImage'
    } else if (state === 'failed' || (!task && result?.isError && !queryFailed)) {
      title = t('failed')
      symbol = 'failed'
    } else if (state === 'cancelled') {
      title = t('cancelled')
      symbol = 'cancelled'
    } else if (state === 'outcome-unknown') title = t('unknown')
    else if (queryFailed || resource.status === 'failed') {
      title = queryFailed ? t('unavailable') : t('reconnecting')
      symbol = 'queued'
    } else if (state === 'queued' || (closed && state === 'sent')) {
      title = state === 'queued' ? t('queued') : t('background')
      symbol = 'queued'
    } else if (active) {
      const hasSource = source.args.has('mask') || source.args.has('maskAttachmentId') || ['referenceAttachmentIds', 'referenceImages'].some(key => {
        const references = source.args.value(key)
        return Array.isArray(references) && references.length > 0
      })
      symbol = hasSource ? 'retouch' : 'generate'
      title = preparing ? t('preparing') : hasSource ? t('editing') : t('generating')
    } else title = closed ? t('title') : t('preparing')
    const frame = active && task ? imageStatusFrame(task.taskId, task.createdAt, now) : undefined
    const phrase = frame && PHRASES[frame.index]
    const caption = description && (active || state === 'succeeded') ? description : undefined
    const rotating = phrase && (!caption || frame?.changedAt !== createdAt) ? t(phrase) : ''
    const status = rotating || (caption ? state === 'succeeded' ? t('completed') : title : '')
    return <>{renderLeadingIcon(<ui.FileTypeIcon kind="image" size={14} />, symbol)}
      <span className="ci-process-summary" data-codex-image-summary data-state={state} aria-label={caption ? `${caption} · ${title}` : title}>
        {renderLabel ? renderLabel(caption || title, status, active) : <><span>{title}</span>{phrase && <span className="ci-status-message" aria-hidden="true"><span>·</span><Phrase key={taskId} value={t(phrase)} /></span>}</>}
      </span>
    </>
  }
}
