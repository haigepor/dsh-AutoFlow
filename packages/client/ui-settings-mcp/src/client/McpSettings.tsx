/** MCP settings list, curated Marketplace catalog, Official MCP Registry, and detail remain in the shared content column. */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Button,
  FieldHelp,
  IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCodeOutlineRegular,
  IconGlobeOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  Input,
  SegmentedTabs,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { McpMarketTabProps, McpSettingsProps, McpSurfaceProps } from './contract.ts'
import type { McpServerDraft, McpServerRow } from '../types.ts'
import { McpEditor } from './McpEditor.tsx'
import { McpSkeleton } from './McpSkeleton.tsx'
import { McpJsonDialog } from './McpJsonDialog.tsx'
import { McpBrandIcon } from './McpBrandIcons.tsx'
import {
  buildCatalogDraft,
  buildRegistryDraft,
  catalogEndpointPreview,
  MCP_MARKET_CATALOG,
  searchOfficialMcpRegistry,
  type McpCatalogCategory,
  type McpCatalogEntry,
  type OfficialRegistryServer,
} from './McpMarketCatalog.ts'
import css from './McpSettings.module.css'

type CatalogFilter = 'all' | McpCatalogCategory
type MarketSourceMode = 'curated' | 'registry'

/** @param props - registered callbacks, resources, locale and operation state. @returns list, new editor or server detail. */
export function McpSettings(props: McpSettingsProps) {
  return <McpSettingsView {...props} embedded={false} />
}

/** Embedded Marketplace MCP tab showing curated servers alongside installed MCP services.
 * @param props - registered callbacks, resources, locale and operation state.
 * @returns the MCP discovery and management view adapted for Marketplace.
 */
export function McpMarketTab(props: McpMarketTabProps) {
  return <McpSettingsView {...props} embedded />
}

function McpSettingsView(props: McpSurfaceProps & { readonly embedded: boolean }) {
  const { t, useResource, useStore, actions, refresh, embedded } = props
  const busy = useStore(state => state.busy)
  const restartRequired = useStore(state => state.restartRequired)
  const [view, setView] = useState<
    | { kind: 'list' }
    | { kind: 'create'; preset?: McpServerDraft }
    | { kind: 'detail'; id: McpServerRow['id'] }
  >({ kind: 'list' })
  const [jsonOpen, setJsonOpen] = useState(false)
  const [sourceMode, setSourceMode] = useState<MarketSourceMode>('curated')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CatalogFilter>('all')
  const [registryQuery, setRegistryQuery] = useState('')
  const [registryItems, setRegistryItems] = useState<OfficialRegistryServer[]>()
  const [registryLoading, setRegistryLoading] = useState(false)
  const [registryError, setRegistryError] = useState(false)
  const registryAbort = useRef<AbortController | null>(null)
  const sourceTabId = 'dsh-mcp-market-source'
  const list = useResource<'mcp-servers'>('dsh-resource://mcp-servers/list')
  const detail = useResource<'mcp-server'>(view.kind === 'detail' ? `dsh-resource://mcp-server/${encodeURIComponent(view.id)}` : '')
  const back = useCallback(() => { setView({ kind: 'list' }) }, [])
  const editQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setQuery(event.currentTarget.value) }, [])
  const editRegistryQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setRegistryQuery(event.currentTarget.value) }, [])
  const restart = useCallback(() => { actions.confirmRestart(true) }, [actions])
  const showJson = useCallback(() => { setJsonOpen(true) }, [])
  const addServer = useCallback(() => { setView({ kind: 'create' }) }, [])
  const row = detail.value
  const servers = list.value?.servers ?? []
  const installedByName = useMemo(() => {
    const map = new Map<string, McpServerRow>()
    for (const server of servers) map.set(server.serverName.toLowerCase(), server)
    return map
  }, [servers])
  const loadRegistry = useCallback((term: string): void => {
    registryAbort.current?.abort()
    const controller = new AbortController()
    registryAbort.current = controller
    setRegistryLoading(true)
    setRegistryError(false)
    void searchOfficialMcpRegistry(term, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setRegistryItems(items)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setRegistryError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setRegistryLoading(false)
      })
  }, [])
  useEffect(() => {
    if (embedded && sourceMode === 'registry' && registryItems === undefined && !registryLoading && !registryError) {
      loadRegistry(registryQuery)
    }
  }, [embedded, loadRegistry, registryError, registryItems, registryLoading, registryQuery, sourceMode])
  useEffect(() => () => { registryAbort.current?.abort() }, [])
  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase()
    return MCP_MARKET_CATALOG.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false
      if (q === '') return true
      const desc = t(entry.descriptionKey).toLowerCase()
      return entry.title.toLowerCase().includes(q)
        || entry.id.toLowerCase().includes(q)
        || entry.vendor.toLowerCase().includes(q)
        || desc.includes(q)
    })
  }, [category, query, t])
  const status = (server: McpServerRow) => <Tag tone={server.phase === 'connected' ? 'success' : server.phase === 'failed' ? 'danger' : 'neutral'}>{t(`phase.${server.phase}`)}</Tag>

  const retryRegistry = useCallback(() => { loadRegistry(registryQuery) }, [loadRegistry, registryQuery])
  const { setEnabled, create } = props
  const serverRows = useMemo(() => servers.map(server => ({
    server,
    toggle: (enabled: boolean) => { void setEnabled(server.id, enabled) },
  })), [servers, setEnabled])
  const onCatalogAction = useCallback((entry: McpCatalogEntry): void => {
    const existing = installedByName.get(entry.id.toLowerCase())
    if (existing !== undefined) {
      setView({ kind: 'detail', id: existing.id })
      return
    }
    const defaults = list.value?.defaults
    if (defaults === undefined) return
    const draft = buildCatalogDraft(entry, defaults)
    if (entry.quickInstall) {
      void create(draft, true)
      return
    }
    setView({ kind: 'create', preset: draft })
  }, [installedByName, list.value, create])
  const catalogRows = useMemo(() => filteredCatalog.map(entry => ({
    entry, select: () => { onCatalogAction(entry) },
  })), [filteredCatalog, onCatalogAction])

  const onRegistryAction = useCallback((item: OfficialRegistryServer): void => {
    const existing = installedByName.get(item.id.toLowerCase())
    if (existing !== undefined) {
      setView({ kind: 'detail', id: existing.id })
      return
    }
    const defaults = list.value?.defaults
    if (defaults === undefined) return
    setView({ kind: 'create', preset: buildRegistryDraft(item, defaults) })
  }, [installedByName, list.value])
  const registryRows = useMemo(() => registryItems?.map(item => ({
    item, select: () => { onRegistryAction(item) },
  })), [registryItems, onRegistryAction])

  return <section className={css.section} data-mcp-settings data-embedded={embedded ? 'true' : undefined}>
    {embedded ? (
      <div className={css.marketToolbar} data-mcp-market-bar>
        {view.kind === 'list' ? (
          <>
            <div className={css.marketToolbarLeft}>
              <SegmentedTabs
                value={sourceMode}
                onChange={setSourceMode}
                size="sm"
                label={t('catalogTitle')}
                items={[
                  { value: 'curated', label: t('catalogTabCurated'), id: `${sourceTabId}-curated`, panelId: `${sourceTabId}-panel` },
                  { value: 'registry', label: t('catalogTabRegistry'), id: `${sourceTabId}-registry`, panelId: `${sourceTabId}-panel` },
                ]}
              />
              {sourceMode === 'curated' ? (
                <div className={css.marketSearch}>
                  <Input
                    icon={<IconSearchOutlineRegular size={14} />}
                    value={query}
                    placeholder={t('catalogSearchPlaceholder')}
                    aria-label={t('catalogSearchPlaceholder')}
                    onChange={editQuery}
                  />
                </div>
              ) : (
                <form
                  className={css.registrySearchForm}
                  onSubmit={(event) => {
                    event.preventDefault()
                    loadRegistry(registryQuery)
                  }}
                >
                  <Input
                    icon={<IconSearchOutlineRegular size={14} />}
                    value={registryQuery}
                    placeholder={t('registrySearchPlaceholder')}
                    aria-label={t('registrySearchPlaceholder')}
                    onChange={editRegistryQuery}
                  />
                  <Button type="submit" variant="outline" size="sm" disabled={registryLoading}>
                    {t('registrySearchAction')}
                  </Button>
                </form>
              )}
            </div>
            <div className={css.headerActions}>
              <Button variant="outline" size="sm" disabled={busy !== null} icon={<IconRefreshOutlineRegular />} onClick={restart}>{t('restartApp')}</Button>
              <Button variant="outline" size="sm" disabled={busy !== null || list.value === undefined}
                aria-label={t('jsonOpen')} icon={<IconCodeOutlineRegular />} onClick={showJson}>{t('jsonOpen')}</Button>
              <Button variant="primary" size="sm" disabled={busy !== null || list.value === undefined} icon={<IconPlusOutlineRegular />} onClick={addServer}>{t('add')}</Button>
            </div>
          </>
        ) : (
          <div className={css.header}>
            <h1>{t(view.kind === 'create' ? 'newTitle' : 'editTitle')}</h1>
            <Button variant="outline" size="sm" disabled={busy !== null} icon={<IconChevronLeftOutlineRegular />} onClick={back}>{t('back')}</Button>
          </div>
        )}
      </div>
    ) : (
      <>
        <header className={css.header} data-settings-page-header>
          <h1>{t(view.kind === 'create' ? 'newTitle' : view.kind === 'detail' ? 'editTitle' : 'title')}</h1>
          <div className={css.headerActions}>
            {view.kind === 'list' ? <><Button variant="outline" size="sm" disabled={busy !== null} icon={<IconRefreshOutlineRegular />} onClick={restart}>{t('restartApp')}</Button>
              <Button variant="outline" size="sm" disabled={busy !== null || list.value === undefined}
                aria-label={t('jsonOpen')} icon={<IconCodeOutlineRegular />} onClick={showJson}>{t('jsonOpen')}</Button>
              <Button variant="primary" size="sm" disabled={busy !== null || list.value === undefined} icon={<IconPlusOutlineRegular />} onClick={addServer}>{t('add')}</Button></>
              : <Button variant="outline" size="sm" disabled={busy !== null} icon={<IconChevronLeftOutlineRegular />} onClick={back}>{t('back')}</Button>}
          </div>
        </header>
        <div className={css.introduction} data-mcp-introduction>
          <div><div className={css.introTitle}><h2>{t('introTitle')}</h2>
            <FieldHelp title={t('introTitle')} text={t('introHelp')} label={t('introHelpLabel')} closeLabel={t('close')} />
          </div><p className={css.intro}>{t('intro')}</p></div>
        </div>
      </>
    )}
    {restartRequired ? <p className={css.notice} role="status">{t('pending')}</p> : null}
    {list.status === 'failed' || (view.kind === 'detail' && detail.status === 'failed') ? <div className={css.notice} role="alert">{t('loadFailed')}<Button size="sm" onClick={refresh}>{t('retry')}</Button></div> : null}
    {view.kind === 'list' ? <>
      {embedded && servers.length > 0 ? (
        <div className={css.installedSection}>
          <div className={css.catalogHeader}>
            <div className={css.catalogHeading}>
              <h2>{t('installedTitle')}</h2>
              <span className={css.catalogCount}>{servers.length}</span>
            </div>
          </div>
          <div className={css.installedGrid}>
            {serverRows.map(({ server, toggle }) => (
              <article
                className={css.installedCard}
                data-mcp-installed-card={server.serverName}
                data-mcp-disabled={!server.enabled ? 'true' : undefined}
                key={server.id}
              >
                <div className={css.catalogCardTop}>
                  <button
                    className={css.installedMain}
                    type="button"
                    aria-label={t('openServer', { name: server.serverName })}
                    onClick={() => { setView({ kind: 'detail', id: server.id }) }}
                  >
                    <span className={css.catalogIcon} aria-hidden="true">
                      <McpBrandIcon id={server.serverName.toLowerCase()} size={19} />
                    </span>
                    <span className={css.catalogHeadText}>
                      <span className={css.catalogTitleRow}>
                        <span className={css.serverName}>{server.serverName}</span>
                      </span>
                      <span className={css.catalogMeta}>
                        <span>{t(server.transport === 'stdio' ? 'stdio' : 'http')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t('toolCount', { count: server.tools.length })}</span>
                      </span>
                    </span>
                  </button>
                  <div className={css.installedEnd}>
                    <Switch
                      checked={server.enabled}
                      label={t('enableServer', { name: server.serverName })}
                      disabled={server.readOnly || busy !== null}
                      loading={busy === server.id}
                      onChange={toggle}
                    />
                  </div>
                </div>
                <div className={css.installedFooter}>
                  <span className={css.installedStatus} data-phase={server.phase}>
                    <span className={css.statusDot} aria-hidden="true" />
                    {t(`phase.${server.phase}`)}
                  </span>
                  <IconChevronRightOutlineRegular className={css.installedCue} size={13} aria-hidden="true" />
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : null}
      {embedded ? (
        <div id={`${sourceTabId}-panel`} role="tabpanel" aria-labelledby={`${sourceTabId}-${sourceMode}`} className={css.catalogSection}>
          {sourceMode === 'curated' ? (
            <>
              <div className={css.catalogHeader}>
                <div className={css.catalogHeading}>
                  <h2>{t('catalogTitle')}</h2>
                  <span className={css.catalogCount}>{filteredCatalog.length}</span>
                </div>
                <div className={css.catalogFilters} role="group" aria-label={t('catalogTitle')}>
                  {(['all', 'dev', 'productivity', 'design', 'data'] as const).map(item => (
                    <button
                      key={item}
                      type="button"
                      className={css.catalogFilterBtn}
                      aria-pressed={category === item}
                      onClick={() => { setCategory(item) }}
                    >
                      {t(
                        item === 'all'
                          ? 'catalogAll'
                          : item === 'dev'
                            ? 'catalogDev'
                            : item === 'productivity'
                              ? 'catalogProductivity'
                              : item === 'design'
                                ? 'catalogDesign'
                                : 'catalogData',
                      )}
                    </button>
                  ))}
                </div>
              </div>
              {filteredCatalog.length === 0 ? (
                <p className={css.catalogEmpty}>{t('catalogEmpty')}</p>
              ) : (
                <div className={css.catalogGrid}>
                  {catalogRows.map(({ entry, select }) => {
                    const existing = installedByName.get(entry.id.toLowerCase())
                    const actionLabel = existing !== undefined
                      ? t('catalogInstalled')
                      : entry.quickInstall
                        ? t('catalogInstall')
                        : entry.transport === 'streamable-http'
                          ? t('catalogConnect')
                          : t('catalogConfigure')
                    const authLabel = t(
                      entry.authMode === 'none'
                        ? 'catalogBadgeFree'
                        : entry.authMode === 'oauth'
                          ? 'catalogBadgeOauth'
                          : 'catalogBadgeKey',
                    )
                    return (
                      <article key={entry.id} className={css.catalogCard} data-mcp-catalog-card={entry.id}>
                        <div className={css.catalogCardTop}>
                          <div className={css.catalogIcon} aria-hidden="true">
                            <McpBrandIcon id={entry.id} size={19} />
                          </div>
                          <div className={css.catalogHeadText}>
                            <div className={css.catalogTitleRow}>
                              <h3>{entry.title}</h3>
                            </div>
                            <div className={css.catalogMeta}>
                              <span>{entry.vendor}</span>
                              <span aria-hidden="true">·</span>
                              <span>{t(entry.transport === 'stdio' ? 'stdio' : 'http')}</span>
                            </div>
                          </div>
                          <div className={css.catalogAction}>
                            <Button
                              size="sm"
                              variant={existing !== undefined ? 'ghost' : 'outline'}
                              disabled={busy !== null || list.value === undefined}
                              aria-label={`${actionLabel} ${entry.title}`}
                              icon={existing !== undefined ? <IconCheckOutlineRegular size={14} /> : undefined}
                              onClick={select}
                            >
                              {existing !== undefined ? t('catalogInstalled') : actionLabel}
                            </Button>
                          </div>
                        </div>
                        <p className={css.catalogDesc}>{t(entry.descriptionKey)}</p>
                        <div className={css.catalogCardFooter}>
                          <span className={css.catalogBadge} data-auth={entry.authMode}>{authLabel}</span>
                          <code className={css.catalogEndpoint} title={catalogEndpointPreview(entry)}>
                            {catalogEndpointPreview(entry)}
                          </code>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              <div className={css.catalogHeader}>
                <div className={css.catalogHeading}>
                  <IconGlobeOutlineRegular size={15} aria-hidden="true" />
                  <h2>{t('registryTitle')}</h2>
                  {registryItems !== undefined ? <span className={css.catalogCount}>{registryItems.length}</span> : null}
                </div>
                <span className={css.registryHint}>{t('registryHint')}</span>
              </div>
              {registryLoading ? (
                <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton /></div>
              ) : registryError ? (
                <div className={css.notice} role="alert">
                  {t('registryLoadFailed')}
                  <Button size="sm" variant="outline" onClick={retryRegistry}>{t('retry')}</Button>
                </div>
              ) : !registryItems?.length ? (
                <p className={css.catalogEmpty}>{t('registryEmpty')}</p>
              ) : (
                <div className={css.catalogGrid}>
                  {registryRows?.map(({ item, select }) => {
                    const existing = installedByName.get(item.id.toLowerCase())
                    const actionLabel = existing !== undefined
                      ? t('catalogInstalled')
                      : item.transport === 'streamable-http'
                        ? t('catalogConnect')
                        : t('catalogConfigure')
                    return (
                      <article key={`${item.namespace}/${item.id}`} className={css.catalogCard} data-mcp-registry-card={item.id}>
                        <div className={css.catalogCardTop}>
                          <div className={css.catalogIcon} aria-hidden="true">
                            <McpBrandIcon id="generic" size={19} />
                          </div>
                          <div className={css.catalogHeadText}>
                            <div className={css.catalogTitleRow}>
                              <h3>{item.title}</h3>
                            </div>
                            <div className={css.catalogMeta}>
                              <span>{item.namespace}</span>
                              {item.version ? <>
                                <span aria-hidden="true">·</span>
                                <span>{item.version}</span>
                              </> : null}
                            </div>
                          </div>
                          <div className={css.catalogAction}>
                            <Button
                              size="sm"
                              variant={existing !== undefined ? 'ghost' : 'outline'}
                              disabled={busy !== null || list.value === undefined}
                              aria-label={`${actionLabel} ${item.title}`}
                              icon={existing !== undefined ? <IconCheckOutlineRegular size={14} /> : undefined}
                              onClick={select}
                            >
                              {existing !== undefined ? t('catalogInstalled') : actionLabel}
                            </Button>
                          </div>
                        </div>
                        <p className={css.catalogDesc}>{item.description || item.preview}</p>
                        <div className={css.catalogCardFooter}>
                          <span className={css.catalogBadge} data-auth={item.transport === 'streamable-http' ? 'oauth' : item.envKeys.length > 0 ? 'key' : 'none'}>
                            {t(item.transport === 'stdio' ? 'stdio' : 'http')}
                          </span>
                          <code className={css.catalogEndpoint} title={item.preview}>{item.preview}</code>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>
      ) : null}
      {list.value === undefined && list.status !== 'failed' ? <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton /></div> : null}
      {!embedded && list.value?.servers.length === 0 ? <div className={css.empty}><h2>{t('emptyTitle')}</h2><p>{t('emptyDetail')}</p>
        <Button variant="outline" icon={<IconPlusOutlineRegular />} onClick={addServer}>{t('add')}</Button></div> : null}
      {!embedded ? <div className={css.list}>{serverRows.map(({ server, toggle }) => <div className={css.row} key={server.id}>
        <button className={css.rowMain} type="button" aria-label={t('openServer', { name: server.serverName })} onClick={() => { setView({ kind: 'detail', id: server.id }) }}>
          <div className={css.rowTitle}><span className={css.serverName}>{server.serverName}</span>{status(server)}</div>
          <div className={css.rowMeta}><span>{t(server.transport === 'stdio' ? 'stdio' : 'http')}</span><span>{t('toolCount', { count: server.tools.length })}</span></div>
        </button>
        <Switch checked={server.enabled} label={t('enableServer', { name: server.serverName })} disabled={server.readOnly || busy !== null} loading={busy === server.id} onChange={toggle} />
        <Button aria-label={t('openServer', { name: server.serverName })} onClick={() => { setView({ kind: 'detail', id: server.id }) }}><IconChevronRightOutlineRegular /></Button>
      </div>)}</div> : null}
    </> : view.kind === 'create' && list.value !== undefined ? <div className={css.panel}>
      <McpEditor key={view.preset?.serverName ?? 'create'} initial={view.preset ?? list.value.defaults} revision="" creating readOnly={false} busy={busy !== null} t={t} onCancel={back}
        onSave={async (draft, enabled) => { const saved = await props.create(draft, enabled); if (saved) back(); return saved }} />
    </div> : view.kind === 'detail' ? row === undefined ? detail.status !== 'failed'
      ? <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton detail /></div> : null : <div className={css.panel}>
      <div className={css.detailHeader}><div className={css.rowTitle}><h2>{row.serverName}</h2>{status(row)}</div>
        <Button variant="outline" disabled={!row.enabled || row.readOnly || busy !== null} icon={<IconRefreshOutlineRegular />} onClick={() => { void props.restartServer(row.id) }}>{t('restartServer')}</Button></div>
      {row.phase === 'failed' ? <p className={css.notice} role="alert">{t('failedDetail')}</p> : null}
      <McpEditor key={row.id} initial={row.config} revision={row.revision} creating={false} readOnly={row.readOnly}
        busy={busy !== null} t={t} onCancel={back} onSave={async (draft, _enabled, revision) => {
          const saved = await props.update(row.id, draft, revision)
          if (saved) back()
          return saved
        }} />
      <div className={css.tools}><h3>{t('tools')}</h3>{row.tools.length > 0 ? <ul>{row.tools.map(name => <li key={name}><code>{name}</code></li>)}</ul> : <p className={css.help}>{t('noTools')}</p>}</div>
    </div> : null}
    {jsonOpen ? <McpJsonDialog {...props} onClose={() => { setJsonOpen(false) }} /> : null}
  </section>
}
