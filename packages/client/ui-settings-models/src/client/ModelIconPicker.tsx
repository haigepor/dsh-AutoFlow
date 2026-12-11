/** Model-logo selector with an automatic id/name match as the default. */
import { useId, useState, type ReactNode } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconRefreshOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ModelBrandIcon } from './ModelBrandIcon.tsx'
import { MODEL_ICON_CHOICES } from './model-icons.ts'
import { ProviderBrandIcon } from './ProviderBrandIcon.tsx'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link ModelIconPicker}. */
export interface ModelIconPickerProps {
  /** One model draft; `icon` is the explicit provider id when overridden. */
  model: Record<string, unknown>
  disabled: boolean
  t: (key: ModelsKey) => string
  onChange: (model: Record<string, unknown>) => void
}

/**
 * Render a compact logo preview and a menu of vendor marks.
 * @param props - model draft, locale seat and row replacement action.
 * @returns the model icon field.
 */
export function ModelIconPicker({ model, disabled, t, onChange }: ModelIconPickerProps): ReactNode {
  const id = useId()
  const [open, setOpen] = useState(false)
  const current = typeof model['icon'] === 'string' ? model['icon'] : ''
  const currentChoice = MODEL_ICON_CHOICES.find(choice => choice.id === current)
  const setIcon = (value: string): void => {
    const next = { ...model }
    if (value === '') Reflect.deleteProperty(next, 'icon')
    else next['icon'] = value
    onChange(next)
  }
  return <div className={styles['modelIconField']}>
    <span className={styles['modelIconPreview']} aria-hidden="true"><ModelBrandIcon model={model} size={26} /></span>
    <span className={styles['modelIconCopy']}>
      <span className={styles['modelIconLabel']}>{t('modelIcon')}</span>
    </span>
    <Menu open={open} portal autoFocus selectedId={current} onClose={() => { setOpen(false) }}
      items={[
        { id: '', label: t('modelIconAuto'), icon: <IconRefreshOutlineRegular size={16} /> },
        ...MODEL_ICON_CHOICES.map(choice => ({
          id: choice.id,
          label: choice.label,
          icon: <ProviderBrandIcon provider={choice.id} size={16} />,
        })),
      ]}
      onSelect={(value) => { setOpen(false); setIcon(value) }}
      anchor={<Button id={`${id}-model-icon`} variant="outline" size="sm" disabled={disabled}
        icon={<IconChevronDownOutlineRegular size={14} />}
        aria-haspopup="menu" aria-expanded={open}
        aria-label={`${t('modelIcon')}: ${currentChoice?.label ?? t('modelIconAuto')}`}
        onClick={() => { setOpen(value => !value) }}>{currentChoice?.label ?? t('modelIconAuto')}</Button>} />
  </div>
}
