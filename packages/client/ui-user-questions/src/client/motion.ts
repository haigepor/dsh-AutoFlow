/**
 * Motion constants and the reduced-motion probe shared by the question card's
 * step transitions.
 * @module
 */

/** Duration of the vertical question slide and its height transition. */
export const SLIDE_MS = 260

/** Beat between a single-select choice and the automatic advance. */
export const AUTO_ADVANCE_MS = 260

/** Trailing phase of the auto-advance beat that glides the outgoing question upward before the swap. */
export const AUTO_ADVANCE_LEAVE_MS = 100

/**
 * Read the reader's reduced-motion preference.
 * @returns Whether motion must be suppressed; false where the query is unavailable.
 */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
