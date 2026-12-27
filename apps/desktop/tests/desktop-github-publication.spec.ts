import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dump, load } from 'js-yaml'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareDesktopGithubPublication, type DesktopGithubPublication } from '../scripts/desktop-github-publication.ts'
import { publishDesktopGithub } from '../scripts/publish-github.ts'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))) })
const version = '0.2.0-rc.2.20261010.1'
const environment = { DSH_DESKTOP_UPDATE_PROVIDER: 'github', DSH_DESKTOP_GITHUB_REPOSITORY: 'owner/repository',
  DSH_DESKTOP_GITHUB_PAGES_URL: 'https://owner.github.io/repository/desktop/unsigned/', DSH_DESKTOP_UNSIGNED_UPDATES: '1' }

async function fixture(target: 'win-x64' | 'mac-arm64' | 'mac-x64' = 'win-x64', buildVersion = version) {
  const version = buildVersion
  const root = await mkdtemp(join(tmpdir(), 'desktop-github-'))
  directories.push(root)
  const mac = target !== 'win-x64'
  const base = `deepseek-harness-${version}-${target}-unsigned`
  const name = `${base}.${mac ? 'zip' : 'exe'}`
  const bytes = Buffer.from('test installer payload')
  const metadata = { version, files: [{ url: name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }], path: name }
  await writeFile(join(root, name), bytes)
  await writeFile(join(root, `${name}.blockmap`), 'blockmap')
  await writeFile(join(root, mac ? 'nightly-mac.yml' : 'nightly.yml'), dump(metadata))
  if (mac) await writeFile(join(root, `${base}.dmg`), 'test disk image')
  const record = { schemaVersion: 1, provider: 'github', repository: 'owner/repository', target, version,
    pagesUrl: environment.DSH_DESKTOP_GITHUB_PAGES_URL, publicUrl: `${environment.DSH_DESKTOP_GITHUB_PAGES_URL}feeds/${target}/`,
    signing: 'unsigned', commit: 'a'.repeat(40), dirty: false }
  await writeFile(join(root, `${target}-release.json`), JSON.stringify(record))
  const options = { environment, artifactsRoot: root, productVersion: '0.2.0-rc.2',
    readReleaseNotes: async () => ({ schemaVersion: 1, version, items: [{ id: 'resume-download', category: 'fixes',
      text: { en: 'Resume interrupted downloads.', 'zh-CN': '支持恢复中断的下载。' } }] }) }
  return { root, name, record, metadata, options, plan: await prepareDesktopGithubPublication(target, options) }
}

it('advances a timestamp bridge to daily numbering and rejects a calendar rollback', async () => {
  const { options, plan } = await fixture('win-x64', '0.2.0-rc.2.20261207.3')
  const previous = { ...plan.policy, targets: { 'win-x64': {
    ...plan.policy.targets['win-x64'], latestVersion: '0.2.0-rc.2.20261207143119.2', minimumSupportedVersion: '0.2.0-rc.2.20261206091500',
  } } }
  expect((await prepareDesktopGithubPublication('win-x64', { ...options, previousPolicy: previous })).version)
    .toBe('0.2.0-rc.2.20261207.3')
  await expect(prepareDesktopGithubPublication('win-x64', { ...options, previousPolicy: previous,
    minimumSupportedVersion: '0.2.0-rc.2.20261205.99' })).rejects.toThrow('lower the minimum')
  await expect(prepareDesktopGithubPublication('win-x64', { ...options, previousPolicy: { ...previous,
    targets: { 'win-x64': { ...previous.targets['win-x64'], latestVersion: '0.2.0-rc.2.20261208.1' } },
  } })).rejects.toThrow('feed downgrade')
})

it.each(['mac-arm64', 'mac-x64'] as const)('publishes %s update ZIP, blockmap and DMG under its immutable test release', async (target) => {
  const { plan } = await fixture(target)
  expect(plan.tag).toBe(`desktop-v${version}-${target}-unsigned`)
  expect(plan.assets.map(asset => asset.name)).toEqual([
    `deepseek-harness-${version}-${target}-unsigned.zip`, `deepseek-harness-${version}-${target}-unsigned.zip.blockmap`,
    `deepseek-harness-${version}-${target}-unsigned.dmg`,
  ])
  expect(plan.policy.targets[target]?.minimumSupportedVersion).toBe('0.0.0')
  expect(load(plan.feed)).toMatchObject({ files: [{ url: `https://github.com/owner/repository/releases/download/${plan.tag}/${plan.assets[0]!.name}` }] })
})

it('builds a platform feed with explicit desktop Release URLs and retains the preceding minimum', async () => {
  const { options, plan } = await fixture()
  expect(plan.tag).toBe(`desktop-v${version}-unsigned`)
  expect(load(plan.feed)).toMatchObject({ dshReleaseNotes: { version, items: [{ id: 'resume-download' }] } })
  expect(plan.releaseNotes).toContain('支持恢复中断的下载。')
  expect(plan.policy.targets['win-x64']?.minimumSupportedVersion).toBe('0.0.0')
  expect(load(plan.feed)).toMatchObject({ version, files: [{ url: `https://github.com/owner/repository/releases/download/${plan.tag}/${plan.assets[0]!.name}` }] })
  const previous = { ...plan.policy, targets: { ...plan.policy.targets,
    'win-x64': { ...plan.policy.targets['win-x64'], latestVersion: '0.2.0-rc.2', minimumSupportedVersion: '0.2.0-rc.1' } } }
  const next = await prepareDesktopGithubPublication('win-x64', { ...options, previousPolicy: previous })
  expect(next.policy.targets['win-x64']?.minimumSupportedVersion).toBe('0.2.0-rc.1')
  await expect(prepareDesktopGithubPublication('win-x64', { ...options, previousPolicy: previous,
    minimumSupportedVersion: '0.2.0-rc.0' })).rejects.toThrow('lower the minimum')
  await expect(prepareDesktopGithubPublication('win-x64', { ...options, minimumSupportedVersion: '1.0.0' })).rejects.toThrow('exceeds latest')
})

it('prepares and publishes stable metadata without writing the development feed or policy', async () => {
  const { root, record, metadata, options } = await fixture()
  const stable = { ...options, environment: { ...options.environment, DSH_DESKTOP_UPDATE_CHANNEL: 'stable' } }
  await expect(prepareDesktopGithubPublication('win-x64', stable)).rejects.toThrow('completion record')
  await writeFile(join(root, 'win-x64-release.json'), JSON.stringify({ ...record, channel: 'stable' }))
  await writeFile(join(root, 'stable.yml'), dump(metadata))
  const plan = await prepareDesktopGithubPublication('win-x64', stable)
  expect(plan.feedName).toBe('stable.yml')
  expect(plan.policy.channel).toBe('stable')
  const { request, publicRequest } = network(plan)
  expect(await publishDesktopGithub(plan, undefined, request, publicRequest)).toMatchObject({ policy: `${plan.pagesUrl}policy-stable.json` })
  const tree: unknown = request.mock.calls.find(([path]) => path.endsWith('/git/trees'))?.[2]
  expect(tree).toHaveProperty('tree', expect.arrayContaining([
    expect.objectContaining({ path: 'desktop/unsigned/policy-stable.json' }),
    expect.objectContaining({ path: 'desktop/unsigned/feeds/win-x64/stable.yml' }),
  ]))
  expect(JSON.stringify(tree)).not.toMatch(/nightly|unsigned\/policy\.json/)
  await expect(prepareDesktopGithubPublication('win-x64', { ...stable, previousPolicy: { ...plan.policy, channel: 'nightly' } })).rejects.toThrow('another channel')
})

it('refuses missing, placeholder and version-mismatched notes before remote publication', async () => {
  const { options } = await fixture()
  for (const notes of [undefined, { schemaVersion: 1, version: '9.0.0', items: [] },
    { schemaVersion: 1, version, items: [{ id: 'unfinished', category: 'fixes', text: { en: 'TBD', 'zh-CN': '待补充' } }] }]) {
    await expect(prepareDesktopGithubPublication('win-x64', { ...options, readReleaseNotes: async () => notes })).rejects.toThrow('release notes')
  }
})

it('does not turn a policy-only target into a GitHub release', async () => {
  const { options } = await fixture()
  for (const target of ['win-arm64', 'linux-x64'] as const) {
    await expect(prepareDesktopGithubPublication(target, options)).rejects.toThrow('unsupported publication target')
  }
})

it('rejects altered payloads, signing mismatches and foreign asset filenames before publication', async () => {
  const { root, name, metadata, record, options } = await fixture()
  await writeFile(join(root, name), 'tampered')
  await expect(prepareDesktopGithubPublication('win-x64', options)).rejects.toThrow('SHA-512')
  await writeFile(join(root, 'win-x64-release.json'), JSON.stringify({ ...record, signing: 'signed' }))
  await expect(prepareDesktopGithubPublication('win-x64', options)).rejects.toThrow('completion record')
  await writeFile(join(root, 'win-x64-release.json'), JSON.stringify(record))
  await writeFile(join(root, 'nightly.yml'), dump({ ...metadata, files: [{ ...metadata.files[0], url: '../foreign.exe' }] }))
  await expect(prepareDesktopGithubPublication('win-x64', options)).rejects.toThrow('filename')
})

function network(plan: DesktopGithubPublication) {
  const calls: string[] = []
  const request = vi.fn(async (path: string, method = 'GET', _body?: unknown): Promise<unknown> => {
    calls.push(`${method} ${path}`)
    if (path === '/repos/owner/repository') return { private: false }
    if (method === 'GET' && path.includes('/releases?')) return []
    if (method === 'GET' && (path.includes('/git/refs/') || path.endsWith('/pages') || path.includes('/releases/tags/'))) return undefined
    if (path.includes('uploads.github.com')) {
      const asset = plan.assets.find(asset => asset.name === new URL(path).searchParams.get('name'))!
      return { size: asset.size, digest: `sha256:${asset.sha256}` }
    }
    if (path.endsWith('/releases') || path.endsWith('/releases/1')) return { id: 1, assets: [], draft: method !== 'PATCH', html_url: 'https://github.com/owner/repository/releases/tag/desktop-v1' }
    return { sha: 'b'.repeat(40) }
  })
  const publicRequest = vi.fn<typeof fetch>(async (url) => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
    calls.push(`HEAD ${href}`)
    const asset = plan.assets.find(asset => href.endsWith(asset.name))!
    return new Response(null, { headers: { 'content-length': String(asset.size) } })
  })
  return { calls, request, publicRequest }
}

it('publishes and verifies attachments before advancing the policy branch', async () => {
  const { plan } = await fixture()
  const { calls, request, publicRequest } = network(plan)
  await expect(publishDesktopGithub(plan, undefined, request, publicRequest)).resolves.toMatchObject({ policy: `${plan.pagesUrl}policy.json` })
  const firstPolicyWrite = calls.findIndex(call => call.includes('/git/blobs'))
  const lastAvailabilityCheck = calls.findLastIndex(call => call.startsWith('HEAD '))
  expect(firstPolicyWrite).toBeGreaterThan(lastAvailabilityCheck)
  const body = request.mock.calls.find(call => call[0].endsWith('/git/trees'))?.[2]
  const entries = typeof body === 'object' && body !== null && 'tree' in body && Array.isArray(body.tree) ? body.tree : []
  const paths = entries.map((item: unknown) => typeof item === 'object' && item !== null && 'path' in item ? item.path : undefined)
  expect(paths).toContain('desktop/unsigned/policy.json')
  expect(calls.some(call => call.includes('/releases/latest'))).toBe(false)
})

it('never writes Pages content when downloads are unavailable or the checkout is dirty', async () => {
  const { plan } = await fixture()
  const { calls, request, publicRequest } = network(plan)
  publicRequest.mockResolvedValue(new Response(null, { status: 404 }))
  await expect(publishDesktopGithub(plan, undefined, request, publicRequest)).rejects.toThrow('publicly downloadable')
  expect(calls.some(call => call.includes('/git/blobs'))).toBe(false)
  request.mockClear()
  await expect(publishDesktopGithub({ ...plan, dirty: true }, undefined, request)).rejects.toThrow('clean')
  expect(request).not.toHaveBeenCalled()
})

it('resumes a paginated draft by ID and uploads only its missing matching asset', async () => {
  const { plan } = await fixture()
  const { request, publicRequest } = network(plan)
  const original = request.getMockImplementation()!
  const first = plan.assets[0]!
  request.mockImplementation(async (path, method = 'GET', body) => {
    if (path.endsWith('/releases?per_page=100&page=1')) return Array.from({ length: 100 }, (_, index) => ({ tag_name: `other-${index}` }))
    if (path.endsWith('/releases?per_page=100&page=2')) return [{ id: 42, tag_name: plan.tag, draft: true,
      assets: [{ name: first.name, size: first.size, digest: `sha256:${first.sha256}` }] }]
    if (path.endsWith('/releases/42') && method === 'PATCH') return { html_url: `https://github.com/owner/repository/releases/tag/${plan.tag}` }
    return original(path, method, body)
  })
  await publishDesktopGithub(plan, undefined, request, publicRequest)
  expect(request.mock.calls.some(([path, method]) => path.endsWith('/releases') && method === 'POST')).toBe(false)
  const uploads = request.mock.calls.filter(([path]) => path.includes('uploads.github.com'))
  expect(uploads.map(([path]) => new URL(path).searchParams.get('name'))).toEqual([plan.assets[1]!.name])
  expect(uploads[0]![0]).toContain('/releases/42/assets?')
  expect(request.mock.calls.some(([path, method]) => path.endsWith('/releases/42') && method === 'PATCH')).toBe(true)
})

it.each(['ambiguous', 'malformed'] as const)('rejects %s release listings before creating a version or policy', async (mode) => {
  const { plan } = await fixture()
  const { request, publicRequest } = network(plan)
  const original = request.getMockImplementation()!
  request.mockImplementation(async (path, method, body) => path.includes('/releases?')
    ? mode === 'ambiguous' ? [{ tag_name: plan.tag }, { tag_name: plan.tag }] : { message: 'invalid listing' }
    : original(path, method, body))
  await expect(publishDesktopGithub(plan, undefined, request, publicRequest)).rejects.toThrow(mode === 'ambiguous' ? 'multiple releases' : 'release list')
  expect(request.mock.calls.filter(([, method]) => method === 'POST' || method === 'PATCH')).toEqual([])
})

it('refuses to replace an existing documentation Pages site or a concurrently advanced branch', async () => {
  const { plan } = await fixture()
  const docs = network(plan)
  docs.request.mockImplementation(async path => path.endsWith('/pages') ? { source: { branch: 'gh-pages', path: '/' } } : { private: false })
  await expect(publishDesktopGithub(plan, undefined, docs.request)).rejects.toThrow('existing Pages site')
  const moved = network(plan)
  moved.request.mockImplementation(async path => path.endsWith('/pages') ? undefined : path.includes('/git/refs/') ? { object: { sha: 'c'.repeat(40) } } : { private: false })
  await expect(publishDesktopGithub(plan, undefined, moved.request)).rejects.toThrow('branch moved')
})
