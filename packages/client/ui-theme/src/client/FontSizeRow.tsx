/** Font-size preferences with persistent values, bounded steppers, reset, and optional font-settings disclosure. */
import {
  Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { FONT_SIZE_SPECS, type FontRole } from '../theme-settings.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createFontRowStore } from './settings-store.ts'
import css from './FontSizeRow.module.css'

/** Injected business face: the row's font role and its write (t rides the standard locale seat). */
export interface FontSizeRowInjected {
  /** Font role this row edits. */
  role: FontRole
  /** Change this role's font size (integer px within its FONT_SIZE_SPECS range). */
  setFontSize: (px: number) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type FontSizeRowComponentProps =
  PropsRuntime<'settings.general.item'> & Pick<PropsStore<ReturnType<typeof createFontRowStore>>, 'useStore'>
  & PropsLocale<'settings.theme'> & FontSizeRowInjected & {
    /** Disclosure after the size controls; the font settings group passes it for the text row. */
    expander?: FontSizeRowExpander | undefined
  }

/** Controlled disclosure state for the button that expands more font settings. */
export interface FontSizeRowExpander {
  /** Whether the controlled region is shown. */
  open: boolean
  /** Id of the controlled region. */
  controls: string
  /** Toggle the region. */
  onToggle: () => void
}

/**
 * Render the font-size row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function FontSizeRow({ t, role, setFontSize, useStore, expander }: FontSizeRowComponentProps) {
  const fontSize = useStore(s => s.fontSizes[role])
  const spec = FONT_SIZE_SPECS[role]
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t(`fontSize.${role}.title`)}</div>
        <div className={css.desc}>{t(`fontSize.${role}.description`)}</div>
      </div>
      <div className={css.control}>
        <div className={css.stepper}>
          <Tooltip label={t(`fontSize.${role}.decrease`)}>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.decrease`)}
              disabled={fontSize <= spec.min}
              onClick={() => { setFontSize(fontSize - 1) }}
            >
              <IconChevronDownOutlineRegular size={12} />
            </button>
          </Tooltip>
          <span className={css.measurement}>
            <span className={css.value}>{fontSize}</span>
            <span className={css.unit}>{t('fontSize.unit')}</span>
          </span>
          <Tooltip label={t(`fontSize.${role}.increase`)}>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.increase`)}
              disabled={fontSize >= spec.max}
              onClick={() => { setFontSize(fontSize + 1) }}
            >
              <IconChevronUpOutlineRegular size={12} />
            </button>
          </Tooltip>
        </div>
        <Button className={css.reset} variant="ghost" size="sm" disabled={fontSize === spec.default}
          aria-label={t('fontSize.reset', { role: t(`fontSize.${role}.title`), size: String(spec.default) })}
          onClick={() => { setFontSize(spec.default) }}>
          {t('fontSize.default', { size: String(spec.default) })}
        </Button>
        {expander !== undefined && (
          <Tooltip label={t('fontSize.more')}>
            <button
              type="button"
              className={css.expander}
              aria-label={t('fontSize.more')}
              aria-expanded={expander.open}
              aria-controls={expander.controls}
              onClick={expander.onToggle}
            >
              <IconChevronDownOutlineRegular size={14} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
