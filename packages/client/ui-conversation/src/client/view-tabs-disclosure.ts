/** Persisted disclosure of the Conversation View tab row. */

/** localStorage key holding whether the View tab row is expanded. */
export const VIEW_TABS_STORAGE_KEY = 'dsh.conversation.viewTabs'

/**
 * Read the stored View tab row disclosure. Absent, unreadable, or malformed
 * storage collapses the row, so the Session header starts compact.
 * @returns whether the tab row starts expanded.
 */
export function readViewTabsExpanded(): boolean {
  try {
    return localStorage.getItem(VIEW_TABS_STORAGE_KEY) === 'true'
  } catch (_storageUnavailable: unknown) {
    // A document without usable storage shows the collapsed default.
    return false
  }
}

/**
 * Persist the View tab row disclosure for later mounts.
 * @param expanded - whether the reader expanded the row.
 */
export function writeViewTabsExpanded(expanded: boolean): void {
  try {
    localStorage.setItem(VIEW_TABS_STORAGE_KEY, String(expanded))
  } catch (_storageUnavailable: unknown) {
    // Quota or private-mode storage keeps the choice for this mount only.
  }
}
