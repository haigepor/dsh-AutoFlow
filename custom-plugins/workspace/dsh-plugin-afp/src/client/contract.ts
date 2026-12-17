/** Typed client contracts shared across the AFP entry and lazy workbench modules. */
import type en from './locales/en.json'

/** Supported workbench navigation views. */
export type AfpTab = 'search' | 'skills' | 'collections' | 'changes' | 'policy' | 'account' | 'tasks'

/** Supported curation skill identifiers. */
export type AfpSkillId = 'movie-poster' | 'animals' | 'landscape' | 'celestial-body-wallpaper' | 'food' | 'news-search'

/** Find Images execution mode. */
export type AfpSearchMode = 'metadata' | 'visual'

/** Movie poster language filter. */
export type AfpPosterLanguageFilter = 'all' | 'english' | 'french' | 'multilingual'

/** Movie poster content type filter. */
export type AfpPosterContentTypeFilter = 'all' | 'theatrical-feature' | 'animation' | 'documentary' | 're-release' | 'streaming' | 'other'

/** Supported account settings sub-panels. */
export type AfpAccountSection = 'credentials' | 'vision' | 'features'

/** Supported AFP curation categories. */
export const AFP_CATEGORIES = ['animals', 'food', 'landscape', 'movie-poster', 'celestial-body-wallpaper'] as const
export type AfpCategory = typeof AFP_CATEGORIES[number]

/** Valid locale key union backed by locales/en.json. */
export type AfpLocaleKey = keyof typeof en

/** Localized message lookup bound to the AFP namespace. */
export type AfpText = (key: string, values?: Record<string, string | number>) => string

export interface AfpRegion<T = unknown> {
  data: T | null
  loading: boolean
  error: string
  loadMode?: string
}

export interface AfpMoviePosterMetadata {
  releaseYear?: number | null
  posterLanguage?: string
  contentType?: string
  uploadDate?: string | null
}

export interface AfpPhoto {
  id: string
  guid?: string
  title?: string
  caption?: string
  provider?: string
  previewPath?: string
  keywords?: string[]
  category?: string
  keep?: boolean
  requestFailed?: boolean
  reason?: string
  confidence?: number
  moviePosterMetadata?: AfpMoviePosterMetadata
  evidence?: Record<string, string | number | boolean>
}

export interface AfpCollection {
  id: string
  name?: string
  readOnly?: boolean
  isPrivate?: boolean
  count?: number | null
  category?: string
}

export interface AfpCategoryBinding {
  category: string
  id: string
  name?: string
}

export interface AfpCollectionsData {
  items: AfpCollection[]
  bindings?: AfpCategoryBinding[]
}

export interface AfpCollectionPage {
  collection?: AfpCollection
  items: AfpPhoto[]
  total: number
  offset: number
  hasMore: boolean
  paginationStopped?: boolean
}

export interface AfpSearchPage {
  items: AfpPhoto[]
  hasMore: boolean
  cursor?: string | null
  paginationStopped?: boolean
}

export interface AfpRunCategorySummary {
  category: string
  reviewed: number
  pixelReviewed?: number
  kept: number
  rejected?: number
  requestFailures?: number
  target: number
}

export interface AfpRunSummary {
  runId?: string
  status: string
  categories: AfpRunCategorySummary[]
  pendingBatch?: unknown
}

export interface AfpHistoryRun {
  id: string
  kind?: string
  status: string
  createdAt?: string | number
  run?: AfpRunSummary
}

export interface AfpHistoryRunsData {
  items: AfpHistoryRun[]
  total?: number
  offset?: number
  hasMore?: boolean
}

export interface AfpReportData {
  run?: AfpRunSummary
  items: AfpPhoto[]
  hasMore?: boolean
}

export interface AfpPlanTarget {
  category: string
  name?: string
  add: number
  remove: number
}

export interface AfpPlanResultCategory {
  category: string
  added?: number
  removed?: number
  status?: string
}

export interface AfpHistoryPlan {
  id: string
  status: string
  createdAt?: string | number
  plan: {
    operation: string
    targets: AfpPlanTarget[]
    result?: { categories?: AfpPlanResultCategory[] }
  }
}

export interface AfpHistoryPlansData {
  items: AfpHistoryPlan[]
  total?: number
  offset?: number
  hasMore?: boolean
}

export interface AfpActivePlan {
  planId?: string
  expiresAt: number
  categories: {
    category: string
    selectionName: string
    existing?: number | null
    remove: number
    add: number
    create?: boolean
  }[]
}

export interface AfpLiveTask {
  taskId: string
  runId?: string
  feature?: string
  progress?: string
}

export interface AfpDownloadItemRecord {
  photoId: string
  fileName?: string
  title?: string
  status: string
  errorCode?: string
}

export interface AfpDownloadRecord {
  id: string
  taskId?: string
  status: string
  total: number
  completed: number
  failed: number
  pending: number
  cancelled?: number
  updatedAt?: number
  items?: AfpDownloadItemRecord[]
}

export interface AfpStatus {
  features?: string[]
  refreshAtLimit?: boolean
  tasks?: AfpLiveTask[]
  downloads?: AfpDownloadRecord[]
  pollIntervalMs?: number
  previewCache?: { scope?: string; retryCount?: number; retryDelayMs?: number }
  previewAnimation?: { enabled: boolean }
}

export interface AfpAccountCredentialState {
  configured?: boolean
  writable?: boolean
}

export interface AfpAccount {
  username?: string
  profile?: string
  visionConfigured?: boolean
  token?: { configured?: boolean; verifiedAt?: string | number | null; expiresAt?: number | null }
  credentials?: {
    accessTokenRef?: AfpAccountCredentialState
    usernameRef?: AfpAccountCredentialState
    passwordRef?: AfpAccountCredentialState
  }
  settings?: { targetPerCategory?: number; threshold?: number }
  references?: Record<string, string>
}

/**
 * Whether the account has a token or a complete sign-in pair.
 * @param account - account configuration returned by the host.
 * @returns True when either credential method is configured.
 */
export function hasAfpCredentials(account: AfpAccount | null): boolean {
  const credentials = account?.credentials
  return Boolean(credentials?.accessTokenRef?.configured
    || (credentials?.usernameRef?.configured && credentials.passwordRef?.configured))
}

export interface AfpUserProfile {
  firstName?: string
  lastName?: string
  login?: string
  email?: string
  id?: string
  clientId?: string
  credit?: number | null
  subjectToCredit?: boolean | null
}

export interface AfpFeature {
  id: string
  rowId: string
  kind: 'script' | 'skill' | 'ui'
  enabled: boolean
  running?: boolean
  title: Record<string, string> | string
  description: Record<string, string> | string
  icon?: string
}

export interface AfpState {
  status: AfpStatus | null
  account: AfpAccount | null
  features: AfpFeature[]
  pendingTargets: Record<string, boolean>
  saving: string[]
  tab: AfpTab
  queryDraft: string
  submittedQuery: string
  language: string
  submittedLanguage: string
  regions: {
    account: AfpRegion<AfpAccount>
    profile: AfpRegion<AfpUserProfile>
    search: AfpRegion<AfpSearchPage>
    collections: AfpRegion<AfpCollectionsData>
    collection: AfpRegion<AfpCollectionPage>
    runs: AfpRegion<AfpHistoryRunsData>
    plans: AfpRegion<AfpHistoryPlansData>
    run: AfpRegion<AfpReportData>
    detail: AfpRegion<AfpPhoto>
  }
  collectionId: string
  collectionFilter: string
  selectedPhotos: Record<string, AfpPhoto>
  photoSources: Record<string, string[]>
  selectionOpen: boolean
  detail: AfpPhoto | null
  accountVisited: boolean
  collectionSelecting: boolean
  collectionSelectionError: string
  collectionSelectionIds: string[]
  collectionAction: 'download' | 'remove' | 'transfer' | null
  collectionActionResult: { completed?: number; partial?: number; failed?: number; pending?: number } | null
  favoritesRequest: { photos: AfpPhoto[]; photoSources: Record<string, string[]> } | null
  favoritesBusy: boolean
  favoritesError: string
  favoritesResult: unknown
  downloadOptions: unknown
  downloadSelected: Record<string, string>
  downloadOptionsLoading: boolean
  downloadDirectory: { directoryId?: string; label?: string } | null
  downloadBulkResult: { matched: number; total: number } | null
  downloadPlan: unknown
  downloadBusy: boolean
  downloadBusyStage: string
  downloadError: string
  downloadErrorStage: string
  downloadQuoteChanged: boolean
  downloadResult: unknown
  downloadBrowsing: boolean
  downloadDirectoryListing: unknown
  focusedDownload?: string
  downloadDockOpen: boolean
  downloadDockHidden: boolean
  downloadNotice: unknown
  downloadCancellingId: string
  runId: string
  selectedRuns: string[]
  runAction: { operation: 'pause-run' | 'delete-run'; ids: string[]; skipped: number } | null
  runActionResult: { operation: string; outcomes: { runId: string; ok: boolean }[] } | null
  bindingCategory: string
  bindingBusy: boolean
  bindingError: string
  selected: string[]
  operation: 'append' | 'replace' | 'clear'
  reportCategory: string
  reportFilter: 'all' | 'kept' | 'rejected' | 'failed'
  targetPerCategory: number | null
  threshold: number | null
  plan: AfpActivePlan | null
  planFingerprint: string
  confirmChecked: boolean
  result: { taskId?: string; runId?: string } | null
  busy: boolean
  error: string
  toast: string
  previewGeneration: number
  tasksSidebarCollapsed?: boolean
  activeSkillId: AfpSkillId
  searchMode: AfpSearchMode
  posterLanguage: AfpPosterLanguageFilter
  releaseWindowYears: number
  contentTypeFilter: AfpPosterContentTypeFilter
  activeSkillDetailId: string
  policyScope: 'movie-poster' | 'global'
  submittedSkillId: string
  submittedPosterLanguage: AfpPosterLanguageFilter
  submittedReleaseWindowYears: number
  submittedContentTypeFilter: AfpPosterContentTypeFilter
  skillDrafts: Record<string, { defaultQuery?: string; threshold?: number; notes?: string }>
}

export interface AfpPreviewLease {
  url: string
  release(): void
}

export interface AfpStore {
  getSnapshot(): AfpState
  subscribe(listener: () => void): () => void
  set(update: Partial<AfpState>): void
  reload(): Promise<void>
  resetData(): void
  resetAndReload(): Promise<void>
  dispose(): void
  selectTab(tab: AfpTab): void
  selectSkill(skillId: AfpSkillId, options?: { syncQuery?: boolean; switchToSearch?: boolean }): void
  updateSkillDraft(skillId: AfpSkillId, draft: { defaultQuery?: string; threshold?: number; notes?: string }): void
  selectPhoto(photo: AfpPhoto, sourceCollectionId?: string): void
  togglePhoto(photo: AfpPhoto, sourceCollectionId?: string): void
  removePhoto(id: string): void
  clearSelection(): void
  isCollectionFullySelected(): boolean
  toggleCollectionSelection(): Promise<boolean>
  openPhoto(photo: AfpPhoto): Promise<boolean>
  closePhoto(): void
  loadAccount(): Promise<boolean>
  loadProfile(): Promise<boolean>
  loadCollections(): Promise<boolean>
  openCollection(id: string): Promise<boolean>
  loadMoreCollection(): Promise<boolean>
  searchPhotos(options?: { more?: boolean; useSkill?: boolean }): Promise<boolean>
  loadHistory(kind: 'runs' | 'plans', options?: { more?: boolean; mode?: 'auto' | 'manual' | 'initial' }): Promise<boolean>
  openRun(id: string, options?: { category?: string; decision?: string; more?: boolean }): Promise<boolean>
  readDiagnostics(runId: string): Promise<unknown>
  toggleRun(id: string): void
  selectLoadedRuns(): void
  manageRuns(operation: 'pause-run' | 'delete-run', ids: string[]): Promise<boolean>
  openBinding(category: string): Promise<void>
  saveBinding(category: string, collectionId: string | null): Promise<boolean>
  openAddFavorites(): boolean
  closeAddFavorites(): void
  addFavorites(targetCollectionId: string): Promise<boolean>
  submitCollectionOperation(action: 'copy' | 'move' | 'remove', targetCollectionId?: string): Promise<boolean>
  loadDownloadOptions(options?: { reset?: boolean }): Promise<boolean>
  setDownloadRendition(photoId: string, renditionId: string): void
  applyDownloadQuality(preference: unknown): boolean
  browseDownloadDirectory(path?: string): Promise<boolean>
  pickDownloadDirectory(path?: string): Promise<boolean>
  prepareDownload(options?: { prefix?: string; suffix?: string }): Promise<boolean>
  confirmDownload(): Promise<boolean>
  cancelDownload(taskId: string): Promise<boolean>
  dismissDownloadNotice(id: string): void
  previewPlan(): Promise<boolean>
  confirmPlan(): Promise<boolean>
  invoke(operation: string, args?: Record<string, unknown>): Promise<boolean>
  toggle(featureId: string, enabled: boolean): Promise<boolean>
  refreshCompletedTaskData(): void
  credentialReferenceUpdated(ref?: string): Promise<void>
  readKeptPage(runId: string, offset: number, signal: AbortSignal): Promise<{ items: AfpPhoto[]; total: number; hasMore: boolean }>
  conversationData(operation: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>
  acquirePreview(src: string, signal?: AbortSignal, options?: { refresh?: boolean }): Promise<AfpPreviewLease>
  acquireCachedPreview?(src: string, signal?: AbortSignal): AfpPreviewLease | null
  invalidatePreview(src: string, url: string): void
}

export interface AfpLocaleService {
  register(namespace: string, locales: { en: typeof en; zh: typeof en }): () => void
  bind(namespace: string): AfpText
  resolveText(value: Record<string, string> | string): string
}

export interface AfpWorkbenchContext {
  locale: Pick<AfpLocaleService, 'resolveText'>
  layout?: { selectPanel(id: string | null, options?: { fullWindow?: boolean }): void }
}
