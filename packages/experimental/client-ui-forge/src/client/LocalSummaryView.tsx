/** Bounded file-summary list and on-demand read-only single-file diff viewer for large local scopes. */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode,
} from 'react'
import clsx from 'clsx'
import {
  Button, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular,
  IconChevronUpOutlineRegular, IconCloseOutlineRegular, IconDeliverDocRegular, IconLayersOutlineRegular,
  IconNowrapFillRegular, IconSearchOutlineRegular, IconWarningTriangleOutlineRegular, IconWrapFillRegular,
  Menu, StateDot, Tooltip, languageForPath, useCodeHighlighter, type HighlightSpan, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ForgeDiffFile, ForgeDiffStatus, ForgeLocalDiffEntryId, ForgeLocalDiffFileResult, ForgeLocalDiffSnapshotId,
  ForgeLocalDiffSummary, ForgeLocalDiffSummaryFile,
} from '../types.ts'
import type { ForgePanelKey, NS } from './locales.ts'
import css from './LocalSummaryView.module.css'

type Translate = PropsLocale<typeof NS>['t']

/** Filter option for file statuses in the summary list. */
type StatusFilter = 'all' | ForgeDiffStatus

/** Result state of loading one file patch on demand. */
type DetailState =
  | { readonly kind: 'loading'; readonly entryId: ForgeLocalDiffEntryId }
  | { readonly kind: 'file'; readonly entryId: ForgeLocalDiffEntryId; readonly file: ForgeDiffFile }
  | { readonly kind: 'oversized'; readonly entryId: ForgeLocalDiffEntryId; readonly limitBytes: number }
  | { readonly kind: 'stale'; readonly entryId: ForgeLocalDiffEntryId }
  | { readonly kind: 'failed'; readonly entryId: ForgeLocalDiffEntryId; readonly message: string }

/** Rows rendered per page in the summary file list. */
const PAGE_SIZE = 50

/** Initial rendered diff lines for one file before offering explicit expansion. */
const INITIAL_LINES = 600

const STATUS_LETTER: Record<ForgeDiffStatus, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
}

const STATUS_LABEL: Record<ForgeDiffStatus, ForgePanelKey> = {
  modified: 'diff.summary.filterModified',
  added: 'diff.summary.filterAdded',
  deleted: 'diff.summary.filterDeleted',
  renamed: 'diff.summary.filterRenamed',
}

const BYTE_UNITS: readonly (readonly [string, number])[] = [
  ['MiB', 1_048_576],
  ['KiB', 1_024],
]

/**
 * Format a byte limit using binary IEC units so the Host's exact budget displays clearly.
 * @param bytes - byte limit reported by the Host.
 * @returns formatted size such as `8 MiB`, `512 KiB`, or `256 B`.
 */
export function formatLimitBytes(bytes: number): string {
  for (const [unit, scale] of BYTE_UNITS) {
    if (bytes >= scale) {
      const value = bytes / scale
      return `${Number.isInteger(value) ? value : value.toFixed(1)} ${unit}`
    }
  }
  return `${bytes} B`
}

/** Compute five-segment ratio bar counts for one file; returns null for binary, unknown, or zero-line files. */
function ratioSegments(additions: number | null, deletions: number | null): { readonly add: number; readonly del: number } | null {
  if (additions === null || deletions === null) return null
  const total = additions + deletions
  if (total <= 0) return null
  if (additions === 0) return { add: 0, del: 5 }
  if (deletions === 0) return { add: 5, del: 0 }
  const add = Math.min(4, Math.max(1, Math.round((additions / total) * 5)))
  return { add, del: 5 - add }
}

/** Split a repository-relative path into base name and directory. */
function splitPath(path: string): { readonly name: string; readonly dir: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

/** One flattened unified diff line ready for rendering. */
interface UnifiedLine {
  readonly kind: 'add' | 'del' | 'context'
  readonly oldNo: number | null
  readonly newNo: number | null
  readonly sign: string
  readonly text: string
}

/** Flatten hunks of one file into renderable blocks with line numbers. */
function flattenHunks(file: ForgeDiffFile): readonly { readonly header: string; readonly lines: readonly UnifiedLine[] }[] {
  return file.hunks.map((hunk) => {
    let oldLine = hunk.oldStart
    let newLine = hunk.newStart
    const lines: UnifiedLine[] = []
    for (const raw of hunk.lines) {
      if (raw.startsWith('\\')) {
        lines.push({ kind: 'context', oldNo: null, newNo: null, sign: '\\', text: raw.slice(1) })
        continue
      }
      if (raw.startsWith('+')) {
        lines.push({ kind: 'add', oldNo: null, newNo: newLine++, sign: '+', text: raw.slice(1) })
      } else if (raw.startsWith('-')) {
        lines.push({ kind: 'del', oldNo: oldLine++, newNo: null, sign: '-', text: raw.slice(1) })
      } else {
        lines.push({ kind: 'context', oldNo: oldLine++, newNo: newLine++, sign: ' ', text: raw.startsWith(' ') ? raw.slice(1) : raw })
      }
    }
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
    return { header, lines }
  })
}

/** Props of {@link LocalSummaryView}. */
export interface LocalSummaryViewProps {
  /** Key identifying the current comparison scope; changing it resets filter, page, and open detail. */
  readonly scopeKey: string
  /** Summary payload returned by Host `localDiffSummary`. */
  readonly summary: ForgeLocalDiffSummary
  /** Whether a refresh of this same scope failed, keeping this list visible as read-only stale state. */
  readonly stale: boolean
  /** Read one file's full diff on demand. */
  readonly readFile: (
    snapshotId: ForgeLocalDiffSnapshotId,
    entryId: ForgeLocalDiffEntryId,
    signal: AbortSignal,
  ) => Promise<RemoteResult<ForgeLocalDiffFileResult>>
  /** Trigger a reload of this scope's summary. */
  readonly onRefresh: () => void
  /** Narrow to the latest commit of the branch when available. */
  readonly onLatestCommit?: (() => void) | undefined
  /** Switch to uncommitted changes when a working tree exists. */
  readonly onUncommitted?: (() => void) | undefined
  /** Localized forge panel translator. */
  readonly t: Translate
}

/**
 * Render the file-by-file summary list and on-demand single-file diff viewer for large local changes.
 * @param props - summary payload, stale flag, single-file reader, scope shortcuts, and localized copy.
 * @returns the summary list or the open file's read-only diff detail.
 */
export function LocalSummaryView({
  scopeKey, summary, stale, readFile, onRefresh, onLatestCommit, onUncommitted, t,
}: LocalSummaryViewProps): ReactNode {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [noteDismissedKey, setNoteDismissedKey] = useState<string | null>(null)
  const [openEntryId, setOpenEntryId] = useState<ForgeLocalDiffEntryId | null>(null)
  const [detail, setDetail] = useState<DetailState | null>(null)
  const [wrap, setWrap] = useState(true)
  const [activeHunk, setActiveHunk] = useState(0)
  const [lineCap, setLineCap] = useState(INITIAL_LINES)

  const listRef = useRef<HTMLUListElement | null>(null)
  const codeScrollRef = useRef<HTMLDivElement | null>(null)
  const savedScrollTop = useRef(0)
  const lastOpenedId = useRef<ForgeLocalDiffEntryId | null>(null)
  const openIdentity = useRef<{ readonly path: string; readonly previousPath: string | null } | null>(null)
  const restoreFocusPending = useRef(false)
  const fileAbort = useRef<AbortController | null>(null)
  const fileGeneration = useRef(0)
  const previousScopeKey = useRef(scopeKey)
  const previousSnapshotId = useRef(summary.snapshotId)

  // Reset filter, page, and open detail when switching to a different scope.
  useEffect(() => {
    if (previousScopeKey.current === scopeKey) return
    previousScopeKey.current = scopeKey
    fileAbort.current?.abort()
    fileAbort.current = null
    setQuery('')
    setStatusFilter('all')
    setPage(1)
    setOpenEntryId(null)
    setDetail(null)
    savedScrollTop.current = 0
    lastOpenedId.current = null
    openIdentity.current = null
  }, [scopeKey])

  useEffect(() => () => { fileAbort.current?.abort() }, [])

  const trimmedQuery = query.trim().toLowerCase()
  const filtered = useMemo(() => summary.files.filter((file) => {
    if (statusFilter !== 'all' && file.status !== statusFilter) return false
    if (trimmedQuery === '') return true
    return file.path.toLowerCase().includes(trimmedQuery)
      || (file.previousPath !== null && file.previousPath.toLowerCase().includes(trimmedQuery))
  }), [summary.files, statusFilter, trimmedQuery])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const startIndex = (currentPage - 1) * PAGE_SIZE
  const pageFiles = useMemo(() => filtered.slice(startIndex, startIndex + PAGE_SIZE), [filtered, startIndex])

  const totals = useMemo(() => {
    let additions = 0
    let deletions = 0
    let unknown = false
    for (const file of filtered) {
      if (file.additions === null || file.deletions === null) {
        if (!file.binary) unknown = true
        continue
      }
      additions += file.additions
      deletions += file.deletions
    }
    return { additions, deletions, unknown }
  }, [filtered])

  const loadEntry = useCallback((entry: ForgeLocalDiffSummaryFile) => {
    if (stale) return
    fileAbort.current?.abort()
    const controller = new AbortController()
    fileAbort.current = controller
    const generation = ++fileGeneration.current
    lastOpenedId.current = entry.entryId
    openIdentity.current = { path: entry.path, previousPath: entry.previousPath }
    setOpenEntryId(entry.entryId)
    setDetail({ kind: 'loading', entryId: entry.entryId })
    setActiveHunk(0)
    setLineCap(INITIAL_LINES)
    void readFile(summary.snapshotId, entry.entryId, controller.signal).then((result) => {
      if (controller.signal.aborted || generation !== fileGeneration.current) return
      if (!result.ok) {
        setDetail({ kind: 'failed', entryId: entry.entryId, message: result.error.message })
        return
      }
      const value = result.value
      if (value.kind === 'file') setDetail({ kind: 'file', entryId: entry.entryId, file: value.file })
      else if (value.kind === 'oversized') setDetail({ kind: 'oversized', entryId: entry.entryId, limitBytes: value.limitBytes })
      else setDetail({ kind: 'stale', entryId: entry.entryId })
    }).catch((error: unknown) => {
      if (controller.signal.aborted || generation !== fileGeneration.current) return
      setDetail({ kind: 'failed', entryId: entry.entryId, message: error instanceof Error ? error.message : String(error) })
    })
  }, [stale, readFile, summary.snapshotId])

  // Re-locate an open file by (path, previousPath) when the same scope refreshes to a newer snapshot.
  useEffect(() => {
    if (previousSnapshotId.current === summary.snapshotId) return
    previousSnapshotId.current = summary.snapshotId
    const target = openIdentity.current
    if (target === null) return
    if (!stale) {
      const matched = summary.files.find(item => item.path === target.path && item.previousPath === target.previousPath)
      if (matched !== undefined) {
        loadEntry(matched)
        return
      }
    }
    fileAbort.current?.abort()
    fileAbort.current = null
    openIdentity.current = null
    setOpenEntryId(null)
    setDetail(null)
  }, [summary.snapshotId, summary.files, stale, loadEntry])

  const openFromList = (entry: ForgeLocalDiffSummaryFile): void => {
    if (stale) return
    savedScrollTop.current = listRef.current?.scrollTop ?? 0
    loadEntry(entry)
  }

  const closeDetail = useCallback((): void => {
    fileAbort.current?.abort()
    fileAbort.current = null
    openIdentity.current = null
    const id = lastOpenedId.current
    if (id !== null) {
      const idx = filtered.findIndex(item => item.entryId === id)
      if (idx >= 0) setPage(Math.floor(idx / PAGE_SIZE) + 1)
    }
    restoreFocusPending.current = true
    setOpenEntryId(null)
    setDetail(null)
  }, [filtered])

  // Restore scroll position and focus to the last viewed file row when returning to the list.
  useLayoutEffect(() => {
    if (openEntryId !== null || !restoreFocusPending.current) return
    restoreFocusPending.current = false
    const list = listRef.current
    if (list !== null) list.scrollTop = savedScrollTop.current
    const id = lastOpenedId.current
    if (id === null || list === null) return
    const button = [...list.querySelectorAll<HTMLButtonElement>('[data-summary-entry]')]
      .find(node => node.dataset.summaryEntry === id)
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus({ preventScroll: true })
  }, [openEntryId, currentPage])

  // Reset code scroll when switching files in detail view.
  useLayoutEffect(() => {
    if (openEntryId !== null && codeScrollRef.current !== null) codeScrollRef.current.scrollTop = 0
  }, [openEntryId])

  const openIndex = openEntryId === null ? -1 : filtered.findIndex(item => item.entryId === openEntryId)
  const openEntry = openIndex >= 0 ? filtered[openIndex] ?? null : null
  const prevEntry = openIndex > 0 ? filtered[openIndex - 1] ?? null : null
  const nextEntry = openIndex >= 0 && openIndex < filtered.length - 1 ? filtered[openIndex + 1] ?? null : null

  const loadedFile = detail?.kind === 'file' ? detail.file : null
  const hunks = useMemo(() => loadedFile === null ? [] : flattenHunks(loadedFile), [loadedFile])
  const totalLines = useMemo(() => hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0), [hunks])
  const highlighter = useCodeHighlighter(openEntry === null ? undefined : languageForPath(openEntry.path))

  const jumpHunk = (index: number): void => {
    const container = codeScrollRef.current
    if (container === null || index < 0 || index >= hunks.length) return
    const target = container.querySelector<HTMLElement>(`[data-summary-hunk="${index}"]`)
    if (target === null) {
      // Ensure enough lines are rendered before scrolling to a deep hunk.
      setLineCap(totalLines)
      requestAnimationFrame(() => {
        codeScrollRef.current?.querySelector<HTMLElement>(`[data-summary-hunk="${index}"]`)?.scrollIntoView({ block: 'start' })
      })
    } else {
      target.scrollIntoView({ block: 'start' })
    }
    setActiveHunk(index)
  }

  const syncActiveHunk = (): void => {
    const container = codeScrollRef.current
    if (container === null || hunks.length <= 1) return
    const top = container.getBoundingClientRect().top + 8
    const headers = [...container.querySelectorAll<HTMLElement>('[data-summary-hunk]')]
    let current = 0
    for (const header of headers) {
      const idx = Number(header.dataset.summaryHunk)
      if (header.getBoundingClientRect().top <= top) current = idx
      else break
    }
    setActiveHunk(current)
  }

  const onDetailKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    const target = event.target as Partial<Element> | null
    if (target?.closest?.('[role="menu"], input, textarea') != null) return
    event.preventDefault()
    event.stopPropagation()
    closeDetail()
  }

  if (openEntry !== null) {
    const { name } = splitPath(openEntry.path)
    const fullPath = openEntry.previousPath === null ? openEntry.path : `${openEntry.previousPath} → ${openEntry.path}`
    const displayAdd = loadedFile !== null ? loadedFile.additions : openEntry.additions
    const displayDel = loadedFile !== null ? loadedFile.deletions : openEntry.deletions
    const displayBinary = loadedFile !== null ? loadedFile.binary : openEntry.binary

    let renderedCount = 0
    const hunkNodes: ReactNode[] = []
    for (const [hunkIndex, hunk] of hunks.entries()) {
      if (renderedCount >= lineCap) break
      const remaining = lineCap - renderedCount
      const slice = hunk.lines.slice(0, remaining)
      renderedCount += slice.length
      const spans: readonly (readonly HighlightSpan[])[] | undefined = highlighter(slice.map(line => line.text).join('\n'))
      hunkNodes.push(
        <div key={`h-${hunkIndex}`} className={css.hunkHeader} data-summary-hunk={hunkIndex}>{hunk.header}</div>,
      )
      for (const [lineIdx, line] of slice.entries()) {
        const lineSpans = spans?.[lineIdx]
        hunkNodes.push(
          <div
            key={`l-${hunkIndex}-${lineIdx}`}
            className={clsx(css.codeLine, line.kind === 'add' && css.lineAdd, line.kind === 'del' && css.lineDel)}
            data-summary-diff-line={line.kind}
          >
            <span className={css.lineNo}>{line.oldNo ?? ''}</span>
            <span className={css.lineNo}>{line.newNo ?? ''}</span>
            <span className={css.lineSign} aria-hidden="true">{line.sign}</span>
            <span className={css.lineCode}>
              {lineSpans === undefined ? line.text : lineSpans.map((span, idx) => <span key={idx} style={span.style}>{span.text}</span>)}
            </span>
          </div>,
        )
      }
    }

    return (
      <div className={css.root} data-forge-summary-detail={openEntry.path} onKeyDown={onDetailKeyDown}>
        <div className={css.detailBar}>
          <button type="button" className={css.backButton} data-forge-summary-back="" onClick={closeDetail}>
            <IconChevronLeftOutlineRegular size={14} />
            <span>{t('diff.summary.backToList')}</span>
          </button>
          <div className={css.detailNav}>
            <span>{`${openIndex + 1} / ${filtered.length}`}</span>
            <Tooltip label={t('diff.summary.prevFile')} side="bottom" portal>
              <button type="button" className={css.iconTool} aria-label={t('diff.summary.prevFile')}
                disabled={prevEntry === null} onClick={() => { if (prevEntry !== null) loadEntry(prevEntry) }}>
                <IconChevronUpOutlineRegular size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('diff.summary.nextFile')} side="bottom" portal>
              <button type="button" className={css.iconTool} aria-label={t('diff.summary.nextFile')}
                disabled={nextEntry === null} onClick={() => { if (nextEntry !== null) loadEntry(nextEntry) }}>
                <IconChevronDownOutlineRegular size={14} />
              </button>
            </Tooltip>
          </div>
        </div>
        <div className={css.detailHead}>
          <div className={css.detailTitleRow}>
            <h3 className={css.detailName}>{name}</h3>
            {displayBinary
              ? <span className={css.mutedLabel}>{t('diff.binaryLabel')}</span>
              : displayAdd !== null && displayDel !== null && (
                <span className={css.rowCounts}>
                  <span className={css.added}>{`+${displayAdd.toLocaleString('en-US')}`}</span>
                  <span className={css.deleted}>{`−${displayDel.toLocaleString('en-US')}`}</span>
                </span>
              )}
          </div>
          <p className={css.detailPath}>{fullPath}</p>
        </div>
        {detail?.kind === 'file' && hunks.length > 0 && (
          <div className={css.codeBar}>
            <span>{t('diff.summary.hunkCount', { current: Math.min(activeHunk + 1, hunks.length), total: hunks.length })}</span>
            <div className={css.codeBarTools}>
              <Tooltip label={t(wrap ? 'diff.nowrap' : 'diff.wrap')} side="bottom" portal>
                <button type="button" className={css.iconTool} aria-label={t('diff.wrapAria')} aria-pressed={wrap}
                  onClick={() => { setWrap(value => !value) }}>
                  {wrap ? <IconNowrapFillRegular size={14} /> : <IconWrapFillRegular size={14} />}
                </button>
              </Tooltip>
              <Tooltip label={t('diff.summary.prevHunk')} side="bottom" portal>
                <button type="button" className={css.iconTool} aria-label={t('diff.summary.prevHunk')}
                  disabled={activeHunk <= 0} onClick={() => { jumpHunk(activeHunk - 1) }}>
                  <IconChevronUpOutlineRegular size={14} />
                </button>
              </Tooltip>
              <Tooltip label={t('diff.summary.nextHunk')} side="bottom" portal>
                <button type="button" className={css.iconTool} aria-label={t('diff.summary.nextHunk')}
                  disabled={activeHunk >= hunks.length - 1} onClick={() => { jumpHunk(activeHunk + 1) }}>
                  <IconChevronDownOutlineRegular size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        )}
        {detail?.kind === 'loading' && (
          <div className={css.centeredState} role="status" aria-busy="true">
            <StateDot state="ongoing" />
            <p className={css.centeredText}>{t('diff.summary.fileLoading')}</p>
          </div>
        )}
        {detail?.kind === 'oversized' && (
          <div className={css.centeredState} role="status">
            <IconWarningTriangleOutlineRegular size={22} className={css.centeredIcon} />
            <p className={css.centeredTitle}>{t('diff.summary.fileOversizedTitle', { limit: formatLimitBytes(detail.limitBytes) })}</p>
            <p className={css.centeredText}>{t('diff.summary.fileOversizedBody')}</p>
            <div className={css.centeredActions}>
              {onLatestCommit !== undefined && (
                <Button size="sm" variant="outline" onClick={onLatestCommit}>{t('diff.summary.latestCommit')}</Button>
              )}
              {nextEntry !== null && (
                <Button size="sm" variant="outline" onClick={() => { loadEntry(nextEntry) }}>{t('diff.summary.nextFile')}</Button>
              )}
            </div>
          </div>
        )}
        {detail?.kind === 'stale' && (
          <div className={css.centeredState} role="alert">
            <IconWarningTriangleOutlineRegular size={22} className={css.centeredIcon} />
            <p className={css.centeredTitle}>{t('diff.summary.fileStaleTitle')}</p>
            <p className={css.centeredText}>{t('diff.summary.fileStaleBody')}</p>
            <div className={css.centeredActions}>
              <Button size="sm" variant="outline" onClick={onRefresh}>{t('diff.summary.refreshList')}</Button>
            </div>
          </div>
        )}
        {detail?.kind === 'failed' && (
          <div className={css.centeredState} role="alert">
            <IconWarningTriangleOutlineRegular size={22} className={css.centeredIcon} />
            <p className={css.centeredTitle}>{t('diff.summary.fileFailedTitle')}</p>
            <p className={css.centeredText}>{detail.message}</p>
            <div className={css.centeredActions}>
              <Button size="sm" variant="outline" onClick={() => { loadEntry(openEntry) }}>{t('retry')}</Button>
              {nextEntry !== null && (
                <Button size="sm" variant="outline" onClick={() => { loadEntry(nextEntry) }}>{t('diff.summary.nextFile')}</Button>
              )}
            </div>
          </div>
        )}
        {detail?.kind === 'file' && (
          detail.file.binary ? (
            <div className={css.centeredState} role="status">
              <p className={css.centeredText}>{t('diff.binary')}</p>
              {nextEntry !== null && (
                <div className={css.centeredActions}>
                  <Button size="sm" variant="outline" onClick={() => { loadEntry(nextEntry) }}>{t('diff.summary.nextFile')}</Button>
                </div>
              )}
            </div>
          ) : hunks.length === 0 ? (
            <div className={css.centeredState} role="status">
              <p className={css.centeredText}>
                {detail.file.status === 'renamed' && detail.file.previousPath !== null
                  ? t('diff.summary.renamedNoChanges', { from: detail.file.previousPath })
                  : t('diff.summary.noTextHunks')}
              </p>
            </div>
          ) : (
            <div ref={codeScrollRef} className={css.codeScroll} data-wrap={wrap ? 'true' : undefined} onScroll={syncActiveHunk}>
              {hunkNodes}
              {totalLines > lineCap && (
                <div className={css.moreLines}>
                  <Button size="sm" variant="outline" onClick={() => { setLineCap(totalLines) }}>
                    {t('diff.summary.showMoreLines', { count: (totalLines - lineCap).toLocaleString('en-US') })}
                  </Button>
                </div>
              )}
            </div>
          )
        )}
      </div>
    )
  }

  const isFiltered = trimmedQuery !== '' || statusFilter !== 'all'
  const totalHeading = isFiltered
    ? t('diff.summary.filesMatched', { matched: filtered.length.toLocaleString('en-US'), total: summary.files.length.toLocaleString('en-US') })
    : summary.completeness === 'truncated'
      ? t('diff.summary.filesListed', { count: summary.files.length.toLocaleString('en-US') })
      : t('diff.summary.filesTotal', { count: summary.files.length.toLocaleString('en-US') })
  const noteDismissed = noteDismissedKey === scopeKey && !stale
  const isWarningNote = stale || summary.completeness === 'truncated'
  const filterItems: MenuEntry[] = [
    { id: 'all', label: t('diff.summary.filterAll') },
    { id: 'modified', label: t('diff.summary.filterModified') },
    { id: 'added', label: t('diff.summary.filterAdded') },
    { id: 'deleted', label: t('diff.summary.filterDeleted') },
    { id: 'renamed', label: t('diff.summary.filterRenamed') },
  ]
  const currentFilterLabel = statusFilter === 'all' ? t('diff.summary.filterAll') : t(STATUS_LABEL[statusFilter])
  const pageStart = filtered.length === 0 ? 0 : startIndex + 1
  const pageEnd = Math.min(startIndex + PAGE_SIZE, filtered.length)

  return (
    <div className={css.root} data-forge-summary-list="" data-stale={stale || undefined}>
      {!noteDismissed && (
        <div className={clsx(css.note, isWarningNote && css.noteWarn)} role={stale ? 'alert' : 'status'}>
          {isWarningNote
            ? <IconWarningTriangleOutlineRegular size={16} className={css.noteIcon} />
            : <IconLayersOutlineRegular size={16} className={css.noteIcon} />}
          <div className={css.noteBody}>
            <p className={css.noteTitle}>
              {stale ? t('diff.summary.staleTitle')
                : summary.completeness === 'truncated'
                  ? t('diff.summary.truncatedTitle', { count: summary.files.length.toLocaleString('en-US') })
                  : t('diff.summary.title')}
            </p>
            <p className={css.noteText}>
              {stale ? t('diff.summary.staleBody')
                : summary.completeness === 'truncated' ? t('diff.summary.truncatedBody')
                  : t('diff.summary.body', { limit: formatLimitBytes(summary.limitBytes) })}
            </p>
            <div className={css.noteLinks}>
              {stale ? (
                <button type="button" className={css.noteLink} onClick={onRefresh}>{t('diff.summary.reload')}</button>
              ) : (
                <>
                  {onLatestCommit !== undefined && (
                    <button type="button" className={css.noteLink} onClick={onLatestCommit}>{t('diff.summary.latestCommit')}</button>
                  )}
                  {onUncommitted !== undefined && (
                    <button type="button" className={css.noteLink} onClick={onUncommitted}>{t('diff.summary.uncommitted')}</button>
                  )}
                </>
              )}
            </div>
          </div>
          {!stale && (
            <button type="button" className={css.noteClose} aria-label={t('diff.summary.dismissNote')}
              onClick={() => { setNoteDismissedKey(scopeKey) }}>
              <IconCloseOutlineRegular size={14} />
            </button>
          )}
        </div>
      )}
      {summary.omittedUntracked > 0 && (
        <div className={clsx(css.note, css.noteWarn)} role="status">
          <IconWarningTriangleOutlineRegular size={16} className={css.noteIcon} />
          <div className={css.noteBody}>
            <p className={css.noteText}>{t('diff.omitted', { count: summary.omittedUntracked })}</p>
          </div>
        </div>
      )}
      <div className={css.meta}>
        <span className={css.total} data-forge-summary-total="">{totalHeading}</span>
        <span className={css.stats}>
          {totals.unknown && <span className={css.countedTag}>{t('diff.summary.countedNote')}</span>}
          <span className={css.added}>{`+${totals.additions.toLocaleString('en-US')}`}</span>
          <span className={css.deleted}>{`−${totals.deletions.toLocaleString('en-US')}`}</span>
        </span>
      </div>
      <div className={css.controls}>
        <label className={css.searchWrap}>
          <IconSearchOutlineRegular size={14} />
          <input
            type="search"
            className={css.searchInput}
            aria-label={t('diff.summary.searchAria')}
            placeholder={t('diff.summary.searchPlaceholder')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
          />
        </label>
        <Menu
          open={filterMenuOpen}
          portal
          dense
          align="end"
          autoFocus
          selectedId={statusFilter}
          items={filterItems}
          onClose={() => { setFilterMenuOpen(false) }}
          onSelect={(id) => {
            setFilterMenuOpen(false)
            setStatusFilter(id as StatusFilter)
            setPage(1)
          }}
          anchor={(
            <button type="button" className={css.filterTrigger} aria-haspopup="menu" aria-expanded={filterMenuOpen}
              aria-label={t('diff.summary.filterAria')} onClick={() => { setFilterMenuOpen(value => !value) }}>
              <span>{currentFilterLabel}</span>
              <IconChevronDownOutlineRegular size={12} />
            </button>
          )}
        />
      </div>
      {filtered.length === 0 ? (
        <div className={css.centeredState} role="status">
          <p className={css.centeredText}>{t('diff.noMatchingFiles')}</p>
          <div className={css.centeredActions}>
            <Button size="sm" variant="outline" onClick={() => { setQuery(''); setStatusFilter('all'); setPage(1) }}>
              {t('diff.summary.clearFilter')}
            </Button>
          </div>
        </div>
      ) : (
        <ul ref={listRef} className={css.fileList} role="list">
          {pageFiles.map((file) => {
            const { name, dir } = splitPath(file.path)
            const fullPath = file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`
            const dirLabel = file.previousPath !== null
              ? (dir === '' ? file.previousPath : `${file.previousPath} → ${dir}`)
              : (dir === '' ? t('diff.summary.rootDir') : dir)
            const segments = file.binary ? null : ratioSegments(file.additions, file.deletions)
            const statsText = file.binary ? t('diff.binaryLabel')
              : file.additions !== null && file.deletions !== null
                ? `+${file.additions} −${file.deletions}` : t('diff.summary.untrackedLabel')
            const rowAria = t('diff.summary.fileRowAria', { path: fullPath, status: t(STATUS_LABEL[file.status]), stats: statsText })
            return (
              <li key={file.entryId} className={css.fileItem}>
                <Tooltip label={fullPath} side="top" portal delayMs={400} focusDelayMs={120}>
                  <button
                    type="button"
                    className={css.fileRow}
                    data-summary-entry={file.entryId}
                    data-stale={stale || undefined}
                    aria-label={rowAria}
                    aria-disabled={stale || undefined}
                    onClick={() => { openFromList(file) }}
                  >
                    <span className={css.fileIcon} aria-hidden="true"><IconDeliverDocRegular size={16} /></span>
                    <span className={css.fileInfo}>
                      <span className={css.fileName}>{name}</span>
                      <span className={css.fileDir}><bdi className={css.dirText}>{dirLabel}</bdi></span>
                    </span>
                    <span className={css.rightCol}>
                      {file.binary ? (
                        <span className={css.mutedLabel}>{t('diff.binaryLabel')}</span>
                      ) : file.additions !== null && file.deletions !== null ? (
                        <>
                          <span className={css.rowCounts}>
                            <span className={css.added}>{`+${file.additions.toLocaleString('en-US')}`}</span>
                            <span className={css.deleted}>{`−${file.deletions.toLocaleString('en-US')}`}</span>
                          </span>
                          {segments !== null && (
                            <span className={css.bar} aria-hidden="true">
                              {Array.from({ length: segments.add }, (_, i) => <span key={`a-${i}`} className={clsx(css.barSeg, css.barAdd)} />)}
                              {Array.from({ length: segments.del }, (_, i) => <span key={`d-${i}`} className={clsx(css.barSeg, css.barDel)} />)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className={css.mutedLabel}>{t('diff.summary.untrackedLabel')}</span>
                      )}
                    </span>
                    <span className={css.statusTag} data-status={file.status} aria-hidden="true">{STATUS_LETTER[file.status]}</span>
                  </button>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      )}
      {filtered.length > 0 && (
        <div className={css.pager}>
          <span>{t('diff.summary.pagerRange', { start: pageStart, end: pageEnd, total: filtered.length.toLocaleString('en-US') })}</span>
          <div className={css.pagerControls}>
            <button
              type="button"
              className={css.pagerButton}
              aria-label={t('diff.summary.prevPage')}
              disabled={currentPage <= 1}
              onClick={() => {
                setPage(value => Math.max(1, value - 1))
                if (listRef.current !== null) listRef.current.scrollTop = 0
              }}
            >
              <IconChevronLeftOutlineRegular size={14} />
            </button>
            <span>{`${currentPage} / ${totalPages}`}</span>
            <button
              type="button"
              className={css.pagerButton}
              aria-label={t('diff.summary.nextPage')}
              disabled={currentPage >= totalPages}
              onClick={() => {
                setPage(value => Math.min(totalPages, value + 1))
                if (listRef.current !== null) listRef.current.scrollTop = 0
              }}
            >
              <IconChevronRightOutlineRegular size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
