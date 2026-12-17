/** The workbench keeps image sourcing and direct crop drafts mounted across navigation. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createDirectCropPage, type DirectCropInvoke } from './direct-crop.tsx'
import { createCropSettings } from './crop-settings.tsx'
import { createImageStorageDialog } from './image-storage.tsx'
import type { ActionArgs, ConfigurationView } from './contract.ts'
import type { ConfigurationState } from './store.ts'
import type { VisionModelState } from './vision-models.ts'
import type { WallpaperBatchSidebar } from './wallpaper-batch-sidebar.tsx'
import type { WallpaperLiveConversation } from './wallpaper-live-conversation.ts'
import type { FollowSourcingExecution } from './transport.ts'
import type { sharedPreviewLoader } from './preview-loader.ts'
import type { WorkbenchText } from './workbench-locale.ts'
import { createSourcingPolicy } from './sourcing-policy.tsx'
import { createSourcingWorkbench } from './sourcing-workbench.tsx'

/** Crop settings sections reachable from the workbench and gallery picker. */
export type SettingsPanel = 'vision' | 'source' | 'image' | 'storage'

/** Workspace operations bound by the native client entry. */
export interface WorkbenchActions {
  directCrop: DirectCropInvoke
  followSourcingExecution?: FollowSourcingExecution
  liveConversation: WallpaperLiveConversation
  batchSidebar: WallpaperBatchSidebar | undefined
  reload(): Promise<void>
  getConfiguration(): ConfigurationView | undefined
  saveConfiguration(args: ActionArgs, beforeSave?: () => Promise<void>): Promise<void>
  saveCredential(ref: string, value: string): Promise<void>
  imageOptions(): Promise<unknown>
  loadVisionModels(): Promise<void>
  reloadVisionModels(): void
  openModelSettings(): void
  pickLocalReferences(kind: 'file' | 'folders', signal: AbortSignal, title: string): Promise<unknown>
  galleryRead(operation: string, args: ActionArgs, signal: AbortSignal, options?: { refresh?: boolean }): Promise<unknown>
}

/** Workbench shares supplied by the native slot and lazy entry. */
export interface WorkbenchProps extends PropsRenderFactories {
  useTaskTarget?<T>(select: (target: { operation: string; target: string } | undefined) => T): T
  useConfiguration<T>(select: (state: ConfigurationState) => T): T
  useVisionModels<T>(select: (state: VisionModelState) => T): T
  t: WorkbenchText
  logoImage: string
  actions: WorkbenchActions
}

type View = 'search' | 'skills' | 'direct' | 'policy' | 'settings'

/** @param React Shared React runtime. @param ui Shared controls. @param loadPreview Profile-owned preview loader. @returns The Visual Curator workbench. */
export function createWorkbench(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load) {
  const DirectCropPage = createDirectCropPage(React, ui)
  const Settings = createCropSettings(React, ui, loadPreview)
  const ImageStorageDialog = createImageStorageDialog(React, ui, loadPreview)
  const SourcingPolicy = createSourcingPolicy(React, ui)
  const { SourcingWorkspace } = createSourcingWorkbench(React, ui, loadPreview)
  const { Button, GlideHighlight, Menu, StateDot } = ui
  const navGroups = [
    {
      id: 'workspace',
      titleKey: 'sourcingNavGroupWorkspace' as const,
      items: [
        { view: 'search' as const, label: 'sourcingSearch' as const, Icon: ui.IconSearchOutlineRegular },
        { view: 'skills' as const, label: 'sourcingSkills' as const, Icon: ui.IconSkillOutlineRegular },
        { view: 'direct' as const, label: 'directCrop' as const, Icon: ui.IconEditOutlineRegular },
      ],
    },
    {
      id: 'manage',
      titleKey: 'sourcingNavGroupManage' as const,
      items: [
        { view: 'policy' as const, label: 'sourcingPolicy' as const, Icon: ui.IconShieldOutlineRegular },
        { view: 'settings' as const, label: 'settingsShort' as const, Icon: ui.IconSettingsOutlineRegular },
      ],
    },
  ]

  function WorkbenchSkeleton({ activeView, label }: { activeView: Exclude<View, 'policy'>; label: string }) {
    if (activeView === 'skills') {
      return <div className="vc-sourcing-page vc-workbench-skeleton" role="status" aria-label={label}>
        <div className="vc-workbench-skeleton-topbar" aria-hidden="true">
          <span className="vc-skeleton-fill vc-workbench-sk-heading" />
          <div className="vc-workbench-skeleton-actions">
            <span className="vc-skeleton-fill vc-workbench-sk-btn" />
            <span className="vc-skeleton-fill vc-workbench-sk-btn" />
          </div>
        </div>
        <div className="vc-workbench-skeleton-split" aria-hidden="true">
          <div className="vc-workbench-skeleton-list">
            {['k-1', 'k-2', 'k-3', 'k-4'].map(id => <div key={id} className="vc-workbench-skeleton-list-item">
              <span className="vc-skeleton-fill vc-sourcing-sk-title" />
              <span className="vc-skeleton-fill vc-sourcing-sk-line-short" />
            </div>)}
          </div>
          <div className="vc-workbench-skeleton-panel">
            <span className="vc-skeleton-fill vc-workbench-sk-heading" />
            <span className="vc-skeleton-fill vc-workbench-sk-field" />
            <span className="vc-skeleton-fill vc-workbench-sk-textarea" />
          </div>
        </div>
      </div>
    }
    if (activeView === 'direct') {
      return <div className="vc-sourcing-page vc-workbench-skeleton" role="status" aria-label={label}>
        <div className="vc-workbench-skeleton-topbar" aria-hidden="true">
          <span className="vc-skeleton-fill vc-workbench-sk-heading" />
          <div className="vc-workbench-skeleton-actions">
            <span className="vc-skeleton-fill vc-workbench-sk-btn" />
            <span className="vc-skeleton-fill vc-workbench-sk-btn" />
          </div>
        </div>
        <div className="vc-workbench-skeleton-table" aria-hidden="true">
          {['r-1', 'r-2', 'r-3', 'r-4', 'r-5'].map(id => <div key={id} className="vc-workbench-skeleton-row">
            <span className="vc-skeleton-fill vc-workbench-sk-cell-wide" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-pill" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-sm" />
            <span className="vc-skeleton-fill vc-workbench-sk-cell-sm" />
          </div>)}
        </div>
      </div>
    }
    if (activeView === 'settings') {
      return <div className="vc-sourcing-page vc-workbench-skeleton" role="status" aria-label={label}>
        <div className="vc-workbench-skeleton-topbar" aria-hidden="true">
          <span className="vc-skeleton-fill vc-workbench-sk-heading" />
        </div>
        <div className="vc-workbench-skeleton-filters" aria-hidden="true">
          <span className="vc-skeleton-fill vc-workbench-sk-tab" />
          <span className="vc-skeleton-fill vc-workbench-sk-tab" />
          <span className="vc-skeleton-fill vc-workbench-sk-tab" />
        </div>
        <div className="vc-workbench-skeleton-panel" aria-hidden="true">
          <span className="vc-skeleton-fill vc-workbench-sk-field" />
          <span className="vc-skeleton-fill vc-workbench-sk-field" />
          <span className="vc-skeleton-fill vc-workbench-sk-textarea" />
        </div>
      </div>
    }
    return <div className="vc-sourcing-page vc-workbench-skeleton" role="status" aria-label={label}>
      <div className="vc-workbench-skeleton-topbar" aria-hidden="true">
        <span className="vc-skeleton-fill vc-workbench-sk-heading" />
        <div className="vc-workbench-skeleton-actions">
          <span className="vc-skeleton-fill vc-workbench-sk-btn" />
          <span className="vc-skeleton-fill vc-workbench-sk-btn" />
          <span className="vc-skeleton-fill vc-workbench-sk-btn" />
        </div>
      </div>
      <div className="vc-workbench-skeleton-command" aria-hidden="true">
        <div className="vc-workbench-skeleton-input-row">
          <span className="vc-skeleton-fill vc-workbench-sk-input" />
          <span className="vc-skeleton-fill vc-workbench-sk-submit" />
        </div>
        <div className="vc-workbench-skeleton-chips">
          <span className="vc-skeleton-fill vc-workbench-sk-chip" />
          <span className="vc-skeleton-fill vc-workbench-sk-chip" />
          <span className="vc-skeleton-fill vc-workbench-sk-chip" />
          <span className="vc-skeleton-fill vc-workbench-sk-chip-sm" />
        </div>
      </div>
      <div className="vc-workbench-skeleton-filters" aria-hidden="true">
        <span className="vc-skeleton-fill vc-workbench-sk-tab" />
        <span className="vc-skeleton-fill vc-workbench-sk-tab" />
        <span className="vc-skeleton-fill vc-workbench-sk-tab" />
        <span className="vc-skeleton-fill vc-workbench-sk-tab" />
      </div>
      <ul className="vc-sourcing-results-grid" aria-hidden="true">
        {['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6'].map(id => <li key={id} className="vc-workbench-skeleton-card">
          <span className="vc-skeleton-fill vc-workbench-sk-media" />
          <div className="vc-workbench-skeleton-card-body">
            <span className="vc-skeleton-fill vc-workbench-sk-card-title" />
            <div className="vc-workbench-skeleton-card-meta">
              <span className="vc-skeleton-fill vc-workbench-sk-card-pill" />
              <span className="vc-skeleton-fill vc-workbench-sk-card-note" />
            </div>
          </div>
          <div className="vc-workbench-skeleton-card-footer">
            <span className="vc-skeleton-fill vc-workbench-sk-card-action" />
            <span className="vc-skeleton-fill vc-workbench-sk-card-dot" />
          </div>
        </li>)}
      </ul>
    </div>
  }

  return function Workbench({ useTaskTarget, useConfiguration, useVisionModels, actions, t, logoImage, renderFactorySlot }: WorkbenchProps) {
    const { configuration, loading, readError, saving, saveError } = useConfiguration(state => state)
    const [view, setView] = React.useState<View>('search')
    const destination = useTaskTarget?.(value => value)
    const [searchFocus, setSearchFocus] = React.useState<{ target: string }>()
    const [settingsPanel, setSettingsPanel] = React.useState<SettingsPanel>('vision')
    const [moreOpen, setMoreOpen] = React.useState(false)
    const [storageOpen, setStorageOpen] = React.useState(false)
    const [pointerInside, setPointerInside] = React.useState(false)
    const quietTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const [revision, setRevision] = React.useState(0)
    const [focusedBatch, setFocusedBatch] = React.useState<{ ownerScopeId: string; focus: { runId: string; token: number } }>()
    React.useEffect(() => () => { if (quietTimer.current !== undefined) clearTimeout(quietTimer.current) }, [])
    const focusRun = focusedBatch?.ownerScopeId === configuration?.ownerScopeId ? focusedBatch?.focus : undefined
    const refresh = () => { setRevision(value => value + 1); void actions.reload() }
    function openSettings(panel: SettingsPanel) {
      setSettingsPanel(panel)
      setView('settings')
    }

    function openCropBatch(runId: string) {
      if (!configuration) return
      setFocusedBatch(previous => ({ ownerScopeId: configuration.ownerScopeId, focus: { runId, token: (previous?.focus.token ?? 0) + 1 } }))
      setView('direct')
    }

    React.useEffect(() => {
      if (!configuration?.ownerScopeId || !destination) return
      if (destination.operation === 'search') {
        setView('search')
        setSearchFocus(destination)
      } else if (['crop', 'upload', 'import'].includes(destination.operation)) {
        setFocusedBatch(previous => ({ ownerScopeId: configuration.ownerScopeId,
          focus: { runId: destination.target, token: (previous?.focus.token ?? 0) + 1 } }))
        setView('direct')
      }
    }, [destination, configuration?.ownerScopeId])

    const visionReady = Boolean(configuration?.visionConfigured)

    return <div className="vc-page-frame"><section className="vc-workbench" aria-label={t('sourcingNavigation')}>
      <div className="vc-sourcing-frame">
        <div className="vc-sourcing-sidebar-viewport">
          <aside
            className={`vc-sourcing-sidebar${pointerInside ? '' : ' is-quiet-bars'}`}
            onPointerEnter={() => { if (quietTimer.current !== undefined) clearTimeout(quietTimer.current); setPointerInside(true) }}
            onPointerLeave={() => { quietTimer.current = setTimeout(() => setPointerInside(false), 1800) }}>
            <div className="vc-sourcing-brand">
              <img src={logoImage} alt="" width={26} height={26} draggable={false} />
              <div className="vc-brand-copy">
                <h1>{t('sourcingNavigation')}</h1>
                <span className="vc-brand-status">
                  <StateDot state={visionReady ? 'done' : 'idle'} />
                  <span>{t(visionReady ? 'configured' : 'unconfigured')}</span>
                </span>
              </div>
            </div>
            <nav aria-label={t('sourcingNavigation')} className="vc-sourcing-nav">
              {GlideHighlight ? <GlideHighlight className="vc-glide-highlight" rowSelector="[data-vc-nav-row]" clearOnSelector="h2" /> : null}
              {navGroups.map(group => <div key={group.id} className="vc-nav-group">
                <h2 className="vc-nav-group-title">{t(group.titleKey)}</h2>
                {group.items.map(({ view: item, label, Icon }) => <button key={item} type="button" data-vc-nav-row className="vc-sourcing-nav-item" aria-current={view === item ? 'page' : undefined} onClick={() => setView(item)}>
                  <span className="vc-sourcing-nav-icon" aria-hidden="true"><Icon size={16} /></span><span className="vc-sourcing-nav-label">{t(label)}</span>
                </button>)}
              </div>)}
            </nav>
            <footer className="vc-rail-footer">
              <button type="button" className="vc-rail-action" disabled={!configuration} onClick={() => setStorageOpen(true)}>
                <span className="vc-sourcing-nav-icon" aria-hidden="true"><ui.IconFolderOpenOutlineRegular size={16} /></span>
                <span className="vc-sourcing-nav-label">{t('imageStorageTitle')}</span>
              </button>
              <Menu className="vc-sourcing-more" listClassName="vc-menu" open={moreOpen} onClose={() => setMoreOpen(false)} portal autoFocus align="start" items={[
                { id: 'storage', label: t('imageStorageTitle'), icon: <ui.IconFolderOpenOutlineRegular size={14} />, disabled: !configuration },
                { id: 'refresh', label: t('refresh'), icon: <ui.IconRefreshOutlineRegular size={14} />, disabled: loading || saving },
                ...(configuration ? [{ type: 'separator' as const, id: 'vision-sep' }, { type: 'label' as const, id: 'vision-status', text: `${t('vision')} · ${t(configuration.visionConfigured ? 'configured' : 'unconfigured')}` }] : []),
              ]} onSelect={value => {
                setMoreOpen(false)
                if (value === 'storage') setStorageOpen(true)
                if (value === 'refresh') refresh()
              }} anchor={<button type="button" className="vc-rail-action" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}>
                <span className="vc-sourcing-nav-icon" aria-hidden="true"><ui.IconEllipsisOutlineRegular size={16} /></span><span className="vc-sourcing-nav-label">{t('moreActions')}</span>
              </button>} />
            </footer>
          </aside>
        </div>
        <div className="vc-sourcing-content">
          {readError && <div className="vc-notice vc-sourcing-row" role="alert">{t('configurationLoadError')}<Button size="sm" disabled={loading} onClick={refresh}>{t('retry')}</Button></div>}
          {!configuration && loading && view !== 'policy' && <WorkbenchSkeleton activeView={view} label={t('workbenchLoading')} />}
          {configuration && <SourcingWorkspace key={configuration.ownerScopeId} {...(searchFocus ? { searchFocus } : {})} actions={actions} t={t} refreshKey={revision} renderFactorySlot={renderFactorySlot}
            view={view === 'search' || view === 'skills' ? view : 'hidden'} onEditSkills={() => setView('skills')} onSearch={() => setView('search')} onHandoff={openCropBatch} onOpenStorageSettings={() => openSettings('storage')} />}
          <div className="vc-crop-workbench-body" hidden={view !== 'direct'}>
            {configuration && <DirectCropPage key={configuration.ownerScopeId} configuration={configuration} actions={actions} t={t} refreshKey={revision} visible={view === 'direct'} onManageAccounts={() => openSettings('source')} renderFactorySlot={renderFactorySlot} {...(focusRun ? { focusRun } : {})} />}
          </div>
          {view === 'policy' && <div className="vc-sourcing-view"><SourcingPolicy t={t} /></div>}
          {configuration && view === 'settings' && <div className="vc-crop-workbench-settings">
            <div className="vc-sourcing-settings-page">
              <header className="vc-settings-page-header">
                <div className="vc-sourcing-heading"><h2>{t('settingsShort')}</h2><p>{t('sourcingSettingsIntro')}</p></div>
              </header>
              <Settings key={configuration.ownerScopeId} panel={settingsPanel} onPanelChange={setSettingsPanel} config={configuration} actions={actions} t={t} saving={saving} saveError={saveError} useVisionModels={useVisionModels} onStorageChanged={refresh} />
            </div>
          </div>}
        </div>
      </div>
      {storageOpen && configuration && <ImageStorageDialog configuration={configuration} actions={actions} invoke={actions.directCrop} t={t} onClose={() => setStorageOpen(false)} onChanged={refresh} />}
    </section></div>
  }
}
