/** Single-line command text for process rows. Keep credentials out of the preview. */
import type { TerminalCardModel } from './terminal-card-model.ts'

/** Command text that must never reach a process row preview. */
const SENSITIVE = /(?:token|password|passwd|authorization|api[_-]?key|secret|credential|bearer\s|:\/\/[^/\s]+@)/i

/**
 * Use the tool description when a command cannot be shown safely.
 * @param terminal - the parsed terminal event.
 * @param fallback - short tool description when command text is unavailable or sensitive.
 * @returns the first bounded line of shell input, never the output.
 */
export function commandPreview(terminal: TerminalCardModel | null | undefined, fallback: string): string {
  if (terminal?.copy.kind !== 'shell') return fallback
  const command = terminal.copy.command.trim()
  if (!command || SENSITIVE.test(command)) return fallback
  if (fallback && /^\$(?:root|cwd|dir|path)\s*=/i.test(command)) return fallback
  const line = command.split(/\r?\n/, 1)[0] ?? ''
  return command.length > 320 || line !== command ? line.slice(0, 320) + '…' : line
}
