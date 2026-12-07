/** Version eligibility for the pinned electron-updater integration; platform and rollout checks remain library-owned. */
import type { AppUpdater, UpdateInfo } from 'electron-updater'
import { compareDesktopVersions } from '@deepseek-ai/dsh-desktop-publisher/desktop-version.mjs'

/**
 * Apply dated Desktop ordering before the native updater stores its download target.
 * @param updater - Process-owned updater, with automatic downloads disabled by the coordinator.
 */
export function installDesktopVersionComparison(
  updater: Pick<AppUpdater, 'currentVersion' | 'isUpdateSupported' | 'isUserWithinRollout'>,
): void {
  // The dependency keeps eligibility private; its public platform and rollout callbacks retain their original inputs.
  const owner = updater as object as { isUpdateAvailable(info: UpdateInfo): Promise<boolean> }
  owner.isUpdateAvailable = async (info) => {
    if (compareDesktopVersions(info.version, updater.currentVersion.version) <= 0) return false
    if (!await updater.isUpdateSupported(info)) return false
    return updater.isUserWithinRollout(info)
  }
}
