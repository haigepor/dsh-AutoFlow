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
  readonly view?: 'page' | 'summary'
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
  const [loadFailed, setLoadFailed] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  // The catalog is read when the menu first opens, so an unused section costs nothing.
  useEffect(() => {
    if (!open || models !== null) return
    let live = true
    void listModels().then(
      (list) => { if (live) setModels(list) },
      () => { if (live) setLoadFailed(true) },
    )
    return () => { live = false }
  }, [open, models, listModels])

  const save = useCallback((next: Choice) => {
    setOpen(false)
    setSaveFailed(false)
    void saveChoice(next).catch(() => { setSaveFailed(true) })
  }, [saveChoice])

  const selectedId = choice.provider === '' && choice.model === ''
    ? FOLLOW_ID
    : `${choice.provider}\u0000${choice.model}`
  const items = [
    { id: FOLLOW_ID, label: copy.followSession },
    ...(models ?? []).map(model => ({ id: model.id, label: model.label })),
  ]

  if (props.view === 'summary') return copy.description
  const current = selectedId === FOLLOW_ID ? copy.followSession : selectedId.replace('\u0000', ' · ')
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px 24px', padding: '16px 0' }}>
      <div style={{ flex: '1 1 280px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <div style={{ fontSize: 14, lineHeight: '22px' }}>{copy.title}</div>
        <div style={{ marginTop: 4, color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: '18px' }}>
          {copy.description}
        </div>
        {open && models === null && !loadFailed && <div role="status">{copy.loading}</div>}
        {saveFailed && <div role="alert">{copy.saveFailed}</div>}
      </div>
      <div style={{ marginInlineStart: 'auto', maxWidth: '100%', minWidth: 0 }}>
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
            <ui.Button
              variant="outline" size="sm"
              aria-label={copy.choose + ' · ' + current}
              title={current}
              style={{ maxWidth: '100%' }}
              aria-haspopup='menu'
              aria-expanded={open}
              onClick={() => {
                setSaveFailed(false)
                setLoadFailed(false)
                setOpen(value => !value)
              }}
            >
              <span style={{ maxWidth: 'min(260px, 45vw)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {current}
              </span>
              <ui.IconChevronDownOutlineRegular aria-hidden="true" />
            </ui.Button>
          )}
        />
      </div>
    </div>
  )
}
