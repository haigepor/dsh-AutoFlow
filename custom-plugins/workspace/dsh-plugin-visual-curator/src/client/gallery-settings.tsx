/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Gallery accounts, sign-in and browsing saved originals use shared controls. */
import type { ActionArgs, ConfigurationView } from './contract.ts'
import type { WorkbenchProps } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'
import type { GalleryAccount, GalleryCollection, GalleryPage, GalleryPhoto, GalleryPhotoScope, GalleryLoginView } from '../shared/gallery.ts'
import { connectGalleryLogin, withGalleryAccount } from './gallery-login.ts'
import { createGalleryMedia, galleryImageSource } from './gallery-media.tsx'

interface Props {
  config: ConfigurationView; actions: WorkbenchProps['actions']; t: WorkbenchText
  saveSource(source: ConfigurationView['source']): Promise<void>
}

/** @param React Shell runtime. @param ui Shared primitives. @returns Stable account-gallery settings component. */
export function createGallerySettings(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Button, Input, Tag, StateDot, Menu, Modal, SegmentedTabs } = ui
  const { GallerySkeleton, GalleryLoadMore } = createGalleryMedia(React, ui)
  return function GallerySettings({ config, actions, t, saveSource }: Props) {
    const source = config.source, accounts = source.unsplash.accounts
    const [selectedAccount, setSelectedAccount] = React.useState<string>(source.unsplash.defaultAccountId ?? accounts[0]?.id ?? '')
    const [folders, setFolders] = React.useState<GalleryPage<GalleryCollection>>({ items: [], nextCursor: null })
    const [photos, setPhotos] = React.useState<GalleryPage<GalleryPhoto>>({ items: [], nextCursor: null })
    const [scope, setScope] = React.useState<Exclude<GalleryPhotoScope, { kind: 'search' }> | null>(null), [folderTitle, setFolderTitle] = React.useState('')
    const [loading, setLoading] = React.useState(false), [saving, setSaving] = React.useState(false)
    const [appending, setAppending] = React.useState(false), [photoPage, setPhotoPage] = React.useState(0)
    const [error, setError] = React.useState(''), [status, setStatus] = React.useState<Record<string, 'ready' | 'error'>>({})
    const [accountMenu, setAccountMenu] = React.useState(false), [accountActions, setAccountActions] = React.useState(false)
    const [dataKey, setDataKey] = React.useState('')
    const galleryId = React.useId()
    const [editor, setEditor] = React.useState<{ account?: GalleryAccount; id: string } | null>(null)
    const [label, setLabel] = React.useState(''), [connecting, setConnecting] = React.useState(false), [connectionError, setConnectionError] = React.useState('')
    const [login, setLogin] = React.useState<GalleryLoginView | null>(null)
    const [verifiedAccount, setVerifiedAccount] = React.useState<GalleryAccount | null>(null)
    const labelValue = React.useRef('')
    const request = React.useRef<AbortController | null>(null), connection = React.useRef<AbortController | null>(null), sequence = React.useRef(0), alive = React.useRef(true)
    const failedAppend = React.useRef(false)
    const seenCursors = React.useRef(new Set<string>())
    const scopeHeading = React.useRef<HTMLSpanElement>(null), focusScope = React.useRef(false)
    const editorVersion = React.useRef(0)
    React.useEffect(() => { alive.current = true; return () => { alive.current = false; request.current?.abort(); connection.current?.abort() } }, [])
    const accountKey = accounts.map(account => `${account.id}:${account.userId}:${account.credentialRef}`).join('|')
    const account = accounts.find(item => item.id === selectedAccount) ?? accounts.find(item => item.id === source.unsplash.defaultAccountId) ?? accounts[0]
    const expectedDataKey = `${account?.id ?? ''}:${account?.userId ?? ''}`, dataMatches = !!account && dataKey === expectedDataKey
    const activeTab = scope?.kind === 'bookmarks' ? 'bookmarks' : 'collections'
    const viewTabs = [
      { value: 'collections', label: <span className="vc-gallery-tab-label"><ui.IconFolderOpenOutlineRegular size={14} />{t('galleryFolders')}</span>, id: `${galleryId}-collections-tab`, panelId: `${galleryId}-collections-panel` },
      { value: 'bookmarks', label: <span className="vc-gallery-tab-label"><ui.IconPinOutlineRegular size={14} />{t('galleryBookmarks')}</span>, id: `${galleryId}-bookmarks-tab`, panelId: `${galleryId}-bookmarks-panel` },
    ] as const
    const defaultAccount = source.unsplash.defaultAccountId === account?.id
    const errorText = (value: unknown) => {
      const code = value && typeof value === 'object' && 'code' in value ? value.code : ''
      if (code === 'gallery-reference-limit') return t('galleryReferenceLimit')
      if (code === 'source-request-timeout') return t('galleryRequestTimeout')
      if (code === 'source-dns-failed') return t('galleryDnsError')
      if (code === 'source-tls-failed') return t('galleryTlsError')
      if (code === 'source-network-failed' || code === 'source-response-incomplete') return t('galleryNetworkError')
      if (typeof code === 'string' && code.startsWith('gallery-login-')) return t(code === 'gallery-login-browser-unavailable' ? 'galleryLoginBrowserError' : code === 'gallery-login-window-closed' ? 'galleryLoginClosed' : code === 'gallery-login-timeout' ? 'galleryLoginTimeout' : code === 'gallery-login-account-mismatch' ? 'galleryAccountMismatch' : code === 'gallery-login-duplicate' ? 'galleryDuplicateAccount' : code === 'gallery-login-busy' ? 'galleryLoginBusy' : 'galleryLoginError')
      return t(code === 'source-auth-required' || code === 'configuration-required' || code === 'owner-denied' ? 'gallerySessionError' : code === 'source-continuation-invalid' ? 'galleryPageChanged' : code === 'source-rate-limited' ? 'galleryRateLimited' : code === 'source-client-unavailable' ? 'galleryClientMissing' : code === 'source-access-check' || code === 'source-access-denied' ? 'galleryAccessError' : 'galleryConnectionError')
    }
    const read = async <T,>(operation: string, args: ActionArgs, signal: AbortSignal, refresh = false): Promise<T> => await actions.galleryRead(operation, args, signal, { refresh }) as T
    const load = async (nextScope: Exclude<GalleryPhotoScope, { kind: 'search' }> | null, append = false, title = '', refresh = false) => {
      if (!account) return
      focusScope.current = nextScope?.kind === 'collection' && !append
      request.current?.abort()
      const controller = new AbortController(); request.current = controller
      failedAppend.current = false
      const current = ++sequence.current
      if (!append) seenCursors.current.clear()
      setDataKey(expectedDataKey); setLoading(true); setAppending(append); setError(''); setScope(nextScope); setFolderTitle(title)
      if (!append) {
        setPhotoPage(0)
        if (!dataMatches || JSON.stringify(scope) !== JSON.stringify(nextScope)) {
          if (nextScope) setPhotos({ items: [], nextCursor: null })
          else setFolders({ items: [], nextCursor: null })
        }
      }
      try {
        const args = {
          accountId: account.id, ...(nextScope ? { scope: { ...nextScope } } : {}), cursor: append ? (nextScope ? photos.nextCursor : folders.nextCursor) : null,
        }
        if (nextScope) {
          const page = await read<GalleryPage<GalleryPhoto>>('gallery-photos', args, controller.signal, refresh)
          if (!alive.current || current !== sequence.current) return
          if (page.nextCursor && (page.nextCursor === args.cursor || seenCursors.current.has(page.nextCursor))) throw Object.assign(new Error('gallery-cursor-cycle'), { code: 'source-continuation-invalid' })
          const items = append ? [...new Map([...photos.items, ...page.items].map(item => [item.id, item])).values()] : page.items
          if (items.length > config.limits.maxGalleryReferenceFiles) throw Object.assign(new Error('gallery-reference-limit'), { code: 'gallery-reference-limit' })
          if (args.cursor) seenCursors.current.add(args.cursor)
          setPhotos({ ...page, items })
        } else {
          const page = await read<GalleryPage<GalleryCollection>>('gallery-collections', args, controller.signal, refresh)
          if (!alive.current || current !== sequence.current) return
          if (page.nextCursor && (page.nextCursor === args.cursor || seenCursors.current.has(page.nextCursor))) throw Object.assign(new Error('gallery-cursor-cycle'), { code: 'source-continuation-invalid' })
          if (args.cursor) seenCursors.current.add(args.cursor)
          setFolders(previous => ({ ...page, items: append ? [...new Map([...previous.items, ...page.items].map(item => [item.id, item])).values()] : page.items })); setStatus(previous => ({ ...previous, [account.id]: 'ready' }))
        }
        return true
      } catch (failure) { if (alive.current && !controller.signal.aborted && current === sequence.current) { failedAppend.current = append; setError(errorText(failure)); if (!nextScope) setStatus(previous => ({ ...previous, [account.id]: 'error' })) } }
      finally { if (alive.current && current === sequence.current) { setLoading(false); setAppending(false) } }
    }
    React.useEffect(() => {
      if (account) void load(null)
      else { request.current?.abort(); ++sequence.current; setError(''); setLoading(false) }
    }, [account?.id, accountKey])
    React.useEffect(() => { if (focusScope.current && scope?.kind === 'collection') { scopeHeading.current?.focus({ preventScroll: true }); focusScope.current = false } }, [scope?.kind, folderTitle])
    const updateSource = async (next: ConfigurationView['source']) => { setSaving(true); setError(''); try { await saveSource(next) } catch (failure) { if (alive.current) setError(errorText(failure)); throw failure } finally { if (alive.current) setSaving(false) } }
    const setDefault = () => { if (account) void updateSource({ ...source, provider: 'unsplash', unsplash: { ...source.unsplash, defaultAccountId: account.id } }).catch(error => { /* updateSource displays the failure. */ }) }
    const removeAccount = () => { if (!account) return; void updateSource({ ...source, unsplash: { ...source.unsplash, accounts: accounts.filter(item => item.id !== account.id), defaultAccountId: source.unsplash.defaultAccountId === account.id ? null : source.unsplash.defaultAccountId } }).catch(error => { /* updateSource displays the failure. */ }) }
    const begin = async (value?: GalleryAccount) => {
      const version = ++editorVersion.current, controller = new AbortController()
      connection.current?.abort(); connection.current = controller
      labelValue.current = value?.label ?? ''; setLabel(labelValue.current); setConnectionError(''); setLogin(null); setVerifiedAccount(null)
      setEditor({ ...(value ? { account: value } : {}), id: crypto.randomUUID() })
      let captured = false
      try {
        const account = await connectGalleryLogin(actions.galleryRead, { revision: config.revision, operationId: crypto.randomUUID(), ...(value ? { accountId: value.id } : {}) }, { signal: controller.signal, pollIntervalMs: source.unsplash.login.pollIntervalMs, requestTimeoutMs: config.limits.requestTimeoutMs, onStatus: view => { if (alive.current && version === editorVersion.current) { setLogin(view); setConnecting(view.state === 'ready' || view.state === 'saving' || view.state === 'saved') } } })
        controller.signal.throwIfAborted()
        captured = true; setVerifiedAccount(account)
        const saved: GalleryAccount = { ...account, label: labelValue.current.trim() || account.label }
        await saveSource(withGalleryAccount(source, saved))
        if (alive.current && version === editorVersion.current) { setEditor(null); setSelectedAccount(saved.id) }
      } catch (failure) { if (alive.current && version === editorVersion.current && !controller.signal.aborted) setConnectionError(captured ? t('gallerySaveConnectionError') : errorText(failure)) }
      finally { if (alive.current && version === editorVersion.current) setConnecting(false) }
    }
    const edit = (value?: GalleryAccount) => { void begin(value) }
    const retryValidation = async () => {
      const controller = connection.current, version = editorVersion.current
      if (!login || !controller || controller.signal.aborted) return
      setConnectionError('')
      try {
        const next = await actions.galleryRead('gallery-login-retry', { loginId: login.id }, controller.signal) as GalleryLoginView
        if (alive.current && version === editorVersion.current) setLogin(next)
      } catch (failure) { if (alive.current && version === editorVersion.current && !controller.signal.aborted) setConnectionError(errorText(failure)) }
    }
    const close = () => { if (!connecting) { ++editorVersion.current; connection.current?.abort(); setEditor(null); setLogin(null); setConnectionError('') } }
    const retryConnection = async () => {
      if (!verifiedAccount) { edit(editor?.account); return }
      setConnecting(true); setConnectionError('')
      try {
        const saved = { ...verifiedAccount, label: labelValue.current.trim() || verifiedAccount.label }
        await saveSource(withGalleryAccount(source, saved))
        if (alive.current) { setEditor(null); setSelectedAccount(saved.id) }
      } catch (_error) { if (alive.current) setConnectionError(t('gallerySaveConnectionError')) }
      finally { if (alive.current) setConnecting(false) }
    }
    const locked = saving || connecting
    const visiblePhotos = photos.items.slice(0, (photoPage + 1) * config.limits.pageSize)
    const nextPhotos = async () => { if (visiblePhotos.length < photos.items.length) setPhotoPage(value => value + 1); else if (photos.nextCursor && await load(scope, true, folderTitle)) setPhotoPage(value => value + 1) }
    const browse = (value: 'collections' | 'bookmarks') => {
      if (value === 'collections') void load(null)
      else if (value === 'bookmarks') void load({ kind: 'bookmarks' })
    }
    return <section className="vc-gallery-settings" aria-label={t('galleryAccounts')}>
      <header className="vc-gallery-heading"><div className="vc-gallery-brand"><h3>{t('galleryBrand')}</h3><Tag>{t('galleryAccounts')} {accounts.length}</Tag></div><div className="vc-gallery-heading-actions"><Button variant="outline" disabled={locked} onClick={() => edit()}><ui.IconPlusOutlineRegular size={16} />{t('galleryAddAccount')}</Button></div></header>
      <div className="vc-gallery-layout">
        {!!accounts.length && <div className="vc-gallery-mobile-account"><Menu listClassName="vc-menu" open={accountMenu} onClose={() => setAccountMenu(false)} selectedId={account?.id} portal items={accounts.map(item => ({ id: item.id, label: `${item.label} · @${item.username}` }))} onSelect={value => { setSelectedAccount(value); setAccountMenu(false) }} anchor={<Button variant="outline" className="vc-gallery-mobile-account-trigger" aria-label={t('galleryChooseAccount')} aria-haspopup="menu" aria-expanded={accountMenu} disabled={locked} onClick={() => setAccountMenu(value => !value)}><span><strong>{account?.label}</strong><small>@{account?.username}</small></span><ui.IconChevronDownOutlineRegular size={14} /></Button>} /></div>}
        <nav className="vc-gallery-accounts" aria-label={t('galleryAccounts')}>
          <div className="vc-gallery-account-section-label">{t('galleryAccounts')}<span>{accounts.length}</span></div>
          {accounts.map(item => <Button variant="ghost" key={item.id} className="vc-gallery-account" aria-pressed={account?.id === item.id} disabled={locked} onClick={() => setSelectedAccount(item.id)}><span className="vc-gallery-avatar" aria-hidden="true">{(item.name || item.label).slice(0, 1).toUpperCase()}<span className="vc-gallery-account-status"><StateDot state={status[item.id] === 'error' ? 'warning' : status[item.id] === 'ready' ? 'done' : 'idle'} /></span></span><span><strong>{item.label}</strong><small className="vc-gallery-account-subline"><span>@{item.username}</span>{source.provider === 'unsplash' && source.unsplash.defaultAccountId === item.id && <Tag>{t('galleryDefault')}</Tag>}</small></span></Button>)}
          {!accounts.length && <p className="vc-gallery-sidehint">{t('galleryNoAccounts')}</p>}
        </nav>
        <div className="vc-gallery-content" aria-busy={loading || saving}>
          {account && <div className="vc-gallery-toolbar"><SegmentedTabs className="vc-gallery-tabs" variant="underline" label={t('galleryBrowse')} items={viewTabs} value={activeTab} onChange={browse} />
            <div className="vc-gallery-account-actions"><Button size="sm" variant="ghost" aria-label={t('galleryRefresh')} disabled={locked || loading} onClick={() => { void load(scope, false, folderTitle, true) }}><ui.IconRefreshOutlineRegular size={14} /><span className="vc-gallery-refresh-label">{t('refresh')}</span></Button>
              <Menu listClassName="vc-menu" open={accountActions} onClose={() => setAccountActions(false)} portal items={[{ id: 'default', label: t(defaultAccount ? 'galleryDefault' : 'gallerySetDefault'), disabled: locked || defaultAccount }, { id: 'reconnect', label: t('galleryReconnect'), disabled: locked }, { id: 'remove', label: t('galleryRemove'), disabled: locked }]} onSelect={value => { setAccountActions(false); if (value === 'default') setDefault(); else if (value === 'reconnect') edit(account); else removeAccount() }} anchor={<Button size="sm" variant="ghost" disabled={locked} aria-haspopup="menu" aria-expanded={accountActions} onClick={() => setAccountActions(value => !value)}>{t('galleryAccountActions')}<ui.IconChevronDownOutlineRegular size={12} /></Button>} />
            </div>
          </div>}
          {dataMatches && scope?.kind === 'collection' && <div className="vc-gallery-contextbar">
            {scope.kind === 'collection' && <div className="vc-gallery-breadcrumb"><Button size="sm" variant="ghost" disabled={locked} onClick={() => browse('collections')}><ui.IconChevronLeftOutlineRegular size={12} />{t('galleryFolders')}</Button><span ref={scopeHeading} tabIndex={-1} title={folderTitle}>{folderTitle}</span></div>}
          </div>}
          {account && !dataMatches && <GallerySkeleton kind={scope ? 'photos' : 'folders'} count={config.limits.pageSize} label={t('galleryLoading')} />}
          {viewTabs.map(view => <div className="vc-gallery-view" key={view.value} id={view.panelId} role={account ? 'tabpanel' : undefined} aria-labelledby={account ? view.id : undefined} hidden={activeTab !== view.value}>{activeTab === view.value && dataMatches && <>
          {loading && !appending ? <GallerySkeleton kind={scope ? 'photos' : 'folders'} count={config.limits.pageSize} label={t('galleryLoading')} /> : <>
          {!scope ? <div className="vc-gallery-folders">{folders.items.map(folder => <Button variant="ghost" className="vc-gallery-folder" key={folder.id} disabled={locked} onClick={() => { void load({ kind: 'collection', collectionId: folder.id }, false, folder.title) }}>{folder.coverUrl ? <img src={galleryImageSource(folder.coverPath, folder.coverUrl)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="vc-gallery-folder-cover"><ui.IconFolderOpenOutlineRegular size={24} /></span>}<span className="vc-gallery-folder-info"><strong>{folder.title}</strong><small>{folder.totalPhotos} {t('galleryPhotoUnit')}{folder.private && <Tag>{t('galleryPrivate')}</Tag>}</small></span></Button>)}</div> : <div className="vc-gallery-photos">{visiblePhotos.map(photo => <figure key={photo.id}><a href={photo.pageUrl} target="_blank" rel="noreferrer"><img className="vc-gallery-settings-preview" src={galleryImageSource(photo.thumbnailPath, photo.thumbnailUrl)} alt={photo.title || photo.id} loading="lazy" decoding="async" referrerPolicy="no-referrer" /></a><figcaption><div className="vc-gallery-credit"><span>{photo.photographer || t('galleryBrand')}</span><small>{photo.width} × {photo.height}</small>{photo.premium && <Tag>{t('galleryPremiumBrand')}</Tag>}</div></figcaption></figure>)}</div>}
           {!error && (scope ? !photos.items.length : !folders.items.length) && <div className="vc-gallery-empty"><ui.IconFolderOpenOutlineRegular size={24} /><strong>{t(!scope ? 'galleryEmptyFoldersTitle' : scope.kind === 'bookmarks' ? 'galleryEmptyBookmarksTitle' : 'galleryEmptyPhotosTitle')}</strong><p>{t(!scope ? 'galleryEmptyFolders' : scope.kind === 'bookmarks' ? 'galleryEmptyBookmarks' : 'galleryEmptyPhotos')}</p></div>}
          <GalleryLoadMore hasMore={scope ? visiblePhotos.length < photos.items.length || !!photos.nextCursor : !!folders.nextCursor} loading={loading} disabled={locked || !!error} version={scope ? `${visiblePhotos.length}:${photos.nextCursor}` : folders.items.length} kind={scope ? 'photos' : 'folders'} label={t('galleryLoading')} onLoad={() => { if (scope) void nextPhotos(); else void load(null, true) }} />
          </>}
          </>}</div>)}
          {error && <p className="vc-notice" role="alert">{error}<Button size="sm" variant="ghost" disabled={locked || loading || !account} onClick={() => { void load(scope, failedAppend.current, folderTitle) }}>{t('retry')}</Button></p>}
        </div>
      </div>
      <Modal open={!!editor} onClose={close} closeOnBackdropClick={false} title={t(editor?.account ? 'galleryReconnect' : 'galleryAddAccount')} description={t('galleryConnectionHint')} closeLabel={t('close')} className="vc-dialog vc-gallery-connect-modal" footer={<div className="vc-dataset-actions"><Button variant="outline" disabled={connecting} onClick={close}>{t('cancel')}</Button>{login?.state === 'retry-paused' ? <Button variant="primary" onClick={() => { void retryValidation() }}>{t('galleryLoginRetryVerification')}</Button> : connectionError && <Button variant="primary" onClick={() => { void retryConnection() }}>{t(verifiedAccount ? 'gallerySaveConnection' : 'galleryLoginRetry')}</Button>}</div>}>
        <div className="vc-stack"><div className="vc-gallery-login-progress" role="status" aria-live="polite"><StateDot state={connectionError || login?.state === 'retry-paused' ? 'warning' : 'ongoing'} /><div><strong>{t(login?.state === 'retry-paused' ? 'galleryLoginPaused' : connectionError ? 'galleryLoginIncomplete' : connecting ? 'galleryConnecting' : login?.state === 'retrying' ? 'galleryLoginRetrying' : login?.state === 'validating' ? 'galleryLoginValidating' : login?.state === 'waiting' ? 'galleryLoginWaiting' : 'galleryLoginOpening')}</strong><p>{t(login?.state === 'retry-paused' ? 'galleryLoginPausedHint' : connectionError ? 'galleryLoginFailedHint' : login?.state === 'retrying' || login?.state === 'validating' && !login.errorCode ? 'galleryLoginVerifyHint' : login?.errorCode === 'source-access-check' || login?.errorCode === 'source-access-denied' ? 'galleryLoginAccessCheck' : 'galleryLoginHint')}</p>{login?.validation && <small>{t('analysisAttempt')} {login.validation.attempt} / {login.validation.limit}</small>}</div></div><label>{t('galleryAccountName')}<Input value={label} maxLength={80} disabled={connecting} placeholder={t('galleryAccountNameHint')} onChange={event => { labelValue.current = event.target.value; setLabel(event.target.value) }} /></label><p className="vc-gallery-login-privacy">{t('gallerySessionSecurity')}</p>{(connectionError || login?.state === 'retry-paused' && login.errorCode) && <p className="vc-notice" role="alert">{connectionError || errorText({ code: login?.errorCode })}</p>}</div>
      </Modal>
    </section>
  }
}
