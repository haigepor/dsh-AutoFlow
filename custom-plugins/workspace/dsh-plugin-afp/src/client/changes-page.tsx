/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Remote collection write preview and change history aligned with Visual Curator's policy & settings pages. */
import { createSelectField } from './select-field.tsx'
import { createCategoryChoices } from './tasks-page.tsx'
import type { AfpHistoryPlan, AfpState, AfpStore, AfpText } from './contract.ts'

function changeTotal(plan: AfpHistoryPlan['plan'], key: 'add' | 'remove') {
  const counts = plan.targets.map(target => (plan.result
    ? plan.result.categories?.find(row => row.category === target.category)?.[key === 'add' ? 'added' : 'removed']
    : target[key]))
  return counts.some(count => count === undefined) ? '—' : counts.reduce((sum, count) => (sum ?? 0) + (count ?? 0), 0)
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @returns Changes page component. */
export function createChangesPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
) {
  const { Button, Checkbox, DisclosureRow, StateDot, Tag } = ui
  const SelectField = createSelectField(React, ui)
  const CategoryChoices = createCategoryChoices(React, ui, t, store)

  function PlanCard({ state }: { state: AfpState }) {
    const plan = state.plan
    if (!plan) return null
    const expired = !Number.isFinite(plan.expiresAt) || plan.expiresAt <= Date.now()
    return <section className="afp-settings-card afp-plan-card" aria-label={t('confirmation')}>
      <div className="afp-settings-heading">
        <div>
          <h3>{t('writePreview')}</h3>
          {plan.expiresAt ? <p>{t('expires')}: {new Date(plan.expiresAt).toLocaleString()}</p> : null}
        </div>
        <Tag tone={expired ? 'warning' : 'success'}>{expired ? t('expired') : t('previewReady')}</Tag>
      </div>
      <div className="afp-callout">
        {ui.IconInfoOutlineRegular ? <ui.IconInfoOutlineRegular size={16} aria-hidden="true" /> : null}
        <p>{t('writeWarning')}</p>
      </div>
      <div className="afp-table-scroll">
        <table className="afp-data-table">
          <thead>
            <tr>
              <th scope="col">{t('categories')}</th>
              <th scope="col">{t('targetCollection')}</th>
              <th scope="col">{t('existingCount')}</th>
              <th scope="col">{t('remove')}</th>
              <th scope="col">{t('add')}</th>
            </tr>
          </thead>
          <tbody>
            {plan.categories.map(item => <tr key={item.category}>
              <td><strong>{t(item.category)}</strong></td>
              <td>
                <span>{item.selectionName}</span>
                {item.create ? <> <Tag tone="neutral">{t('createTarget')}</Tag></> : null}
              </td>
              <td className="afp-num">{item.existing ?? '—'}</td>
              <td className="afp-num">{item.remove}</td>
              <td className="afp-num">{item.add}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <Checkbox checked={state.confirmChecked} label={t('confirmRead')} disabled={expired || state.busy} onChange={checked => store.set({ confirmChecked: checked })} />
      <footer className="afp-settings-card-footer">
        <Button variant="outline" disabled={state.busy} onClick={() => store.set({ plan: null, planFingerprint: '', confirmChecked: false })}>
          {t('dismiss')}
        </Button>
        <Button
          variant="primary"
          disabled={expired || state.busy || !state.confirmChecked || !state.status?.features?.includes('write')}
          onClick={() => { void store.confirmPlan() }}>
          {t('confirm')}
        </Button>
      </footer>
    </section>
  }

  function HistoryItem({ item }: { item: AfpHistoryPlan }) {
    const [open, setOpen] = React.useState(false)
    const title = `${t(item.plan.operation)} · ${item.plan.targets.map(target => target.name || t(target.category)).join('、')}`
    const totals = `${t(item.plan.result ? 'addedCount' : 'plannedAddedCount')} ${String(changeTotal(item.plan, 'add'))} · ${t(item.plan.result ? 'removedCount' : 'plannedRemovedCount')} ${String(changeTotal(item.plan, 'remove'))}`
    const detailBody = <div className="afp-plan-detail-body">
      <p className="afp-plan-id">{t('changeId')} · <code>{item.id}</code>{item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString()}` : ''}</p>
      <div className="afp-table-scroll">
        <table className="afp-data-table">
          <thead>
            <tr>
              <th scope="col">{t('targetCollection')}</th>
              <th scope="col">{t(item.plan.result ? 'addedCount' : 'plannedAddedCount')}</th>
              <th scope="col">{t(item.plan.result ? 'removedCount' : 'plannedRemovedCount')}</th>
              <th scope="col">{t('operation')}</th>
            </tr>
          </thead>
          <tbody>
            {item.plan.targets.map(target => {
              const actual = item.plan.result?.categories?.find(row => row.category === target.category)
              return <tr key={target.category}>
                <td><strong>{target.name || t(target.category)}</strong> <span className="afp-muted">· {t(target.category)}</span></td>
                <td className="afp-num">{String(item.plan.result ? actual?.added ?? '—' : target.add)}</td>
                <td className="afp-num">{String(item.plan.result ? actual?.removed ?? '—' : target.remove)}</td>
                <td><Tag tone={actual?.status === 'completed' ? 'success' : ['failed', 'partial'].includes(actual?.status ?? '') ? 'warning' : 'neutral'}>
                  {t(`planStatus_${actual?.status ?? item.status}`)}
                </Tag></td>
              </tr>
            })}
          </tbody>
        </table>
      </div>
    </div>

    if (DisclosureRow) {
      return <div className="afp-history-sheet-row">
        <DisclosureRow
          icon={ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : undefined}
          title={title}
          collapsedContent={<span className="afp-plan-totals">{`${totals}${item.createdAt ? ` · ${new Date(item.createdAt).toLocaleDateString()}` : ''}`}</span>}
          keepContentWhenOpen
          headerAccessory={<Tag tone={item.status === 'completed' ? 'success' : item.status === 'failed' ? 'warning' : 'neutral'}>{t(`planStatus_${item.status}`)}</Tag>}
          open={open}
          expandable
          expandOnRowClick
          onToggle={() => setOpen(current => !current)}>
          {detailBody}
        </DisclosureRow>
      </div>
    }

    return <details className="afp-plan-history">
      <summary>
        <span className="afp-plan-history-main"><strong>{title}</strong></span>
        <span className="afp-plan-totals">{totals}</span>
        <Tag tone={item.status === 'completed' ? 'success' : item.status === 'failed' ? 'warning' : 'neutral'}>{t(`planStatus_${item.status}`)}</Tag>
      </summary>
      {detailBody}
    </details>
  }

  return function ChangesPage({ state }: { state: AfpState }) {
    const runs = state.regions.runs.data?.items?.filter(item => item.kind === 'run') ?? []
    const plansRegion = state.regions.plans
    const plans = plansRegion.data?.items ?? []
    const writeEnabled = Boolean(state.status?.features?.includes('write'))
    const selectedRun = runs.find(item => item.id === state.runId)
    const settled = Boolean(selectedRun && ['ready', 'paused'].includes(selectedRun.status) && !selectedRun.run?.pendingBatch)
    const eligible = state.operation === 'clear' || settled

    return <div className="afp-doc-view">
      <article className="afp-doc-page afp-policy-layout">
        <header className="afp-policy-header">
          <div className="afp-policy-title-row">
            <h2>{t('tab_changes')}</h2>
            <Tag tone={writeEnabled ? 'success' : 'warning'}>{t(writeEnabled ? 'configured' : 'writeDisabled')}</Tag>
          </div>
          <p>{t('changesIntro')}</p>
        </header>

        <div className="afp-scope-bar">
          {ui.IconShieldOutlineRegular ? <ui.IconShieldOutlineRegular size={16} aria-hidden="true" /> : null}
          <p>{t('changesScopeNote')}</p>
        </div>

        <section className="afp-settings-card">
          <div className="afp-settings-heading">
            <div>
              <h3>{t('changePreview')}</h3>
              <p>{t(state.operation === 'clear' ? 'clearPreviewHint' : !settled ? 'settledRunRequired' : 'previewOnlyHint')}</p>
            </div>
          </div>
          <div className="afp-fields">
            <div className="afp-field">
              <span>{t('sourceReport')}</span>
              <SelectField
                value={state.runId}
                label={t('sourceReport')}
                disabled={state.busy || state.operation === 'clear'}
                options={[
                  { value: '', label: t('chooseReport') },
                  ...runs.map(item => ({
                    value: item.id,
                    label: `${item.createdAt ? new Date(item.createdAt).toLocaleDateString() : t('dateUnknown')} · ${t(`runStatus_${item.status}`)} · ${item.id.slice(0, 8)}`,
                  })),
                ]}
                onChange={runId => store.set({ runId })}
              />
            </div>
            <div className="afp-field">
              <span>{t('operation')}</span>
              <SelectField
                value={state.operation}
                label={t('operation')}
                disabled={!writeEnabled || state.busy}
                options={(['append', 'replace', 'clear'] as const).map(value => ({ value, label: t(value) }))}
                onChange={operation => store.set({ operation: operation as AfpState['operation'] })}
              />
            </div>
          </div>
          <div className="afp-field">
            <span>{t('categories')}</span>
            <CategoryChoices state={state} disabled={!writeEnabled || state.busy} />
          </div>
          <footer className="afp-settings-footer">
            <small>{t(state.operation === 'clear' ? 'clearPreviewHint' : !settled ? 'settledRunRequired' : 'previewOnlyHint')}</small>
            <Button
              variant="primary"
              aria-busy={state.busy}
              disabled={!writeEnabled || !eligible || !state.selected.length || (state.operation !== 'clear' && !state.runId) || state.busy}
              onClick={() => { void store.previewPlan() }}>
              {state.busy ? <StateDot state="ongoing" size={14} /> : null}
              {t('previewWrite')}
            </Button>
          </footer>
        </section>

        <PlanCard state={state} />

        <section className="afp-policy-section">
          <div className="afp-policy-section-head">
            <h3>{t('planHistory')}</h3>
            <span className="afp-count">{plansRegion.data?.total ?? plans.length}</span>
            <Button
              size="sm"
              variant="ghost"
              className="afp-section-reload"
              disabled={plansRegion.loading}
              aria-label={t('reload')}
              onClick={() => { void store.loadHistory('plans') }}>
              {plansRegion.loading ? <StateDot state="ongoing" size={14} /> : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : null}
              {t('reload')}
            </Button>
          </div>
          {plansRegion.error ? <div className="afp-notice afp-row" role="alert">
            <span>{t('regionReadFailed')}</span>
            <Button variant="ghost" size="sm" onClick={() => { void store.loadHistory('plans') }}>{t('retry')}</Button>
          </div> : null}
          {!plans.length && plansRegion.loading ? <div className="afp-empty afp-empty-compact" role="status" aria-label={t('loading')}><StateDot state="ongoing" /></div> : null}
          {!plans.length && !plansRegion.loading && !plansRegion.error ? <div className="afp-empty afp-empty-compact"><p>{t('noPlanHistory')}</p></div> : null}
          {plans.length > 0 ? <div className="afp-history-sheet">
            {plans.map(item => <HistoryItem key={item.id} item={item} />)}
          </div> : null}
          {plansRegion.data?.hasMore ? <div className="afp-load-row">
            <Button variant="outline" size="sm" disabled={plansRegion.loading} onClick={() => { void store.loadHistory('plans', { more: true }) }}>{t('loadMore')}</Button>
          </div> : null}
        </section>
      </article>
    </div>
  }
}
