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
  const { Button, Menu, StateDot } = ui
  const navigation = [
    { view: 'search', label: 'sourcingSearch', Icon: ui.IconSearchOutlineRegular },
    { view: 'skills', label: 'sourcingSkills', Icon: ui.IconSkillOutlineRegular },
    { view: 'direct', label: 'directCrop', Icon: ui.IconEditOutlineRegular },
    { view: 'policy', label: 'sourcingPolicy', Icon: ui.IconShieldOutlineRegular },
    { view: 'settings', label: 'settingsShort', Icon: ui.IconSettingsOutlineRegular },
  ] as const

  return function Workbench({ useConfiguration, useVisionModels, actions, t, logoImage, renderFactorySlot }: WorkbenchProps) {
    const { configuration, loading, readError, saving, saveError } = useConfiguration(state => state)
    const [view, setView] = React.useState<View>('search')
    const [settingsPanel, setSettingsPanel] = React.useState<SettingsPanel>('vision')
    const [moreOpen, setMoreOpen] = React.useState(false)
    const [storageOpen, setStorageOpen] = React.useState(false)
    const [revision, setRevision] = React.useState(0)
    const [focusedBatch, setFocusedBatch] = React.useState<{ ownerScopeId: string; focus: { runId: string; token: number } }>()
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

    return <div className="vc-page-frame"><section className="vc-workbench" aria-label={t('sourcingNavigation')}>
      <div className="vc-sourcing-frame">
        <div className="vc-sourcing-sidebar">
          <div className="vc-sourcing-brand"><img src={logoImage} alt="" width={22} height={22} draggable={false} /><h1>{t('sourcingNavigation')}</h1></div>
          <nav aria-label={t('sourcingNavigation')} className="vc-sourcing-nav">
            {navigation.map(({ view: item, label, Icon }) => <button key={item} type="button" className="vc-sourcing-nav-item" aria-current={view === item ? 'page' : undefined} onClick={() => setView(item)}>
              <span className="vc-sourcing-nav-icon" aria-hidden="true"><Icon size={18} /></span><span className="vc-sourcing-nav-label">{t(label)}</span>
            </button>)}
          </nav>
          <Menu className="vc-sourcing-more" listClassName="vc-menu" open={moreOpen} onClose={() => setMoreOpen(false)} portal autoFocus align="start" items={[
            { id: 'storage', label: t('imageStorageTitle'), icon: <ui.IconFolderOpenOutlineRegular size={14} />, disabled: !configuration },
            { id: 'refresh', label: t('refresh'), icon: <ui.IconRefreshOutlineRegular size={14} />, disabled: loading || saving },
            ...(configuration ? [{ type: 'separator' as const, id: 'vision-sep' }, { type: 'label' as const, id: 'vision-status', text: `${t('vision')} · ${t(configuration.visionConfigured ? 'configured' : 'unconfigured')}` }] : []),
          ]} onSelect={value => {
            setMoreOpen(false)
            if (value === 'storage') setStorageOpen(true)
            if (value === 'refresh') refresh()
          }} anchor={<button type="button" className="vc-sourcing-nav-item" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}>
            <span className="vc-sourcing-nav-icon" aria-hidden="true"><ui.IconEllipsisOutlineRegular size={18} /></span><span className="vc-sourcing-nav-label">{t('moreActions')}</span>
          </button>} />
        </div>
        <div className="vc-sourcing-content">
          {readError && <div className="vc-notice vc-sourcing-row" role="alert">{t('configurationLoadError')}<Button size="sm" disabled={loading} onClick={refresh}>{t('retry')}</Button></div>}
          {!configuration && loading && view !== 'policy' && <div className="vc-empty" role="status" aria-label={t('workbenchLoading')}><StateDot state="ongoing" /></div>}
          {configuration && <SourcingWorkspace key={configuration.ownerScopeId} actions={actions} t={t} refreshKey={revision} renderFactorySlot={renderFactorySlot}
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
