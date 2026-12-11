/**
 * The next-message suggestion row: what the guess runs on today, and a menu
 * that replaces it. The first menu entry restores "follow the Session model";
 * every other entry pins one Host-catalog route for the whole deployment.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SettingsCopy } from './copy.ts'
import type { Choice, ModelOption } from './index.ts'

/** Injected face: the stored choice, the catalog, and the write path. */
export interface NextPromptSectionInjected {
  readonly readChoice: () => Choice
  readonly subscribeChoice: (listener: () => void) => () => void
  readonly listModels: () => Promise<readonly ModelOption[]>
  readonly saveChoice: (choice: Choice) => Promise<void>
  readonly copy: SettingsCopy
}

/** Stable menu id of the "follow the Session model" entry. */
const FOLLOW_ID = ''

/**
 * Render the suggestion-model row.
 * @param props - injected choice, catalog, and write path.
 * @returns the Settings section body.
 */
export function NextPromptSection(props: NextPromptSectionInjected): ReactNode {
  const { copy, readChoice, subscribeChoice, listModels, saveChoice } = props
  const choice = useSyncExternalStore(subscribeChoice, readChoice, readChoice)
  const [open, setOpen] = useState(false)
  const [models, setModels] = useState<readonly ModelOption[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The catalog is read when the menu first opens, so an unused section costs nothing.
  useEffect(() => {
    if (!open || models !== null) return
    let live = true
    void listModels().then((list) => { if (live) setModels(list) }, () => { if (live) setError(copy.loadFailed) })
    return () => { live = false }
  }, [open, models, listModels, copy.loadFailed])

  const save = useCallback((next: Choice) => {
    setOpen(false)
    setError(null)
    void saveChoice(next).catch(() => { setError(copy.saveFailed) })
  }, [saveChoice, copy.saveFailed])

  const selectedId = choice.provider === '' && choice.model === ''
    ? FOLLOW_ID
    : `${choice.provider}\u0000${choice.model}`
  const items = [
    { id: FOLLOW_ID, label: copy.followSession },
    ...(models ?? []).map(model => ({ id: model.id, label: model.label })),
  ]

  return (
    <div className={undefined} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div>{copy.title}</div>
        <div style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>{copy.description}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
          {selectedId === FOLLOW_ID ? copy.followSessionHint : selectedId.replace('\u0000', ' · ')}
        </span>
        <ui.Menu
          open={open}
          onClose={() => { setOpen(false) }}
          items={items}
          selectedId={selectedId}
          onSelect={(id) => {
            if (id === FOLLOW_ID) {
              save({ provider: '', model: '' })
              return
            }
            const [provider = '', model = ''] = id.split('\u0000')
            save({ provider, model })
          }}
          align='end'
          portal
          anchor={(
            <button
              type='button'
              aria-haspopup='menu'
              aria-expanded={open}
              onClick={() => {
                setError(null)
                setOpen(value => !value)
              }}
            >
              {copy.choose}
            </button>
          )}
        />
      </div>
      {open && models === null && error === null && (
        <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{copy.loading}</div>
      )}
      {error !== null && (
        <div role='alert' style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{error}</div>
      )}
    </div>
  )
}
