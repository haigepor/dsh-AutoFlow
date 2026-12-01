/** Request-local review limits retain the owning Run and its saved generated image. */
import type { z } from 'zod'
import type { VisionDelta } from '../media/vision-stream.ts'
import type { wallpaperReviewBudgetSchema } from '../shared/wallpaper-policy.ts'
import { CuratorError } from '../shared/errors.ts'

/** @param policy Frozen request limits; model-native reasoning and context remain unchanged. @param parent Owning task cancellation. @param options Defer wall-clock countdown until the actual model request starts when queuing/claiming is separate. @returns Linked signal, actual-output observer, structured failure and timer cleanup. */
export function wallpaperRequestBudget(policy: z.infer<typeof wallpaperReviewBudgetSchema>, parent: AbortSignal, options?: { deferWallClock?: boolean }) {
  const controller = new AbortController()
  let failure: CuratorError | undefined, silence: ReturnType<typeof setTimeout> | undefined, wall: ReturnType<typeof setTimeout> | undefined, closed = false
  const abort = (stage: string, message: string) => {
    if (closed || controller.signal.aborted || parent.aborted) return
    failure = new CuratorError('budget-exhausted', stage, message, { suggestedAction: 'Keep the saved image and request receipt. Continue only the failed review explicitly; no image regeneration is required.' })
    controller.abort(failure)
  }
  const armWallClock = () => {
    if (closed || wall !== undefined || controller.signal.aborted || parent.aborted) return
    wall = setTimeout(() => abort('review-wall-clock', 'The review request reached its frozen wall-clock limit without a valid result.'), policy.maxMs)
  }
  if (!options?.deferWallClock) armWallClock()
  return {
    signal: AbortSignal.any([parent, controller.signal]),
    get failure() { return failure },
    requestStarted() {
      armWallClock()
      if (silence) { clearTimeout(silence); silence = undefined }
    },
    observe(delta: VisionDelta) {
      if (!delta.reasoning && !delta.content) return
      armWallClock()
      if (silence) clearTimeout(silence)
      silence = setTimeout(() => abort('review-stream-idle', 'The review stream stopped producing output before a valid result.'), policy.maxSilenceMs)
    },
    close() { closed = true; if (wall) { clearTimeout(wall); wall = undefined } if (silence) { clearTimeout(silence); silence = undefined } },
  }
}
