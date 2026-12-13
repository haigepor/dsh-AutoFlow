/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Shared menu-backed select control aligned with Visual Curator's SelectField. */

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

/** @param React Shared React runtime. @param ui Shared DSH primitives. @returns Stable menu-backed select control. */
export function createSelectField(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Menu, Button } = ui
  return function SelectField({
    label,
    value,
    options,
    displayValue,
    disabled = false,
    className = '',
    menuClassName = '',
    matchAnchorWidth = true,
    onChange,
  }: {
    label: string
    value: string
    options: readonly SelectOption[]
    displayValue?: string
    disabled?: boolean
    className?: string
    menuClassName?: string
    matchAnchorWidth?: boolean
    onChange(value: string): void
  }) {
    const [open, setOpen] = React.useState(false)
    const trigger = React.useRef<HTMLButtonElement>(null)
    const active = options.find(option => option.value === value)
    const text = displayValue ?? active?.label ?? label
    return <Menu
      className={className ? `afp-select ${className}` : 'afp-select'}
      listClassName={menuClassName ? `afp-menu ${menuClassName}` : 'afp-menu'}
      open={open && !disabled}
      onClose={() => setOpen(false)}
      portal
      autoFocus
      selectedId={value}
      minWidthFromAnchor={matchAnchorWidth}
      items={options.map(option => ({ id: option.value, label: option.label, disabled: disabled || Boolean(option.disabled) }))}
      onSelect={next => { setOpen(false); onChange(next) }}
      anchor={<Button
        ref={trigger}
        type="button"
        className="afp-select-trigger"
        variant="outline"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open && !disabled}
        onClick={() => setOpen(current => !current)}
        onKeyDown={event => {
          if (!open && !disabled && event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}>
        <span>{text}</span>
        {ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={12} /> : null}
      </Button>}
    />
  }
}
