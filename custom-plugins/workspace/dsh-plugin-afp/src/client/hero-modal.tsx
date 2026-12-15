/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Shared headless opaque Hero Modal wrapper aligned with SettingsPage's SkillDetailsDialog & ModelDialog. */
import type { KeyboardEventHandler, ReactNode } from 'react'

export interface HeroModalProps {
  open: boolean
  title: string
  description?: string | undefined
  closeLabel: string
  icon?: ReactNode | undefined
  badge?: ReactNode | undefined
  className?: string | undefined
  bodyClassName?: string | undefined
  footer?: ReactNode | undefined
  onClose: () => void
  onKeyDownCapture?: KeyboardEventHandler<HTMLDivElement> | undefined
  closeDisabled?: boolean | undefined
  children: ReactNode
}

/** @param React Shared React runtime. @param ui Shared DSH primitives. @returns Hero-styled headless opaque modal component. */
export function createHeroModal(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
) {
  const { Modal } = ui

  return function HeroModal({
    open,
    title,
    description,
    closeLabel,
    icon,
    badge,
    className = '',
    bodyClassName = '',
    footer,
    onClose,
    onKeyDownCapture,
    closeDisabled = false,
    children,
  }: HeroModalProps) {
    if (!Modal || !open) return null

    return <Modal
      open={open}
      headless
      surface="opaque"
      title={title}
      onClose={onClose}
      {...(onKeyDownCapture ? { onKeyDownCapture } : {})}
      className={className ? `afp-hero-modal ${className}` : 'afp-hero-modal'}>
      <header className="afp-dialog-hero">
        {icon ? <span className="afp-dialog-hero-icon" aria-hidden="true">{icon}</span> : null}
        <div className="afp-dialog-hero-copy">
          <div className="afp-dialog-hero-title">
            <h2>{title}</h2>
            {badge}
          </div>
          {description ? <p>{description}</p> : null}
        </div>
        <button
          type="button"
          className="afp-dialog-hero-close"
          aria-label={closeLabel}
          disabled={closeDisabled}
          onClick={onClose}>
          {ui.IconCloseOutlineRegular ? <ui.IconCloseOutlineRegular size={14} /> : '×'}
        </button>
      </header>
      <div className={bodyClassName ? `afp-dialog-hero-body ${bodyClassName}` : 'afp-dialog-hero-body'}>
        {children}
      </div>
      {footer ? <footer className="afp-dialog-hero-footer">{footer}</footer> : null}
    </Modal>
  }
}
