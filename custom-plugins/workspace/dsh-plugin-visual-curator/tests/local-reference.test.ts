import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, writeFile, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serviceFixture } from './helpers/service-fixture.ts'

test('one native selection accepts an individual image and an entire folder while retaining original paths', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'curator-combined-reference-')))
  let selection: string[] = []
  const f = await serviceFixture(undefined, {}, { pickLocalPaths: async (kind) => { assert.equal(kind, 'references'); return selection } })
  await f.service.initialize()
  try {
    const folder = join(root, '照片'), nested = join(folder, '子目录')
    await mkdir(nested, { recursive: true }); await writeFile(join(folder, 'a.JPG'), f.http.image); await writeFile(join(nested, 'b.PNG'), f.http.image)
    const args = { kind: 'references', title: 'Images or folder', folderLabel: 'Current folder', imagesLabel: 'Images' }
    selection = [join(folder, 'a.JPG')]
    const image = await f.action('local-reference-pick', args)
    selection = [folder]
    const directory = await f.action('local-reference-pick', args)
    assert.ok(image && typeof image === 'object' && !Array.isArray(image) && Array.isArray(image.files))
    assert.ok(directory && typeof directory === 'object' && !Array.isArray(directory) && Array.isArray(directory.files))
    assert.equal(image.files.length, 1); assert.equal(directory.files.length, 2)
    assert.ok(JSON.stringify(directory).includes('子目录/b.PNG'))
    assert.equal(f.repository.list('asset').length, 0)
    await assert.rejects(readdir(join(f.root, 'visual-curator', 'blobs')), { code: 'ENOENT' })
    await assert.rejects(f.action('local-reference-pick', { kind: 'references', title: 'Missing labels' }))
  } finally { await f.cleanup(); await rm(root, { recursive: true, force: true }) }
})

test('a multi-folder import stages distinct supported images above the processing batch size', async () => {
  let selection: string[] | null = null
  const f = await serviceFixture(undefined, { maxImportFiles: 3, maxLocalReferenceFiles: 2 }, { pickLocalPaths: async kind => {
    assert.equal(kind, 'folders')
    return selection
  } })
  await f.service.initialize()
  try {
    const first = join(f.root, '第一批'), nested = join(first, '子目录'), second = join(f.root, '第二批')
    await mkdir(nested, { recursive: true }); await mkdir(second)
    const originals = [join(first, 'photo.PNG'), join(nested, 'photo.PNG'), join(second, '另一张.webp')]
    for (const path of originals) await writeFile(path, f.http.image)
    await writeFile(join(first, 'notes.txt'), 'notes', 'utf8')
    await writeFile(join(second, 'thumbnail.gif'), f.http.image)
    const args = { kind: 'folders', title: 'Select folders' }
    assert.deepEqual(await f.action('local-reference-pick', args), { files: [], cancelled: true })
    selection = [first, nested, second]
    assert.deepEqual(await f.action('local-reference-pick', args), {
      files: originals.map(path => ({ path, name: path === originals[2] ? '另一张.webp' : 'photo.PNG', size: f.http.image.length, readable: true })),
      cancelled: false,
    })
    const fourth = join(second, 'fourth.jpg')
    await writeFile(fourth, f.http.image)
    const picked = await f.action('local-reference-pick', args)
    assert.ok(picked && typeof picked === 'object' && !Array.isArray(picked) && Array.isArray(picked.files))
    assert.equal(picked.files.length, 4)
    assert.ok(picked.files.some(file => file && typeof file === 'object' && !Array.isArray(file) && file.path === fourth))
    assert.equal(f.repository.list('asset').length, 0)
  } finally { await f.cleanup() }
})
