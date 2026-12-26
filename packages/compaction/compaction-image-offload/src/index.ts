/**
 * Image offload executor for the compaction seam. When an image-capable route
 * fails a request with `IMAGE_OFFLOAD_REQUIRED`, the plugin records one
 * `image/offload` decision selecting the oldest retained input occurrences
 * and retries through the `agent/request-finish` or `compaction/summary-error` waterfall. Every route
 * sends placeholder text for those occurrences in subsequent requests.
 *
 * @module @deepseek-ai/dsh-compaction-image-offload
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-compaction'
import type { RequestFinishAction } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { IMAGE_OFFLOAD_REQUIRED_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import { countRetainedInputImages, offloadOldestImages } from './image-offload.ts'
import { imageOffloadProjection } from './projection.ts'

export const name = 'compaction-image-offload'
export const inject = ['agents', 'sessions']

declare module '@deepseek-ai/cordis' {
  interface Context {
    inputImageOffload: InputImageOffload
  }
}

/** Model-facing image retention for workflows that supply fresh visual evidence with each prompt. */
export class InputImageOffload extends Service {
  constructor(ctx: Context) { super(ctx, 'inputImageOffload') }

  /**
   * Count retained (not yet offloaded) input images on the current Session surface.
   * @param session - Session whose retained input images are counted.
   * @returns number of retained input-image occurrences.
   */
  countRetainedInputs(session: Session): number {
    return countRetainedInputImages(session, session.surface.nodes)
  }

  /**
   * Omit the oldest retained input images beyond the newest `retainCount` occurrences
   * while retaining their original Session events.
   * @param session - Session whose older input images should be omitted.
   * @param retainCount - non-negative count of newest retained input images to keep.
   * @returns whether the Session contained older input images to omit.
   */
  omitOlderInputs(session: Session, retainCount: number): boolean {
    const excess = this.countRetainedInputs(session) - Math.max(0, Math.floor(retainCount))
    if (excess <= 0) return false
    return offloadOldestImages(session, session.surface.nodes, excess)
  }

  /**
   * Omit previous input images from later model requests and retain their original Session events.
   * @param session Session whose next prompt supplies all required visual evidence.
   * @returns Whether the Session contained any input images to omit.
   */
  omitPreviousInputs(session: Session): boolean {
    return offloadOldestImages(session, session.surface.nodes, Number.POSITIVE_INFINITY)
  }
}

/**
 * Mount agent and summary recovery listeners without configuration.
 * @param ctx - the plugin context.
 */
export function apply(ctx: Context): void {
  ctx.sessions.registerMessageProjection(imageOffloadProjection)
  ctx.plugin(InputImageOffload)
  ctx.on('agent/request-finish', ({ agent, reason, signal }, next): Promise<RequestFinishAction> => {
    if (reason.kind !== 'error' && reason.kind !== 'aborted') return next()
    const { failure } = reason
    if (failure.code !== IMAGE_OFFLOAD_REQUIRED_CODE || failure.offloadImages === undefined || signal.aborted) return next()
    // A durable surface repair, not a provider retry: it spends no retry budget and logs no retry event.
    if (!offloadOldestImages(agent.session, agent.session.surface.nodes, failure.offloadImages)) return next()
    return Promise.resolve<RequestFinishAction>({ kind: 'retry' })
  })
  ctx.on('compaction/summary-error', ({ session, sourceEventSeqs, error, signal }, next) => {
    if (!(error instanceof LlmError)
      || error.code !== IMAGE_OFFLOAD_REQUIRED_CODE
      || error.failure.offloadImages === undefined) return next()
    signal?.throwIfAborted()
    if (!offloadOldestImages(session, sourceEventSeqs, error.failure.offloadImages)) return next()
    return true
  })
}
