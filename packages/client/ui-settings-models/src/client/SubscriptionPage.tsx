/** Subscription accounts use the Models page's controls, theme and owner-bound action callbacks. */
import { useCallback, useEffect, useId, useState, type ChangeEvent, type ReactNode } from 'react'
import { AnimatedCollapse, Button, Input, Modal, StateDot, Switch, Tag, Tooltip, IconChevronDownOutlineRegular, IconEditOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SubscriptionController } from './subscription-controller.ts'
import type { SubscriptionAccount, SubscriptionWindow } from './subscription-api.ts'
import type { ModelsKey } from './locales.ts'
import { ProviderBrandIcon } from './ProviderBrandIcon.tsx'
import { SubscriptionModels } from './SubscriptionModels.tsx'
import css from './SubscriptionPage.module.css'
import { subscriptionFeedback } from './subscription-feedback.ts'

export { SubscriptionToast } from './SubscriptionToast.tsx'

/** Page-owned reactive snapshot and narrow account callbacks. */
export interface SubscriptionInjected {
  hooks: { subscription: SubscriptionController['store'] }
  ensure: () => Promise<void>
  activate: SubscriptionController['activate']
  startLogin: SubscriptionController['startLogin']
  completeLogin: SubscriptionController['completeLogin']
  cancelLogin: SubscriptionController['cancelLogin']
  update: SubscriptionController['update']
  useReset: SubscriptionController['useReset']
  remove: SubscriptionController['remove']
  refresh: SubscriptionController['refresh']
  loadCatalog: SubscriptionController['loadCatalog']
  saveCatalog: SubscriptionController['saveCatalog']
  dismissNotice: SubscriptionController['dismissNotice']
  t: (key: ModelsKey) => string
}

const authCopy: Readonly<Record<SubscriptionAccount['auth'], ModelsKey>> = {
  ready: 'subscriptionReady',
  refreshing: 'subscriptionRefreshing',
  'refresh-required': 'subscriptionRefreshRequired',
  'needs-login': 'subscriptionNeedsLogin',
  unknown: 'subscriptionUnknown',
}

function date(value: number | undefined, unknown: string): string {
  return value === undefined || !Number.isFinite(new Date(value).getTime())
    ? unknown
    : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(value)
}

function Quota({ value, label, t, compact = false }: { value: SubscriptionWindow | undefined; label: string; t: SubscriptionInjected['t']; compact?: boolean }): ReactNode {
  const remaining = value === undefined ? undefined : Math.max(0, Math.min(100, 100 - value.usedPercent))
  const displayed = remaining === undefined ? undefined : Math.round(remaining)
  // 与显示百分比使用同一分级；未观察到额度不等于已耗尽，旧值的新鲜度另行提示。
  const level = displayed === undefined ? 'unknown' : displayed > 50 ? 'healthy' : displayed >= 20 ? 'warning' : 'critical'
  return <div className={css['quota']} data-quota-level={level}>
    <div className={css['quotaLabel']}>
      <span>{label}</span>
      <span className={css['quotaValue']}>{displayed === undefined ? t('subscriptionUnknown') : t('subscriptionRemaining').replace('{percent}', String(displayed))}</span>
    </div>
    <div className={css['quotaTrack']}
      {...remaining === undefined ? { 'aria-hidden': true } : { role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': remaining }}>
      <span style={{ width: `${remaining ?? 0}%` }} />
    </div>
    {!compact && <small>{value?.resetAt === undefined ? t('subscriptionNotObserved') : t('subscriptionReset').replace('{time}', date(value.resetAt, t('subscriptionUnknown')))}</small>}
  </div>
}

function WorkUsage({ account, t, compact = false }: { account: SubscriptionAccount; t: SubscriptionInjected['t']; compact?: boolean }): ReactNode {
  const windows = [[account.usage?.primary, 'subscriptionPrimary'], [account.usage?.secondary, 'subscriptionSecondary']] as const
  return <section className={css['usageSection']} aria-label={t('subscriptionWorkQuota')}>
    <div className={css['usageHeading']}>
      <h4>{t('subscriptionWorkQuota')}</h4>
      <a className={css['usageLink']} href="https://chatgpt.com/settings/usage?tab=overview" aria-label={t('subscriptionWorkQuota')} target="_blank" rel="noopener noreferrer">{t('subscriptionViewUsage')}</a>
    </div>
    {(account.usage?.held === true || account.usage?.freshness === 'stale') && <div className={css['usageStatus']}>
      {account.usage.held === true && <Tag tone="warning">{t(account.usage.heldReason === 'workspace-limit' ? 'subscriptionWorkspaceLimit' : account.usage.heldReason === 'spending-limit' ? 'subscriptionSpendingLimit' : 'subscriptionHeld')}</Tag>}
      {account.usage.freshness === 'stale' && <span className={css['usageStale']}>{t('subscriptionStale')}</span>}
    </div>}
    <div className={css['quotas']}>{windows.map(([value, label]) => <Quota key={label} value={value}
      label={value?.windowSeconds === 604800 ? t('subscriptionWeekly') : value?.windowSeconds === undefined ? t(label)
        : t('subscriptionWindow').replace('{hours}', String(value.windowSeconds / 3600))} t={t} compact={compact} />)}</div>
  </section>
}

function resetWhyLabel(why: 'hand' | 'week' | 'expiring', t: SubscriptionInjected['t']): string {
  switch (why) {
    case 'hand': return t('subscriptionResetWhyHand')
    case 'week': return t('subscriptionResetWhyWeek')
    case 'expiring': return t('subscriptionResetWhyExpiring')
  }
}

function AccountCard({
  account, expanded, id, busy, busyAccount, loginOpen, t, update, toggleAccount, add, onReset, onRefresh, onEdit, onRemove,
}: {
  account: SubscriptionAccount
  expanded: boolean
  id: string
  busy: boolean
  busyAccount: boolean
  loginOpen: boolean
  t: SubscriptionInjected['t']
  update: SubscriptionInjected['update']
  toggleAccount: (accountKey: string) => void
  add: () => void
  onReset: (account: SubscriptionAccount) => void
  onRefresh: () => void
  onEdit: (account: SubscriptionAccount) => void
  onRemove: (account: SubscriptionAccount) => void
}): ReactNode {
  const detailsId = `${id}-${encodeURIComponent(account.accountKey)}-details`, headingId = `${detailsId}-heading`
  const resetCount = account.usage?.resetCount ?? 0
  const earliestExpiry = account.usage?.resetEarliestExpiresAt
  const canUseReset = resetCount > 0 && account.enabled && account.auth !== 'needs-login' && !busy
  const balanceLabel = account.usage?.unlimitedCredits === true
    ? t('subscriptionUnlimitedCredits')
    : account.usage?.credits
  const handleEnabledChange = useCallback((enabled: boolean) => { void update(account, { enabled }) }, [account, update])
  const handleToggle = useCallback(() => { toggleAccount(account.accountKey) }, [account.accountKey, toggleAccount])
  const handleReset = useCallback(() => { onReset(account) }, [account, onReset])
  const handleAutoResetWeek = useCallback((autoResetWeek: boolean) => { void update(account, { autoResetWeek }) }, [account, update])
  const handleAutoResetExpiring = useCallback(
    (autoResetExpiring: boolean) => { void update(account, { autoResetExpiring }) },
    [account, update],
  )
  const handleAllowCredits = useCallback((allowCredits: boolean) => { void update(account, { allowCredits }) }, [account, update])
  const handleEdit = useCallback(() => { onEdit(account) }, [account, onEdit])
  const handleRemove = useCallback(() => { onRemove(account) }, [account, onRemove])
  return <article className={css['card']} data-enabled={account.enabled} data-expanded={expanded}>
    <header className={css['cardHeader']}>
      <div className={css['accountIdentity']}>
        <div className={css['accountMark']}><ProviderBrandIcon provider="openai" size={20} /></div>
        <div className={css['identityBody']}>
          <h3 id={headingId} title={account.label}>{account.label}</h3>
          <div className={css['identityMeta']}>
            {account.plan !== undefined && <Tag tone="neutral">{account.plan.toUpperCase()}</Tag>}
            <Tag tone={!account.enabled ? 'neutral' : account.auth === 'needs-login' ? 'danger' : account.auth === 'ready' ? 'success' : 'warning'}>
              {t(!account.enabled ? 'subscriptionDisabled' : authCopy[account.auth])}
            </Tag>
            {account.email !== undefined && account.email !== account.label && <span className={css['identitySub']} title={account.email}>{account.email}</span>}
          </div>
        </div>
      </div>
      <div className={css['cardTools']}>
        <Tooltip label={t(account.enabled ? 'subscriptionEnabled' : 'subscriptionDisabled')}>
          <Switch checked={account.enabled} disabled={busy} loading={busyAccount} label={t('subscriptionEnabled')}
            onChange={handleEnabledChange} />
        </Tooltip>
        <Tooltip label={t(expanded ? 'subscriptionCollapse' : 'subscriptionExpand')}>
          <Button variant="ghost" size="sm" className={css['expandButton']} aria-expanded={expanded} aria-controls={detailsId}
            aria-label={`${t(expanded ? 'subscriptionCollapse' : 'subscriptionExpand')} · ${account.label}`} icon={<IconChevronDownOutlineRegular size={16} />}
            onClick={handleToggle} />
        </Tooltip>
      </div>
    </header>
    {account.auth === 'needs-login' && <div className={css['reloginBanner']}>
      <Button variant="outline" size="sm" disabled={busy || loginOpen} onClick={add}>{t('subscriptionNeedsLogin')}</Button>
    </div>}
    <div role={expanded ? 'region' : undefined} aria-labelledby={expanded ? headingId : undefined}>
      <WorkUsage account={account} t={t} compact={!expanded} />
      {(resetCount > 0 || expanded) && <div className={css['resetBanner']}>
        <div className={css['resetBannerCopy']}>
          <span className={css['resetBannerTitle']}>
            {resetCount === 0 ? t('subscriptionResetNoCredit')
              : t(resetCount === 1 ? 'subscriptionResetSummary' : 'subscriptionResetSummaryPlural').replace('{count}', String(resetCount))}
          </span>
          {resetCount > 0 && <span className={css['resetBannerExpiry']}>
            {earliestExpiry === undefined ? t('subscriptionResetNoExpiry')
              : t('subscriptionResetExpires').replace('{time}', date(earliestExpiry, t('subscriptionUnknown')))}
          </span>}
        </div>
        <Button variant="outline" size="sm" disabled={!canUseReset} icon={<IconRefreshOutlineRegular size={14} />}
          onClick={handleReset}>{t('subscriptionUseReset')}</Button>
      </div>}
      <AnimatedCollapse open={expanded} id={detailsId} keepMounted className={css['detailDisclosure']}>
        <div className={css['expandedBody']}>
          {account.usage?.status === 'error' && <div className={css['notice']} role="status"><span>{t(account.usage.errorCode === 'USAGE_TIMEOUT' ? 'subscriptionQuotaTimeout'
            : account.usage.errorCode === 'USAGE_INVALID_RESPONSE' ? 'subscriptionQuotaInvalid' : account.usage.errorStatus === 401 ? 'subscriptionQuotaAuth'
              : account.usage.errorStatus === 403 ? 'subscriptionQuotaDenied' : account.usage.errorStatus !== undefined ? 'subscriptionQuotaHttp' : 'subscriptionQuotaFailed')
            .replace('{status}', String(account.usage.errorStatus ?? ''))}</span><Button variant="ghost" size="sm" disabled={busy} onClick={onRefresh}>{t('retry')}</Button></div>}
          <div className={css['policyPanel']}>
            <div className={css['policyRow']}>
              <div className={css['policyCopy']}>
                <span>{t('subscriptionAutoResetWeek')}</span>
                <p>{t('subscriptionAutoResetWeekHint')}</p>
              </div>
              <Switch checked={account.autoResetWeek} disabled={busy} loading={busyAccount}
                label={t('subscriptionAutoResetWeek')} onChange={handleAutoResetWeek} />
            </div>
            <div className={css['policyRow']}>
              <div className={css['policyCopy']}>
                <span>{t('subscriptionAutoResetExpiring')}</span>
                <p>{t('subscriptionAutoResetExpiringHint')}</p>
              </div>
              <Switch checked={account.autoResetExpiring} disabled={busy} loading={busyAccount}
                label={t('subscriptionAutoResetExpiring')} onChange={handleAutoResetExpiring} />
            </div>
            <div className={css['policyRow']}>
              <div className={css['policyCopy']}>
                <div className={css['policyTitleRow']}>
                  <span>{t('subscriptionCredits')}</span>
                  {balanceLabel !== undefined && <Tag tone="neutral">{balanceLabel}</Tag>}
                </div>
                <p>{t(account.usage?.usableCredits === true ? 'subscriptionCreditAllowance' : 'subscriptionCreditsHint')}</p>
              </div>
              <Switch checked={account.allowCredits} disabled={busy} loading={busyAccount}
                label={t('subscriptionCredits')} onChange={handleAllowCredits} />
            </div>
            {account.resetsUsed !== undefined && account.resetsUsed.length > 0 && <div className={css['resetHistory']}>
              <span className={css['resetHistoryHeading']}>{t('subscriptionResetHistory')}</span>
              <ul>{account.resetsUsed.map((entry, idx) => <li key={`${entry.at}-${idx}`}>
                {t('subscriptionResetHistoryItem')
                  .replace('{why}', resetWhyLabel(entry.why, t))
                  .replace('{windows}', String(entry.windows))
                  .replace('{time}', date(entry.at, t('subscriptionUnknown')))}
              </li>)}</ul>
            </div>}
          </div>
          <div className={css['accountFacts']}>
            <dl className={css['metaGrid']}>
              <div><dt>{t('subscriptionTokenExpiry')}</dt><dd>{date(account.tokenExpiresAt, t('subscriptionUnknown'))}</dd></div>
              {account.subscriptionUntil !== undefined && <div><dt>{t('subscriptionPlanExpiry')}</dt><dd>{date(account.subscriptionUntil, t('subscriptionUnknown'))}</dd></div>}
              <div className={css['workspaceMeta']}><dt>{t('subscriptionWorkspace')}</dt><dd title={account.workspace ?? account.accountId}><code>{account.workspace ?? account.accountId}</code></dd></div>
            </dl>
            <footer className={css['cardFooter']}>
              <div className={css['priorityBadge']}><span>{t('subscriptionPriority')}</span><strong>{account.priority}</strong></div>
              <div className={css['footerActions']}>
                <Tooltip label={t('subscriptionEdit')}><Button variant="ghost" size="sm" disabled={busy} aria-label={t('subscriptionEdit')} icon={<IconEditOutlineRegular size={16} />} onClick={handleEdit} /></Tooltip>
                <Tooltip label={t('subscriptionRemove')}><Button variant="ghost" size="sm" disabled={busy} aria-label={t('subscriptionRemove')} icon={<IconTrashOutlineRegular size={16} />} onClick={handleRemove} /></Tooltip>
              </div>
            </footer>
          </div>
        </div>
      </AnimatedCollapse>
    </div>
  </article>
}

/** Render the subscription tab without reading Remote services or storing credentials.
 * @param props Injected safe view and owner-bound callbacks.
 * @returns Account list, feature activation and owned edit/login/reset dialogs.
 */
export function SubscriptionPage(props: InjectFace<SubscriptionInjected>): ReactNode {
  const { useSubscription, ensure, activate, startLogin, completeLogin, cancelLogin,
    update, useReset, remove, refresh, loadCatalog, saveCatalog, t } = props
  const state = useSubscription(value => value)
  const [callback, setCallback] = useState('')
  const [editing, setEditing] = useState<SubscriptionAccount | null>(null)
  const [removing, setRemoving] = useState<SubscriptionAccount | null>(null)
  const [resetting, setResetting] = useState<SubscriptionAccount | null>(null)
  const [name, setName] = useState('')
  const [priority, setPriority] = useState('0')
  const [modelsOpen, setModelsOpen] = useState(false)
  const [accountExpansion, setAccountExpansion] = useState<Readonly<Record<string, boolean>>>({})
  const id = useId(), busy = state.busy !== null
  useEffect(() => { void ensure() }, [ensure])
  useEffect(() => { setCallback('') }, [state.login?.loginId])
  const add = useCallback((): void => { void startLogin() }, [startLogin])
  const edit = useCallback((account: SubscriptionAccount): void => {
    setEditing(account); setName(account.label); setPriority(String(account.priority))
  }, [])
  const toggleAccount = useCallback((accountKey: string): void => {
    // 首次操作时按稳定账号键保留所有卡片状态，后台刷新不重新折叠用户已展开的账号。
    setAccountExpansion(current => Object.fromEntries(state.accounts.map((account) => {
      const expanded = current[account.accountKey] ?? false
      return [account.accountKey, account.accountKey === accountKey ? !expanded : expanded]
    })))
  }, [state.accounts])
  const handleRefresh = useCallback(() => { void refresh() }, [refresh])
  const handleOpenModels = useCallback(() => { setModelsOpen(true); void loadCatalog() }, [loadCatalog])
  const handleCloseModels = useCallback(() => { setModelsOpen(false) }, [])
  const handleEnsure = useCallback(() => { void ensure() }, [ensure])
  const handleActivate = useCallback(() => { void activate() }, [activate])
  const handleCancelLogin = useCallback(() => { void cancelLogin() }, [cancelLogin])
  const handleCloseLogin = useCallback(() => { if (!busy) void cancelLogin() }, [busy, cancelLogin])
  const handleCallbackChange = useCallback((event: ChangeEvent<HTMLInputElement>) => { setCallback(event.target.value) }, [])
  const handleCloseEdit = useCallback(() => { if (!busy) setEditing(null) }, [busy])
  const handleCancelEdit = useCallback(() => { setEditing(null) }, [])
  const handleNameChange = useCallback((event: ChangeEvent<HTMLInputElement>) => { setName(event.target.value) }, [])
  const handlePriorityChange = useCallback((event: ChangeEvent<HTMLInputElement>) => { setPriority(event.target.value) }, [])
  const handleCloseReset = useCallback(() => { if (!busy) setResetting(null) }, [busy])
  const handleCancelReset = useCallback(() => { setResetting(null) }, [])
  const handleConfirmReset = useCallback(() => {
    if (resetting !== null) void useReset(resetting).then(() => { setResetting(null) })
  }, [resetting, useReset])
  const handleCloseRemove = useCallback(() => { if (!busy) setRemoving(null) }, [busy])
  const handleCancelRemove = useCallback(() => { setRemoving(null) }, [])
  const handleConfirmRemove = useCallback(() => {
    if (removing !== null) void remove(removing).then((saved) => { if (saved) setRemoving(null) })
  }, [removing, remove])
  const available = state.availability === 'active'
  const message = (code: string): string => t(subscriptionFeedback[code] ?? 'subscriptionErrorUnavailable')
  const validPriority = priority.trim() !== '' && Number.isInteger(Number(priority)) && Math.abs(Number(priority)) <= 1000
  return <div className={css['page']} data-chatgpt-subscription>
    <header className={css['intro']}>
      {available && state.accounts.length > 0
        ? <div className={css['summary']}>
          <span>{t('subscriptionAccounts').replace('{count}', String(state.accounts.length))}</span>
          <span>{t('subscriptionModels').replace('{count}', String(state.models.length))}</span>
        </div>
        : <div className={css['introCopy']}><h2>{t('subscriptionTitle')}</h2><p>{t('subscriptionDescription')}</p></div>}
      {available && <div className={css['actions']}>
        <Tooltip label={t('subscriptionRefresh')}>
          <Button variant="ghost" disabled={busy || state.status === 'loading'} aria-label={t('subscriptionRefresh')}
            icon={<IconRefreshOutlineRegular size={16} />} onClick={handleRefresh} />
        </Tooltip>
        <Button variant="outline" disabled={busy || state.status === 'loading'} icon={<IconPlusOutlineRegular size={16} />} onClick={handleOpenModels}>{t('subscriptionAddModel')}</Button>
        <Button variant="primary" disabled={busy || state.login !== null} icon={<IconPlusOutlineRegular size={16} />} onClick={add}>{t('subscriptionAdd')}</Button>
      </div>}
    </header>
    {state.error !== null && <div className={css['notice']} role="alert"><span>{message(state.error)}</span><Button size="sm" variant="ghost" onClick={handleEnsure}>{t('retry')}</Button></div>}
    {(state.status === 'loading' || state.status === 'idle') && state.accounts.length === 0
      ? <div className={css['loading']} role="status" aria-label={t('loading')}><StateDot state="ongoing" size={24} /></div>
      : !available ? <section className={css['empty']}><div className={css['brand']}><ProviderBrandIcon provider="openai" size={32} /></div>
        <h3>{t('subscriptionEnableTitle')}</h3><p>{t(state.availability === 'restart-required' ? 'subscriptionRestart' : state.availability === 'missing' ? 'subscriptionMissing' : 'subscriptionEnableHint')}</p>
        {state.availability === 'disabled' && <Button variant="primary" disabled={busy} onClick={handleActivate}>{t('subscriptionEnable')}</Button>}
        {state.availability !== 'disabled' && <Button variant="outline" disabled={busy} onClick={handleEnsure}>{t('retry')}</Button>}</section>
        : state.accounts.length === 0 ? <section className={css['empty']}><div className={css['brand']}><ProviderBrandIcon provider="openai" size={32} /></div>
          <h3>{t('subscriptionEmpty')}</h3><p>{t('subscriptionEmptyHint')}</p><small>{t('subscriptionPrivate')}</small></section>
          : <div className={css['accounts']}>{state.accounts.map(account => (
            <AccountCard
              key={account.accountKey}
              account={account}
              expanded={accountExpansion[account.accountKey] ?? false}
              id={id}
              busy={busy}
              busyAccount={state.busy === account.accountKey}
              loginOpen={state.login !== null}
              t={t}
              update={update}
              toggleAccount={toggleAccount}
              add={add}
              onReset={setResetting}
              onRefresh={handleRefresh}
              onEdit={edit}
              onRemove={setRemoving}
            />
          ))}</div>}
    {modelsOpen && <SubscriptionModels catalog={state.catalog} catalogStatus={state.catalogStatus} catalogError={state.catalogError}
      busy={busy}
      loadCatalog={loadCatalog} saveCatalog={saveCatalog} onClose={handleCloseModels} t={t} />}
    <Modal open={state.login !== null} onClose={handleCloseLogin} title={t('subscriptionLoginTitle')} closeLabel={t('close')} closeOnBackdropClick={false} className={css['dialog'] as string}>
      <div className={css['loginBrand']}><ProviderBrandIcon provider="openai" size={30} /></div><p className={css['bodyCopy']}>{t('subscriptionLoginHint')}</p>
      <div className={css['loginState']} role="status"><StateDot state="ongoing" size={16} /><span>{t(state.login?.state === 'exchanging' ? 'subscriptionExchanging'
        : state.login?.state === 'failed' || state.login?.state === 'cancelled' ? 'subscriptionLoginFailed' : 'subscriptionWaiting')}</span></div>
      {state.login !== null && <a className={css['external']} href={state.login.authorizationUrl} target="_blank" rel="noopener noreferrer">{t('subscriptionOpenLogin')}</a>}
      <details className={css['manual']}><summary>{t('subscriptionCallback')}</summary><p>{t('subscriptionCallbackHint')}</p>
        <form onSubmit={(event) => { event.preventDefault(); void completeLogin(callback.trim()).then((saved) => { if (saved) setCallback('') }) }}>
          <Input aria-label={t('subscriptionCallback')} value={callback} placeholder={t('subscriptionCallbackPlaceholder')} autoComplete="off" spellCheck={false} disabled={busy} onChange={handleCallbackChange} />
          <Button type="submit" variant="outline" disabled={busy || callback.trim() === ''}>{t('subscriptionComplete')}</Button></form></details>
      <div className={css['dialogActions']}><Button variant="outline" disabled={busy} onClick={handleCancelLogin}>{t('subscriptionCancel')}</Button></div>
    </Modal>
    <Modal open={editing !== null} onClose={handleCloseEdit} title={t('subscriptionEdit')} closeLabel={t('close')} className={css['dialog'] as string}>
      <form className={css['editForm']} onSubmit={(event) => { event.preventDefault(); if (editing !== null) void update(editing, { label: name.trim(), priority: Number(priority) }).then((saved) => { if (saved) setEditing(null) }) }}>
        <label htmlFor={`${id}-name`}>{t('subscriptionName')}</label><Input id={`${id}-name`} value={name} maxLength={200} disabled={busy} onChange={handleNameChange} />
        <label htmlFor={`${id}-priority`}>{t('subscriptionPriority')}</label><Input id={`${id}-priority`} type="number" min={-1000} max={1000} step={1} value={priority} disabled={busy} onChange={handlePriorityChange} />
        <p className={css['bodyCopy']}>{t('subscriptionEditHint')}</p><div className={css['dialogActions']}><Button variant="outline" disabled={busy} onClick={handleCancelEdit}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy || name.trim() === '' || !validPriority}>{t('subscriptionSave')}</Button></div></form>
    </Modal>
    <Modal open={resetting !== null} onClose={handleCloseReset} title={t('subscriptionUseResetTitle')} closeLabel={t('close')} className={css['dialog'] as string}>
      <p className={css['bodyCopy']}>{t('subscriptionUseResetHint').replace('{account}', resetting?.label ?? '')}</p>
      {resetting?.usage?.resetEarliestExpiresAt !== undefined && <p className={css['resetDialogMeta']}>
        {t('subscriptionUseResetExpiry').replace('{time}', date(resetting.usage.resetEarliestExpiresAt, t('subscriptionUnknown')))}
      </p>}
      <div className={css['dialogActions']}>
        <Button variant="outline" disabled={busy} onClick={handleCancelReset}>{t('cancel')}</Button>
        <Button variant="primary" disabled={busy} onClick={handleConfirmReset}>{t('subscriptionUseResetConfirm')}</Button>
      </div>
    </Modal>
    <Modal open={removing !== null} onClose={handleCloseRemove} title={t('subscriptionRemoveTitle')} closeLabel={t('close')} className={css['dialog'] as string}>
      <p className={css['bodyCopy']}>{t('subscriptionRemoveHint').replace('{account}', removing?.label ?? '')}</p>
      <div className={css['dialogActions']}><Button variant="outline" disabled={busy} onClick={handleCancelRemove}>{t('cancel')}</Button>
        <Button variant="outline" className={css['danger']} disabled={busy} onClick={handleConfirmRemove}>{t('subscriptionRemove')}</Button></div>
    </Modal>
  </div>
}
