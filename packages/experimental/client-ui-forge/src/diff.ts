/** Unified patch parsing into the panel's browser-safe diff model, and the diff and size of an untracked file. */

import { createHash } from 'node:crypto'
import { parsePatch } from 'diff'
import type { ForgeChangedFile, ForgeDiffFile, ForgeDiffHunk, ForgeDiffStatus } from './types.ts'

/** A changed file before its path is classified into a review layer. */
export type ParsedDiffFile = Omit<ForgeDiffFile, 'layer'>

/** Git's name for the missing side of an added or deleted file. */
const NULL_PATH = '/dev/null'

/** Bytes Git inspects for a NUL byte before it calls content binary. */
const BINARY_PROBE_BYTES = 8000

/** Blob names of both sides on a Git `index` header line, which identify a binary change that carries no hunks. */
const INDEX_LINE = /^index ([0-9a-f]+\.\.[0-9a-f]+)/m

/** A header line that carries the file mode of a submodule entry: the `index` line of a change, or a creation or deletion. */
const SUBMODULE_LINE = /^(?:index [0-9a-f]+\.\.[0-9a-f]+ 160000|(?:new|deleted) file mode 160000)$/m

/**
 * Parse a Git-style unified patch, as `git diff` or a code host prints it,
 * with `a/` and `b/` path prefixes. Hunk ranges follow jsdiff: a range that
 * covers no line starts at the line it comes before.
 * @param patch - the patch text.
 * @returns one file per patch section in patch order.
 */
export function parseDiff(patch: string): ParsedDiffFile[] {
  const parsed = parsePatch(patch)
  // Hunk lines start with a space, `+`, `-`, or `\`, so only a Git section header starts a line with `diff --git `.
  const headers = patch.split(/^(?=diff --git )/m).filter(section => section.startsWith('diff --git '))
  return parsed.flatMap((section, index) => {
    const before = pathOf(section.oldFileName, 'a/')
    const after = pathOf(section.newFileName, 'b/')
    const path = after ?? before
    if (path === null) return []
    const status: ForgeDiffStatus = section.isCreate === true || before === null ? 'added'
      : section.isDelete === true || after === null ? 'deleted'
        : section.isRename === true ? 'renamed' : 'modified'
    let additions = 0
    let deletions = 0
    for (const hunk of section.hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith('+')) additions++
        else if (line.startsWith('-')) deletions++
      }
    }
    const binary = section.isBinary === true
    const previousPath = status === 'renamed' ? before : null
    const hunks = section.hunks.map(({ oldStart, oldLines, newStart, newLines, lines }) => (
      { oldStart, oldLines, newStart, newLines, lines }))
    // Each header matches its parsed section only when every section starts with a Git header.
    const header = headers.length === parsed.length ? String(headers[index]) : ''
    const blobs = binary ? INDEX_LINE.exec(header)?.[1] ?? '' : ''
    // A mode change, such as `chmod +x`, shows only in the `old mode` and `new mode` header lines.
    const modes = `${section.oldMode ?? ''}..${section.newMode ?? ''}`
    return [{
      path, previousPath, status, binary, oversized: false, untracked: false, submodule: SUBMODULE_LINE.test(header), additions, deletions,
      hunks, digest: changeDigest(path, previousPath, status, hunks, blobs, modes),
    }]
  })
}

/** Digest of one change: its paths, status, hunks, file modes, and the identity of content that hunks do not show. */
function changeDigest(
  path: string, previousPath: string | null, status: ForgeDiffStatus, hunks: readonly ForgeDiffHunk[], content: string, modes: string,
): string {
  return createHash('sha256').update(JSON.stringify([path, previousPath, status, hunks, content, modes])).digest('hex').slice(0, 32)
}

/**
 * Describe an untracked file as added in full.
 * @param path - path relative to the repository root.
 * @param content - the file's bytes.
 * @returns the file with one hunk of added lines, none when it is empty, or none and `binary` when its content is not text.
 */
export function untrackedFile(path: string, content: Uint8Array): ParsedDiffFile {
  const text = decodeText(content)
  if (text === undefined) return addedFile(path, [], { binary: true, oversized: false, content: createHash('sha256').update(content).digest('hex') })
  if (text.length === 0) return addedFile(path, [], { binary: false, oversized: false, content: '' })
  const lines = text.split('\n')
  const ended = lines.at(-1) === ''
  if (ended) lines.pop()
  return addedFile(path, [{
    oldStart: 1,
    oldLines: 0,
    newStart: 1,
    newLines: lines.length,
    lines: [...lines.map(line => `+${line}`), ...ended ? [] : ['\\ No newline at end of file']],
  }], { binary: false, oversized: false, content: '' })
}

/**
 * Describe an untracked file over `maxDiffBytes`, which carries no hunks and whose content is not read.
 * @param path - path relative to the repository root.
 * @returns the oversized added file.
 */
export function oversizedUntrackedFile(path: string): ParsedDiffFile {
  return addedFile(path, [], { binary: false, oversized: true, content: 'oversized' })
}

/** An untracked file as added, whose digest also covers `content`, the identity of content its hunks do not show. */
function addedFile(path: string, hunks: readonly ForgeDiffHunk[], { binary, oversized, content }: {
  readonly binary: boolean
  readonly oversized: boolean
  readonly content: string
}): ParsedDiffFile {
  return {
    path, previousPath: null, status: 'added', binary, oversized, untracked: true, submodule: false,
    additions: hunks[0]?.newLines ?? 0, deletions: 0, hunks, digest: changeDigest(path, null, 'added', hunks, content, ''),
  }
}

/**
 * Decode file content as text the way Git decides it is not binary: no NUL
 * byte among the first 8000 bytes, and, here, valid UTF-8 throughout.
 * @param content - the bytes.
 * @returns the text, or undefined for binary content.
 */
export function decodeText(content: Uint8Array): string | undefined {
  if (content.subarray(0, BINARY_PROBE_BYTES).includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch (error) {
    void error // Bytes that are not UTF-8 render as binary, as a NUL byte does.
    return undefined
  }
}

/**
 * Parse `git diff --numstat -z` output, in which a rename prints its counts,
 * an empty path, and then the old and new paths as separate fields.
 * @param output - the command's standard output.
 * @returns one file per record, named by its new path; a binary file counts no lines.
 */
export function parseNumstat(output: string): ForgeChangedFile[] {
  const fields = output.split('\0')
  const files: ForgeChangedFile[] = []
  let skip = 0
  for (const [index, record] of fields.entries()) {
    if (skip > 0) {
      skip--
      continue
    }
    if (record.length === 0) continue
    const [added = '', deleted = ''] = record.split('\t', 2)
    let path = record.slice(added.length + deleted.length + 2)
    if (path.length === 0) {
      const renamed = fields[index + 2]
      // A rename record that the output limit cut off ends the list.
      if (renamed === undefined) break
      path = renamed
      skip = 2
    }
    const binary = added === '-'
    files.push({ path, additions: binary ? 0 : Number(added), deletions: binary ? 0 : Number(deleted), binary })
  }
  return files
}

/** One tracked file parsed from a combined `git diff --raw --numstat --full-index -z -M` output. */
export interface ParsedSummaryEntry {
  readonly path: string
  readonly previousPath: string | null
  readonly status: ForgeDiffStatus
  readonly binary: boolean
  readonly submodule: boolean
  readonly additions: number | null
  readonly deletions: number | null
  readonly oldMode: string
  readonly newMode: string
  readonly oldSha: string
  readonly newSha: string
}

const RAW_HEADER = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z][0-9]*)$/
const NUMSTAT_LINE = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/

/**
 * Parse a combined `git diff --raw --numstat --full-index -z -M` output, cross-checking every raw entry against its
 * numstat entry by `(path, previousPath)`. Incomplete or mismatched records throw rather than returning partial data.
 * @param output - the command's standard output.
 * @returns one summary entry per tracked file in Git's output order.
 */
export function parseRawNumstat(output: string): ParsedSummaryEntry[] {
  if (output.length === 0) return []
  if (!output.endsWith('\0')) throw new Error('forge-panel: truncated git diff summary output')
  const fields = output.split('\0')
  // Trailing NUL produces a final empty string.
  fields.pop()
  const rawEntries: {
    readonly path: string
    readonly previousPath: string | null
    readonly status: ForgeDiffStatus
    readonly rawCode: string
    readonly submodule: boolean
    readonly oldMode: string
    readonly newMode: string
    readonly oldSha: string
    readonly newSha: string
  }[] = []
  let cursor = 0
  while (cursor < fields.length) {
    const token = fields[cursor]
    if (token === undefined || !token.startsWith(':')) break
    const match = RAW_HEADER.exec(token)
    if (match === null) throw new Error(`forge-panel: malformed git diff --raw header: ${token}`)
    const [, oldMode = '', newMode = '', oldSha = '', newSha = '', rawCode = ''] = match
    const code = rawCode[0] ?? 'M'
    const paired = code === 'R' || code === 'C'
    if (paired) {
      const oldPath = fields[cursor + 1]
      const newPath = fields[cursor + 2]
      if (oldPath === undefined || newPath === undefined || oldPath.length === 0 || newPath.length === 0) {
        throw new Error('forge-panel: incomplete renamed/copied record in git diff --raw')
      }
      rawEntries.push({
        path: newPath,
        previousPath: code === 'R' ? oldPath : null,
        status: code === 'R' ? 'renamed' : 'added',
        rawCode,
        submodule: oldMode === '160000' || newMode === '160000',
        oldMode,
        newMode,
        oldSha,
        newSha,
      })
      cursor += 3
    } else {
      const path = fields[cursor + 1]
      if (path === undefined || path.length === 0) {
        throw new Error('forge-panel: incomplete path record in git diff --raw')
      }
      const status: ForgeDiffStatus = code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified'
      rawEntries.push({
        path,
        previousPath: null,
        status,
        rawCode,
        submodule: oldMode === '160000' || newMode === '160000',
        oldMode,
        newMode,
        oldSha,
        newSha,
      })
      cursor += 2
    }
  }
  const numstatByKey = new Map<string, { readonly binary: boolean; readonly additions: number | null; readonly deletions: number | null }>()
  let numstatCount = 0
  while (cursor < fields.length) {
    const token = fields[cursor]
    if (token === undefined) break
    const match = NUMSTAT_LINE.exec(token)
    if (match === null) throw new Error(`forge-panel: malformed git diff --numstat record: ${token}`)
    const [, added = '', deleted = '', inlinePath = ''] = match
    let path: string
    let previousPath: string | null = null
    if (inlinePath.length === 0) {
      const oldPath = fields[cursor + 1]
      const newPath = fields[cursor + 2]
      if (oldPath === undefined || newPath === undefined || oldPath.length === 0 || newPath.length === 0) {
        throw new Error('forge-panel: incomplete renamed/copied record in git diff --numstat')
      }
      path = newPath
      previousPath = oldPath
      cursor += 3
    } else {
      path = inlinePath
      cursor += 1
    }
    const binary = added === '-' || deleted === '-'
    const key = `${previousPath ?? ''}\0${path}`
    numstatByKey.set(key, {
      binary,
      additions: binary ? null : Number(added),
      deletions: binary ? null : Number(deleted),
    })
    numstatCount++
  }
  if (rawEntries.length !== numstatCount) {
    throw new Error(`forge-panel: git diff summary mismatch (${rawEntries.length} raw vs ${numstatCount} numstat)`)
  }
  return rawEntries.map((entry) => {
    const exactKey = `${entry.previousPath ?? ''}\0${entry.path}`
    // Copy records (`C`) report both paths in --numstat even though previousPath is null in ForgeDiffStatus.
    let stats = numstatByKey.get(exactKey)
    if (stats === undefined && entry.rawCode.startsWith('C')) {
      for (const [key, candidate] of numstatByKey) {
        if (key.endsWith(`\0${entry.path}`)) {
          stats = candidate
          break
        }
      }
    }
    if (stats === undefined) {
      throw new Error(`forge-panel: missing numstat entry for ${entry.path}`)
    }
    return {
      path: entry.path,
      previousPath: entry.previousPath,
      status: entry.status,
      binary: stats.binary,
      submodule: entry.submodule,
      additions: stats.additions,
      deletions: stats.deletions,
      oldMode: entry.oldMode,
      newMode: entry.newMode,
      oldSha: entry.oldSha,
      newSha: entry.newSha,
    }
  })
}

function pathOf(name: string | undefined, prefix: string): string | null {
  if (name === undefined || name === NULL_PATH) return null
  return name.startsWith(prefix) ? name.slice(prefix.length) : name
}
