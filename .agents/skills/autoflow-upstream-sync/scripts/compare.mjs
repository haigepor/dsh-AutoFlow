/** Read-only Git inventory for an explicitly selected AutoFlow release comparison. */
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  local: { type: 'string' }, mirror: { type: 'string' }, old: { type: 'string' }, target: { type: 'string' },
  history: { type: 'boolean' },
}, allowPositionals: false })

// Keep the entire private bundles outside path queries, including historical diffs.
const paths = [
  '--', ':/',
  ':(top,exclude,icase)custom-plugins/workspace/dsh-plugin-jailbreak',
  ':(top,exclude,icase)custom-plugins/workspace/dsh-plugin-redteam-chain',
]

/** Run Git without a shell; output is data, never another command. */
function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trimEnd()
}

/** Resolve a supplied ref to a commit, refusing arguments that Git could parse as options. */
function commit(ref) {
  if (!ref || ref.startsWith('-')) throw new Error('Supply non-option refs for --local, --mirror, --old, and --target')
  return git('rev-parse', '--verify', `${ref}^{commit}`)
}

/** Compare tree entries without reading file contents or guessing renames. */
function changed(base, head) {
  const fields = git('diff', '--raw', '--no-abbrev', '-z', '--no-renames', base, head, ...paths).split('\0')
  const result = []
  for (let i = 0; i < fields.length - 1; i += 2) {
    const [, mode, , blob, status] = fields[i].split(' ')
    result.push({ status, path: fields[i + 1], mode, blob })
  }
  return result
}

/** Keep even commits with no visible paths. Merge paths include inherited changes. */
function history(base, head, expected) {
  const output = git('log', '--full-history', '--sparse', '--diff-merges=first-parent',
    '--no-renames', '--name-only', '-z', '--format=%x00%H%x00%P%x00%cs%x00%s',
    `${base}..${head}`, ...paths)
  const rows = []
  // Git terminates each record with NUL. The leading NUL separates adjacent records.
  for (const part of output ? output.slice(1, -1).split('\0\0') : []) {
    const [id, parents, date, subject, ...files] = part.split('\0')
    const names = files.filter(Boolean)
    if (names.length) names[0] = names[0].replace(/^\n/, '')
    rows.push({ id, parents: parents.split(' '), date, subject, paths: names })
  }
  if (rows.length !== expected) throw new Error('Incomplete commit inventory; check history and path filtering')
  return rows
}

try {
  const local = commit(values.local), mirror = commit(values.mirror)
  const old = commit(values.old), target = commit(values.target)
  const mergeBase = git('merge-base', '--all', local, target)
  if (mergeBase !== old) throw new Error('Expected --old to be the unique merge base of --local and --target')
  let mirrorState = mirror === target ? 'target' : 'baseline'
  let mirrorBehindBaseline = 0
  if (mirror !== target && mirror !== old) {
    const [ahead, behind] = git('rev-list', '--left-right', '--count', `${mirror}...${old}`).split(/\s+/).map(Number)
    if (ahead !== 0 || behind <= 0) throw new Error('Mirror is not the target, baseline, or an ancestor of the baseline; verify its source')
    mirrorState = 'behind-baseline'
    mirrorBehindBaseline = behind
  }
  const [localCommitCount, officialCommitCount] = git('rev-list', '--left-right', '--count',
    `${local}...${target}`).split(/\s+/).map(Number)
  const officialChanges = changed(old, target), localChanges = changed(old, local)
  const byPath = new Map(localChanges.map(row => [row.path, row]))
  const overlap = [], identical = [], divergent = []
  for (const row of officialChanges) {
    const other = byPath.get(row.path)
    if (!other) continue
    overlap.push(row.path)
    if (other.mode === row.mode && other.blob === row.blob) identical.push(row.path)
    else divergent.push(row.path)
  }
  const visualCandidates = officialChanges.filter(row => /\.(css|tsx)$/.test(row.path)).map(row => row.path)
  process.stdout.write(JSON.stringify({
    schemaVersion: 2,
    repository: git('rev-parse', '--show-toplevel'),
    refs: { local: values.local, mirror: values.mirror, old: values.old, target: values.target },
    commits: { local, mirror, old, target, mergeBase },
    mirrorAtTarget: mirror === target, mirrorState, mirrorBehindBaseline,
    excludedPaths: paths.slice(2),
    remoteVerified: false,
    workingTree: git('-c', 'core.quotePath=false', 'status', '--short', '--no-renames', '--untracked-files=all', ...paths),
    workingHead: commit('HEAD'),
    localCommitCount, officialCommitCount,
    counts: { official: officialChanges.length, local: localChanges.length, overlap: overlap.length,
      identical: identical.length, divergent: divergent.length },
    officialChanges, localChanges, overlap, identical, divergent, visualCandidates,
    ...(values.history && { localHistory: history(old, local, localCommitCount),
      officialHistory: history(old, target, officialCommitCount) }),
  }, null, 2) + '\n')
} catch (error) {
  process.stderr.write(`autoflow-upstream-sync: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
