/** Composer branch entry and local Git actions, sharing Forge's checkout and changes view. */
import { useCallback, type ChangeEvent, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button, IconBranchOutlineRegular, IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCloseOutlineRegular,
  IconDeliverDocRegular, IconFilesDiffOutlineRegular, IconInfoOutlineRegular, IconRemoteConnectionOutlineRegular,
  IconSearchOutlineRegular, IconSparkleRegular, IconUploadOutlineRegular, IconWorkspaceTreeOutlineRegular,
  Input, Menu, MenuItemButton,
  Modal, StateDot, TextArea, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ForgeBranches, ForgeGitFile, ForgeGitStatus, ForgeGitTarget } from '../types.ts'
import type { NS, ForgePanelKey } from './locales.ts'
import type { PanelSnapshot } from './source.ts'
import type {} from '@deepseek-ai/dsh-client-ui-worktree/client'
import { RefreshGlyph } from './RefreshGlyph.tsx'
import css from './GitBranch.module.css'

/** Local Git operations bound to the entry's Session. */
export interface GitBranchInjected {
  readonly hooks: { readonly panel: HostObservable<PanelSnapshot> }
  readonly read: (signal: AbortSignal) => Promise<RemoteResult<ForgeGitStatus>>
  readonly branches: (signal: AbortSignal) => Promise<RemoteResult<ForgeBranches>>
  readonly commit: (target: ForgeGitTarget, paths: readonly string[], message: string) => Promise<RemoteResult<void>>
  readonly push: (target: ForgeGitTarget, remote: string) => Promise<RemoteResult<void>>
  readonly switchBranch: (target: ForgeGitTarget, branch: string) => Promise<RemoteResult<void>>
  readonly generate: (target: ForgeGitTarget, paths: readonly string[]) => Promise<RemoteResult<string>>
  readonly viewChanges: () => void
  /** Open Forge's checkout status and refresh controls. */
  readonly viewCheckout: () => void
  readonly report: (key: ForgePanelKey, params?: Readonly<Record<string, string>>) => void
}

/** Standard Session and locale props plus the entry's own injection. */
export type GitBranchProps = InjectFace<GitBranchInjected> & PropsRenderFactories & PropsLocale<typeof NS>
  & Pick<PropsRuntime<'conversation.composer.dock'>, 'useSession' | 'useAccess'>

/** Split a repository-relative path into its base file name and parent directory. */
function splitFilePath(path: string): { readonly name: string; readonly dir: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

/** Resolve the localized status key for one changed file. */
function statusKeyOf(file: ForgeGitFile): ForgePanelKey {
  if (file.conflicted) return 'git.status.conflicted'
  if (file.index === '?' && file.worktree === '?') return 'git.status.untracked'
  if (file.index !== ' ' && file.worktree !== ' ') {
    if (file.index === 'R') return 'git.status.renamed'
    if (file.index === 'C') return 'git.status.copied'
    return 'git.status.stagedAndModified'
  }
  const code = file.index === ' ' ? file.worktree : file.index
  switch (code) {
    case 'A': return 'git.status.added'
    case 'D': return 'git.status.deleted'
    case 'R': return 'git.status.renamed'
    case 'C': return 'git.status.copied'
    case '?': return 'git.status.untracked'
    default: return 'git.status.modified'
  }
}

/** Primary status token driving the status letter's semantic color. */
function statusToneOf(file: ForgeGitFile): string {
  if (file.conflicted) return 'conflicted'
  return file.index === ' ' ? file.worktree : file.index
}

/**
 * Render the branch entry and Git dialog, or a checkout inspection failure entry.
 * @param props - Session hooks, Git operations, navigation, and localized copy.
 * @returns the branch entry with its Git dialog.
 */
export function GitBranch({
  usePanel, useSession, useAccess, read, branches, commit, push, switchBranch, generate,
  viewChanges, viewCheckout, renderFactorySlot, report, t,
}: GitBranchProps): ReactNode {
  const checkout = usePanel(snapshot => snapshot.state?.checkout)
  const worktreeRequest = usePanel(snapshot => snapshot.state?.worktree.request)
  const running = useSession(session => session.running)
  const canCommit = useAccess('forgePanel/gitCommit')
  const canPush = useAccess('forgePanel/gitPush')
  const canSwitch = useAccess('forgePanel/gitSwitch')
  const canGenerate = useAccess('forgePanel/gitMessage')
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<ForgeGitStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [operation, setOperation] = useState<'write' | 'generate' | null>(null)
  const pending = operation !== null
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState('')
  const [chosenRemote, setChosenRemote] = useState<string | null>(null)
  const [branchMenu, setBranchMenu] = useState(false)
  const [remoteMenu, setRemoteMenu] = useState(false)
  const [branchList, setBranchList] = useState<RemoteResult<ForgeBranches> | null>(null)
  const [query, setQuery] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const messageId = useId()
  const filesTitleId = useId()
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  const known = checkout?.state === 'ready'
  const readRevision = useRef(0)
  const reload = useCallback(async (signal: AbortSignal) => {
    const revision = ++readRevision.current
    setLoading(true)
    try {
      const result = await read(signal)
      if (signal.aborted || revision !== readRevision.current) return undefined
      if (result.ok) {
        setStatus(result.value)
        setSelected(current => new Set([...current].filter(path => result.value.files.some(file => file.path === path))))
        setReadError(null)
      } else setReadError(result.error.message)
      return result
    } catch (failure) {
      if (!signal.aborted && revision === readRevision.current) setReadError(failure instanceof Error ? failure.message : String(failure))
      return undefined
    } finally {
      if (!signal.aborted && revision === readRevision.current) setLoading(false)
    }
  }, [read])
  useEffect(() => {
    if (!known) { setStatus(null); setOpen(false); return }
    const control = new AbortController()
    void reload(control.signal)
    const focused = (): void => { void reload(control.signal) }
    window.addEventListener('focus', focused)
    return () => { control.abort(); window.removeEventListener('focus', focused) }
  }, [checkout, known, reload])
  useEffect(() => {
    if (!branchMenu) return
    const control = new AbortController()
    setBranchList(null)
    void branches(control.signal).then((result) => { if (!control.signal.aborted) setBranchList(result) })
    return () => { control.abort() }
  }, [branchMenu, branches])

  const current = known && status?.root === checkout.checkout.root ? status : null
  const trimmedFileQuery = fileQuery.trim().toLowerCase()
  const visibleFiles = useMemo(() => {
    if (current === null) return []
    if (trimmedFileQuery === '') return current.files
    return current.files.filter(file =>
      file.path.toLowerCase().includes(trimmedFileQuery)
      || (file.originalPath !== null && file.originalPath.toLowerCase().includes(trimmedFileQuery)))
  }, [current, trimmedFileQuery])
  const visibleSelectedCount = useMemo(
    () => visibleFiles.reduce((count, file) => count + (selected.has(file.path) ? 1 : 0), 0),
    [visibleFiles, selected],
  )
  const allVisibleSelected = visibleFiles.length > 0 && visibleSelectedCount === visibleFiles.length
  const someVisibleSelected = visibleSelectedCount > 0 && visibleSelectedCount < visibleFiles.length

  useEffect(() => {
    if (selectAllRef.current !== null) selectAllRef.current.indeterminate = someVisibleSelected
  }, [someVisibleSelected, allVisibleSelected, visibleFiles.length, open])

  const blocked = running ? t('git.busy') : current?.blocker === 'read-only' ? t('git.readOnly')
    : current?.blocker === 'outside-writable-root' ? t('git.outside') : null
  const locked = blocked !== null || pending || loading || readError !== null || current === null
  const remote = current === null ? '' : chosenRemote !== null && current.remotes.includes(chosenRemote) ? chosenRemote
    : current.remotes.find(candidate => current.upstream?.startsWith(`${candidate}/`))
      ?? (current.remotes.includes('origin') ? 'origin' : current.remotes[0] ?? '')
  const paths = useMemo(() => current?.files.filter(file => selected.has(file.path)).map(file => file.path) ?? [],
    [current, selected])
  const conflicted = current?.files.some(file => file.conflicted) === true
  const matchingBranches = branchList?.ok
    ? branchList.value.branches.filter(branch => branch.toLowerCase().includes(query.trim().toLowerCase())) : []
  const pushable = !locked && canPush && remote !== '' && current.branch !== null && current.head !== null
  const committable = !locked && canCommit && !conflicted && paths.length > 0 && message.trim() !== ''
  const switchReason = blocked ?? (current !== null && current.files.length > 0 ? t('git.dirtySwitch') : null)
  const close = useCallback((): void => { setOpen(false); setBranchMenu(false); setRemoteMenu(false) }, [])
  const run = useCallback(async (work: () => Promise<void>, kind: 'write' | 'generate' = 'write'): Promise<void> => {
    if (pending || current === null) return
    setOperation(kind)
    setError(null)
    try { await work() } catch (failure) {
      setError(t(kind === 'generate' ? 'git.generateFailed' : 'git.failed', {
        message: failure instanceof Error ? failure.message : String(failure),
      }))
    } finally {
      await reload(new AbortController().signal)
      setOperation(null)
    }
  }, [current, pending, reload, t])
  const commitSelected = useCallback((andPush: boolean): void => {
    if (!committable) return
    void run(async () => {
      const result = await commit(current, paths, message)
      if (!result.ok) { setError(t('git.failed', { message: result.error.message })); return }
      setMessage(''); setSelected(new Set()); setFileQuery(''); report('git.committed')
      if (!andPush) return
      const latest = await read(new AbortController().signal)
      if (!latest.ok) { setError(t('git.committedPushFailed')); return }
      const pushed = await push(latest.value, remote)
      if (!pushed.ok) { setError(`${t('git.committedPushFailed')} ${pushed.error.message}`); return }
      report('git.pushed')
    })
  }, [commit, committable, current, message, paths, push, read, remote, report, run, t])
  const pickBranch = useCallback((branch: string): void => {
    setBranchMenu(false); setQuery('')
    if (current === null || branch === current.branch || locked || switchReason !== null) return
    void run(async () => {
      const result = await switchBranch(current, branch)
      if (!result.ok) { setError(t('git.failed', { message: result.error.message })); return }
      report('git.switched', { branch })
    })
  }, [current, locked, report, run, switchBranch, switchReason, t])
  const toggleSelectAllVisible = (checked: boolean): void => {
    setSelected((value) => {
      const next = new Set(value)
      for (const file of visibleFiles) {
        if (checked) next.add(file.path)
        else next.delete(file.path)
      }
      return next
    })
  }
  const title = t('git.title')
  const selectRemote = useCallback((candidate: string) => {
    setChosenRemote(candidate)
    setRemoteMenu(false)
  }, [])
  const hasChanges = current !== null && current.files.length > 0
  const isClean = current !== null && current.files.length === 0 && readError === null
  const fileFilterActive = trimmedFileQuery !== ''
  const trackingLabel = current !== null && current.upstream !== null && current.ahead !== null && current.behind !== null
    ? t('git.tracking', { upstream: current.upstream, ahead: current.ahead, behind: current.behind }) : null
  const charCount = Array.from(message).length
  const filesHeadingText = fileFilterActive && current !== null
    ? t('git.filesFiltered', { matched: visibleFiles.length, total: current.files.length })
    : t('git.files', { count: current?.files.length ?? 0 })

  const captureEscape = useCallback((event: KeyboardEvent) => {
    if (event.key === 'Escape' && !branchMenu && !remoteMenu && fileQuery !== '') {
      event.preventDefault()
      event.stopPropagation()
      setFileQuery('')
    }
  }, [branchMenu, fileQuery, remoteMenu, setFileQuery])
  const closeBranchMenu = useCallback(() => { setBranchMenu(false) }, [setBranchMenu])
  const editQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) }, [setQuery])
  const refresh = useCallback(() => { void reload(new AbortController().signal) }, [reload])
  const showChanges = useCallback(() => { close(); viewChanges() }, [close, viewChanges])
  const generateMessage = useCallback(() => {
    if (current === null) return
    void run(async () => {
      const result = await generate(current, paths)
      if (result.ok) setMessage(result.value)
      else setError(t('git.generateFailed', { message: result.error.message }))
    }, 'generate')
  }, [current, generate, paths, run, setError, setMessage, t])
  const editMessage = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => { setMessage(event.target.value) }, [setMessage])
  const closeRemoteMenu = useCallback(() => { setRemoteMenu(false) }, [setRemoteMenu])
  const pushBranch = useCallback(() => {
    if (current === null) return
    void run(async () => {
      const result = await push(current, remote)
      if (result.ok) report('git.pushed'); else setError(t('git.failed', { message: result.error.message }))
    })
  }, [current, push, remote, report, run, setError, t])
  const commitOnly = useCallback(() => { commitSelected(false) }, [commitSelected])
  const commitAndPush = useCallback(() => { commitSelected(true) }, [commitSelected])
  if (checkout?.state === 'failed') return <Tooltip label={checkout.message} side="top" portal>
    <button type="button" className={css.trigger} aria-label={t('checkout.failed')} data-forge-git="" onClick={viewCheckout}>
      <IconInfoOutlineRegular size={14} /><span className={css.branch}>{t('checkout.failed')}</span>
    </button>
  </Tooltip>
  if (!known) return null
  const name = current === null ? checkout.checkout.branch ?? checkout.checkout.commit ?? t('checkout.detached')
    : current.branch ?? current.head?.slice(0, 7) ?? t('checkout.detached')
  const entryLabel = t('git.entry', { branch: name })
  const entryTip = worktreeRequest ? `${entryLabel} · ${t('worktree.label')} · ${worktreeRequest.from === null
    ? t('worktree.baseHead') : t('worktree.base', { branch: worktreeRequest.from })}` : entryLabel
  const branchLabel = current?.branch ?? name
  const branchTip = t('git.branchTip', { branch: branchLabel, reason: switchReason ?? t('git.switch') })
  return <>
    <Tooltip label={entryTip} side="top" portal>
      <button type="button" className={css.trigger} aria-haspopup="dialog" aria-expanded={open}
        aria-label={entryTip} data-forge-git="" onClick={() => { setOpen(true); void reload(new AbortController().signal) }}>
        {worktreeRequest ? <IconWorkspaceTreeOutlineRegular size={14} /> : <IconBranchOutlineRegular size={14} />}
        <span className={css.branch}>{name}</span>
        {current !== null && current.files.length > 0 && <span>{current.files.length}</span>}
        <IconChevronDownOutlineRegular size={12} />
      </button>
    </Tooltip>
    <Modal open={open} title={title} onClose={close} surface="opaque" headless className={clsx(css.dialog, hasChanges && css.withChanges)}
      onKeyDownCapture={captureEscape}>
      <div className={css.body} data-forge-git-panel="" aria-busy={pending || loading}>
        <header className={css.header}>
          <h2>{title}</h2>
          <Button size="sm" className={css.closeAction} aria-label={t('review.close')} icon={<IconCloseOutlineRegular size={18} />}
            onClick={close} />
        </header>
        <div className={css.content}>
          <div className={css.toolbar}>
            <Menu open={branchMenu} portal dense onClose={closeBranchMenu}
              className={css.branchMenu} listClassName={css.menu} anchor={(
                <Tooltip label={branchTip} portal side="bottom">
                  <span className={css.branchAnchor}>
                    <button type="button" className={css.branchPicker} disabled={locked || !canSwitch || switchReason !== null}
                      aria-label={t('git.switch')} aria-haspopup="menu" aria-expanded={branchMenu}
                      onClick={() => { setBranchMenu(value => !value) }}>
                      <IconBranchOutlineRegular size={14} />
                      <span className={css.branch}>{branchLabel}</span>
                      <IconChevronDownOutlineRegular size={12} />
                    </button>
                  </span>
                </Tooltip>
              )}>
              <div className={css.search} data-forge-branch-search=""><Input className={clsx(css.searchInput)} icon={<IconSearchOutlineRegular size={14} />}
                aria-label={t('git.search')} placeholder={t('git.search')} value={query}
                onChange={editQuery} /></div>
              {branchList === null ? <div className={css.hint}><StateDot state="ongoing" /></div>
                : !branchList.ok ? <div className={css.hint} role="alert">{t('toast.branchesFailed')}</div>
                  : matchingBranches.length === 0 ? <p className={css.menuEmpty} role="status">{t('git.noBranches')}</p>
                    : matchingBranches.map(branch => (
                      <GitOption key={branch} branch current={branch === current?.branch} value={branch} onPick={pickBranch} />
                    ))}
            </Menu>
            {current !== null && current.upstream !== null && current.ahead !== null
              && current.behind !== null && trackingLabel !== null && (
              <Tooltip label={trackingLabel} portal side="bottom" openOnClick>
                <button type="button" className={css.tracking} aria-label={trackingLabel}>
                  <IconRemoteConnectionOutlineRegular size={14} />
                  <span className={css.branch}>{current.upstream}</span>
                  <span className={clsx(css.trackingCount, current.ahead > 0 && css.trackingAhead)}>↑{current.ahead}</span>
                  <span className={css.trackingCount}>↓{current.behind}</span>
                </button>
              </Tooltip>
            )}
            <div className={css.tools}>
              <Tooltip label={t('diff.refresh')} portal side="bottom">
                <Button size="sm" className={css.iconAction} aria-label={t('diff.refresh')} disabled={pending || loading}
                  icon={<RefreshGlyph busy={loading} size={15} />} onClick={refresh} />
              </Tooltip>
              <Button size="sm" variant="outline" className={css.viewChanges} icon={<IconFilesDiffOutlineRegular size={14} />}
                onClick={showChanges}>{t('git.changes')}</Button>
            </div>
          </div>
          {renderFactorySlot('worktree.toggle', { showCurrentBranch: false }, { fallback: null })}
          {blocked !== null && <p className={css.hint} role="status">{blocked}</p>}
          {readError !== null && <p className={css.error} role="alert">{t('git.statusFailed', { message: readError })}</p>}
          {error !== null && <p className={css.error} role="alert">{error}</p>}
          {conflicted && <p className={css.error} role="alert">{t('git.conflict')}</p>}
          {current === null && loading && <div className={css.hint} role="status"><StateDot state="ongoing" /></div>}
          {hasChanges && (
            <div className={css.workbench}>
              <section className={css.changes} aria-labelledby={filesTitleId}>
                <div className={css.sectionBar}>
                  <Tooltip label={t('git.selectAllFilteredHint')} disabled={!fileFilterActive} portal side="top">
                    <label className={css.selectAll} data-disabled={(pending || visibleFiles.length === 0) || undefined}>
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        className={css.checkbox}
                        aria-label={t(fileFilterActive ? 'git.selectAllVisible' : 'git.selectAll')}
                        checked={allVisibleSelected}
                        disabled={pending || visibleFiles.length === 0}
                        onChange={(event) => { toggleSelectAllVisible(event.target.checked) }}
                      />
                      <h3 id={filesTitleId} className={css.sectionTitle}>{filesHeadingText}</h3>
                    </label>
                  </Tooltip>
                  <span className={css.selectedCount} aria-live="polite">{t('git.selected', { count: paths.length })}</span>
                  <label className={css.fileFilter}>
                    <IconSearchOutlineRegular size={14} />
                    <input
                      type="search"
                      className={css.fileFilterInput}
                      aria-label={t('git.filterFiles')}
                      placeholder={t('git.filterFiles')}
                      value={fileQuery}
                      onChange={(event) => { setFileQuery(event.target.value) }}
                    />
                  </label>
                </div>
                <ul className={css.files} role="list" data-forge-git-files="">
                  {visibleFiles.length === 0
                    ? <li className={css.noMatch} role="status">{t('git.noMatchingFiles')}</li>
                    : visibleFiles.map((file) => {
                      const isSelected = selected.has(file.path)
                      const { name: fileName, dir } = splitFilePath(file.path)
                      const fullPath = file.originalPath === null ? file.path : `${file.originalPath} → ${file.path}`
                      const dirDisplay = file.originalPath === null ? dir
                        : dir === '' ? file.originalPath : `${file.originalPath} → ${dir}`
                      const fileTip = t('git.fileTip', { path: fullPath, status: t(statusKeyOf(file)) })
                      return (
                        <li key={file.path} className={css.fileItem}>
                          <Tooltip label={fileTip} portal side="top" delayMs={350} focusDelayMs={80}>
                            <label className={css.file} data-selected={isSelected || undefined}>
                              <input
                                type="checkbox"
                                className={css.checkbox}
                                aria-label={fullPath}
                                checked={isSelected}
                                disabled={pending}
                                onChange={(event) => {
                                  const checked = event.target.checked
                                  setSelected((value) => {
                                    const next = new Set(value)
                                    if (checked) next.add(file.path)
                                    else next.delete(file.path)
                                    return next
                                  })
                                }}
                              />
                              <span className={css.fileIcon} aria-hidden="true"><IconDeliverDocRegular size={14} /></span>
                              <span className={css.fileName}>{fileName}</span>
                              <span className={css.fileDir}>{dirDisplay !== '' && <bdi className={css.fileDirText}>{dirDisplay}</bdi>}</span>
                              <code className={css.fileStatus} data-change={statusToneOf(file)}>{file.index}{file.worktree}</code>
                            </label>
                          </Tooltip>
                        </li>
                      )
                    })}
                </ul>
              </section>
              <section className={css.commitForm} aria-labelledby={`${messageId}-label`}>
                <div className={css.messageHeading}>
                  <label id={`${messageId}-label`} className={css.messageLabel} htmlFor={messageId}>{t('git.message')}</label>
                  <Tooltip label={`${t('git.generateHint')}\n${t('git.selectionHint')}`} portal side="top" openOnClick>
                    <Button size="sm" className={css.infoAction} aria-label={t('git.info')} icon={<IconInfoOutlineRegular size={14} />} />
                  </Tooltip>
                  <Button size="sm" variant="outline" className={css.generate} icon={<IconSparkleRegular size={14} />}
                    disabled={pending || running || loading || readError !== null || !canGenerate || paths.length === 0}
                    onClick={generateMessage}>{t(operation === 'generate' ? 'git.generating' : 'git.generate')}</Button>
                </div>
                <div className={css.editor}>
                  <TextArea id={messageId} className={css.message} value={message} rows={4} disabled={pending}
                    placeholder={t('git.messagePlaceholder')} onChange={editMessage} />
                  <div className={css.editBottom}>
                    <IconBranchOutlineRegular size={14} />
                    <span className={css.destination}>{branchLabel}</span>
                    <span className={css.charCount}>{t('git.chars', { count: charCount })}</span>
                  </div>
                </div>
              </section>
            </div>
          )}
          {isClean && (
            <div className={css.clean} role="status">
              <IconCheckOutlineRegular size={18} /><span>{t('git.clean')}</span>
            </div>
          )}
        </div>
        {current !== null && (
          <div className={css.footer}>
            <div className={css.footerStart}>
              {remote === '' ? <span className={css.hint}>{t('git.noRemote')}</span> : <Menu
                open={remoteMenu} portal dense onClose={closeRemoteMenu} anchor={(
                  <button type="button" className={css.remoteTrigger} disabled={pending} aria-haspopup="menu" aria-expanded={remoteMenu}
                    onClick={() => { setRemoteMenu(value => !value) }}>
                    <IconRemoteConnectionOutlineRegular size={14} />
                    <span>{t('git.remote', { remote })}</span>
                    <IconChevronDownOutlineRegular size={12} />
                  </button>
                )}>{current.remotes.map(candidate => (
                  <GitOption key={candidate} current={remote === candidate} value={candidate} onPick={selectRemote} />
                ))}</Menu>}
              <Button size="sm" variant="outline" className={css.footerButton} icon={<IconUploadOutlineRegular size={14} />}
                disabled={!pushable} onClick={pushBranch}>{t('git.push')}</Button>
            </div>
            {hasChanges && <div className={css.actions}>
              {pending && <StateDot state="ongoing" />}
              <Button size="sm" variant={remote === '' ? 'primary' : 'outline'} className={css.footerButton} disabled={!committable}
                onClick={commitOnly}>{t('git.commit')}</Button>
              {remote !== '' && (
                <Button size="sm" variant="primary" className={css.footerButton} disabled={!committable || !canPush || current.branch === null}
                  onClick={commitAndPush}>{t('git.commitPush')}</Button>
              )}
            </div>}
          </div>
        )}
      </div>
    </Modal>
  </>
}

function GitOption({ value, current, onPick, branch = false }: {
  value: string
  current: boolean
  onPick: (value: string) => void
  branch?: boolean
}): ReactNode {
  const select = useCallback(() => { onPick(value) }, [onPick, value])
  return <MenuItemButton current={current} onSelect={select}>
    {branch ? <span className={css.branchOption} data-forge-branch-name="">{value}</span> : value}
  </MenuItemButton>
}
