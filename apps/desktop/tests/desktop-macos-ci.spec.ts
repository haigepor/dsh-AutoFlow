import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { dump } from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupMacOSCI, collectMacOSCIDiagnostics, initializeMacOSCI, prepareMacOSCI, selectMacOSPublicationArtifact, stageMacOSCIArtifacts, validateMacOSCIBuild } from '../scripts/desktop-macos-ci.mjs'
import { writeMacOSUnsignedRecord } from '../scripts/macos-unsigned-artifacts.ts'
// 预加载真实校验模块，避免把源码冷转换时间计入单条配置测试的超时。
import '../scripts/desktop-package-environment.mjs'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
const version = '0.2.0-rc.2.20261010.7'
const productVersion = '0.2.0-rc.2'
const commit = 'a'.repeat(40)

describe('separate macOS artifact publication', () => {
  const expected = { runId: '123', target: 'mac-arm64', version, commit }
  const official = { full_name: 'haigepor/dsh-AutoFlow' }
  const run = { id: 123, run_attempt: 1, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', head_branch: 'main',
    head_sha: commit, path: '.github/workflows/desktop-macos-build.yml', repository: official, head_repository: official }
  const artifact = { id: 456, name: `desktop-mac-arm64-unsigned-${version}-123-1`, expired: false, digest: `sha256:${'b'.repeat(64)}`,
    workflow_run: { id: 123, head_sha: commit } }

  it('selects the exact frozen archive and digest from a successful trusted build', () => {
    expect(selectMacOSPublicationArtifact(run, { artifacts: [artifact] }, expected)).toEqual({ id: 456, sha256: 'b'.repeat(64) })
  })

  it('accepts the integration branch as a trusted build source', () => {
    expect(selectMacOSPublicationArtifact({ ...run, head_branch: 'main-new' }, { artifacts: [artifact] }, expected))
      .toEqual({ id: 456, sha256: 'b'.repeat(64) })
  })

  it.each([{ conclusion: 'failure' }, { status: 'in_progress' }, { event: 'pull_request' }, { head_branch: 'feature' },
    { head_sha: 'c'.repeat(40) }, { repository: { full_name: 'other/fork' } }, { head_repository: { full_name: 'other/fork' } },
    { path: '.github/workflows/unrelated.yml' }, { id: 124 }])('rejects a different or incomplete source run %j', (changes) => {
    expect(() => { selectMacOSPublicationArtifact({ ...run, ...changes }, { artifacts: [artifact] }, expected) }).toThrow('does not match')
  })

  it.each([{ expired: true }, { digest: '' }, { workflow_run: { id: 124, head_sha: commit } },
    { name: `desktop-mac-x64-unsigned-${version}-123-1` }, { name: `desktop-mac-arm64-unsigned-${version}-123-2` }])('rejects mismatched artifact identity %j', (changes) => {
    expect(() => { selectMacOSPublicationArtifact(run, { artifacts: [{ ...artifact, ...changes }] }, expected) }).toThrow('does not match')
  })

  it('rejects ambiguous matching artifacts', () => {
    expect(() => { selectMacOSPublicationArtifact(run, { artifacts: [artifact, artifact] }, expected) }).toThrow('does not match')
  })
})
const confirmed = { target: 'mac-arm64', deployment: 'test', signing: 'signed', version, productVersion, expectedCommit: commit, actualCommit: commit, dirty: false }
const environment = {
  DESKTOP_TARGET: 'mac-arm64', DEPLOYMENT: 'test', SIGNING_MODE: 'signed', DESKTOP_APP_ID: 'com.example.desktop.test',
  DESKTOP_GITHUB_PAGES_URL: 'https://owner.github.io/repository/desktop/macos-test/', GITHUB_REPOSITORY: 'owner/repository',
  MACOS_SIGNING_IDENTITY: 'Example Company (TEAMID1234)', MACOS_TEAM_ID: 'TEAMID1234',
  MACOS_CERTIFICATE_P12_BASE64: Buffer.from('fixture P12 bytes').toString('base64'), MACOS_CERTIFICATE_PASSWORD: 'fixture-password',
  APPLE_API_KEY_BASE64: Buffer.from('-----BEGIN PRIVATE KEY-----\nfixture-only\n-----END PRIVATE KEY-----\n').toString('base64'),
  APPLE_API_KEY_ID: 'fixture-key-id', APPLE_API_ISSUER: 'fixture-issuer',
}

async function fixture() {
  const runnerTemp = await mkdtemp(join(tmpdir(), 'desktop-macos-spec-'))
  directories.push(runnerTemp)
  const appRoot = join(runnerTemp, 'desktop')
  mkdirSync(appRoot)
  const calls: string[][] = []
  const runSecurity = (args: string[]) => {
    calls.push(args)
    return args.length === 3 ? '"/existing/login.keychain-db"\n' : ''
  }
  const directory = initializeMacOSCI(runnerTemp, appRoot)
  const options = { directory, runnerTemp, appRoot, runSecurity }
  return { ...options, options, calls }
}

async function completedFixture(target: 'mac-arm64' | 'mac-x64' = 'mac-arm64', unsigned = false) {
  const item = await fixture()
  await prepareMacOSCI({ ...item.options, environment: { ...environment, DESKTOP_TARGET: target,
    ...(unsigned ? { SIGNING_MODE: 'unsigned', DESKTOP_APP_ID: 'com.example.desktop.unsigned', DESKTOP_UNSIGNED_UPDATES: 'true' } : {}) } })
  const artifacts = join(item.appRoot, '.desktop-build', 'targets', target, unsigned ? 'unsigned-artifacts' : 'artifacts')
  mkdirSync(artifacts, { recursive: true })
  const base = `deepseek-harness-${version}-${target}${unsigned ? '-unsigned' : ''}`
  const payload = Buffer.from('fixture signed ZIP')
  writeFileSync(join(artifacts, `${base}.zip`), payload)
  writeFileSync(join(artifacts, `${base}.zip.blockmap`), 'fixture blockmap')
  writeFileSync(join(artifacts, `${base}.dmg`), 'fixture signed DMG')
  const metadata = { version, files: [{ url: `${base}.zip`, size: payload.length, sha512: createHash('sha512').update(payload).digest('base64') }], path: `${base}.zip` }
  writeFileSync(join(artifacts, 'nightly-mac.yml'), dump(metadata))
  const record = { schemaVersion: 1, provider: 'github', repository: environment.GITHUB_REPOSITORY,
    target, version, environment: 'test', signing: unsigned ? 'unsigned' : 'signed', commit, dirty: false,
    pagesUrl: unsigned ? 'https://owner.github.io/repository/desktop/unsigned/' : environment.DESKTOP_GITHUB_PAGES_URL,
    publicUrl: `${unsigned ? 'https://owner.github.io/repository/desktop/unsigned/' : environment.DESKTOP_GITHUB_PAGES_URL}feeds/${target}/` }
  writeFileSync(join(artifacts, `${target}-release.json`), JSON.stringify(record))
  const readReleaseNotes = async () => ({ schemaVersion: 1, version, items: [{ id: 'fixture-update', category: 'fixes',
    text: { en: 'Retain validated updates.', 'zh-CN': '保留已经校验的更新。' } }] })
  const stageOptions = { ...item.options, target, version, productVersion, deployment: 'test', signing: unsigned ? 'unsigned' : 'signed',
    expectedCommit: commit, readReleaseNotes, unsignedUpdates: unsigned }
  return { ...item, artifacts, base, metadata, record, stageOptions }
}

describe('confirmed macOS CI inputs', () => {
  it.each(['mac-arm64', 'mac-x64'])('accepts the confirmed %s target', (target) => {
    expect(() => { validateMacOSCIBuild({ ...confirmed, target }) }).not.toThrow()
  })

  it.each(['', 'unconfirmed', 'win-x64', '../mac-x64'])('rejects an unsupported target %s before loading credentials', async (target) => {
    expect(() => { validateMacOSCIBuild({ ...confirmed, target }) }).toThrow('explicitly select mac-arm64 or mac-x64')
    const { options, appRoot, calls } = await fixture()
    await expect(prepareMacOSCI({ ...options, environment: { ...environment, DESKTOP_TARGET: target } })).rejects.toThrow()
    expect(existsSync(join(appRoot, '.env.macos'))).toBe(false)
    expect(calls).toEqual([])
  })

  it('accepts exact prerelease/stable test versions and an exact production version', () => {
    expect(() =>{  validateMacOSCIBuild(confirmed) }).not.toThrow()
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, productVersion: '1.0.0', version: '1.0.0-test.20261010.1' }) }).not.toThrow()
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, deployment: 'production', version: productVersion }) }).not.toThrow()
  })

  it.each(['', 'auto', '0.2.0-rc.2', '0.2.0-rc.2.20260230.1', '0.2.0-rc.2.20261010.0', '0.2.0-rc.2.20261010.01', '0.2.0-rc.2.20261010.1+build', '0.2.0-rc.1.20261010.1'])('rejects an unconfirmed or malformed test version %s', (value) => {
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, version: value }) }).toThrow()
  })

  it('rejects implicit environments, changed commits, dirty checkouts and derived production versions', () => {
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, deployment: 'unconfirmed' }) }).toThrow('explicitly select')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, actualCommit: 'b'.repeat(40) }) }).toThrow('clean checkout')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, expectedCommit: 'main' }) }).toThrow('clean checkout')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, dirty: true }) }).toThrow('clean checkout')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, deployment: 'production' }) }).toThrow('production version')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, signing: 'unconfirmed' }) }).toThrow('explicitly select signed')
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, signing: 'unsigned' }) }).not.toThrow()
    expect(() =>{  validateMacOSCIBuild({ ...confirmed, signing: 'unsigned', deployment: 'production', version: productVersion }) }).toThrow('test deployment')
  })
})

describe('private macOS CI configuration and cleanup', () => {
  it.each(['mac-arm64', 'mac-x64'])('generates certificate-free %s configuration without Secrets, keychains or update addresses', async (target) => {
    const { options, calls, appRoot, directory } = await fixture()
    await prepareMacOSCI({ ...options, environment: { DESKTOP_TARGET: target, DEPLOYMENT: 'test', SIGNING_MODE: 'unsigned', DESKTOP_APP_ID: 'com.example.desktop.unsigned' } })
    expect(parseEnv(readFileSync(join(appRoot, '.env.macos'), 'utf8'))).toEqual({
      DSH_DESKTOP_APP_ID: 'com.example.desktop.unsigned', DSH_DESKTOP_AUTO_UPDATE_ENV: 'test', DSH_DESKTOP_MACOS_PACK_CONCURRENCY: '2',
    })
    expect(readdirSync(join(directory, 'credentials'))).toEqual([])
    expect(calls).toEqual([])
    cleanupMacOSCI(options)
    expect(calls).toEqual([])
    expect(existsSync(join(appRoot, '.env.macos'))).toBe(false)
  })

  it('rejects production unsigned configuration before writing files or accessing keychains', async () => {
    const { options, appRoot, calls } = await fixture()
    await expect(prepareMacOSCI({ ...options, environment: { ...environment, SIGNING_MODE: 'unsigned', DEPLOYMENT: 'production' } })).rejects.toThrow('test deployment')
    expect(existsSync(join(appRoot, '.env.macos'))).toBe(false)
    expect(calls).toEqual([])
  })
  it.each(['spaces # 中文', 'single\' and double" quotes', 'back`tick and single\' quote', 'two\nlines', ''])('round-trips a password through dotenv: %j', async (password) => {
    const { options, directory, appRoot } = await fixture()
    await prepareMacOSCI({ ...options, environment: { ...environment, MACOS_CERTIFICATE_PASSWORD: password } })
    const settings = parseEnv(readFileSync(join(appRoot, '.env.macos'), 'utf8'))
    expect(settings.CSC_KEY_PASSWORD).toBe(password)
    expect(readFileSync(settings.CSC_LINK!, 'utf8')).toBe('fixture P12 bytes')
    expect(settings.CSC_LINK).toBe(join(directory, 'credentials', 'developer-id.p12'))
    expect(settings.DSH_DESKTOP_MANDATORY_UPDATE_URL).toBe(`${environment.DESKTOP_GITHUB_PAGES_URL}policy.json`)
    expect(settings.DSH_DESKTOP_UNSIGNED_UPDATES).toBeUndefined()
    expect(settings.APPLE_ID).toBeUndefined()
    expect(settings.DSH_DESKTOP_MACOS_PACK_CONCURRENCY).toBe('2')
    cleanupMacOSCI(options)
    expect(existsSync(join(appRoot, '.env.macos'))).toBe(false)
    expect(existsSync(join(directory, 'credentials'))).toBe(false)
  })

  it('preserves existing local configuration when setup refuses to overwrite it', async () => {
    const { options, appRoot } = await fixture()
    const local = join(appRoot, '.env.macos')
    writeFileSync(local, 'EXISTING=local\n')
    await expect(prepareMacOSCI({ ...options, environment })).rejects.toThrow('overwrite')
    cleanupMacOSCI(options)
    expect(readFileSync(local, 'utf8')).toBe('EXISTING=local\n')
  })

  it.each(['not-base64', 'a===', ''])('rejects malformed certificates and cleans partial credential files: %j', async (encoded) => {
    const { options, directory } = await fixture()
    await expect(prepareMacOSCI({ ...options, environment: { ...environment, MACOS_CERTIFICATE_P12_BASE64: encoded } })).rejects.toThrow()
    cleanupMacOSCI(options)
    expect(existsSync(join(directory, 'credentials'))).toBe(false)
  })

  it('rejects passwords that cannot round-trip without printing their contents', async () => {
    const { options } = await fixture()
    const password = 'secret\'"`#'
    await expect(prepareMacOSCI({ ...options, environment: { ...environment, MACOS_CERTIFICATE_PASSWORD: password } })).rejects.toThrow('CSC_KEY_PASSWORD')
    cleanupMacOSCI(options)
  })

  it('rejects unsigned update roots through the existing package validator', async () => {
    const { options } = await fixture()
    await expect(prepareMacOSCI({ ...options, environment: { ...environment, DESKTOP_GITHUB_PAGES_URL: 'https://owner.github.io/repository/desktop/unsigned/' } })).rejects.toThrow('unsigned')
    cleanupMacOSCI(options)
  })

  it('restores the original search list, deletes a leftover owned keychain and preserves staged evidence', async () => {
    const { options, directory, calls } = await fixture()
    await prepareMacOSCI({ ...options, environment })
    const keychain = join(directory, 'temporary', 'dsh-macos-signing-fixture', 'signing.keychain-db')
    mkdirSync(join(directory, 'temporary', 'dsh-macos-signing-fixture'))
    writeFileSync(keychain, 'fixture')
    writeFileSync(join(directory, 'diagnostics', 'toolchain.log'), 'toolchain')
    cleanupMacOSCI(options)
    expect(calls).toContainEqual(['list-keychains', '-d', 'user', '-s', '/existing/login.keychain-db'])
    expect(calls).toContainEqual(['delete-keychain', keychain])
    expect(readFileSync(join(directory, 'diagnostics', 'toolchain.log'), 'utf8')).toBe('toolchain')
    expect(existsSync(keychain)).toBe(false)
  })

  it('removes private files even when keychain restoration fails, and reports cleanup failure', async () => {
    const { options, directory, appRoot } = await fixture()
    await prepareMacOSCI({ ...options, environment })
    expect(() =>{  cleanupMacOSCI({ ...options, runSecurity: () => { throw new Error('fixture cleanup error') } }) }).toThrow('cleanup failed')
    expect(existsSync(join(directory, 'credentials'))).toBe(false)
    expect(existsSync(join(appRoot, '.env.macos'))).toBe(false)
  })

  it('refuses cleanup outside the allocated run root', async () => {
    const { options, appRoot } = await fixture()
    const preserved = join(appRoot, 'important.txt')
    writeFileSync(preserved, 'preserve')
    expect(() =>{  cleanupMacOSCI({ ...options, directory: appRoot }) }).toThrow('owned runner root')
    expect(readFileSync(preserved, 'utf8')).toBe('preserve')
  })
})

describe('macOS CI artifact evidence', () => {
  it.each(['mac-arm64', 'mac-x64'] as const)('retains only verified certificate-free %s DMG/ZIP and their completion record', async (target) => {
    const { options, directory, appRoot } = await fixture()
    const artifactsRoot = join(appRoot, '.desktop-build', 'targets', target, 'unsigned-artifacts')
    mkdirSync(artifactsRoot, { recursive: true })
    const base = `deepseek-harness-${version}-${target}-unsigned`
    for (const name of [`${base}.dmg`, `${base}.zip`, 'nightly-mac.yml', 'private.p12']) writeFileSync(join(artifactsRoot, name), 'fixture')
    await writeMacOSUnsignedRecord({ target, version, productVersion, artifactsRoot,
      environment: { DSH_DESKTOP_BUILD_COMMIT: commit, DSH_DESKTOP_BUILD_DIRTY: '0' } })
    await stageMacOSCIArtifacts({ ...options, target, version, productVersion, deployment: 'test', signing: 'unsigned', expectedCommit: commit })
    expect(readdirSync(join(directory, 'deliverables')).sort()).toEqual(['SHA256SUMS', `${base}.dmg`, `${base}.zip`, `${target}-release.json`].sort())
  })
  it.each(['mac-arm64', 'mac-x64'] as const)('stages complete signed %s artifacts and hashes every retained file', async (target) => {
    const { stageOptions, artifacts, directory, base, metadata } = await completedFixture(target)
    writeFileSync(join(artifacts, 'private.p12'), 'must not upload')
    writeFileSync(join(artifacts, '.env.macos'), 'must not upload')
    await stageMacOSCIArtifacts(stageOptions)
    const staged = join(directory, 'deliverables')
    expect(readdirSync(staged).sort()).toEqual(['SHA256SUMS', `${base}.dmg`, `${base}.zip`, `${base}.zip.blockmap`, `${target}-release.json`, 'nightly-mac.yml'].sort())
    for (const line of readFileSync(join(staged, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
      const [hash, name] = line.split('  ')
      expect(createHash('sha256').update(readFileSync(join(staged, name!))).digest('hex')).toBe(hash)
    }
    expect(readFileSync(join(staged, 'nightly-mac.yml'), 'utf8')).toBe(dump(metadata))
  })

  it('refuses to substitute Apple Silicon artifacts for the selected Intel target', async () => {
    const { stageOptions, directory } = await completedFixture()
    await expect(stageMacOSCIArtifacts({ ...stageOptions, target: 'mac-x64' })).rejects.toThrow()
    expect(existsSync(join(directory, 'deliverables'))).toBe(false)
  })

  it.each(['mac-arm64', 'mac-x64'] as const)('stages %s certificate-free update assets in the isolated channel without Apple credentials', async (target) => {
    const { stageOptions, directory, base, calls } = await completedFixture(target, true)
    await stageMacOSCIArtifacts(stageOptions)
    expect(readdirSync(join(directory, 'deliverables')).sort()).toEqual(['SHA256SUMS', `${base}.dmg`, `${base}.zip`,
      `${base}.zip.blockmap`, `${target}-release.json`, 'nightly-mac.yml'].sort())
    expect(readdirSync(join(directory, 'credentials'))).toEqual([])
    expect(calls).toEqual([])
  })

  it.each(['version', 'commit', 'dirty', 'environment', 'signing'])('rejects a mismatched completion record: %s', async (field) => {
    const { stageOptions, artifacts, record, directory } = await completedFixture()
    const changed = { ...record, [field]: field === 'dirty' ? true : field === 'version' ? '0.2.0-rc.2.20261010.8' : field === 'commit' ? 'b'.repeat(40) : 'wrong' }
    writeFileSync(join(artifacts, 'mac-arm64-release.json'), JSON.stringify(changed))
    await expect(stageMacOSCIArtifacts(stageOptions)).rejects.toThrow()
    expect(existsSync(join(directory, 'deliverables'))).toBe(false)
  })

  it('rejects changed payload bytes and missing completion records without creating successful deliverables', async () => {
    const { stageOptions, artifacts, base, directory } = await completedFixture()
    writeFileSync(join(artifacts, `${base}.zip`), 'tampered')
    await expect(stageMacOSCIArtifacts(stageOptions)).rejects.toThrow('SHA-512')
    expect(existsSync(join(directory, 'deliverables'))).toBe(false)
    await rm(join(artifacts, 'mac-arm64-release.json'))
    await expect(stageMacOSCIArtifacts(stageOptions)).rejects.toThrow()
  })

  it('retains only new journals and redacts passwords, private keys and URL tokens on failures', async () => {
    const { options, appRoot, directory } = await fixture()
    await prepareMacOSCI({ ...options, environment })
    const run = join(appRoot, '.desktop-build', 'packaging-runs', 'fixture-failed-run')
    mkdirSync(run, { recursive: true })
    writeFileSync(join(run, 'stderr.log'), `failure ${environment.MACOS_CERTIFICATE_PASSWORD}\nhttps://localhost/?dsh_token=fixture-token\n-----BEGIN PRIVATE KEY-----\nprivate fixture\n-----END PRIVATE KEY-----\n`)
    writeFileSync(join(run, 'result.json'), '{"success":false}')
    writeFileSync(join(run, 'private.p12'), 'must not upload')
    collectMacOSCIDiagnostics(options)
    const output = join(directory, 'diagnostics', 'fixture-failed-run')
    expect(readdirSync(output).sort()).toEqual(['result.json', 'stderr.log'])
    const log = readFileSync(join(output, 'stderr.log'), 'utf8')
    expect(log).not.toContain(environment.MACOS_CERTIFICATE_PASSWORD)
    expect(log).not.toContain('fixture-token')
    expect(log).not.toContain('private fixture')
    expect(log).toContain('failure')
    cleanupMacOSCI(options)
    expect(existsSync(output)).toBe(true)
  })
})
