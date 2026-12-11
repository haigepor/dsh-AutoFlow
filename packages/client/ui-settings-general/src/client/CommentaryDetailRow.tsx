/** General Settings control for how much the opening note says. */
import { useRef, useState } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './CommentaryDetailRow.module.css'

/** The three tiers a profile can select. */
export type CommentaryDetail = 'concise' | 'standard' | 'detailed'

/** Tier order, matching the Host schema. */
export const COMMENTARY_DETAILS: readonly CommentaryDetail[] = ['concise', 'standard', 'detailed']

/** Accepted setting and ordered mutation supplied by the settings owner. */
export interface CommentaryDetailRowInjected {
  hooks: { commentaryDetail: ObservableSnapshot<CommentaryDetail> }
  setDetail(detail: CommentaryDetail): Promise<void>
}

/** Localized copy key per tier. */
const LABELS = {
  concise: 'commentary.detail.concise',
  standard: 'commentary.detail.standard',
  detailed: 'commentary.detail.detailed',
} as const

/**
 * Render the opening-note detail selector.
 * @param props - accepted tier, writer and localized copy.
 * @returns the General Settings row.
 */
export function CommentaryDetailRow({ useCommentaryDetail, setDetail, t }:
  PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'settings'> & InjectFace<CommentaryDetailRowInjected>) {
  const detail = useCommentaryDetail(value => value)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const selectorRef = useRef<HTMLButtonElement>(null)
  const options = COMMENTARY_DETAILS.map(id => ({ id, label: t(LABELS[id]) }))
  /* v8 ignore next -- the preference normalizes an unknown Host value to `standard` before it reaches this row */
  const selected = options.find(option => option.id === detail)?.label ?? t('commentary.detail.standard')
  const selector = (
    <button
      ref={selectorRef}
      type="button"
      className={css.selector}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={t('commentary.detail.title')}
      onClick={() => { setOpen(value => !value) }}
    >
      {selected}
      <IconChevronDownOutlineRegular className={css.chevron} />
    </button>
  )
  return <div className={css.row}>
    <div className={css.rowText}>
      <div className={css.title}>{t('commentary.detail.title')}</div>
      <div className={css.desc}>{t('commentary.detail.description')}</div>
      {failed && <div role="alert">{t('commentary.error')}</div>}
    </div>
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      items={options}
      selectedId={detail}
      align="end"
      portal
      anchor={selector}
      onSelect={(id) => {
        selectorRef.current?.focus({ preventScroll: true })
        setOpen(false)
        setFailed(false)
        void setDetail(id as CommentaryDetail).catch(() => { setFailed(true) })
      }}
    />
  </div>
}
