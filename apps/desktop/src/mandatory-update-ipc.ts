/** Dependency-free IPC names shared with the sandboxed mandatory-update preload. */
export const MANDATORY_IPC = {
  status: 'dsh-desktop:mandatory-status', state: 'dsh-desktop:mandatory-state', action: 'dsh-desktop:mandatory-action',
  control: 'dsh-desktop:mandatory-download-control',
} as const

/** Enables the Windows app preload only when the main process serves policy IPC. */
export const MANDATORY_OVERLAY_ARGUMENT = '--dsh-mandatory-overlay'
