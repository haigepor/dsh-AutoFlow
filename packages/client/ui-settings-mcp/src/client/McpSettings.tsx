/** Manage configured MCP servers and review discovery presets before saving. */
import { useCallback, useEffect, useMemo, useId, useState, type ChangeEvent } from 'react'
import {
  Button,
  FieldHelp,
  IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCodeOutlineRegular,
  IconChevronDownOutlineRegular,
  Menu,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Input,
  SegmentedTabs,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { McpSettingsProps } from './contract.ts'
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
type SourceMode = 'curated' | 'registry'

type Section = 'servers' | 'discover'
const phases = ['connected', 'connecting', 'reconnecting', 'waiting-authorization', 'failed', 'stopped', 'disabled'] as const
const categoryLabels = {
  all: 'catalogAll', dev: 'catalogDev', productivity: 'catalogProductivity', design: 'catalogDesign', data: 'catalogData',
} as const
const authLabels = { none: 'catalogBadgeFree', oauth: 'catalogBadgeOauth', key: 'catalogBadgeKey' } as const
const titles = { list: 'title', create: 'newTitle', detail: 'editTitle' } as const

function McpServerRow({ server, busy, t, onOpen, onSetEnabled }: {
  server: McpServerRow
  busy: string | null
  t: McpSettingsProps['t']
  onOpen: (id: McpServerRow['id']) => void
  onSetEnabled: McpSettingsProps['setEnabled']
}) {
  const handleOpen = useCallback(() => { onOpen(server.id) }, [onOpen, server.id])
  const handleToggle = useCallback((enabled: boolean) => { void onSetEnabled(server.id, enabled) }, [onSetEnabled, server.id])
  return (
    <div className={css.row} data-mcp-server-card>
      <span className={css.catalogIcon} aria-hidden="true"><McpBrandIcon id={server.serverName.toLowerCase()} size={22} /></span>
      <button className={css.rowMain} type="button" aria-label={t('openServer', { name: server.serverName })} onClick={handleOpen}>
        <span className={css.rowTitle}>
          <span className={css.serverName}>{server.serverName}</span>
          <span className={css.phase} data-phase={server.phase}>{t(`phase.${server.phase}`)}</span>
        </span>
        <span className={css.serverMeta}>
          <span>{t(server.transport === 'stdio' ? 'stdio' : 'http')}</span>
          <span>{t('toolCount', { count: server.tools.length })}</span>
        </span>
      </button>
      <Switch checked={server.enabled} label={t('enableServer', { name: server.serverName })} disabled={server.readOnly || busy !== null}
        loading={busy === server.id} onChange={handleToggle} />
      <IconChevronRightOutlineRegular size={16} className={css.serverCue} aria-hidden="true" />
    </div>
  )
}

/** @param props - registered callbacks, resources, locale and operation state. @returns the selected list or editor. */
export function McpSettings(props: McpSettingsProps) {
  const { t, useResource, useStore, actions, refresh, create, update, restartServer, setEnabled } = props
  const [section, setSection] = useState<Section>('servers')
  const [serverQuery, setServerQuery] = useState('')
  const [phase, setPhase] = useState('all')
  const [menuOpen, setMenuOpen] = useState(false)
  const id = useId()
  const busy = useStore(state => state.busy)
  const restartRequired = useStore(state => state.restartRequired)
  const [view, setView] = useState<
    | { kind: 'list' }
    | { kind: 'create'; preset?: McpServerDraft }
    | { kind: 'detail'; id: McpServerRow['id'] }
  >({ kind: 'list' })
  const [jsonOpen, setJsonOpen] = useState(false)
  const [sourceMode, setSourceMode] = useState<SourceMode>('curated')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CatalogFilter>('all')
  const [registryQuery, setRegistryQuery] = useState('')
  const [request, setRequest] = useState({ term: '' })
  const [registry, setRegistry] = useState<'loading' | 'failed' | OfficialRegistryServer[]>('loading')
  const discovering = section === 'discover'
  const showRegistry = discovering && sourceMode === 'registry'
  const search = useCallback(() => { setRequest({ term: registryQuery.trim() }) }, [registryQuery])
  useEffect(() => {
    if (!showRegistry) return
    const controller = new AbortController()
    setRegistry('loading')
    void searchOfficialMcpRegistry(request.term, controller.signal).then(
      (items) => { if (!controller.signal.aborted) setRegistry(items) },
      () => { if (!controller.signal.aborted) setRegistry('failed') },
    )
    return () => { controller.abort() }
  }, [showRegistry, request])
  const list = useResource<'mcp-servers'>('dsh-resource://mcp-servers/list')
  const detail = useResource<'mcp-server'>(view.kind === 'detail' ? `dsh-resource://mcp-server/${encodeURIComponent(view.id)}` : '')
  const back = useCallback(() => { setView({ kind: 'list' }) }, [])
  const editQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setQuery(event.currentTarget.value) }, [])
  const editServerQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setServerQuery(event.currentTarget.value) }, [])
  const editRegistryQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setRegistryQuery(event.currentTarget.value) }, [])
  const restart = useCallback(() => { actions.confirmRestart(true) }, [actions])
  const showJson = useCallback(() => { setJsonOpen(true) }, [])
  const closeJson = useCallback(() => { setJsonOpen(false) }, [])
  const addServer = useCallback(() => { setView({ kind: 'create' }) }, [])
  const closeMenu = useCallback(() => { setMenuOpen(false) }, [])
  const toggleMenu = useCallback(() => { setMenuOpen(open => !open) }, [])
  const openServer = useCallback((serverId: McpServerRow['id']) => { setView({ kind: 'detail', id: serverId }) }, [])
  const row = detail.value
  const servers = list.value?.servers ?? []
  const installedByName = useMemo(() => {
    const map = new Map<string, McpServerRow>()
    for (const server of servers) map.set(server.serverName.toLowerCase(), server)
    return map
  }, [servers])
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
  const filterItems = discovering
    ? [{ id: 'curated', label: t('catalogTabCurated') }, { id: 'registry', label: t('catalogTabRegistry') }]
    : [{ id: 'all', label: t('allStates') }, ...phases.map(value => ({ id: value, label: t(`phase.${value}`) }))]
  const selected = discovering ? sourceMode : phase
  const updateFilter = useCallback((value: string): void => {
    setMenuOpen(false)
    if (!discovering) setPhase(value)
    else if (value === 'curated' || value === 'registry') setSourceMode(value)
  }, [discovering])
  const selectSection = useCallback((value: Section): void => {
    setMenuOpen(false)
    setSection(value)
  }, [])
  const openDiscover = useCallback(() => {
    setMenuOpen(false)
    setSection('discover')
  }, [])
  const reload = useCallback((): void => {
    refresh()
    if (showRegistry) search()
  }, [refresh, showRegistry, search])
  const handleCreate = useCallback(async (draft: McpServerDraft, enabled: boolean) => {
    const saved = await create(draft, enabled)
    if (saved) { setSection('servers'); setServerQuery(''); setPhase('all'); back() }
    return saved
  }, [create, back])
  const rowId = row?.id
  const handleRestartServer = useCallback(() => {
    if (rowId !== undefined) void restartServer(rowId)
  }, [restartServer, rowId])
  const handleUpdate = useCallback(async (draft: McpServerDraft, _enabled: boolean, revision: string) => {
    if (rowId === undefined) return false
    const saved = await update(rowId, draft, revision)
    if (saved) back()
    return saved
  }, [update, rowId, back])
  const term = serverQuery.trim().toLowerCase()
  const matches = servers.filter(server => (phase === 'all' || server.phase === phase) && server.serverName.toLowerCase().includes(term))
  const openEntry = (entry: McpCatalogEntry | OfficialRegistryServer): void => {
    const existing = installedByName.get(entry.id.toLowerCase())
    if (existing !== undefined) {
      setView({ kind: 'detail', id: existing.id })
      return
    }
    if (!list.value) return
    const preset = 'namespace' in entry
      ? buildRegistryDraft(entry, list.value.defaults)
      : buildCatalogDraft(entry, list.value.defaults)
    setView({ kind: 'create', preset })
  }
  const renderEntry = (entry: McpCatalogEntry | OfficialRegistryServer) => {
    const official = 'namespace' in entry
    const added = installedByName.has(entry.id.toLowerCase())
    const label = t(added ? 'catalogInstalled' : 'catalogInstall')
    const preview = official ? entry.preview : catalogEndpointPreview(entry)
    const description = official ? entry.description : t(entry.descriptionKey)
    const vendor = official ? [entry.namespace, entry.version].filter(Boolean).join(' · ') : entry.vendor
    const auth = official ? undefined : t(authLabels[entry.authMode])
    const transport = t(entry.transport === 'stdio' ? 'stdio' : 'http')
    return <button type="button" key={official ? vendor + '/' + entry.id : entry.id} className={`${css.row} ${css.entry}`}
      disabled={busy !== null || !list.value} onClick={() => { openEntry(entry) }}
      aria-label={label + ' ' + entry.title} aria-description={[auth, vendor, transport, description].filter(Boolean).join(' · ')}
      data-mcp-catalog-card={official ? undefined : entry.id} data-mcp-registry-card={official ? entry.id : undefined}>
      <span className={css.catalogIcon} aria-hidden="true"><McpBrandIcon id={official ? 'generic' : entry.id} size={22} /></span>
      <span className={css.entrySummary}>
        <span className={css.rowTitle}>
          <span className={css.serverName}>{entry.title}</span>
          {auth && <span className={css.phase}>{auth}</span>}
        </span>
        <span className={css.serverMeta} title={preview}>
          <span>{vendor}</span>
          <span>{transport}</span>
        </span>
      </span>
      <span className={css.entryAction} data-added={added}>
        {added ? <IconCheckOutlineRegular size={14} /> : <IconPlusOutlineRegular size={14} />}
        {label}
      </span>
      {description && <span className={css.rowMeta}>{description}</span>}
    </button>
  }

  function renderServers() {
    if (!list.value) return null
    if (!servers.length) return <div className={css.empty}>
      <h2>{t('emptyTitle')}</h2><p>{t('emptyDetail')}</p>
      <Button variant="outline" onClick={openDiscover}>{t('discover')}</Button>
    </div>
    if (!matches.length) return <div className={css.empty}>{t('noMatches')}</div>
    return matches.map(server => (
      <McpServerRow key={server.id} server={server} busy={busy} t={t} onOpen={openServer} onSetEnabled={setEnabled} />
    ))
  }

  function renderDiscovery() {
    if (showRegistry) {
      if (registry === 'loading') return <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton /></div>
      if (registry === 'failed') return <div className={css.notice} role="alert">
        {t('registryLoadFailed')}<Button size="sm" variant="outline" onClick={search}>{t('retry')}</Button>
      </div>
      return registry.length ? registry.map(renderEntry) : <div className={css.empty}>{t('registryEmpty')}</div>
    }
    return <>
      <div className={css.catalogFilters} role="group" aria-label={t('catalogTitle')}>
        {(['all', 'dev', 'productivity', 'design', 'data'] as const).map(item => (
          <button key={item} type="button" className={css.catalogFilterBtn} aria-pressed={category === item}
            onClick={() => { setCategory(item) }}>{t(categoryLabels[item])}</button>
        ))}
      </div>
      {filteredCatalog.length ? filteredCatalog.map(renderEntry) : <div className={css.empty}>{t('catalogEmpty')}</div>}
    </>
  }

  return <section className={css.section} data-mcp-settings>
    <header className={css.header} data-settings-page-header>
      <h1>{t(titles[view.kind])}</h1>
      <div className={css.headerActions}>
        {view.kind === 'list' ? <>
          <Button variant="outline" size="sm" disabled={busy !== null} aria-label={t('refresh')} icon={<IconRefreshOutlineRegular />} onClick={reload} />
          <Button variant="outline" size="sm" disabled={busy !== null || !list.value}
            icon={<IconCodeOutlineRegular />} onClick={showJson}>{t('jsonOpen')}</Button>
          <Button variant="primary" size="sm" disabled={busy !== null || !list.value}
            icon={<IconPlusOutlineRegular />} onClick={addServer}>{t('add')}</Button>
        </> : <Button variant="outline" size="sm" disabled={busy !== null} icon={<IconChevronLeftOutlineRegular />} onClick={back}>{t('back')}</Button>}
      </div>
    </header>
    {restartRequired && <div className={css.notice} role="status">
      {t('pending')}<Button variant="outline" size="sm" disabled={busy !== null} onClick={restart}>{t('restartApp')}</Button>
    </div>}
    {list.status === 'failed' || (view.kind === 'detail' && detail.status === 'failed') ? <div className={css.notice} role="alert">{t('loadFailed')}<Button size="sm" onClick={refresh}>{t('retry')}</Button></div> : null}
    {view.kind === 'list' ? <>
      <div className={css.introduction} data-mcp-introduction>
        <div><div className={css.introTitle}><h2>{t('introTitle')}</h2>
          <FieldHelp title={t('introTitle')} text={t('introHelp')} label={t('introHelpLabel')} closeLabel={t('close')} />
        </div><p className={css.intro}>{t('intro')}</p></div>
      </div>
      <div className={css.tabsWrap}>
        <SegmentedTabs<Section> value={section} onChange={selectSection} label={t('title')} size="sm" variant="segmented"
          items={[
            { value: 'servers', label: t('installedTitle'), id: id + '-servers', panelId: id + '-panel' },
            { value: 'discover', label: t('discover'), id: id + '-discover', panelId: id + '-panel' },
          ]} />
      </div>
      <div className={css.list} role="tabpanel" id={id + '-panel'} aria-labelledby={id + '-' + section}>
        <div className={css.toolbar} data-discovery={discovering || undefined}>
          {showRegistry ? (
            <form className={css.search} onSubmit={(event) => { event.preventDefault(); search() }}>
              <Input icon={<IconSearchOutlineRegular size={16} />} value={registryQuery} minLength={3}
                placeholder={t('registrySearchPlaceholder')} aria-label={t('registrySearchPlaceholder')} onChange={editRegistryQuery} />
              <Button type="submit" variant="outline" size="sm" disabled={registry === 'loading'}>{t('registrySearchAction')}</Button>
            </form>
          ) : (
            <div className={css.search}>
              <Input icon={<IconSearchOutlineRegular size={discovering ? 16 : 14} />} value={discovering ? query : serverQuery}
                placeholder={t('catalogSearchPlaceholder')} aria-label={t('catalogSearchPlaceholder')}
                onChange={discovering ? editQuery : editServerQuery} />
            </div>
          )}
          <Menu open={menuOpen} portal minWidthFromAnchor items={filterItems} selectedId={selected}
            onClose={closeMenu} onSelect={updateFilter}
            anchor={<Button variant="outline" icon={discovering ? <IconSlidersTwoOutlineRegular size={16} /> : null}
              aria-haspopup="menu" aria-expanded={menuOpen} onClick={toggleMenu}>
              {filterItems.find(item => item.id === selected)?.label}<IconChevronDownOutlineRegular size={14} />
            </Button>} />
        </div>
        {showRegistry && <p className={css.intro}>{t('registryHint')}</p>}
        {list.value === undefined && list.status !== 'failed'
          ? <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton /></div>
          : discovering ? renderDiscovery() : renderServers()}
      </div>
    </> : view.kind === 'create' && list.value !== undefined ? <div className={css.panel}>
      <McpEditor key={view.preset?.serverName ?? 'create'} initial={view.preset ?? list.value.defaults} revision="" creating readOnly={false} busy={busy !== null} t={t} onCancel={back}
        onSave={handleCreate} />
    </div> : view.kind === 'detail' ? row === undefined ? detail.status !== 'failed'
      ? <div role="status" aria-label={t('loading')} aria-busy="true"><McpSkeleton detail /></div> : null : <div className={css.panel}>
      <div className={css.detailHeader}><div className={css.rowTitle}><h2>{row.serverName}</h2>{status(row)}</div>
        <Button variant="outline" disabled={!row.enabled || row.readOnly || busy !== null} icon={<IconRefreshOutlineRegular />} onClick={handleRestartServer}>{t('restartServer')}</Button></div>
      {row.phase === 'failed' ? <p className={css.notice} role="alert">{t('failedDetail')}</p> : null}
      <McpEditor key={row.id} initial={row.config} revision={row.revision} creating={false} readOnly={row.readOnly}
        busy={busy !== null} t={t} onCancel={back} onSave={handleUpdate} />
      <div className={css.tools}><h3>{t('tools')}</h3>{row.tools.length > 0 ? <ul>{row.tools.map(name => <li key={name}><code>{name}</code></li>)}</ul> : <p className={css.help}>{t('noTools')}</p>}</div>
    </div> : null}
    {jsonOpen ? <McpJsonDialog {...props} onClose={closeJson} /> : null}
  </section>
}
