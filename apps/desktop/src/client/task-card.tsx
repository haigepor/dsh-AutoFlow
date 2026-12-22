/** Render an isolated desktop reminder with the same controls and theme as the product window. */
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Button.tsx'
import { ICON_SYMBOLS, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/src/client/icons/index.tsx'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/base.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css'
import { taskCardClose, taskCardOpen, taskCardTokens } from '../task-card-theme.ts'
import css from './task-card.module.css'

const params = new URLSearchParams(location.search)
for (const name of taskCardTokens) {
  const value = params.get(name)
  if (value) document.body.style.setProperty(name, value)
}

const closeIcon = 'dsw-icon-close-outline-regular'
function closeCard() { location.href = taskCardClose }
function openCard() { location.href = taskCardOpen }

function TaskCard() {
  return <main className={css.card}>
    <svg width="0" height="0" aria-hidden="true" className={css.sprite}>
      <symbol id={closeIcon} viewBox="0 0 16 16" dangerouslySetInnerHTML={{ __html: ICON_SYMBOLS[closeIcon] }} />
    </svg>
    <header className={css.header}>
      <img alt="" width="20" height="20" src={params.get('icon') ?? undefined} />
      <span>{params.get('product')}</span>
      <span className={css.source}>{params.get('source')}</span>
      <Button size="sm" className={css.close} aria-label={params.get('close') ?? undefined}
        onClick={closeCard}>
        <IconCloseOutlineRegular />
      </Button>
    </header>
    <div className={css.content}>
      <strong className={css.message}>{params.get('message')}</strong>
      <Button size="sm" className={css.open} onClick={openCard}>
        {params.get('action')}
      </Button>
    </div>
  </main>
}

const container = document.getElementById('root')
if (!container) throw new Error('Desktop task card: missing root')
const root = createRoot(container)
flushSync(() => { root.render(<TaskCard />) })
window.addEventListener('pagehide', () => { root.unmount() }, { once: true })
