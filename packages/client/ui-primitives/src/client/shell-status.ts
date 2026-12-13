/**
 * Parse the marker literals owned by `@deepseek-ai/dsh-shell/render` without
 * importing that Host-only package into the Client dependency graph.
 * @param text - rendered shell result text.
 * @returns output with a trailing exit-code or signal marker extracted.
 */
export function parseShellExitStatus(text: string): { output: string; exitCode?: number | null; signal?: string } {
  const signal = /\n\[killed by signal: ([^\]\n]+)\]$/.exec(text)
  if (signal?.[1] !== undefined) return { output: text.slice(0, signal.index), signal: signal[1] }
  const exit = /\n\[exit code: (-?\d+|null)\]$/.exec(text)
  if (exit?.[1] !== undefined) return { output: text.slice(0, exit.index), exitCode: exit[1] === 'null' ? null : Number(exit[1]) }
  return { output: text, exitCode: 0 }
}
