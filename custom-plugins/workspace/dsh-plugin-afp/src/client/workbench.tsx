/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Main AFP workbench shell matching Visual Curator's 212px left-rail navigation and content architecture. */
import { createAfpAddFavoritesDialog } from './afp-add-favorites-dialog.js'
import { createWorkbenchGallery } from './gallery.tsx'
import { createSearchPage } from './search-page.tsx'
import { createCollectionsPage } from './collections-page.tsx'
import { createTasksFeature } from './tasks-page.tsx'
import { createChangesPage } from './changes-page.tsx'
import { createAccountPage, type ConfigurationFormComponent } from './account-page.tsx'
import type { AfpStore, AfpTab, AfpText, AfpWorkbenchContext } from './contract.ts'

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
  const { Menu, Modal, Toast } = ui

  return function AfpWorkbench({ ctx, t, store, ConfigurationForm, logoImage }: AfpWorkbenchProps) {
    const pages = React.useMemo(() => {
      const gallery = createWorkbenchGallery(React, ui, t, store)
      const SearchPage = createSearchPage(React, ui, t, store, gallery)
      const CollectionsPage = createCollectionsPage(React, ui, t, store, gallery)
      const { TasksPage, LiveTasks, BindingDialog } = createTasksFeature(React, ui, t, store, gallery)
      const ChangesPage = createChangesPage(React, ui, t, store)
      const AccountPage = createAccountPage(React, ui, ctx, t, store, ConfigurationForm)
      const AddFavoritesDialog = createAfpAddFavoritesDialog(React, ui, ui, t, store, gallery.ImagePreview) as import('react').ComponentType<{ state: ReturnType<AfpStore['getSnapshot']> }>
      return { SearchPage, CollectionsPage, TasksPage, LiveTasks, BindingDialog, ChangesPage, AccountPage, AddFavoritesDialog }
    }, [ctx, t, store, ConfigurationForm])

    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    const [moreOpen, setMoreOpen] = React.useState(false)
    const [activityOpen, setActivityOpen] = React.useState(false)

    const navigation = [
      { tab: 'search' as const, label: 'tab_search', Icon: ui.IconSearchOutlineRegular },
      { tab: 'collections' as const, label: 'tab_collections', Icon: ui.IconFolderCloseRegular },
      { tab: 'tasks' as const, label: 'tab_tasks', Icon: ui.IconFlatListOutlineRegular },
      { tab: 'changes' as const, label: 'tab_changes', Icon: ui.IconRefreshOutlineRegular },
      { tab: 'account' as const, label: 'tab_account', Icon: ui.IconSettingsOutlineRegular },
    ]

    function handleTab(tab: AfpTab) {
      store.selectTab(tab)
      const latest = store.getSnapshot()
      if (tab === 'collections' && !latest.regions.collections.data && !latest.regions.collections.loading) {
        void store.loadCollections()
      }
      if (tab === 'tasks' && !latest.regions.runs.data && !latest.regions.runs.loading) void store.loadHistory('runs')
      if (tab === 'changes') {
        if (!latest.regions.runs.data && !latest.regions.runs.loading) void store.loadHistory('runs')
        if (!latest.regions.plans.data && !latest.regions.plans.loading) void store.loadHistory('plans')
      }
      if (tab === 'account' && !latest.account && !latest.regions.account.loading) void store.loadAccount()
    }

    const tokenExpired = state.account?.token?.expiresAt != null && state.account.token.expiresAt <= Date.now()
    const tokenStatus = tokenExpired ? 'tokenExpired' : state.account?.token?.verifiedAt ? 'tokenVerified' : state.account?.token?.configured ? 'tokenUnverified' : 'missing'
    const activeTasks = (state.status?.tasks ?? []).length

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
          <div className="afp-sidebar">
            <div className="afp-brand">
              <img src={logoImage} alt="" width={22} height={22} draggable={false} />
              <h1>{t('workbenchTitle')}</h1>
            </div>
            <nav aria-label={t('workbenchTabs')} className="afp-nav">
              {navigation.map(({ tab, label, Icon }) => <button
                key={tab}
                type="button"
                className="afp-nav-item"
                aria-current={state.tab === tab ? 'page' : undefined}
                onClick={() => handleTab(tab)}>
                <span className="afp-nav-icon" aria-hidden="true">{Icon ? <Icon size={18} /> : null}</span>
                <span className="afp-nav-label">{t(label)}</span>
              </button>)}
            </nav>
            <Menu
              className="afp-more"
              listClassName="afp-menu"
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              portal
              autoFocus
              align="start"
              items={[
                { id: 'activity', label: activeTasks ? `${t('taskActivity')} (${activeTasks})` : t('taskActivity'), icon: ui.IconDownloadOutlineRegular ? <ui.IconDownloadOutlineRegular size={14} /> : undefined },
                { id: 'refresh', label: t('reload'), icon: ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : undefined, disabled: state.busy },
                ...(state.account ? [
                  { type: 'separator' as const, id: 'status-sep' },
                  { type: 'label' as const, id: 'account-status', text: `${state.account.username || t('accountSummary')} · ${t(tokenStatus)}` },
                  { type: 'label' as const, id: 'vision-status', text: `${t('vision')} · ${t(state.account.visionConfigured ? 'configured' : 'missing')}` },
                ] : []),
              ]}
              onSelect={value => {
                setMoreOpen(false)
                if (value === 'activity') setActivityOpen(true)
                if (value === 'refresh') { void store.reload(); void store.loadAccount() }
              }}
              anchor={<button
                type="button"
                className="afp-nav-item"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(current => !current)}>
                <span className="afp-nav-icon" aria-hidden="true">{ui.IconEllipsisOutlineRegular ? <ui.IconEllipsisOutlineRegular size={18} /> : '⋯'}</span>
                <span className="afp-nav-label">{t('moreActions')}</span>
              </button>}
            />
          </div>

          <div className="afp-content">
            {state.error ? <div className="afp-notice afp-content-notice" role="alert">{t('operationFailed')}</div> : null}
            <div className="afp-view-pane" hidden={state.tab !== 'search'}>
              <pages.SearchPage state={state} onOpenAccount={() => handleTab('account')} />
            </div>
            <div className="afp-view-pane" hidden={state.tab !== 'collections'}>
              <pages.CollectionsPage state={state} onAccount={() => handleTab('account')} onTasks={() => handleTab('tasks')} />
            </div>
            <div className="afp-view-pane" hidden={state.tab !== 'tasks'}>
              <pages.TasksPage
                state={state}
                onOpenAccount={() => handleTab('account')}
                onOpenChanges={() => handleTab('changes')}
                onOpenActivity={() => setActivityOpen(true)}
              />
            </div>
            <div className="afp-view-pane" hidden={state.tab !== 'changes'}>
              <pages.ChangesPage state={state} />
            </div>
            <div className="afp-view-pane" hidden={state.tab !== 'account'}>
              {state.accountVisited ? <pages.AccountPage state={state} /> : null}
            </div>
          </div>
        </div>

        <pages.AddFavoritesDialog state={state} />
        <pages.BindingDialog state={state} />
        {activityOpen && Modal ? <Modal
          open
          title={t('taskActivity')}
          closeLabel={t('close')}
          onClose={() => setActivityOpen(false)}
          className="afp-dialog afp-activity-modal">
          <pages.LiveTasks state={state} />
        </Modal> : null}
        {state.toast ? <Toast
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
