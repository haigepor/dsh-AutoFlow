/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Main AFP HeroUI workbench shell aligned with Visual Curator: 216px calm grouped left-rail navigation, GlideHighlight and Hero modals. */
import { createAfpAddFavoritesDialog } from './afp-add-favorites-dialog.js'
import { createAfpDownloadDialog } from './afp-download-dialog.js'
import { createHeroModal } from './hero-modal.tsx'
import { createWorkbenchGallery } from './gallery.tsx'
import { createSearchPage } from './search-page.tsx'
import { createSkillsPage } from './skills-page.tsx'
import { createCollectionsPage } from './collections-page.tsx'
import { createTasksFeature } from './tasks-page.tsx'
import { createChangesPage } from './changes-page.tsx'
import { createPolicyPage } from './policy-page.tsx'
import { createAccountPage, type ConfigurationFormComponent } from './account-page.tsx'
import type { AfpSkillId, AfpStore, AfpTab, AfpText, AfpWorkbenchContext } from './contract.ts'

export interface AfpWorkbenchProps {
  ctx: AfpWorkbenchContext
  t: AfpText
  store: AfpStore
  ConfigurationForm: ConfigurationFormComponent
  logoImage: string
}

/** @param React Shared React runtime. @param ui Shared primitives. @returns AFP workbench root component. */
export function createAfpWorkbench(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
) {
  const { GlideHighlight, Menu, StateDot, Tag, Toast } = ui
  const HeroModal = createHeroModal(React, ui)

  return function AfpWorkbench({ ctx, t, store, ConfigurationForm, logoImage }: AfpWorkbenchProps) {
    const pages = React.useMemo(() => {
      const gallery = createWorkbenchGallery(React, ui, t, store)
      const SearchPage = createSearchPage(React, ui, t, store, gallery)
      const SkillsPage = createSkillsPage(React, ui, t, store)
      const CollectionsPage = createCollectionsPage(React, ui, t, store, gallery)
      const { LiveTasks, BindingDialog } = createTasksFeature(React, ui, t, store, gallery)
      const ChangesPage = createChangesPage(React, ui, t, store, gallery)
      const PolicyPage = createPolicyPage(React, ui, t, store)
      const AccountPage = createAccountPage(React, ui, ctx, t, store, ConfigurationForm)
      const AddFavoritesDialog = createAfpAddFavoritesDialog(React, ui, ui, t, store, gallery.ImagePreview) as import('react').ComponentType<{ state: ReturnType<AfpStore['getSnapshot']> }>
      const DownloadDialog = createAfpDownloadDialog(React, ui, ui, t, store, gallery.ImagePreview) as import('react').ComponentType<{
        state: ReturnType<AfpStore['getSnapshot']>
        onAccount: () => void
        onTasks: () => void
      }>
      return { SearchPage, SkillsPage, CollectionsPage, LiveTasks, BindingDialog, ChangesPage, PolicyPage, AccountPage, AddFavoritesDialog, DownloadDialog }
    }, [ctx, t, store, ConfigurationForm])

    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    const [moreOpen, setMoreOpen] = React.useState(false)
    const [activityOpen, setActivityOpen] = React.useState(false)
    const [pointerInside, setPointerInside] = React.useState(false)
    const quietTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    React.useEffect(() => () => { if (quietTimer.current !== undefined) clearTimeout(quietTimer.current) }, [])

    const activeTasks = (state.status?.tasks ?? []).length
    const hasQualifiedRun = Boolean(
      (state.regions.runs.data?.items ?? []).some(item =>
        ['ready', 'paused'].includes(item.status) && (item.run?.categories ?? []).some(row => row.kept > 0))
      || (state.regions.run.data?.run?.categories ?? []).some(row => row.kept > 0),
    )
    const hasPendingPlan = Boolean(state.plan) || hasQualifiedRun

    const navGroups = [
      {
        id: 'workspace',
        titleKey: 'navGroupWorkspace',
        items: [
          { tab: 'search' as const, label: 'tab_search', Icon: ui.IconSearchOutlineRegular, dot: activeTasks > 0 ? 'ongoing' as const : null },
          { tab: 'skills' as const, label: 'tab_skills', Icon: ui.IconSkillOutlineRegular ?? ui.IconSearchOutlineRegular, dot: null },
          { tab: 'collections' as const, label: 'tab_collections', Icon: ui.IconFolderCloseRegular, dot: null },
          { tab: 'changes' as const, label: 'tab_changes', Icon: ui.IconRefreshOutlineRegular, dot: hasPendingPlan ? 'warn' as const : null },
        ],
      },
      {
        id: 'manage',
        titleKey: 'navGroupManage',
        items: [
          { tab: 'policy' as const, label: 'tab_policy', Icon: ui.IconShieldOutlineRegular ?? ui.IconInfoOutlineRegular, dot: null },
          { tab: 'account' as const, label: 'tab_account', Icon: ui.IconSettingsOutlineRegular, dot: null },
        ],
      },
    ]

    function handleTab(tab: AfpTab) {
      store.selectTab(tab)
      const latest = store.getSnapshot()
      if ((tab === 'collections' || tab === 'skills') && !latest.regions.collections.data && !latest.regions.collections.loading) {
        void store.loadCollections()
      }
      if (tab === 'changes') {
        if (!latest.regions.runs.data && !latest.regions.runs.loading) void store.loadHistory('runs')
        if (!latest.regions.plans.data && !latest.regions.plans.loading) void store.loadHistory('plans')
      }
      if (tab === 'account' && !latest.account && !latest.regions.account.loading) void store.loadAccount()
    }

    function openSkillDetail(skillId: AfpSkillId) {
      store.set({ activeSkillDetailId: skillId })
      handleTab('skills')
    }

    function openPolicyScope(scope: 'movie-poster' | 'global') {
      store.set({ policyScope: scope })
      handleTab('policy')
    }

    const tokenExpired = state.account?.token?.expiresAt != null && state.account.token.expiresAt <= Date.now()
    const tokenStatus = tokenExpired ? 'tokenExpired' : state.account?.token?.verifiedAt ? 'tokenVerified' : state.account?.token?.configured ? 'tokenUnverified' : 'missing'
    const accountDot: 'done' | 'warning' | 'idle' = tokenExpired ? 'warning' : state.account?.token?.verifiedAt ? 'done' : 'idle'
    const activeTab = state.tab === 'tasks' ? 'search' : state.tab

    return <div className="afp-page-frame">
      <section
        className="afp-workbench afp-wb-root"
        aria-label={t('workbenchTabs')}
        onKeyDown={event => {
          const target = event.target as HTMLElement | null
          if (target?.closest?.('[role="dialog"]') || event.key !== 'Escape' || (!state.detail && !state.selectionOpen)) return
          event.stopPropagation()
          store.closePhoto()
          store.set({ selectionOpen: false })
        }}>
        <div className="afp-frame">
          <div className="afp-sidebar-viewport">
            <aside
              className={`afp-sidebar${pointerInside ? '' : ' is-quiet-bars'}`}
              onPointerEnter={() => { if (quietTimer.current !== undefined) clearTimeout(quietTimer.current); setPointerInside(true) }}
              onPointerLeave={() => { quietTimer.current = setTimeout(() => setPointerInside(false), 1800) }}>
              <div className="afp-brand">
                <img src={logoImage} alt="" width={26} height={26} draggable={false} />
                <div className="afp-brand-copy">
                  <h1>{t('workbenchTitle')}</h1>
                  <span className="afp-brand-status">
                    {StateDot ? <StateDot state={accountDot} /> : null}
                    <span>{t(tokenStatus)}</span>
                  </span>
                </div>
              </div>

              <nav aria-label={t('workbenchTabs')} className="afp-nav">
                {GlideHighlight ? <GlideHighlight className="afp-glide-highlight" rowSelector="[data-afp-nav-row]" clearOnSelector="h2" /> : null}
                {navGroups.map(group => <div key={group.id} className="afp-nav-group">
                  <h2 className="afp-nav-group-title">{t(group.titleKey)}</h2>
                  {group.items.map(({ tab, label, Icon, dot }) => <button
                    key={tab}
                    type="button"
                    data-afp-nav-row
                    className="afp-nav-item"
                    aria-current={activeTab === tab ? 'page' : undefined}
                    onClick={() => handleTab(tab)}>
                    <span className="afp-nav-icon" aria-hidden="true">{Icon ? <Icon size={16} /> : null}</span>
                    <span className="afp-nav-label">{t(label)}</span>
                    {dot ? <span className={`afp-nav-dot${dot === 'ongoing' ? ' is-ongoing' : ''}`} aria-hidden="true" /> : null}
                  </button>)}
                </div>)}
              </nav>

              <footer className="afp-rail-footer">
                <button
                  type="button"
                  className="afp-rail-action"
                  onClick={() => setActivityOpen(true)}>
                  <span className="afp-nav-icon" aria-hidden="true">
                    {ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={16} /> : null}
                  </span>
                  <span className="afp-nav-label">{t('taskActivity')}</span>
                  {activeTasks > 0 ? <span className="afp-nav-dot is-ongoing" aria-hidden="true" /> : null}
                </button>
                <Menu
                  className="afp-more"
                  listClassName="afp-menu"
                  open={moreOpen}
                  onClose={() => setMoreOpen(false)}
                  portal
                  autoFocus
                  align="start"
                  items={[
                    { id: 'refresh', label: t('reload'), icon: ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : undefined, disabled: state.busy },
                    ...(state.account ? [
                      { type: 'separator' as const, id: 'status-sep' },
                      { type: 'label' as const, id: 'account-status', text: `${state.account.username || t('accountSummary')} · ${t(tokenStatus)}` },
                      { type: 'label' as const, id: 'vision-status', text: `${t('vision')} · ${t(state.account.visionConfigured ? 'configured' : 'missing')}` },
                    ] : []),
                  ]}
                  onSelect={value => {
                    setMoreOpen(false)
                    if (value === 'refresh') { void store.reload(); void store.loadAccount() }
                  }}
                  anchor={<button
                    type="button"
                    className="afp-rail-action"
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen(current => !current)}>
                    <span className="afp-nav-icon" aria-hidden="true">{ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={16} /> : '⋯'}</span>
                    <span className="afp-nav-label">{t('moreActions')}</span>
                  </button>}
                />
              </footer>
            </aside>
          </div>

          <div className="afp-content">
            {state.error ? <div className="afp-notice afp-content-notice" role="alert">{t(state.error === 'AFP_REFRESH_RUN_LIMIT' ? 'agentError_refresh-run-limit' : 'operationFailed')}</div> : null}
            <div className="afp-view-pane" hidden={activeTab !== 'search'}>
              <pages.SearchPage
                state={state}
                onOpenAccount={() => handleTab('account')}
                onOpenSkills={openSkillDetail}
                onOpenPolicy={openPolicyScope}
                onOpenChanges={() => handleTab('changes')}
              />
            </div>
            <div className="afp-view-pane" hidden={activeTab !== 'skills'}>
              <pages.SkillsPage key={state.activeSkillDetailId} state={state} onOpenPolicy={openPolicyScope} />
            </div>
            <div className="afp-view-pane" hidden={activeTab !== 'collections'}>
              <pages.CollectionsPage state={state} onAccount={() => handleTab('account')} onTasks={() => handleTab('tasks')} />
            </div>
            <div className="afp-view-pane" hidden={activeTab !== 'changes'}>
              <pages.ChangesPage state={state} />
            </div>
            <div className="afp-view-pane" hidden={activeTab !== 'policy'}>
              <pages.PolicyPage state={state} />
            </div>
            <div className="afp-view-pane" hidden={activeTab !== 'account'}>
              {state.accountVisited ? <pages.AccountPage state={state} /> : null}
            </div>
          </div>
        </div>

        <pages.AddFavoritesDialog state={state} />
        <pages.DownloadDialog state={state} onAccount={() => handleTab('account')} onTasks={() => handleTab('tasks')} />
        <pages.BindingDialog state={state} />
        <HeroModal
          open={activityOpen}
          title={t('taskActivity')}
          description={t('scope')}
          closeLabel={t('close')}
          icon={ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={20} /> : undefined}
          badge={activeTasks > 0 && Tag ? <Tag tone="info">{activeTasks}</Tag> : undefined}
          onClose={() => setActivityOpen(false)}
          className="afp-activity-modal">
          <pages.LiveTasks state={state} />
        </HeroModal>
        {state.toast && Toast ? <Toast
          key={`${state.toast}:${state.result?.taskId ?? state.result?.runId ?? ''}`}
          text={t(state.toast)}
          tone="success"
          holdMs={4000}
          onDone={() => store.set({ toast: '' })}
        /> : null}
      </section>
    </div>
  }
}
