/** Shared dialog frame for providers, catalog models and provider model drafts. */
import type { ReactNode } from 'react'
import { IconCloseOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsDirectory.module.css'

/**
 * Keep both model-entry flows on the same dialog size, chrome and scroll area.
 * @param props - Visibility, dismissal, localized copy, model form and its actions.
 * @returns The project's model editing dialog.
 */
export function ModelEditorDialog({ open, onClose, t, children, footer, provider = false }: {
  open: boolean
  onClose: () => void
  t: (key: ModelsKey) => string
  children: ReactNode
  footer?: ReactNode
  provider?: boolean
}): ReactNode {
  const title = t(provider ? 'providerDetails' : 'editModel')
  return <Modal open={open} onClose={onClose} title={title} headless surface="opaque" backdropBlur={false}
    closeOnBackdropClick={false} className={`${styles['editorDialog']} ${styles['modelDialog']} ${provider ? styles['providerDialog'] : ''}`}>
    <header className={styles['modelDialogHeader']}>
      <h2>{title}</h2>
      <Tooltip label={t('close')} portal>
        <button type="button" className={styles['modelDialogClose']} aria-label={t('close')} onClick={onClose}>
          <IconCloseOutlineRegular size={16} />
        </button>
      </Tooltip>
    </header>
    <div className={styles['modelDialogContent']}>{children}</div>
    {footer === undefined ? null : <footer className={styles['modelDialogFooter']}>{footer}</footer>}
  </Modal>
}
