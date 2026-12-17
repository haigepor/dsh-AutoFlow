/** Shared labelled selectors for skills filters and dialog fields. */
import { useCallback, useState } from 'react'
import { Button, IconChevronDownOutlineRegular, IconDownloadOutlineRegular, IconFolderOpenOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './SkillSettings.module.css'

/** Select an explicit option through the shared, portaled Menu.
 * @param props - visible field label, selected identity, choices and selection callback.
 * @returns accessible menu anchor and options.
 */
export function SkillChoice({
  label,
  value,
  items,
  onChange,
  showLabel = false,
  pathKind,
  disabled = false,
}: {
  label: string
  value: string
  items: { id: string; label: string }[]
  onChange: (id: string) => void
  showLabel?: boolean
  pathKind?: 'workspace' | 'directory'
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const handleSelect = useCallback((id: string) => {
    onChange(id)
    setOpen(false)
  }, [onChange])
  const handleClose = useCallback(() => { setOpen(false) }, [])
  const handleToggle = useCallback(() => { setOpen(current => !current) }, [])
  const current = items.find(item => item.id === value)
  const fullName = current?.label ?? label
  const parts = fullName.split(/[\\/]/).filter(Boolean)
  let displayName = fullName
  if (pathKind && current?.id && parts.length > 1) {
    displayName = parts.slice(pathKind === 'workspace' ? -1 : -2).join('/')
  }
  return (
    <Menu
      open={open}
      portal
      minWidthFromAnchor
      className={css.choiceAnchor}
      listClassName={css.choiceMenu}
      items={items}
      selectedId={value}
      onSelect={handleSelect}
      onClose={handleClose}
      anchor={
        <Button
          variant="outline"
          className={css.choice ?? ''}
          aria-label={label}
          aria-description={pathKind ? fullName : undefined}
          title={pathKind ? label + ' · ' + fullName : undefined}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled || items.length === 0}
          onClick={handleToggle}
        >
          {pathKind === 'workspace' && <IconFolderOpenOutlineRegular size={15} aria-hidden="true" />}
          {pathKind === 'directory' && <IconDownloadOutlineRegular size={15} aria-hidden="true" />}
          {showLabel ? <span className={css.choiceLabel}>{label}</span> : null}
          <span className={css.choiceValue}>{displayName}</span>
          <IconChevronDownOutlineRegular size={14} />
        </Button>
      }
    />
  )
}
