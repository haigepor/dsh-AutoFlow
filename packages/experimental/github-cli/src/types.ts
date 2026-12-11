/** Wire vocabulary of the experimental GitHub CLI setup plugin. */

/** Operating-system family the Host uses for installation and terminal launch. */
export type GitHubCliPlatform = 'win32' | 'darwin' | 'linux' | 'other'

/** One Host's view of the GitHub CLI and its `github.com` sign-in. */
export interface GitHubCliStatus {
  /** Operating-system family of the Host. */
  readonly platform: GitHubCliPlatform
  /** Whether `gh` resolves on this Host. */
  readonly installed: boolean
  /** First version reported by `gh --version`, or null when unreadable. */
  readonly version: string | null
  /** Resolved executable path, or null when absent. */
  readonly path: string | null
  /** Whether `gh auth status --hostname github.com` succeeds. */
  readonly authenticated: boolean
  /** Account login reported by the sign-in check, or null. */
  readonly account: string | null
  /** Diagnostic from a failed check, or null. */
  readonly message: string | null
  /** Whether this platform has an automatic installation command. */
  readonly installable: boolean
  /** Command a human can run to sign in. */
  readonly loginCommand: string
  /** Official GitHub CLI installation guide. */
  readonly docsUrl: string
}

/** Outcome of one automatic installation attempt. */
export interface GitHubCliInstallResult {
  /** Whether the command succeeded and `gh` is now installed. */
  readonly ok: boolean
  /** Status after the attempt. */
  readonly status: GitHubCliStatus
  /** Combined installer output, bounded by the Host. */
  readonly output: string
  /** Failure reason, or null on success. */
  readonly message: string | null
}

/** Outcome of opening the terminal sign-in flow. */
export interface GitHubCliLoginResult {
  /** Whether a terminal was launched. */
  readonly opened: boolean
  /** Official command the terminal runs. */
  readonly command: string
  /** Failure or fallback explanation, or null when a terminal opened. */
  readonly message: string | null
}
