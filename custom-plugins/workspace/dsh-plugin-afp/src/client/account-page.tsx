/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Account, vision model and feature settings page aligned with Settings HeroUI cards and capsule tabs. */
import { createSelectField } from './select-field.tsx'
import type { AfpAccountSection, AfpFeature, AfpState, AfpStore, AfpText, AfpWorkbenchContext } from './contract.ts'

export type ConfigurationFormComponent = import('react').ComponentType<{
  view: string
  className?: string
  section?: AfpAccountSection
  sectionId?: string
  onSaved?: () => void
}>

interface ConfigReadPayload {
  revision: string
  username?: string | null
  config: Record<string, unknown>
  credentials: Record<string, { configured?: boolean; writable?: boolean }>
  token?: { configured?: boolean; verifiedAt?: number | null; expiresAt?: number | null }
  vision?: {
    selected?: { provider: string; model: string } | null
    models?: { provider: string; providerName: string; id: string; name: string }[]
    unavailableProviders?: string[]
  }
}

const BUDGET_FIELDS = ['targetPerCategory', 'batchSize', 'maxBatches', 'concurrency', 'maxConcurrentRefreshRuns', 'threshold'] as const
const CREDENTIAL_KEYS = ['usernameRef', 'passwordRef', 'accessTokenRef'] as const

/** @param React Shared React runtime. @param ui Shared primitives. @param ctx Client context. @param t Locale lookup. @param store Shared AFP store. @param _ConfigurationForm Retained for entry signature parity. @returns Account settings page component. */
export function createAccountPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  ctx: AfpWorkbenchContext,
  t: AfpText,
  store: AfpStore,
  _ConfigurationForm: ConfigurationFormComponent,
) {
  const { Button, DisclosureRow, Input, SegmentedTabs, StateDot, Switch, Tag, Toast, Tooltip } = ui
  const SelectField = createSelectField(React, ui)

  function AccountProfile({ state }: { state: AfpState }) {
    const region = state.regions.profile
    const user = region.data
    const configured = Boolean(state.account?.token?.configured)
    const ready = configured && Boolean(state.status?.features?.includes('read'))
    const display = (value?: string | null) => value || t('notAvailable')
    const refreshBtn = <Button
      variant="ghost"
      size="sm"
      disabled={!ready || region.loading}
      aria-busy={region.loading}
      onClick={() => { void store.loadProfile() }}
      aria-label={t('refreshAccount')}>
      {region.loading ? <StateDot state="ongoing" size={14} /> : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={15} /> : t('refresh')}
    </Button>

    return <aside className="afp-settings-card afp-user-profile" aria-label={t('accountInformation')} aria-busy={region.loading}>
      <div className="afp-settings-heading">
        <div>
          <h3>{t('accountInformation')}</h3>
        </div>
        {Tooltip ? <Tooltip label={t('refreshAccount')} portal maxWidth={180}>{refreshBtn}</Tooltip> : refreshBtn}
      </div>
      {region.loading && !user ? <div className="afp-profile-skeleton" role="status" aria-label={t('loading')}>
        {Array.from({ length: 5 }, (_, index) => <span className="afp-skeleton" key={index} />)}
      </div> : null}
      {region.error ? <div className="afp-notice afp-row" role="alert">
        <span>{t('accountReadFailed')}</span>
        <Button variant="outline" size="sm" disabled={!ready || region.loading} onClick={() => { void store.loadProfile() }}>{t('retry')}</Button>
      </div> : null}
      {user ? <>
        <div className="afp-user-identity">
          <span className="afp-user-avatar" aria-hidden="true">{(user.firstName || user.login || 'A').slice(0, 1).toUpperCase()}</span>
          <div>
            <h4>{[user.firstName, user.lastName].filter(Boolean).join(' ') || display(user.login)}</h4>
            <p>{display(user.login)}</p>
          </div>
        </div>
        <div className="afp-user-credit">
          <span>{t('creditBalance')}</span>
          <strong>{user.credit == null ? t('notAvailable') : String(user.credit)}</strong>
        </div>
        <dl className="afp-user-fields">
          <div><dt>{t('accountEmail')}</dt><dd>{display(user.email)}</dd></div>
          <div><dt>{t('accountId')}</dt><dd>{display(user.id)}</dd></div>
          <div><dt>{t('clientId')}</dt><dd>{display(user.clientId)}</dd></div>
        </dl>
        {user.subjectToCredit !== null && user.subjectToCredit !== undefined ? <small className="afp-muted">
          {t(user.subjectToCredit ? 'creditBilling' : 'subscriptionBilling')}
        </small> : null}
      </> : null}
      {!user && !region.loading && !region.error ? <div className="afp-profile-empty">
        <span className="afp-empty-icon" aria-hidden="true">{ui.IconShieldOutlineRegular ? <ui.IconShieldOutlineRegular size={18} /> : null}</span>
        <p>{t(configured ? 'enableReadForAccount' : 'loginToViewAccount')}</p>
      </div> : null}
    </aside>
  }

  function FeatureRow({ feature, state }: { feature: AfpFeature; state: AfpState }) {
    const [failedIcon, setFailedIcon] = React.useState('')
    const title = ctx.locale.resolveText(feature.title)
    const description = ctx.locale.resolveText(feature.description)
    const status = feature.running ? 'running' : feature.enabled ? 'selected' : 'unselected'
    const FallbackIcon = feature.kind === 'script'
      ? ui.IconCodeOutlineRegular
      : feature.kind === 'skill'
        ? ui.IconSkillOutlineRegular
        : ui.IconPanelLeftOutlineRegular

    return <li className="afp-feature-row">
      <span className="afp-roster-avatar afp-feature-avatar" aria-hidden="true">
        {feature.icon && failedIcon !== feature.icon
          ? <span className="afp-feature-artwork" style={{ maskImage: `url("${feature.icon}")`, WebkitMaskImage: `url("${feature.icon}")` }}>
            <img src={feature.icon} alt="" onError={() => setFailedIcon(feature.icon ?? '')} />
          </span>
          : FallbackIcon ? <FallbackIcon size={18} /> : null}
      </span>
      <div className="afp-feature-copy">
        <div className="afp-feature-head">
          <span className="afp-roster-name">{title}</span>
          <span className="afp-feature-status" data-state={status}>
            <span className="afp-feature-dot" aria-hidden="true" />
            {t(status)}
          </span>
        </div>
        {description ? <p className="afp-roster-desc">{description}</p> : null}
      </div>
      <Switch
        checked={state.pendingTargets[feature.id] ?? feature.enabled}
        label={title}
        loading={state.saving.includes(feature.id)}
        onChange={next => { void store.toggle(feature.id, next) }}
      />
    </li>
  }

  return function AccountPage({ state }: { state: AfpState }) {
    const account = state.account
    const [section, setSection] = React.useState<AfpAccountSection>('credentials')
    const [loaded, setLoaded] = React.useState<ConfigReadPayload | null>(null)
    const [draft, setDraft] = React.useState<Record<string, unknown>>({})
    const [jsonText, setJsonText] = React.useState('')
    const [secrets, setSecrets] = React.useState<Record<string, string>>({})
    const [visibleCredentials, setVisibleCredentials] = React.useState<Record<string, boolean>>({})
    const [revealedCredentials, setRevealedCredentials] = React.useState<Record<string, string>>({})
    const [readingCredentials, setReadingCredentials] = React.useState<Record<string, boolean>>({})
    const [budgetOpen, setBudgetOpen] = React.useState(false)
    const [advancedOpen, setAdvancedOpen] = React.useState(false)
    const [busy, setBusy] = React.useState(false)
    const [acquiringToken, setAcquiringToken] = React.useState(false)
    const [refreshingModels, setRefreshingModels] = React.useState(false)
    const [message, setMessage] = React.useState('')
    const [savedToast, setSavedToast] = React.useState('')
    const credentialReads = React.useRef<{ active: boolean; requests: Record<string, object> }>({ active: true, requests: {} })
    const sectionId = React.useId()
    const formId = React.useId()

    const clearCredentialViews = () => {
      credentialReads.current.requests = {}
      setRevealedCredentials({})
      setReadingCredentials({})
      setVisibleCredentials({})
    }

    const readConfig = async (preserveDraft = false, alive = () => true) => {
      const remote = (ctx as AfpWorkbenchContext & {
        remote?: {
          pluginManager: { invokeAction(name: string, action: string, input: Record<string, unknown>): Promise<{ ok: boolean; value?: { output?: string } }> }
          credentials: { set(ref: string, value: string): Promise<{ ok: boolean }> }
        }
      }).remote
      if (!remote) return
      const result = await remote.pluginManager.invokeAction('dsh-plugin-afp', 'configuration', { operation: 'read' })
      if (!result.ok || !result.value?.output) throw new Error('config-read-failed')
      const value = JSON.parse(result.value.output) as ConfigReadPayload
      if (!alive()) return
      clearCredentialViews()
      setLoaded(value)
      if (!preserveDraft) {
        const { visionBaseUrl: _b, visionKeyRef: _k, reasoningModel: _r, reasoningEffort: _e, ...editable } = value.config
        const next: Record<string, unknown> = {
          ...editable,
          ...(value.vision?.selected ? { visionProvider: value.vision.selected.provider, visionModel: value.vision.selected.model } : {}),
        }
        setDraft(next)
        setJsonText(JSON.stringify(next, null, 2))
        setSecrets(current => { const { usernameRef: _u, ...rest } = current; return rest })
      }
    }

    React.useEffect(() => {
      credentialReads.current.active = true
      let mounted = true
      void readConfig(false, () => mounted).catch(() => { if (mounted) setMessage(t('configUnavailable')) })
      return () => { mounted = false; credentialReads.current.active = false; credentialReads.current.requests = {} }
    }, [])

    React.useEffect(() => { clearCredentialViews(); setMessage('') }, [section])

    React.useEffect(() => {
      const region = state.regions.profile
      if (state.tab === 'account' && section === 'credentials' && state.account?.token?.configured
        && state.status?.features?.includes('read') && !region.data && !region.loading && !region.error) {
        void store.loadProfile()
      }
    }, [state.tab, section, state.account, state.status, state.regions.profile])

    const remote = (ctx as AfpWorkbenchContext & {
      remote?: {
        pluginManager: { invokeAction(name: string, action: string, input: Record<string, unknown>): Promise<{ ok: boolean; value?: { output?: string } }> }
        credentials: { set(ref: string, value: string): Promise<{ ok: boolean }> }
      }
    }).remote

    const info = (key: string) => loaded?.credentials?.[key]
    const hasCredential = (key: string) => Boolean((key === 'usernameRef' ? String(secrets[key] ?? '').trim() : secrets[key]) || info(key)?.configured)

    const saveSecrets = async (keys: readonly string[]) => {
      if (!loaded || !remote) return
      for (const key of keys) {
        const value = key === 'usernameRef' ? String(secrets[key] ?? '').trim() : secrets[key]
        if (!value) continue
        const ref = String(loaded.config[key] ?? '')
        const result = await remote.credentials.set(ref, value)
        if (!result.ok) throw new Error('credential-save-failed')
        setSecrets(current => {
          const next = { ...current, [key]: '' }
          if (key === 'usernameRef') delete next[key]
          return next
        })
        setVisibleCredentials(current => ({ ...current, [key]: false }))
      }
    }

    const acquireToken = async () => {
      if (!remote || !hasCredential('usernameRef') || !hasCredential('passwordRef')) {
        setMessage(t('tokenCredentialsRequired'))
        return
      }
      clearCredentialViews()
      setBusy(true)
      setAcquiringToken(true)
      setMessage('')
      try {
        await saveSecrets(['usernameRef', 'passwordRef'])
        const result = await remote.pluginManager.invokeAction('dsh-plugin-afp', 'configuration', { operation: 'acquire-token' })
        if (!result.ok || !result.value?.output) throw new Error('acquire-token-failed')
        const payload = JSON.parse(result.value.output) as { acquired?: boolean; error?: { code?: string } }
        if (payload.acquired === false) {
          const code = payload.error?.code ?? ''
          const authFailed = ['authentication-failed', 'login-failed', 'credentials-missing'].includes(code)
          if (authFailed) setLoaded(current => (current ? { ...current, token: { ...current.token, verifiedAt: null } } : current))
          setMessage(t(authFailed ? 'tokenAuthenticationFailed' : code === 'access-denied' ? 'tokenAccessDenied'
            : ['read-timeout', 'upstream-unavailable', 'rate-limited'].includes(code) ? 'tokenServiceUnavailable' : 'tokenAcquireFailed'))
          return
        }
        await readConfig(true)
        setSavedToast(t('tokenAcquired'))
        void store.resetAndReload()
      } catch (_error) {
        setMessage(t('tokenAcquireFailed'))
      } finally {
        setBusy(false)
        setAcquiringToken(false)
      }
    }

    const saveAll = async () => {
      if (!loaded || !remote) return
      clearCredentialViews()
      setBusy(true)
      setMessage('')
      try {
        const next = JSON.parse(jsonText) as Record<string, unknown>
        if (JSON.stringify(next) !== JSON.stringify(loaded.config)
          && CREDENTIAL_KEYS.some(key => next[key] !== loaded.config[key] && secrets[key])) {
          setMessage(t('referenceChangeRequired'))
          return
        }
        await saveSecrets(CREDENTIAL_KEYS)
        if (JSON.stringify(next) !== JSON.stringify(loaded.config)) {
          const result = await remote.pluginManager.invokeAction('dsh-plugin-afp', 'configuration', { operation: 'save', config: jsonText, revision: loaded.revision })
          if (!result.ok) throw new Error('config-save-failed')
        }
        await readConfig()
        setSavedToast(t('configSaved'))
        void store.resetAndReload()
      } catch (_error) {
        setMessage(t('configFailed'))
      } finally {
        setBusy(false)
      }
    }

    const revealCredential = async (key: string) => {
      if (!loaded || !remote) return
      const request = {}
      credentialReads.current.requests[key] = request
      const isCurrent = () => credentialReads.current.active && credentialReads.current.requests[key] === request
      setReadingCredentials(value => ({ ...value, [key]: true }))
      setMessage('')
      try {
        const result = await remote.pluginManager.invokeAction('dsh-plugin-afp', 'configuration', { operation: 'reveal-credential', key, revision: loaded.revision })
        if (!isCurrent()) return
        if (!result.ok || !result.value?.output) throw new Error('reveal-failed')
        const payload = JSON.parse(result.value.output) as { value?: unknown }
        if (typeof payload.value !== 'string' || !payload.value) throw new Error('reveal-empty')
        setRevealedCredentials(value => ({ ...value, [key]: payload.value as string }))
        setVisibleCredentials(value => ({ ...value, [key]: true }))
      } catch (_error) {
        if (isCurrent()) setMessage(t('credentialRevealFailed'))
      } finally {
        if (isCurrent()) {
          delete credentialReads.current.requests[key]
          setReadingCredentials(value => ({ ...value, [key]: false }))
        }
      }
    }

    const token = loaded?.token ?? account?.token
    const tokenExpired = token?.expiresAt != null && token.expiresAt <= Date.now()
    const credentialsDot: 'done' | 'warning' | 'idle' = tokenExpired ? 'warning' : token?.verifiedAt ? 'done' : 'idle'
    const visionModels = loaded?.vision?.models ?? []
    const modelOptions = visionModels.map(model => ({
      value: JSON.stringify([model.provider, model.id]),
      label: `${model.name === model.id ? model.id : `${model.name} (${model.id})`} · ${model.providerName}`,
    }))
    const modelValue = JSON.stringify([draft.visionProvider ?? '', draft.visionModel ?? ''])
    const modelAvailable = modelOptions.some(option => option.value === modelValue)
    const visionReady = Boolean(loaded ? modelAvailable : account?.visionConfigured)
    const visionDot: 'done' | 'idle' = visionReady ? 'done' : 'idle'
    const configLoading = !loaded && !message

    const tabItem = (value: AfpAccountSection, Icon: import('react').ComponentType<{ size?: number }> | undefined, dot: 'done' | 'warning' | 'idle') => ({
      value,
      id: `${sectionId}-${value}`,
      panelId: `${sectionId}-${value}-panel`,
      label: <span className="afp-settings-tab-label">
        {Icon ? <Icon size={16} /> : null}
        {t(`accountSection_${value}`)}
        <StateDot state={dot} />
      </span>,
    })

    const updateDraft = (patch: Record<string, unknown>) => {
      const next = { ...draft, ...patch }
      setDraft(next)
      setJsonText(JSON.stringify(next, null, 2))
    }

    return <div className="afp-settings-view">
      <div className="afp-settings-page">
        <header className="afp-topbar">
          <div className="afp-topbar-title">
            <h2>{t('tab_account')}</h2>
            {account?.profile ? <Tag tone="quiet">{t('profile')} · {account.profile}</Tag> : null}
          </div>
          <SegmentedTabs
            className="afp-settings-tabs"
            size="sm"
            label={t('accountSections')}
            value={section}
            onChange={setSection}
            items={[
              tabItem('credentials', ui.IconShieldOutlineRegular ?? ui.IconSettingsOutlineRegular, credentialsDot),
              tabItem('vision', ui.IconEyeOutlineRegular, visionDot),
              tabItem('features', ui.IconSkillOutlineRegular, 'done'),
            ]}
          />
        </header>

        {state.regions.account.error ? <div className="afp-notice afp-row" role="alert">
          <span>{t('regionReadFailed')}</span>
          <Button variant="ghost" size="sm" onClick={() => { void store.loadAccount() }}>{t('retry')}</Button>
        </div> : null}

        <div
          role="tabpanel"
          id={`${sectionId}-credentials-panel`}
          aria-labelledby={`${sectionId}-credentials`}
          hidden={section !== 'credentials'}>
          <div className="afp-image-settings-grid">
            <form className="afp-settings-card" onSubmit={event => { event.preventDefault(); void saveAll() }}>
              <div className="afp-settings-heading">
                <div>
                  <h3>{t('accountConfiguration')}</h3>
                  <p>{t('credentialsIntro')}</p>
                </div>
                <Tag tone={tokenExpired ? 'warning' : token?.verifiedAt ? 'success' : 'neutral'}>
                  {t(tokenExpired ? 'tokenExpired' : token?.verifiedAt ? 'tokenVerified' : token?.configured ? 'tokenUnverified' : 'missing')}
                </Tag>
              </div>
              {configLoading ? <div className="afp-profile-skeleton" role="status" aria-label={t('loading')}>
                {Array.from({ length: 4 }, (_, index) => <span className="afp-skeleton" key={index} />)}
              </div> : <div className="afp-stack">
                {CREDENTIAL_KEYS.map(key => {
                  const isUsername = key === 'usernameRef'
                  const visible = Boolean(visibleCredentials[key])
                  const inputId = `${formId}-${key}`
                  const visibilityLabel = `${t(visible ? 'hideCredential' : 'showCredential')} ${t(key)}`
                  const eye = <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M1.5 8s2.25-4 6.5-4 6.5 4 6.5 4-2.25 4-6.5 4S1.5 8 1.5 8Z" />
                    <circle cx={8} cy={8} r={1.75} />
                    {!visible ? <path d="m2 2 12 12" /> : null}
                  </svg>
                  const toggle = !isUsername ? <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className="afp-credential-visibility"
                    icon={readingCredentials[key] ? <StateDot state="ongoing" size={14} /> : eye}
                    aria-label={visibilityLabel}
                    aria-controls={inputId}
                    aria-pressed={visible}
                    aria-busy={Boolean(readingCredentials[key])}
                    disabled={busy || Boolean(readingCredentials[key]) || (!secrets[key] && !info(key)?.configured)}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => {
                      if (!visible && !secrets[key]) { void revealCredential(key); return }
                      setVisibleCredentials(current => ({ ...current, [key]: !current[key] }))
                      if (visible) setRevealedCredentials(current => { const next = { ...current }; delete next[key]; return next })
                    }}
                  /> : null
                  return <div key={key} className="afp-field">
                    <div className="afp-form-label">
                      <label htmlFor={inputId}>{t(key)}</label>
                      {info(key)?.configured ? <Tag tone="success">{t('configured')}</Tag> : null}
                    </div>
                    <div className={isUsername ? undefined : 'afp-secret-control'}>
                      <Input
                        className={`afp-wb-input${!isUsername && !visible ? ' afp-secret-masked' : ''}${!isUsername && info(key)?.configured && !secrets[key] && !visible ? ' afp-stored-mask' : ''}`}
                        id={inputId}
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="none"
                        value={isUsername ? (secrets[key] ?? loaded?.username ?? '') : (secrets[key] || revealedCredentials[key] || '')}
                        disabled={busy || info(key)?.writable === false}
                        aria-label={t(key)}
                        placeholder={t(!isUsername && info(key)?.configured ? 'maskedCredential' : 'enterCredential')}
                        onChange={event => {
                          const value = event.target.value
                          delete credentialReads.current.requests[key]
                          setReadingCredentials(current => ({ ...current, [key]: false }))
                          setRevealedCredentials(current => { const next = { ...current }; delete next[key]; return next })
                          setSecrets(current => ({ ...current, [key]: value }))
                          if (!value) setVisibleCredentials(current => ({ ...current, [key]: false }))
                        }}
                      />
                      {toggle && Tooltip ? <Tooltip label={visibilityLabel} side="top" portal>{toggle}</Tooltip> : toggle}
                    </div>
                  </div>
                })}
                <div className="afp-model-connection afp-token-action-bar">
                  <small role="status">
                    {token?.configured
                      ? (token.expiresAt == null ? t('tokenExpiryUnknown') : `${t('tokenExpiry')}: ${new Date(token.expiresAt).toLocaleString()}`)
                      : t('tokenCredentialsRequired')}
                  </small>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy || !hasCredential('usernameRef') || !hasCredential('passwordRef')}
                    aria-busy={acquiringToken}
                    onClick={() => { void acquireToken() }}>
                    {acquiringToken ? <StateDot state="ongoing" size={14} /> : null}
                    {t(acquiringToken ? 'acquiringToken' : 'acquireToken')}
                  </Button>
                </div>
              </div>}
              {message ? <p className="afp-notice" role="alert">{message}</p> : null}
              <footer className="afp-settings-footer">
                <small>{t('accountSavedHint')}</small>
                <Button variant="primary" type="submit" disabled={busy || !loaded} aria-busy={busy}>
                  {busy ? <StateDot state="ongoing" size={14} /> : null}
                  {t('saveConfig')}
                </Button>
              </footer>
            </form>
            <AccountProfile state={state} />
          </div>
        </div>

        <div
          role="tabpanel"
          id={`${sectionId}-vision-panel`}
          aria-labelledby={`${sectionId}-vision`}
          hidden={section !== 'vision'}>
          <form className="afp-settings-card" onSubmit={event => { event.preventDefault(); void saveAll() }}>
            <div className="afp-settings-heading">
              <div>
                <h3>{t('vision')}</h3>
                <p>{t('visionSettingsIntro')}</p>
              </div>
              <div className="afp-settings-heading-actions">
                <Tag tone={visionReady ? 'success' : 'neutral'}>{t(visionReady ? 'configured' : 'missing')}</Tag>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="afp-pill-btn"
                  disabled={busy || refreshingModels}
                  aria-busy={refreshingModels}
                  onClick={async () => {
                    setRefreshingModels(true)
                    setMessage('')
                    try { await readConfig(true, () => credentialReads.current.active) }
                    catch (_error) { if (credentialReads.current.active) setMessage(t('configUnavailable')) }
                    finally { if (credentialReads.current.active) setRefreshingModels(false) }
                  }}>
                  {refreshingModels ? <StateDot state="ongoing" size={14} /> : ui.IconRefreshOutlineRegular ? <ui.IconRefreshOutlineRegular size={14} /> : null}
                  {t('reload')}
                </Button>
              </div>
            </div>
            {configLoading ? <div className="afp-profile-skeleton" role="status" aria-label={t('loading')}>
              {Array.from({ length: 3 }, (_, index) => <span className="afp-skeleton" key={index} />)}
            </div> : <>
              <div className="afp-settings-select-field">
                <SelectField
                  label={t('visionModel')}
                  value={modelAvailable ? modelValue : ''}
                  disabled={busy || !modelOptions.length}
                  options={[
                    ...(!modelAvailable ? [{ value: '', label: t('visionSelectModel'), disabled: true }] : []),
                    ...modelOptions,
                  ]}
                  onChange={value => {
                    const [visionProvider, visionModel] = JSON.parse(value) as [string, string]
                    updateDraft({ visionProvider, visionModel })
                  }}
                />
                <small role="status">
                  {!modelAvailable
                    ? t(modelOptions.length ? 'visionSelectionRequired' : 'visionNoModels')
                    : loaded?.vision?.unavailableProviders?.length
                      ? t('visionCatalogPartial')
                      : t('visionManagedHelp')}
                </small>
              </div>

              {DisclosureRow ? <DisclosureRow
                className="afp-settings-advanced"
                icon={ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : undefined}
                title={t('screeningBudget')}
                open={budgetOpen}
                expandable
                expandOnRowClick
                onToggle={() => setBudgetOpen(current => !current)}>
                <div className="afp-settings-fields">
                  {BUDGET_FIELDS.map(key => <label key={key} className="afp-field">
                    <span>{t(key)}</span>
                    <Input
                      className="afp-wb-input"
                      type="number"
                      step={key === 'threshold' ? 0.01 : 1}
                      min={key === 'maxConcurrentRefreshRuns' ? 1 : undefined}
                      max={key === 'maxConcurrentRefreshRuns' ? 8 : undefined}
                      disabled={busy}
                      value={typeof draft[key] === 'number' || typeof draft[key] === 'string' ? String(draft[key]) : ''}
                      aria-label={t(key)}
                      onChange={event => updateDraft({ [key]: Number(event.target.value) })}
                    />
                  </label>)}
                </div>
              </DisclosureRow> : null}

              {DisclosureRow ? <DisclosureRow
                className="afp-settings-advanced"
                icon={ui.IconChevronDownOutlineRegular ? <ui.IconChevronDownOutlineRegular size={14} /> : undefined}
                title={t('advanced')}
                open={advancedOpen}
                expandable
                expandOnRowClick
                onToggle={() => setAdvancedOpen(current => !current)}>
                <div className="afp-stack afp-advanced-body">
                  <div className="afp-debug-row">
                    <span>{t('dailyCollectionCache')}</span>
                    <Switch
                      checked={draft.dailyCollectionCache === true}
                      disabled={busy}
                      label={t('dailyCollectionCache')}
                      onChange={checked => updateDraft({ dailyCollectionCache: checked })}
                    />
                  </div>
                  <div className="afp-debug-row">
                    <span>{t('debugLabel')}</span>
                    <Switch
                      checked={draft.debugEnabled === true}
                      disabled={busy}
                      label={t('debugEnabled')}
                      onChange={checked => updateDraft({ debugEnabled: checked })}
                    />
                  </div>
                  <label className="afp-field">
                    <span>{t('deployment')}</span>
                    <textarea
                      className="afp-textarea"
                      rows={10}
                      disabled={busy}
                      value={jsonText}
                      aria-label={t('deployment')}
                      spellCheck={false}
                      onChange={event => {
                        setJsonText(event.target.value)
                        try {
                          const parsed = JSON.parse(event.target.value) as unknown
                          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) setDraft(parsed as Record<string, unknown>)
                        } catch (_error) {
                          // Retain incomplete JSON draft while editing; saveAll validates on submit.
                        }
                      }}
                    />
                  </label>
                </div>
              </DisclosureRow> : null}
            </>}
            {message ? <p className="afp-notice" role="alert">{message}</p> : null}
            <footer className="afp-settings-footer">
              <small>{t('accountSavedHint')}</small>
              <Button variant="primary" type="submit" disabled={busy || refreshingModels || !loaded} aria-busy={busy}>
                {busy ? <StateDot state="ongoing" size={14} /> : null}
                {t('saveConfig')}
              </Button>
            </footer>
          </form>
        </div>

        <section
          role="tabpanel"
          id={`${sectionId}-features-panel`}
          aria-labelledby={`${sectionId}-features`}
          hidden={section !== 'features'}
          className="afp-feature-section">
          <div className="afp-roster-list">
            {(['script', 'skill', 'ui'] as const).map(kind => {
              const features = (state.features ?? []).filter(feature => feature.kind === kind)
              if (!features.length) return null
              return <section key={kind} className="afp-roster-group">
                <div className="afp-roster-group-head">
                  <h3>{t(kind)}</h3>
                  <span className="afp-count">{features.length}</span>
                </div>
                <ul className="afp-feature-roster">
                  {features.map(feature => <FeatureRow key={feature.id} feature={feature} state={state} />)}
                </ul>
              </section>
            })}
          </div>
        </section>

        {savedToast && Toast ? <Toast text={savedToast} tone="success" holdMs={4000} onDone={() => setSavedToast('')} /> : null}
      </div>
    </div>
  }
}
