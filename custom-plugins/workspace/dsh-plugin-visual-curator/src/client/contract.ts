/** Browser-facing projections keep private storage paths, credentials and media locators on the Host. */
import type { StyleSummary } from '../shared/style-analysis.ts'
import type { ModelProfile } from '../shared/model.ts'
import type { GalleryAccount } from '../shared/gallery.ts'
import type { GalleryTaskView } from '../shared/gallery-task.ts'
import type { AnalysisContinuation } from '../shared/analysis-process.ts'
import type { RuleView } from '../shared/profile-selection.ts'
export type { RuleView } from '../shared/profile-selection.ts'
export type Dimension = 'color' | 'lighting' | 'texture' | 'subject' | 'composition' | 'density' | 'depth'
export type Workspace = 'styles' | 'samples' | 'tasks' | 'data'
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type ActionArgs = Record<string, Json>

/** Explicitly selected Host-local file metadata; no browser upload or copied image bytes. */
export interface LocalPathFile { path: string; name: string; size: number; readable: boolean }

/** Immutable release and candidate identities remain explicit in every launch form. */
export interface VersionView {
  id: string
  label: string
  contentDigest: string
  validation?: 'provisional' | 'evaluated'
  rules?: RuleView[]
  evaluationIds?: string[]
  draftRevision?: number
}

/** The mutable style aggregate and its committed, immutable versions. */
export interface StyleView {
  styleId: string
  /** False when a workspace summary defers observations to style-get; absence means evidence is complete. */
  evidenceLoaded?: boolean
  name: string
  revision: number
  draftId: string
  draftRevision: number
  archived: boolean
  defaultReleaseId?: string
  rules: RuleView[]
  conflicts: string[]
  referenceIds: string[]
  feedbackIds?: string[]
  releases: VersionView[]
  candidates: VersionView[]
  analysis?: StyleAnalysisView
  modelProfile?: ModelProfileView
}

/** Lightweight pages count saved references independently of rendered cards. */
export interface ReferencePageView {
  styleId: string; revision: number; draftRevision: number; referenceIds: string[]; total: number
  counts: { all: number; positive: number; negative: number; undecided: number }
  images: ImageView[]; nextPageToken?: string; endPageToken: string; tailPageToken?: string
}

export type { GalleryTaskView }

/** Adopted model preferences expose evidence and selection state without a human-confirmation claim. */
export interface ModelProfileView {
  id: string
  revision: number
  analysisRunId: string
  model: string
  stale: boolean
  summary: StyleSummary
  samples: StyleAnalysisView['samples']
  options: { rule: RuleView; enabled: boolean; groupId: string | null; selectionSource: ModelProfile['options'][number]['selectionSource']; sourceStatement: string; reason: ModelProfile['options'][number]['reason'] }[]
  groups: ModelProfile['groups']
}

/** Latest collection analysis; a partial task cannot be exported as a completed profile. */
export interface StyleAnalysisView {
  runId: string
  status: RunView['status']
  outcome?: string
  stage: string | null
  observed: number
  total: number
  stale: boolean
  model: string
  summary?: StyleSummary
  error?: SafeFailure
  continuation?: AnalysisContinuation
  samples: { referenceId: string; imageVersionId: string; familyId: string; digest: string; role: 'positive' | 'negative' | 'undecided'; intent: 'overall' | 'dimensions'; dimensions: Dimension[]; image?: ImageView; observations: { dimension: string; description: string; uncertain: boolean; requestId: string }[] }[]
}

/** A visible image and its authorized resources; preview searches may expose an unsigned public preview URL. */
export interface ImageView {
  /** Proposed geometry is not an accepted final output. */
  searchPotential?: import('../shared/search-potential.ts').SearchPotential
  /** Source directory identity for the single-image workflow, which can differ from the direct parent artifact. */
  workflowImageVersionId?: string
  previewUrl?: string
  resultCategory?: Exclude<import('../shared/search-feedback.ts').RunResultFilter, 'all'>
  styleMatch?: import('../shared/style-matching.ts').StyleMatch
  selection?: { kind: 'selected'; selectionId: string; qualification: 'auto-qualified' | 'human-selected'; rank: number; rankScore: number; warnings: string[] } | { kind: 'not-selected' }
  reviewStage?: 'source' | 'final'
  sourcePreviewPath?: string
  imageVersionId: string
  assetId: string
  familyId: string
  width: number
  height: number
  kind: 'normalized' | 'preview' | 'crop' | 'remote-reference' | 'composition'
  previewPath: string
  originalDownloadPath?: string
  thumbnailPath?: string
  name: string
  source: string
  localPath?: string
  exportPermission: 'references-only' | 'bytes-allowed'
  groupingStatus: 'unreviewed' | 'confirmed'
  reviewQueueReasons?: ('ordinary-sample' | 'unknown' | 'technical-failed' | 'human-model-disagreement' | 'new-source-group')[]
  referenceId?: string
  styleId?: string
  role?: 'positive' | 'negative' | 'undecided'
  intent?: 'overall' | 'dimensions'
  dimensions?: Dimension[]
  runId?: string
  releaseId?: string
  usageRevisionId?: string
  parentImageVersionId?: string
  candidateId?: string
  effectivePixelRect?: { x: number; y: number; width: number; height: number }
  verdict?: 'pass' | 'reject' | 'needs-review'
  technicalFailure?: string
  reason?: string
  feedbackHead?: string
  feedbackHeads?: Record<string, string>
  feedbackContext?: {
    styleId: string
    standard: { kind: 'release'; releaseId: string } | { kind: 'draft'; draftId: string; draftRevision: number }
    usage: { kind: 'none' } | { kind: 'revision'; usageRevisionId: string }
    runId?: string
    taskBriefDigest: string
  }
  feedbackHistory?: FeedbackView[]
}

/** The exact feedback head and its history can be revised without overwriting prior judgments. */
export interface FeedbackView {
  feedbackId: string
  kind: string
  value: string
  scope: 'task-only' | 'style-candidate'
  dimensions: Dimension[]
  comment: string
  createdAt: string
}

/** Immutable output requirements are separate from style preferences. */
export interface UsageView {
  allowUpscale?: boolean
  acceptedFormats?: ('jpeg' | 'png' | 'webp')[]
  presetId?: string
  revision?: number
  usageRevisionId: string
  name: string
  aspectP: number
  aspectQ: number
  targetWidth: number
  targetHeight: number
  protectedContent: string[]
  safeRegions: { x: number; y: number; width: number; height: number; strength: 'required' | 'preferred'; description: string }[]
}

/** Durable run state is independent of its current process job. */
export interface RunView {
  /** True only for saved wallpaper workflows that support review of an existing output. */
  wallpaperTask?: boolean
  /** Existing workflow receipt identifies both source tasks and exact wallpaper continuations. */
  wallpaper?: { runId: string; sourceRunId: string; total: number; outputs: { imageVersionId: string; sourceImageVersionId: string }[] } | null
  continuation?: import('../shared/run-continuation.ts').RunContinuation
  revision?: number
  outputKind?: import('../shared/search-launch.ts').SearchLaunchInput['output']['kind']
  launchId?: import('../shared/search-launch.ts').SearchLaunchView['id']
  issues?: import('../shared/search-feedback.ts').SearchIssue[]
  delivery?: { status: 'pending' | 'delivered'; directory?: string; files: number }
  owner?: { kind: 'profile' } | { kind: 'session'; sessionId: string }
  resultSummary?: { potentialCandidates?: number; selected: number; needsReview: number; candidates: number; target: number | null; rejected?: number; failedImages?: number; technicalFailed?: number; processing?: number; pending?: number; sourceImages?: number; unavailable?: number }
  resultFilter?: import('../shared/search-feedback.ts').RunResultFilter
  runId: string
  styleId?: string
  jobId?: string
  kind: 'search' | 'crop' | 'analyze' | 'evaluate' | 'export'
  status: 'created' | 'running' | 'pausing' | 'paused' | 'interrupted' | 'cancelling' | 'cancelled' | 'completed' | 'failed'
  stage?: string
  outcome?: string
  releaseId?: string
  usageRevisionId?: string
  taskBrief: string
  counts: Record<string, number>
  results: ImageView[]
  error?: SafeFailure
  warnings: string[]
  pageToken?: string
}

/** Human-confirmed family assignments produce a new split on every change. */
export interface SplitView {
  splitId: string
  label: string
  assignments: { familyId: string; split: 'learning' | 'development' | 'holdout' }[]
}

/** Metric numerators and denominators remain visible when a ratio is unavailable. */
export interface EvaluationView {
  reportId: string
  leftId: string
  rightId: string
  splitId: string
  metrics: { name: string; numerator: number; denominator: number; value: number | null; side?: 'left' | 'right' }[]
  counts: Record<string, number>
  warnings: string[]
  items?: { imageVersionId: string; left: string; right: string }[]
}

/** A ready export is downloadable only through a Host-authorized, same-origin resource. */
export interface ExportView {
  sampleScope?: import('../shared/datasets.ts').DatasetScope
  exportId: string
  kind: string
  status: string
  downloadPath?: string
  checksum?: string
  preview?: string
  exclusions?: { reason: string; count: number }[]
  releaseId?: string
  analysisRunId?: string
  modelProfileId?: string
}

/** Deployment fields are edited through configEditor; secret values use DSH credentials separately. */
export interface ConfigurationView {
  revision: string
  sourceConfigured: boolean
  visionConfigured: boolean
  sourceCredentialConfigured: boolean
  visionCredentialConfigured: boolean
  imageSources: { apiKeys: { id: string; label: string; credentialRef: string; configured: boolean }[] }
  wallpaperImage: { imageProvider: string; imageSourceId: string; imageModel: string }
  source: {
    provider: 'generic' | 'unsplash'
    unsplash: { accounts: GalleryAccount[]; defaultAccountId: string | null; curlBinary: string; userAgent: string; readRetryAttempts?: number; readRetryDelayMs?: number; previewConcurrency?: number; previewCache?: import('../shared/gallery-cache.ts').PreviewCachePolicy; cache?: import('../shared/gallery-cache.ts').GalleryCachePolicy; login: { browser: 'auto' | 'msedge' | 'chrome'; executablePath: string; timeoutMs: number; launchTimeoutMs: number; pollIntervalMs: number } }
    id: string; endpoint: string; method: 'GET' | 'POST'; credentialRef: string
    queryField: string; cursorField: string; pageSizeField: string
    itemsPointer: string; idPointer: string; previewPointer: string; originalPointer: string
    widthPointer: string; heightPointer: string; nextCursorPointer: string
    allowedMediaOrigins: string[]; lookupEndpoint: string
  }
  vision: { backend?: 'native' | 'compatible' | undefined; useModelDefaults?: boolean | undefined; provider?: string | undefined; endpoint: string; model: string; credentialRef: string; supportsMultipleImages: boolean; supportsJson: boolean; supportsStreaming?: boolean | undefined; localOrigin: string; vendorVersion: string | null; reasoningEffort?: 'none' | 'low' | 'medium' | 'high' | 'max' | null | undefined }
  searchScreening?: (Omit<import('../shared/search-screening.ts').SearchScreeningPolicy, 'version'> & { enabled?: boolean | undefined }) | undefined
  limits: { maxVisionCalls: number; maxSearchPages: number; maxCandidates: number; maxDownloadBytes: number; maxCropCandidatesPerImage: number; maxConcurrentRequests: number; maxRetryAttempts: number; requestTimeoutMs: number; originalDownloadTimeoutMs?: number | undefined; originalDownloadIdleTimeoutMs?: number | undefined; maxVisionOutputTokens: number; deadlineMs: number; pollIntervalMs: number; processPollIntervalMs?: number; idlePollIntervalMs?: number | undefined; analysisCacheTtlMs?: number; analysisTaskCacheMaxEntries?: number; analysisTaskCacheMaxBytes?: number; batchCacheTtlMs?: number; batchCacheMaxViews?: number; datasetCacheTtlMs?: number; datasetCacheMaxViews?: number; datasetCacheMaxBytes?: number; sessionGrantTtlMs?: number; pageSize: number; maxImportFiles: number; maxImportBytes: number; maxGalleryReferenceFiles: number; maxClientRequestBytes: number }
}

/** Complete profile projection; polling refreshes data while viewing state stays in the Client store. */
export interface CuratorSnapshot {
  /** Stable profile namespace for saved workbench location; contains no credentials. */
  ownerScopeId?: string
  collectionPaging?: boolean
  workspaceRevision?: string
  styles: StyleView[]
  images: ImageView[]
  usages: UsageView[]
  runs: RunView[]
  splits: SplitView[]
  evaluations: EvaluationView[]
  exports: ExportView[]
  suggestions: { suggestionId: string; imageVersionId?: string; text: string; status: 'pending' | 'accepted' | 'dismissed' }[]
  configuration: ConfigurationView
  nextPageToken?: string
}

/** Failures contain safe user guidance and never raw provider errors. */
export interface SafeFailure { code: string; stage: string; retryable: boolean; safeMessage: string; suggestedAction: string }

/** Runtime-validated operation envelope shared by Client, Agent and the Host service. */
export interface ClientActionInput { operation: string; args: ActionArgs }

/** Client files retain individual intent, so a mixed batch can report partial success accurately. */
export interface ImportFileInput {
  name: string
  mime: string
  base64: string
  role: 'positive' | 'negative' | 'undecided'
  intent: 'overall' | 'dimensions'
  dimensions: Dimension[]
}

/** Exported so Host transport and UI agree on the eight model-visible capabilities. */
export const agentOperations = {
  visual_task_prepare: 'task-prepare',
  visual_style_list: 'style-list', visual_style_get: 'style-get', visual_search_start: 'search-start',
  visual_crop_start: 'crop-start', visual_run_get: 'run-get', visual_feedback_suggest: 'feedback-suggest',
  visual_export_start: 'export-start', visual_export_get: 'export-get',
} as const
