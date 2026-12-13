// Switch: two-state toggle. `label` is required and has no default, so a render
// site cannot ship the control without an accessible name.

import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { StateDot } from './StateDot.tsx'
import css from './Switch.module.css'

/** Keep fast, local changes visible for one thumb transition. */
const FEEDBACK_MS = 260

/**
 * Render a toggle switch.
 * @param props.checked - the current state; the control is fully controlled.
 * @param props.onChange - called with the state the click asks for.
 * @param props.label - localized accessible name, owned by the render site.
 * @param props.disabled - whether the control refuses input; owners also set it
 * while a write is in flight, not only when a deployment locks the toggle.
 * @param props.saving - lock a group while keeping progress on the switch that initiated its write.
 * @param props.loading - replaces the track and thumb with shared progress while locking input; layout and checked state stay controlled.
 * @param props.title - localized hover text, typically why the toggle is locked.
 * @param props.className - extra class for layout placement.
 * @param props.autoFocus - whether the control takes focus when it mounts enabled.
 * @param props.describedBy - id of the element that describes the control.
 * @returns the switch element.
 */
export function Switch({
  checked, onChange, label, disabled = false, loading = false, saving = false, title, className, autoFocus, describedBy,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  loading?: boolean
  saving?: boolean
  title?: string | undefined
  // `| undefined` so a caller can forward an optional class straight through
  // under exactOptionalPropertyTypes (a CSS-module lookup is string|undefined).
  className?: string | undefined
  autoFocus?: boolean
  describedBy?: string | undefined
}) {
  // A group write locks its siblings, but only the clicked switch shows progress.
  const [feedback, setFeedback] = useState(false)
  useEffect(() => {
    if (!feedback) return
    if (loading) {
      setFeedback(false)
      return
    }
    if (saving) return
    const timer = setTimeout(() => { setFeedback(false) }, FEEDBACK_MS)
    return () => { clearTimeout(timer) }
  }, [feedback, loading, saving])
  const progress = loading || feedback
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      title={title}
      disabled={disabled || loading || saving}
      aria-busy={loading || (saving && feedback)}
      data-loading={progress}
      autoFocus={autoFocus}
      className={clsx(css.switch, className)}
      onClick={() => { setFeedback(true); onChange(!checked) }}
    >
      <span className={css.thumb} aria-hidden="true">
        <span className={css.progress}>
          {progress ? <StateDot state="ongoing" size={16} className={css.progressIcon} /> : null}
        </span>
      </span>
    </button>
  )
}
