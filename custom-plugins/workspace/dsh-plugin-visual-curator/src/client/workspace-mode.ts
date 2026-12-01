/** @param scope Current profile identity. @returns Profile-local page preference key. */
export function directCropWorkspaceKey(scope: string): string { return `visual-curator:workspace-mode:${scope}` }

/** @param scope Current profile identity. @returns Saved page preference without any task or network side effect. */
export function directCropVisible(scope: string): boolean {
  try { return window.localStorage.getItem(directCropWorkspaceKey(scope)) === 'direct' }
  catch (error) { return false }
}
