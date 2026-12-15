import clsx from 'clsx'
import { useRef } from 'react'
import type { CSSProperties } from 'react'
import css from './StateDot.module.css'
import { useOngoingLoaderClock } from './useOngoingLoaderClock.ts'
import { IconCheckOutlineRegular } from './icons/index.tsx'

/**
 * State semantic: green done / amber user-attention / tertiary-grey loading /
 * red error / neutral-grey idle for a tracked subject with nothing in progress.
 */
export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'

/**
 * Ongoing treatment: the circular `ring` spinner, or one of four 3x3 pixel-grid
 * patterns. `orbit` laps the grid perimeter with a comet, `drive` sweeps a
 * chevron wavefront rightward, `dots` runs that wavefront in circular cells, and
 * `surfer` repeats the `drive` grid.
 */
export type StateDotLoaderVariant = 'ring' | 'orbit' | 'drive' | 'dots' | 'surfer'

/** Chevron wavefront delays in milliseconds, the center row leading. */
const CHEVRON_DELAYS: readonly (number | null)[] = Array.from({ length: 9 }, (_, index) => (
  (index % 3) + Math.abs(Math.floor(index / 3) - 1)
) * 90)

/** Perimeter cells in clockwise order; the center cell stays out of it. */
const ORBIT_ORDER: readonly number[] = [0, 1, 2, 5, 8, 7, 6, 3]

/** Comet delays in milliseconds; the center cell is the still pivot, hence null. */
const ORBIT_DELAYS: readonly (number | null)[] = Array.from({ length: 9 }, (_, index) => {
  const step = ORBIT_ORDER.indexOf(index)
  return step === -1 ? null : step * 110
})

/** One pixel pattern: per-cell delays (null for the still cell), cycle length, and cell shape. */
interface PixelPattern {
  readonly delays: readonly (number | null)[]
  readonly dur: number
  readonly round: boolean
}

const PIXEL_PATTERNS: Record<Exclude<StateDotLoaderVariant, 'ring'>, PixelPattern> = {
  orbit: { delays: ORBIT_DELAYS, dur: 950, round: false },
  drive: { delays: CHEVRON_DELAYS, dur: 650, round: false },
  dots: { delays: CHEVRON_DELAYS, dur: 650, round: true },
  surfer: { delays: CHEVRON_DELAYS, dur: 650, round: false },
}

/** Edge of the 1:1 grid in px: three 4px cells and two 1.5px gaps. */
const PIXEL_EDGE = 15

/** Grid and cell custom properties that size one pixel loader. */
interface PixelStyle extends CSSProperties {
  '--dsh-pixel-cell'?: string
  '--dsh-pixel-gap'?: string
  '--dsh-pixel-dur'?: string
  '--dsh-pixel-delay'?: string
}

/**
 * Pin the loader's CSS animations to document time zero. A CSS animation starts
 * when its element is inserted and restarts when the element is moved or shown
 * again, so loaders started at different moments rotate out of phase; one shared
 * start time keeps every visible loader in step. Mount pins the first start; the
 * element's own `animationstart` listener pins each restart.
 * @param element - the mounted loader, or null on unmount.
 */
function syncSpinner(element: Element | null): void {
  if (element === null) return
  pinSpinner(element)
  element.addEventListener('animationstart', () => { pinSpinner(element) })
}

/**
 * Set every CSS animation in the loader's subtree to start at document time zero.
 * @param element - the mounted loader.
 */
function pinSpinner(element: Element): void {
  // jsdom (the unit lane) implements no Web Animations despite lib.dom's
  // non-optional typing; the optional call leaves that lane unsynced.
  const spinner = element as { getAnimations?: Element['getAnimations'] }
  for (const animation of spinner.getAnimations?.({ subtree: true }) ?? []) animation.startTime = 0
}

/**
 * Size one pixel grid, keeping the natural 1:1 geometry for an omitted size and
 * for both the solid-dot and natural grid edges.
 * @param size - requested edge in px.
 * @returns the grid's custom properties, empty when the natural grid applies.
 */
function pixelGridStyle(size: number | undefined): PixelStyle {
  if (size === undefined || size === 14 || size === PIXEL_EDGE) return {}
  return {
    '--dsh-pixel-cell': `${(size * 4) / PIXEL_EDGE}px`,
    '--dsh-pixel-gap': `${(size * 1.5) / PIXEL_EDGE}px`,
  }
}

/**
 * One cell's own timing properties.
 * @param dur - pattern cycle length in ms.
 * @param delay - this cell's delay in ms.
 * @returns the cell's custom properties.
 */
function pixelCellStyle(dur: number, delay: number): PixelStyle {
  return { '--dsh-pixel-dur': `${dur}ms`, '--dsh-pixel-delay': `${delay}ms` }
}

/**
 * Render the animate-once-installed 3x3 grid for one pattern.
 * @param props.variant - pixel pattern to run.
 * @param props.size - requested edge in px; see {@link pixelGridStyle}.
 * @param props.className - extra class for layout placement.
 * @returns the grid element (aria-hidden; the caller pairs it with text).
 */
function PixelGrid({ variant, size, className }: {
  variant: keyof typeof PIXEL_PATTERNS
  size: number | undefined
  className: string | undefined
}) {
  const pattern = PIXEL_PATTERNS[variant]
  return (
    <span
      ref={syncSpinner}
      className={clsx(css.pixelGrid, className)}
      data-state="ongoing"
      data-loader={variant}
      style={pixelGridStyle(size)}
      aria-hidden="true"
    >
      {pattern.delays.map((delay, index) => (
        <span
          key={index}
          className={clsx(css.pixelCell, pattern.round && css.pixelRound, delay === null && css.pixelPivot)}
          style={delay === null ? undefined : pixelCellStyle(pattern.dur, delay)}
        />
      ))}
    </span>
  )
}

/**
 * Render the ongoing ring loader: a static track behind one arc that turns once per
 * 1.5 seconds while both of its ends breathe via compositor-only CSS transforms.
 * @param props.edge - outer diameter in px.
 * @param props.className - extra class for layout placement.
 * @returns the loader element (`aria-hidden`).
 */
function OngoingLoader({ edge, className }: { edge: number; className?: string | undefined }) {
  const root = useRef<HTMLSpanElement>(null)

  useOngoingLoaderClock(root)

  // Keep the spinner SVG's 24-unit proportions (stroke 2, outer radius 10.5).
  const spinnerStyle = {
    width: edge,
    height: edge,
    '--dsh-state-dot-stroke': `${edge / 12}px`,
    '--dsh-state-dot-inset': `${edge / 16}px`,
  } as CSSProperties
  return (
    <span
      ref={root}
      className={clsx(css.spinner, className)}
      data-state="ongoing"
      style={spinnerStyle}
      aria-hidden="true"
    >
      <span className={css.spinnerTrack} />
      <span className={css.spinnerRotor}>
        <span className={css.spinnerClip} data-side="left"><span className={css.spinnerArc} /></span>
        <span className={css.spinnerClip} data-side="right"><span className={css.spinnerArc} /></span>
      </span>
    </span>
  )
}

/**
 * Render a state dot.
 * @param props.state - which of `done`, `warning`, `ongoing`, `error`, or `idle` to show.
 * @param props.size - outer diameter in px; defaults to 14 for ongoing and 10 for solid states.
 * @param props.className - extra class for layout placement.
 * @param props.appearance - compact dot by default; step uses a filled check or hollow pending circle.
 * @param props.loader - ongoing treatment; the circular `ring` by default, or a pixel-grid pattern.
 * @returns the dot element (aria-hidden; pair with text for accessibility).
 */
export function StateDot({ state, size, className, appearance = 'dot', loader = 'ring' }: {
  state: StateDotState
  size?: number | undefined
  className?: string | undefined
  appearance?: 'dot' | 'step'
  loader?: StateDotLoaderVariant | undefined
}) {
  const edge = size ?? (state === 'ongoing' ? 14 : 10)
  if (state === 'ongoing') {
    if (loader !== 'ring') return <PixelGrid variant={loader} size={size} className={className} />
    return <OngoingLoader edge={edge} className={className} />
  }
  return (
    <span
      className={clsx(appearance === 'step' ? css.step : css.dot, className)}
      data-state={state}
      style={{ width: edge, height: edge }}
      aria-hidden="true"
    >{appearance === 'step' && state === 'done' && <IconCheckOutlineRegular size={edge - 2} />}</span>
  )
}
