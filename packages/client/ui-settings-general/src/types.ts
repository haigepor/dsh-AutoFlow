/** Type-only Electron update declarations shared by the settings UI and Desktop compatibility checks. */

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'configuration'
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'download-space'
  | 'download-permission'
  | 'download-busy'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'
  | 'fullscreen-timeout'

/** Public semantic preload fields consumed by the settings row. */
export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  readonly configurationError?: DesktopChannelState['error']
}

/** Optional carrier API; it cannot select artifacts or authorize installation. */
export interface DesktopUpdateBridge {
  readonly channels?: DesktopChannelBridge
  status(): Promise<DesktopUpdatePresentation>
  /** @returns Acceptance of the shell action, independently of download or installation completion. */
  open(): Promise<void>
  subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
}

/** Shared carrier status for the account row and collapsed sidebar badge. */
export interface DesktopUpdateView {
  readonly presentation?: DesktopUpdatePresentation
  readonly failed: boolean
  readonly opening: boolean
}

/** Shell-owned channel choices exposed through the isolated preload. */
export type DesktopUpdateChannel = 'nightly' | 'stable' | 'develop'

/** Current runtime selection and application status; failure never implies a successful switch. */
export interface DesktopChannelState {
  readonly channel: DesktopUpdateChannel | null
  readonly unlocked: boolean
  readonly changing: boolean
  readonly error?: 'read' | 'format' | 'channel' | 'cleanup'
}

/** Outcome of one UI action; failures are not global updater state. */
export type DesktopChannelChangeResult =
  | { readonly kind: 'applied' | 'unchanged'; readonly state: DesktopChannelState }
  | { readonly kind: 'failed'; readonly state: DesktopChannelState; readonly reason: 'save' | 'format' | 'permission' | 'apply' | 'uncertain' }

/** UI choices persist in the shell configuration, independently of Host settings. */
export interface DesktopChannelBridge {
  /** @returns Current shell selection and application status, without reading disk again. */
  get(): Promise<DesktopChannelState>
  /**
   * @param channel - Explicit user choice to persist and apply.
   * @returns The resulting selection or failure; it does not authorize installation.
   */
  set(channel: DesktopUpdateChannel): Promise<DesktopChannelChangeResult>
  /** @returns The result of explicitly confirming nightly eligibility and selecting nightly. */
  unlockNightly(): Promise<DesktopChannelChangeResult>
  /**
   * @param listener - Receives changes made from any Desktop window.
   * @returns Removes this window's subscription.
   */
  subscribe(listener: (state: DesktopChannelState) => void): () => void
}

/** Synthesized built-in notification sound presets shared between client and Desktop. */
export type TaskSoundPreset = 'glass' | 'pop' | 'tink' | 'chime' | 'basso'

/** Notification sound choice for one scenario, including muted. */
export type TaskSoundChoice = 'none' | TaskSoundPreset

/** When notification sounds are allowed to play relative to window focus. */
export type TaskSoundTiming = 'background' | 'always'

/** Semantic notification categories that each map to a selectable sound preset. */
export type TaskSoundScenario = 'attention' | 'completed' | 'error' | 'update'

/** Desktop-only outputs. No file paths, rich markup, or executable actions cross this bridge. */
export interface TaskAttention {
  /** Unread results and requests excluding background jobs, for the taskbar and tray. */
  readonly count: number
  readonly badge: 'number' | 'dot' | 'off'
  readonly description: string
  readonly center: string
  /** Outstanding intervention targets; retire cards as their results are read or replaced. */
  readonly cardIds: readonly string[]
  readonly sound?: TaskSoundPreset
  readonly banner?: {
    readonly id: string
    readonly title: string
    readonly body: string
    readonly test: boolean
    readonly action: string
    readonly close: string
  }
}

/** Desktop task attention and activation for the main application frame. */
export interface TaskAttentionBridge {
  /** @param state - current badge count and an optional new banner. @returns whether presentation was available. */
  present(state: TaskAttention): Promise<boolean>
  /** @param listener - receives a notice id or the center action. @returns unsubscribe. */
  subscribe(listener: (id: string) => void): () => void
}
