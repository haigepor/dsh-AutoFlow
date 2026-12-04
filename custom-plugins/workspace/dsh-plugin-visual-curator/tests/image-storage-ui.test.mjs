/** Real primitives exercise the two-stage permanent-removal confirmation without production data. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const bootDom = new JSDOM('<!doctype html><html><body></body></html>')
const bootPrevious = new Map(['window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
Object.assign(globalThis, { window: bootDom.window, document: bootDom.window.document })
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
bootDom.window.close()
for (const [key, descriptor] of bootPrevious) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
const names = ['Modal', 'Button', 'Checkbox', 'Input', 'StateDot', 'ImageLightbox']
const contents = names.map(name => `import {${name}} from '../../../packages/client/ui-primitives/src/client/${name}.tsx'`).join('\n') + `\nexport const ui={${names.join(',')}}; export {createImageStorageDialog} from './src/client/image-storage.tsx'; export {zh} from './src/client/workbench-locale.ts'`
const compiled = await build({ stdin: { contents, resolveDir: root, loader: 'ts' }, outfile: resolve(root, 'tests/storage-ui-memory.cjs'), bundle: true, write: false, external: ['react', 'react/*', 'react-dom', 'react-dom/*'], platform: 'node', format: 'cjs', loader: { '.css': 'empty', '.webp': 'empty' }, logLevel: 'silent' })
const filename = resolve(root, 'tests/storage-ui-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles.find(file => file.path.endsWith('.cjs')).text, filename)
const { zh } = capsule.exports, ui = new Proxy(capsule.exports.ui, { get: (target, name) => target[name] ?? (() => null) })

test('full clear shows original/result impacts and requires a second confirmation with DELETE', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'MutationObserver', 'Element', 'Node', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])), dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  for (const key of keys.filter(key => !['getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT'].includes(key))) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: dom.window[key] })
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window); globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const rendered = createRoot(document.getElementById('root')), Dialog = capsule.exports.createImageStorageDialog(React, ui), calls = []
  const usage = { migration: { id: '73d60bf5-ac4e-4d4f-87d8-7fc55d4c61a1', status: 'completed', phase: 'removing-source', sourceDirectory: 'C:/previous', targetDirectory: 'C:/isolated/images', totalBytes: 100, totalFiles: 1, copiedBytes: 100, copiedFiles: 1, verifiedBytes: 100, verifiedFiles: 1, removedBytes: 100, removedFiles: 1, missingFiles: 1356 }, revision: 'inventory-1', directory: 'C:/isolated/images', usedBytes: 100, limitBytes: 1024 ** 3, retainedBytes: 100, reclaimableBytes: 0, reclaimableFiles: 0, cleanupAllowed: true }
  const invoke = async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'image-storage-read') return usage
    if (operation === 'image-storage-files') return { revision: usage.revision, total: 2, offset: args.offset, totals: { bytes: 300, originals: 1, passed: 1, tasks: 2 }, items: [{ id: (args.offset ? '2' : '1').repeat(64), bytes: args.offset ? 200 : 100, name: args.offset ? 'Accepted landscape' : 'Saved portrait', kind: args.offset ? 'rendered' : 'original', original: !args.offset, passed: !!args.offset, tasks: 2 }] }
    if (operation === 'image-storage-delete') return { ...usage, usedBytes: 0, retainedBytes: 0, freedBytes: 100, freedFiles: 1 }
    throw new Error(`Unexpected operation ${operation}`)
  }
  const observed = { preview: null, selection: [] }
  const recordSelection = () => observed.selection.push(document.querySelector('.vc-image-storage-manager > :last-child [role="status"]').textContent.split(' · ')[0])
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label)
  try {
    await act(async () => rendered.render(React.createElement(Dialog, { invoke, actions: {}, configuration: { revision: 'config-1', limits: { pageSize: 1, pollIntervalMs: 60000 } }, t: key => zh[key], onChanged() {}, onClose() {} })))
    assert.equal(document.querySelector('.vc-image-storage-transfer'), null)
    assert(document.body.textContent.includes('C:/isolated/images'))
    await act(async () => button(zh.imageStorageManageFiles).click())
    assert.equal(document.querySelectorAll('.vc-image-storage-manager[role="dialog"]').length, 1)
    assert.equal(document.querySelectorAll('.vc-image-storage-file-row').length, 1)
    await act(async () => document.querySelector('.vc-image-storage-thumb button').click())
    const fullPreview = [...document.querySelectorAll('img')].find(image => image.src.includes('storageFileId='))
    assert.equal(new URL(fullPreview.src).searchParams.get('storageFileId'), '1'.repeat(64))
    assert.equal(new URL(fullPreview.src).searchParams.has('sessionToken'), false)
    observed.preview = { storageFileId: new URL(fullPreview.src).searchParams.get('storageFileId'), sessionScoped: new URL(fullPreview.src).searchParams.has('sessionToken') }
    await act(async () => [...document.querySelectorAll('button')].find(element => element.getAttribute('aria-label') === zh.close).click())
    const page = () => [...document.querySelectorAll('input[type="checkbox"]')][0]
    await act(async () => page().click())
    assert(document.body.textContent.includes('已选择 1 个文件'))
    recordSelection()
    await act(async () => button(zh.imageStorageNext).click())
    assert.equal(page().checked, false)
    await act(async () => page().click())
    assert(document.body.textContent.includes('已选择 2 个文件'))
    recordSelection()
    await act(async () => button(zh.imageStorageClearSelection).click())
    await act(async () => button(zh.imageStorageSelectAll).click())
    assert.equal(page().checked, true)
    recordSelection()
    await act(async () => [...document.querySelectorAll('input[type="checkbox"]')][1].click())
    assert(document.body.textContent.includes('已选择 1 个文件'))
    recordSelection()
    assert.deepEqual(observed, JSON.parse(await readFile(new URL('./fixtures/image-storage-browser.expected.json', import.meta.url), 'utf8')))
    await act(async () => button(zh.imageStorageDeleteSelected).click())
    assert(document.body.textContent.includes('1 个原图文件、0 个合格成品文件'))
    await act(async () => button(zh.cancel).click())
    await act(async () => button(zh.imageStorageClearAll).click())
    assert(document.body.textContent.includes(zh.imageStorageDeleteHistory))
    assert(document.body.textContent.includes('1 个原图文件、1 个合格成品文件'))
    assert.equal(calls.filter(call => call.operation === 'image-storage-delete').length, 0)
    await act(async () => button(zh.imageStorageSecondConfirm).click())
    assert.equal(button(zh.imageStorageDeleteFinal).disabled, true)
    const input = [...document.querySelectorAll('input')].find(element => element.type === 'text')
    await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'DELETE'); input.dispatchEvent(new window.Event('input', { bubbles: true })) })
    assert.equal(button(zh.imageStorageDeleteFinal).disabled, false)
    await act(async () => button(zh.imageStorageDeleteFinal).click())
    assert.deepEqual(calls.find(call => call.operation === 'image-storage-delete').args, { revision: 'inventory-1', confirm: true, confirmation: 'DELETE', all: true })
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})
