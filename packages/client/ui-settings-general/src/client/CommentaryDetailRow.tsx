/** General settings menus for opening notes and AI-generated step titles. */
import { useCallback, useMemo, useRef, useState } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { CommentaryDetail } from './commentary-preference.ts'
import { GeneralRow } from './GeneralRow.tsx'
import css from './CommentaryDetailRow.module.css'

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
  return <CommentaryMenu title={t('commentary.detail.title')} description={t('commentary.detail.description')}
    error={t('commentary.error')} selected={detail} onChange={setDetail}
    options={COMMENTARY_DETAILS.map(id => ({ id, label: t(LABELS[id]) }))} />
}

/** Host preference and language names from the same catalog as the UI language picker. */
export interface TitleLanguageRowInjected {
  hooks: {
    titleLanguage: ObservableSnapshot<string>
    titleLocales: ObservableSnapshot<LocaleSnapshot>
  }
  setTitleLanguage(language: string): Promise<void>
}

const TITLE_LANGUAGES = new Set(['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])

/**
 * @param props - accepted language, registered locales and Host writer.
 * @returns the language selector for newly generated step titles.
 */
export function TitleLanguageRow({ useTitleLanguage, useTitleLocales, setTitleLanguage, t }:
  PropsRuntime<'settings.general.item'> & PropsLocale<'settings'> & InjectFace<TitleLanguageRowInjected>) {
  const language = useTitleLanguage(value => value)
  const locales = useTitleLocales(snapshot => snapshot.locales)
  const options = useMemo(() => locales.filter(locale => TITLE_LANGUAGES.has(locale.id)), [locales])
  return <CommentaryMenu title={t('commentary.titleLanguage.title')} description={t('commentary.titleLanguage.description')}
    error={t('commentary.error')} selected={language} onChange={setTitleLanguage}
    options={options} />
}

function CommentaryMenu<T extends string>({ title, description, error, selected, options, onChange }: {
  title: string
  description: string
  error: string
  selected: T
  options: readonly { id: T; label: string }[]
  onChange: (id: T) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const selectorRef = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectOption = useCallback((id: string) => {
    selectorRef.current?.focus({ preventScroll: true })
    setOpen(false)
    setFailed(false)
    const option = options.find(item => item.id === id)
    if (option) void onChange(option.id).catch(() => { setFailed(true) })
  }, [onChange, options])
  const selector = (
    <button ref={selectorRef} type="button" className={css.selector}
      aria-haspopup="menu" aria-expanded={open} aria-label={title}
      onClick={() => { setOpen(value => !value) }}>
      {options.find(option => option.id === selected)?.label ?? selected}
      <IconChevronDownOutlineRegular className={css.chevron} />
    </button>
  )
  return <GeneralRow title={title} description={description} error={failed ? error : undefined}>
    <Menu open={open} onClose={closeMenu} items={options} selectedId={selected}
      align="end" portal anchor={selector} onSelect={selectOption} />
  </GeneralRow>
}
