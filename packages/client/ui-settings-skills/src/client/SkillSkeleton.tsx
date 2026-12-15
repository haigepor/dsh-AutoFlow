/** Row placeholders shared by local inventory and discovery results, matching the plugin list layout. */
import css from './SkillSettings.module.css'

/** Reserve the same flat list geometry while skills load.
 * @param props - localized loading announcement.
 * @returns five non-interactive row placeholders.
 */
export function SkillSkeleton({ label }: { label: string }) {
  return (
    <ul role="status" aria-label={label} aria-busy="true" className={css.skillList}>
      {[0, 1, 2, 3, 4].map(value => (
        <li key={value} className={`${css.skillRow} ${css.skeleton}`} aria-hidden="true">
          <div className={css.skillRowHead}>
            <span className={css.skeletonIcon} />
            <div className={css.skillRowMain}>
              <span className={css.skeletonTitle} />
              <span className={css.skeletonLine} />
            </div>
            <span className={css.skeletonSwitch} />
          </div>
        </li>
      ))}
    </ul>
  )
}
