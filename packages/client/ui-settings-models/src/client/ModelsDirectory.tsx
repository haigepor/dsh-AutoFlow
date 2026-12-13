/** Model-first catalog and provider navigation built from the shared settings snapshot. */
import { ModelsGuideLink } from './ModelsGuideLink.tsx'
import { useCallback, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Button, Input, Menu, SegmentedTabs, Switch, Tag, Tooltip, IconChevronDownOutlineRegular, IconEditOutlineRegular, IconPlusOutlineRegular, IconSearchOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DeepSeekModelDraft } from './DeepSeekModelsEditor.tsx'
import { directoryProtocol, modelDirectory, type ModelDirectoryGroup } from './model-directory.ts'
import { protocolLabel } from './protocol-label.ts'
import type { ModelsSettingsState, ProviderRow } from './store.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { ModelsKey } from './locales.ts'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { providerCopy } from './ModelsSection.tsx'
import { modelReasoningLevels } from './model-reasoning.ts'
import { ProviderBrandIcon } from './ProviderBrandIcon.tsx'
import { ModelBrandIcon } from './ModelBrandIcon.tsx'
import styles from './ModelsDirectory.module.css'

/** Compact notation keeps large capacities scannable; the exact token count stays visible. */
const compactCapacity = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const exactCapacity = new Intl.NumberFormat('en-US')

/** Whether one provider route currently serves models. */
function providerEnabled(group: ModelDirectoryGroup, schema: SettingsSchemaOperations): boolean {
  return group.row.entry.provider !== 'deepseek-official'
    || schema.getPath(group.profile, ['enabled']) !== false
}

/** Credential fact shown on one provider card. */
function providerStatus(row: ProviderRow, enabled: boolean): ModelsKey {
  if (!enabled) return 'providerDefaultOff'
  if (row.entry.provider === 'autoflow-codex') {
    if (row.accountAvailable === true) return 'accountSignedIn'
    return row.accountAvailable === false ? 'subscriptionNeedsLogin' : 'directoryAuthManaged'
  }
  if (row.entry.provider === 'deepseek-account') return 'accountSignedIn'
  if (row.credential?.configured === true) return 'credentialConfigured'
  if (row.credential?.configured === false && row.apiKeyEnv !== undefined) return 'credentialMissing'
  return row.apiKeyEnv !== undefined ? 'keyFallbackUnchecked' : 'directoryAuthManaged'
}

/** A single-model draft keeps the entire array to preserve sibling records on save. */
export interface ModelEditTarget {
  models: readonly DeepSeekModelDraft[]
  index: number
}

/** Views sharing one live model/provider snapshot. */
export type ModelsDirectoryTab = 'models' | 'providers' | 'subscription'

interface ModelsDirectoryProps extends Partial<PropsRenderSlots<'settings.models.subscription'>> {
  state: ModelsSettingsState
  schema: SettingsSchemaOperations
  t: (key: ModelsKey) => string
  onEdit: (row: ProviderRow, model?: ModelEditTarget) => void
  onRemove: (row: ProviderRow, model?: ModelEditTarget) => void
  removable: (row: ProviderRow) => boolean
  onRetry: () => void
  /** Toggle whether the built-in DeepSeek API route serves models. */
  onToggleProvider?: (row: ProviderRow, enabled: boolean) => Promise<void>
  tab?: ModelsDirectoryTab
  onTabChange?: (tab: ModelsDirectoryTab) => void
}

/**
 * Render searchable effective models and a separate provider management panel.
 * @param props - settings snapshot and existing editor actions.
 * @returns catalog tabs, filters, model table, and provider cards.
 */
export function ModelsDirectory({
  state, schema, t, onEdit, onRemove, removable, onRetry, onToggleProvider, tab: controlledTab, onTabChange, renderSlot,
}: ModelsDirectoryProps): ReactNode {
  const id = useId()
  const [localTab, setTab] = useState<ModelsDirectoryTab>('models')
  const tab = controlledTab ?? localTab
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [toggleBusy, setToggleBusy] = useState<string | null>(null)
  const [toggleFailure, setToggleFailure] = useState<string | undefined>(undefined)
  const addTrigger = useRef<HTMLButtonElement>(null)
  const allGroups = useMemo(() => modelDirectory(state.rows, state.namespaces, schema), [state.rows, state.namespaces, schema])
  // The direct DeepSeek API route is built in but off until its key exists.
  // Keep its provider card available for setup while leaving its catalog out
  // of the model directory and provider filter until it is usable.
  const catalogGroups = useMemo(() => allGroups.filter(group => providerEnabled(group, schema)), [allGroups, schema])
  const selected = allGroups.find(group => group.row.entry.provider === provider)
  const selectedId = selected?.row.entry.provider ?? ''
  const needle = query.trim().toLocaleLowerCase()
  const entries = useMemo(() => catalogGroups.flatMap(group =>
    group.models.map((model, index) => ({
      group, model, index,
      edit: () => { onEdit(group.row, { models: group.models, index }) },
      remove: () => { onRemove(group.row, { models: group.models, index }) },
    }))), [catalogGroups, onEdit, onRemove])
  const visible = entries.filter(({ group, model }) => (selectedId === '' || group.row.entry.provider === selectedId)
    && [model['id'], model['name']].some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(needle)))
  const onlyDefaultOff = entries.length === 0 && allGroups.some(group => group.row.entry.provider === 'deepseek-official'
    && !providerEnabled(group, schema))
  let emptyHint: ModelsKey = entries.length === 0 ? 'directoryEmptyHint' : 'directoryNoResultsHint'
  if (entries.length === 0 && onlyDefaultOff) emptyHint = 'directoryDefaultOffHint'
  if (selected?.row.entry.provider === 'deepseek-official' && !providerEnabled(selected, schema)) {
    emptyHint = 'directoryDefaultOffHint'
  }
  const editable = useMemo(() => allGroups.filter(group => group.editable), [allGroups])
  const toggleProvider = useCallback(async (group: ModelDirectoryGroup): Promise<void> => {
    if (onToggleProvider === undefined) return
    const enabled = providerEnabled(group, schema)
    setToggleBusy(group.row.entry.provider)
    setToggleFailure(undefined)
    try {
      await onToggleProvider(group.row, !enabled)
    } catch (error) {
      setToggleFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setToggleBusy(null)
    }
  }, [onToggleProvider, schema])
  const addModel = useCallback((group: ModelDirectoryGroup): void => {
    setAddOpen(false)
    // 菜单项会卸载，先将焦点还给持久入口，供弹窗记录并在取消后恢复。
    if (addTrigger.current !== null) focusWithoutRing(addTrigger.current)
    onEdit(group.row, { models: [...group.models, { id: '' }], index: group.models.length })
  }, [onEdit])
  const providers = useMemo(() => allGroups.map(group => ({
    group,
    toggle: () => { void toggleProvider(group) },
    edit: () => { onEdit(group.row) },
    remove: () => { onRemove(group.row) },
  })), [allGroups, toggleProvider, onEdit, onRemove])
  const search = useCallback((event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) }, [])
  const clearFilters = useCallback(() => { setQuery(''); setProvider('') }, [])
  const closeFilter = useCallback(() => { setFilterOpen(false) }, [])
  const toggleFilter = useCallback(() => { setFilterOpen(value => !value) }, [])
  const filterBy = useCallback((value: string) => { setProvider(value); setFilterOpen(false) }, [])
  const closeAdd = useCallback(() => { setAddOpen(false) }, [])
  const chooseProvider = useCallback((value: string) => {
    const group = editable.find(item => item.row.entry.provider === value)
    if (group !== undefined) addModel(group)
  }, [editable, addModel])
  const startAdding = useCallback(() => {
    if (selected?.editable === true) addModel(selected)
    else setAddOpen(value => !value)
  }, [selected, addModel])
  return <div className={styles['directory']} data-settings-content>
    <div className={styles['tabs']}>
      <SegmentedTabs value={tab} onChange={onTabChange ?? setTab} label={t('directoryNavigation')} variant="segmented" size="sm"
        items={[
          { value: 'models', label: t('modelDirectory'), id: `${id}-models`, panelId: `${id}-models-panel` },
          { value: 'providers', label: t('providers'), id: `${id}-providers`, panelId: `${id}-providers-panel` },
          { value: 'subscription', label: t('subscriptionTab'), id: `${id}-subscription`, panelId: `${id}-subscription-panel` },
        ]} />
    </div>
    <section role="tabpanel" id={`${id}-models-panel`} aria-labelledby={`${id}-models`} hidden={tab !== 'models'}>
      <div className={styles['catalogSurface']}>
        <div className={styles['filters']}>
          <Input className={styles['search'] as string} icon={<IconSearchOutlineRegular size={16} />}
            type="search" value={query} aria-label={t('searchModels')} placeholder={t('searchModels')}
            onChange={search} />
          <div className={styles['toolbarActions']}>
            <div className={styles['filter']}><span>{t('provider')}</span>
              <Menu open={filterOpen} portal autoFocus selectedId={selectedId} onClose={closeFilter}
                items={[{ id: '', label: t('allProviders') }, ...allGroups.map(group => ({ id: group.row.entry.provider, label: group.row.entry.displayName }))]}
                onSelect={filterBy}
                anchor={<Button variant="outline" size="sm" aria-label={t('filterProvider')} aria-haspopup="menu" aria-expanded={filterOpen}
                  onClick={toggleFilter}>{selected?.row.entry.displayName ?? t('allProviders')} <IconChevronDownOutlineRegular size={14} /></Button>} />
            </div>
            <Menu open={addOpen} portal autoFocus onClose={closeAdd}
              items={editable.map(group => ({ id: group.row.entry.provider, label: group.row.entry.displayName }))}
              onSelect={chooseProvider}
              anchor={<Button ref={addTrigger} variant="outline" size="sm" icon={<IconPlusOutlineRegular size={14} />}
                disabled={!state.writable || editable.length === 0 || state.status !== 'ready'}
                aria-haspopup="menu" aria-expanded={addOpen} onClick={startAdding}>
                {t('addModel')}</Button>} />
          </div>
        </div>
        {allGroups.filter(group => group.row.catalogError !== undefined).map(group => <div role="alert" className={styles['hint']} key={group.row.entry.provider}>
          {group.row.entry.displayName}: {group.row.catalogError}
          <Button variant="ghost" size="sm" disabled={state.status !== 'ready'} onClick={onRetry}>{t('retry')}</Button></div>)}
        <div className={styles['tableScroll']}>
          <table className={styles['table']} aria-label={t('modelDirectory')}>
            <thead><tr><th scope="col">{t('directoryModel')}</th><th scope="col">{t('provider')}</th><th scope="col">{t('directoryProtocol')}</th><th scope="col">{t('directoryCapabilities')}</th><th scope="col">{t('contextWindow')}</th><th scope="col">{t('modelActions')}</th></tr></thead>
            <tbody>{visible.map(({ group, model, index, edit, remove }) => {
              const modelId = typeof model['id'] === 'string' ? model['id'] : ''
              const keepLast = group.row.entry.settingsNs === 'llm-pi-ai' && group.models.length === 1
              const disabled = !state.writable || state.status !== 'ready'
              const metadata = group.metadata.get(modelId)
              const protocol = directoryProtocol(group, schema)
              const protocolText = protocol === undefined ? undefined : protocolLabel(t, protocol)
              const input = model['inputModalities'] ?? model['input'] ?? metadata?.inputModalities ?? schema.getPath(group.profile, ['defaultInput'])
              const modalities = Array.isArray(input) ? input : []
              const reasoning = modelReasoningLevels(model, group.reasoning, metadata?.reasoning,
                group.row.entry.settingsNs === 'llm-deepseek').some(level => level !== 'off' && level !== 'none')
              const context = model['contextWindow'] ?? metadata?.contextWindow ?? schema.getPath(group.profile, ['defaultContextWindow'])
              return <tr key={`${group.row.entry.provider}:${modelId}:${String(index)}`}>
                <td><div className={styles['modelIdentity']}>
                  <span className={styles['modelBrand']} aria-hidden="true"><ModelBrandIcon model={{ id: modelId, name: model['name'], icon: model['icon'] }} size={18} /></span>
                  <div className={styles['modelText']}><span className={styles['modelName']}>{typeof model['name'] === 'string' ? model['name'] : modelId}</span>
                    <code>{modelId}</code></div>
                </div></td>
                <td><Tag tone="info" className={styles['providerTag']}>{group.row.entry.displayName}</Tag></td>
                <td>{protocolText === undefined ? <span className={styles['hint']}>{t('directoryProtocolUnknown')}</span>
                  : <span className={styles['protocolTag']} title={protocolText}>{protocolText}</span>}</td>
                <td><div className={styles['capabilities']}>
                  {modalities.includes('image') && <Tag tone="info">{t('modelInputImage')}</Tag>}
                  {modalities.includes('text') && <Tag tone="success">{t('modelInputText')}</Tag>}
                  {reasoning && <Tag tone="neutral" className={styles['reasoningTag']}>{t('directoryReasoning')}</Tag>}
                  {modalities.length === 0 && !reasoning && <span className={styles['hint']}>{t('directoryInherited')}</span>}
                </div></td>
                <td>{typeof context === 'number' ? <div className={styles['capacity']}>
                  <span>{compactCapacity.format(context)}</span><small>{exactCapacity.format(context)} {t('directoryTokens')}</small>
                </div> : <span className={styles['hint']}>{t('directoryInherited')}</span>}</td>
                <td>{group.editable ? <div className={styles['modelActions']}>
                  <Button variant="ghost" size="sm" icon={<IconEditOutlineRegular size={14} />} disabled={disabled}
                    aria-label={`${t('edit')} ${modelId}`} onClick={edit}>{t('edit')}</Button>
                  <Tooltip label={t(keepLast ? 'keepLastModel' : 'removeModel')} side="top" portal>
                    <Button className={styles['removeAction']} variant="ghost" size="sm" icon={<IconTrashOutlineRegular size={16} />}
                      disabled={disabled || keepLast} aria-label={`${t('removeModel')} ${modelId}`}
                      onClick={remove} />
                  </Tooltip>
                </div> : <span className={styles['hint']}>{t('directoryManaged')}</span>}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {visible.length === 0 && <div className={styles['empty']}><h3>{t(entries.length === 0 ? 'directoryEmpty' : 'directoryNoResults')}</h3>
          <p>{t(emptyHint)}</p>
          {entries.length > 0 && <Button variant="outline" onClick={clearFilters}>{t('clearFilters')}</Button>}</div>}
        <p className={styles['summary']} role="status">{t('directoryCount').replace('{shown}', String(visible.length)).replace('{total}', String(entries.length))}</p>
      </div>
    </section>
    <section role="tabpanel" id={`${id}-providers-panel`} aria-labelledby={`${id}-providers`} hidden={tab !== 'providers'}>
      <div className={`${styles['heading']} ${styles['catalogHeading']}`}>
        <div className={styles['catalogIntro']}>
          <div><h2>{t('providers')} <span className={styles['count']}>{allGroups.length}</span></h2>
            <p>{t('providerDirectoryHint')}</p></div>
        </div>
      </div>
      <div className={styles['providerGrid']}>{providers.map(({ group, toggle, edit, remove }) => {
        const { row } = group
        const enabled = providerEnabled(group, schema)
        const status = providerStatus(row, enabled)
        return <article className={styles['providerCard']} key={row.entry.provider} aria-labelledby={`${id}-${row.entry.provider}-name`}>
          <div className={styles['providerHeading']}>
            <span className={styles['providerBrand']} aria-hidden="true"><ProviderBrandIcon provider={row.entry.provider} size={24} /></span>
            <div className={styles['providerIdentity']}>
              <h3 id={`${id}-${row.entry.provider}-name`}>{row.entry.displayName}</h3>
              {row.entry.provider !== row.entry.displayName && <code>{row.entry.provider}</code>}
            </div>
            {row.entry.declared === true && <Tag tone="neutral">{t('customTag')}</Tag>}
          </div>
          <div className={styles['providerFacts']}>
            <p className={styles['providerModels']}>{t('providerModelCount').replace('{count}', String(group.models.length))}</p>
            <p className={styles['providerStatus']} data-state={status === 'credentialConfigured' || status === 'accountSignedIn' ? 'configured' : status === 'credentialMissing' ? 'missing' : 'managed'}>
              <span aria-hidden="true" />{t(status)}</p>
          </div>
          {row.entry.error !== undefined && <><p role="alert">{row.entry.error}</p><ModelsGuideLink t={t} /></>}
          {toggleFailure !== undefined && toggleBusy === null && row.entry.provider === 'deepseek-official'
            && <p role="alert">{toggleFailure}</p>}
          <div className={styles['providerActions']}>
            {row.entry.provider === 'deepseek-official' && onToggleProvider !== undefined && <Switch
              checked={enabled} loading={toggleBusy === row.entry.provider}
              label={`${t(enabled ? 'providerDisable' : 'providerEnable')} ${row.entry.displayName}`}
              disabled={state.status !== 'ready' || toggleBusy !== null}
              onChange={toggle}
            />}
            <Button variant="outline" size="sm" icon={<IconEditOutlineRegular size={14} />} data-provider-row disabled={state.status !== 'ready'} aria-label={providerCopy(t('editProvider'), row.entry)} onClick={edit}>{t('providerDetails')}</Button>
            {removable(row) && <Tooltip label={providerCopy(t(row.entry.provider === 'deepseek-official' ? 'resetProvider' : 'removeProvider'), row.entry)} portal>
              <Button className={styles['removeAction']} variant="ghost" size="sm" disabled={!state.writable || state.status !== 'ready'} icon={<IconTrashOutlineRegular size={16} />}
                aria-label={providerCopy(t(row.entry.provider === 'deepseek-official' ? 'resetProvider' : 'removeProvider'), row.entry)} onClick={remove} />
            </Tooltip>}
          </div>
        </article>
      })}</div>
    </section>
    <section role="tabpanel" id={`${id}-subscription-panel`} aria-labelledby={`${id}-subscription`} hidden={tab !== 'subscription'}>
      {tab === 'subscription' && (renderSlot === undefined ? <p className={styles['hint']}>{t('subscriptionMissing')}</p> : renderSlot('settings.models.subscription', {}))}
    </section>
  </div>
}
