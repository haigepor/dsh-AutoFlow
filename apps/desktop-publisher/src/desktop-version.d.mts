/**
 * Compare Desktop versions without changing their wire or artifact identifiers.
 * @param left - First installed or published version.
 * @param right - Second installed or published version.
 * @returns Negative, zero, or positive precedence.
 */
export function compareDesktopVersions(left: string, right: string): -1 | 0 | 1
/** Dated suffix used for Desktop comparison and build discovery. */
export interface DesktopBuildIdentity {
  readonly productVersion: string
  readonly date: string
  readonly timestamp: string
  readonly sequence: readonly string[]
}
/**
 * Read a dated Desktop suffix, including retained Windows timestamp builds.
 * @param version - Complete semantic version.
 * @returns Dated identity, or undefined for an ordinary product version.
 */
export function desktopBuildIdentity(version: string): DesktopBuildIdentity | undefined
