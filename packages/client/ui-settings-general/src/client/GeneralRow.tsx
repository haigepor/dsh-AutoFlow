/** Shared text and control alignment within General settings groups. */
import type { ReactNode } from 'react'
import css from './GeneralRow.module.css'

/** @param props - localized setting, optional explanation and feedback, and its control. @returns one settings row. */
export function GeneralRow({ title, description, error, children }: {
  title: string
  description?: ReactNode
  error?: string | undefined
  children: ReactNode
}) {
  return <div className={css.row}>
    <div className={css.text}>
      <div className={css.title}>{title}</div>
      {description && <div className={css.description}>{description}</div>}
      {error && <div role="alert">{error}</div>}
    </div>
    {children}
  </div>
}
