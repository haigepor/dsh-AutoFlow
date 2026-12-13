/** Bounded local diff summaries and per-file patch reads through real Git repositories and ForgePanelController. */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { parseRawNumstat } from '../src/diff.ts'
import { FileLayers } from '../src/layers.ts'
import { DiffTooLarge, localDiff, localDiffFile, localDiffSummary } from '../src/local-diff.ts'
import type { DiffConfig, ForkPoint } from '../src/local-diff.ts'
import type { ForgeLocalDiffEntryId, ForgeLocalDiffSnapshotId, ForgeLocalScope } from '../src/types.ts'
import { bench, git, gitContext, plainSession, repository, sandboxRecord, scratch } from './harness.ts'

const BASE_CONFIG: DiffConfig = {
  gitCommand: 'git',
  gitTimeoutMs: 10_000,
  graceMs: 500,
  maxOutputBytes: 1_048_576,
  maxDiffBytes: 1_048_576,
  maxUntrackedFiles: 100,
  maxSummaryFiles: 5_000,
}

const LAYERS = new FileLayers(['**/untracked.txt'], ['**/*.json'])
const signal = new AbortController().signal
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function directory(): Promise<string> {
  const { path, remove } = await scratch('dsh-forge-summary-')
  cleanups.push(remove)
  return path
}

async function context(root: string): Promise<Context> {
  const ctx = await gitContext(sandboxRecord(), root)
  cleanups.push(() => ctx.fiber.dispose())
  return ctx
}

async function configure(repo: string): Promise<void> {
  for (const [key, value] of [
    ['core.autocrlf', 'false'],
    ['user.name', 'Forge Summary Fixture'],
    ['user.email', 'forge-summary@example.invalid'],
    ['commit.gpgSign', 'false'],
  ]) {
    await git(repo, 'config', key as string, value as string)
  }
}

describe('parseRawNumstat', () => {
  it('parses modified, added, deleted, renamed, binary, and submodule entries with special characters', () => {
    const shaA = '1'.repeat(40)
    const shaB = '2'.repeat(40)
    const zero = '0'.repeat(40)
    const out = [
      `:100644 100644 ${shaA} ${shaB} M`, 'dir/file with space.ts',
      `:000000 100644 ${zero} ${shaB} A`, 'dir/bin.png',
      `:100644 100644 ${shaA} ${shaB} R100`, 'old/path.ts', 'new/path\tname.ts',
      `:160000 160000 ${shaA} ${shaB} M`, 'vendor/sub',
      '12\t3\tdir/file with space.ts',
      '-\t-\tdir/bin.png',
      '0\t0\t', 'old/path.ts', 'new/path\tname.ts',
      '1\t1\tvendor/sub',
      '',
    ].join('\0')
    expect(parseRawNumstat(out)).toEqual([
      {
        path: 'dir/file with space.ts', previousPath: null, status: 'modified', binary: false, submodule: false,
        additions: 12, deletions: 3, oldMode: '100644', newMode: '100644', oldSha: shaA, newSha: shaB,
      },
      {
        path: 'dir/bin.png', previousPath: null, status: 'added', binary: true, submodule: false,
        additions: null, deletions: null, oldMode: '000000', newMode: '100644', oldSha: zero, newSha: shaB,
      },
      {
        path: 'new/path\tname.ts', previousPath: 'old/path.ts', status: 'renamed', binary: false, submodule: false,
        additions: 0, deletions: 0, oldMode: '100644', newMode: '100644', oldSha: shaA, newSha: shaB,
      },
      {
        path: 'vendor/sub', previousPath: null, status: 'modified', binary: false, submodule: true,
        additions: 1, deletions: 1, oldMode: '160000', newMode: '160000', oldSha: shaA, newSha: shaB,
      },
    ])
  })

  it('rejects truncated or mismatched raw/numstat outputs', () => {
    const shaA = '1'.repeat(40)
    const shaB = '2'.repeat(40)
    expect(() => parseRawNumstat(`:100644 100644 ${shaA} ${shaB} M\0a.ts`)).toThrow(/truncated/)
    expect(() => parseRawNumstat([`:100644 100644 ${shaA} ${shaB} M`, 'a.ts', ''].join('\0'))).toThrow(/mismatch/)
    expect(() => parseRawNumstat([`:100644 100644 ${shaA} ${shaB} M`, 'a.ts', '1\t0\tb.ts', ''].join('\0'))).toThrow(/missing numstat/)
  })
})

describe('localDiffSummary and localDiffFile', () => {
  it('lists all files when full patch exceeds maxDiffBytes and reads individual files matching high-budget localDiff', async () => {
    const root = await directory()
    const repo = await repository(root, 'repo')
    await configure(repo)
    const forkCommit = await git(repo, 'rev-parse', 'HEAD')
    const fork: ForkPoint = { commit: forkCommit, label: 'main', worktree: false }

    // Create multiple changed files so combined patch > 2048 bytes while each individual file patch < 2048 bytes.
    await mkdir(join(repo, 'pkg-a'), { recursive: true })
    await mkdir(join(repo, 'pkg-b'), { recursive: true })
    await writeFile(join(repo, 'pkg-a', 'index.ts'), `${Array.from({ length: 24 }, (_, i) => `export const a${i} = ${i}`).join('\n')}\n`)
    await writeFile(join(repo, 'pkg-b', 'index.ts'), `${Array.from({ length: 24 }, (_, i) => `export const b${i} = ${i}`).join('\n')}\n`)
    await writeFile(join(repo, 'a[1]_special.txt'), `${Array.from({ length: 20 }, (_, i) => `line ${i} value`).join('\n')}\n`)
    await writeFile(join(repo, 'photo.bin'), Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]))
    await writeFile(join(repo, 'move-src.txt'), 'rename me\n')
    await git(repo, 'add', '.')
    await git(repo, 'commit', '--quiet', '-m', 'seed files')

    // Now create pure rename + edits + untracked file
    await git(repo, 'mv', 'move-src.txt', 'move-dst.txt')
    await writeFile(join(repo, 'pkg-a', 'index.ts'), `${Array.from({ length: 24 }, (_, i) => `export const a${i} = ${i + 100}`).join('\n')}\n`)
    await writeFile(join(repo, 'pkg-b', 'index.ts'), `${Array.from({ length: 24 }, (_, i) => `export const b${i} = ${i + 200}`).join('\n')}\n`)
    await writeFile(join(repo, 'untracked.txt'), 'hello untracked\nline two\n')
    await git(repo, 'add', 'pkg-a/index.ts', 'pkg-b/index.ts')

    const ctx = await context(repo)
    const session = await plainSession(repo)
    const scope: ForgeLocalScope = { kind: 'branch', base: null, commits: null }
    const highBudget = await localDiff(ctx, BASE_CONFIG, session, repo, fork, scope, LAYERS, signal)

    // Choose a tight budget smaller than full patch but larger than single file patches and listing.
    const smallConfig: DiffConfig = { ...BASE_CONFIG, maxDiffBytes: 2_000 }
    await expect(localDiff(ctx, smallConfig, session, repo, fork, scope, LAYERS, signal))
      .rejects.toMatchObject({ name: 'DiffTooLarge', stage: 'patch' })

    const { summary, snapshot } = await localDiffSummary(ctx, smallConfig, session, repo, fork, scope, null, signal)
    expect(summary.base).toBe('main')
    expect(summary.completeness).toBe('complete')
    expect(summary.omittedUntracked).toBe(0)
    expect(summary.limitBytes).toBe(2_000)

    const untrackedEntry = summary.files.find(file => file.path === 'untracked.txt')
    expect(untrackedEntry).toMatchObject({ untracked: true, additions: null, deletions: null, status: 'added' })

    const binaryEntry = summary.files.find(file => file.path === 'photo.bin')
    expect(binaryEntry).toMatchObject({ binary: true, additions: null, deletions: null })

    // Open at least three real files (same-name different dirs, special path, untracked) and verify exact match with high-budget localDiff.
    for (const targetPath of ['pkg-a/index.ts', 'pkg-b/index.ts', 'a[1]_special.txt', 'untracked.txt', 'photo.bin']) {
      const entry = summary.files.find(file => file.path === targetPath)
      expect(entry, targetPath).toBeDefined()
      const single = await localDiffFile(ctx, smallConfig, session, snapshot, entry!.entryId, LAYERS, signal)
      expect(single.kind, targetPath).toBe('file')
      if (single.kind !== 'file') continue
      const reference = highBudget.files.find(file => file.path === targetPath)
      expect(single.file).toEqual(reference)
    }
  }, 30_000)

  it('reports oversized single files without blocking other entries, and detects index mutations as stale', async () => {
    const root = await directory()
    const repo = await repository(root, 'repo')
    await configure(repo)
    await writeFile(join(repo, 'huge.txt'), `${'x'.repeat(200)}\n`.repeat(30))
    await writeFile(join(repo, 'small.txt'), 'tiny change\n')
    await writeFile(join(repo, 'huge-untracked.txt'), 'z'.repeat(4000))
    await git(repo, 'add', 'huge.txt', 'small.txt')

    const ctx = await context(repo)
    const session = await plainSession(repo)
    const scope: ForgeLocalScope = { kind: 'uncommitted' }
    const smallConfig: DiffConfig = { ...BASE_CONFIG, maxDiffBytes: 2_500 }

    const { summary, snapshot } = await localDiffSummary(ctx, smallConfig, session, repo, null, scope, null, signal)
    const huge = summary.files.find(file => file.path === 'huge.txt')!
    const small = summary.files.find(file => file.path === 'small.txt')!
    const hugeUntracked = summary.files.find(file => file.path === 'huge-untracked.txt')!

    expect(await localDiffFile(ctx, smallConfig, session, snapshot, huge.entryId, LAYERS, signal))
      .toEqual({ kind: 'oversized', limitBytes: 2_500 })
    expect(await localDiffFile(ctx, smallConfig, session, snapshot, hugeUntracked.entryId, LAYERS, signal))
      .toEqual({ kind: 'oversized', limitBytes: 2_500 })
    const okSmall = await localDiffFile(ctx, smallConfig, session, snapshot, small.entryId, LAYERS, signal)
    expect(okSmall.kind).toBe('file')

    // Mutate index via `git add`; old snapshot must become stale.
    await writeFile(join(repo, 'extra.txt'), 'index change\n')
    await git(repo, 'add', 'extra.txt')
    expect(await localDiffFile(ctx, smallConfig, session, snapshot, small.entryId, LAYERS, signal))
      .toEqual({ kind: 'stale' })
  }, 30_000)

  it('reports truncated summary, omitted untracked files, listing-stage overflow, and attributes-stage overflow', async () => {
    const root = await directory()
    const repo = await repository(root, 'repo')
    await configure(repo)
    for (let i = 0; i < 4; i++) await writeFile(join(repo, `u${i}.txt`), `u${i}\n`)

    const ctx = await context(repo)
    const session = await plainSession(repo)
    const scope: ForgeLocalScope = { kind: 'uncommitted' }

    const omitted = await localDiffSummary(ctx, { ...BASE_CONFIG, maxUntrackedFiles: 2 }, session, repo, null, scope, null, signal)
    expect(omitted.summary.completeness).toBe('omitted')
    expect(omitted.summary.omittedUntracked).toBe(2)
    expect(omitted.summary.files).toHaveLength(2)

    const truncated = await localDiffSummary(ctx, { ...BASE_CONFIG, maxSummaryFiles: 2 }, session, repo, null, scope, null, signal)
    expect(truncated.summary.completeness).toBe('truncated')
    expect(truncated.summary.files).toHaveLength(2)

    // Listing-stage overflow when maxDiffBytes is smaller than ls-files output.
    await expect(localDiffSummary(ctx, { ...BASE_CONFIG, maxDiffBytes: 10 }, session, repo, null, scope, null, signal))
      .rejects.toMatchObject({ name: 'DiffTooLarge', stage: 'listing' })

    // Attributes-stage overflow when `.gitattributes` exceeds maxDiffBytes.
    await writeFile(join(repo, '.gitattributes'), '*.txt dsh-review-layer=test\n'.repeat(20))
    const attrConfig: DiffConfig = { ...BASE_CONFIG, maxDiffBytes: 200 }
    await expect(localDiff(ctx, attrConfig, session, repo, null, scope, LAYERS, signal))
      .rejects.toBeInstanceOf(DiffTooLarge)
  }, 30_000)

  it('isolates summary snapshots per Session and enforces capacity eviction through ForgePanelController', async () => {
    const root = await directory()
    const repo = await repository(root, 'repo')
    await configure(repo)
    await writeFile(join(repo, 'a.txt'), 'a\n'.repeat(40))
    await writeFile(join(repo, 'b.txt'), 'b\n'.repeat(40))
    await git(repo, 'add', '.')

    const opened = await bench(repo, { maxDiffBytes: 300, maxSummarySnapshots: 1 })
    cleanups.push(() => opened.ctx.fiber.dispose())
    const scope: ForgeLocalScope = { kind: 'staged' }

    // Full localDiff reports stage='patch' and limitBytes=300
    await expect(opened.ctx.forgePanel.localDiff(opened.session, scope, signal))
      .rejects.toMatchObject({ code: 'forgePanel/diff-too-large', details: { stage: 'patch', limitBytes: 300 } })

    const first = await opened.ctx.forgePanel.localDiffSummary(opened.session, scope, signal)
    expect(first.files).toHaveLength(2)
    const entryA = first.files.find(file => file.path === 'a.txt')!
    const fileA = await opened.ctx.forgePanel.localDiffFile(opened.session, first.snapshotId, entryA.entryId, signal)
    expect(fileA.kind).toBe('file')

    // Cross-session read returns stale.
    const otherSession = await plainSession(repo)
    expect(await opened.ctx.forgePanel.localDiffFile(otherSession, first.snapshotId, entryA.entryId, signal))
      .toEqual({ kind: 'stale' })

    // Unknown ids return stale.
    expect(await opened.ctx.forgePanel.localDiffFile(
      opened.session, 'unknown-snap' as ForgeLocalDiffSnapshotId, 'unknown-entry' as ForgeLocalDiffEntryId, signal,
    )).toEqual({ kind: 'stale' })

    // Eviction when maxSummarySnapshots=1 and a second snapshot is created.
    const second = await opened.ctx.forgePanel.localDiffSummary(opened.session, scope, signal)
    expect(second.snapshotId).not.toBe(first.snapshotId)
    expect(await opened.ctx.forgePanel.localDiffFile(opened.session, first.snapshotId, entryA.entryId, signal))
      .toEqual({ kind: 'stale' })
  }, 30_000)
})
