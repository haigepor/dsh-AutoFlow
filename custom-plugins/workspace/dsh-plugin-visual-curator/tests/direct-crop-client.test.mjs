/** Isolated UI checks use shipped form primitives; native canvas acceptance is recorded separately. */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { documentarySkill } from '../src/shared/sourcing.ts'
import { wallpaperSettingsSchema } from '../src/shared/wallpaper.ts'

const expected = JSON.parse(await readFile(new URL('./fixtures/direct-crop-import.expected.json', import.meta.url), 'utf8'))
const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const bootDom = new JSDOM('<!doctype html><html><body></body></html>')
const bootKeys = ['window', 'document']
const bootPrevious = new Map(bootKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
Object.assign(globalThis, { window: bootDom.window, document: bootDom.window.document })
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
bootDom.window.close()
for (const [key, descriptor] of bootPrevious) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
const names = ['SegmentedTabs', 'Modal', 'Button', 'Input', 'Tag', 'StateDot', 'Menu', 'Checkbox', 'Tooltip', 'TextArea', 'Pill', 'DisclosureRow', 'ImageLightbox', 'ImageGenerationSkeleton']
const contents = names.map(name => `import {${name}} from '../../../packages/client/ui-primitives/src/client/${name}.tsx'`).join('\n') + `\nimport {writeClipboard} from '../../../packages/client/ui-primitives/src/client/clipboard.ts'; export const ui={${names.join(',')},writeClipboard}; export {createDirectCropPage} from './src/client/direct-crop.tsx'; export {createWorkbench} from './src/client/workbench.tsx'; export {createServerQueue} from './src/client/server-queue.tsx'; export {createSourcingWorkbench} from './src/client/sourcing-workbench.tsx'; export {createSourcingCardMotion} from './src/client/sourcing-card-motion.ts'; export {createSourcingHistory} from './src/client/sourcing-history.tsx'; export {createPreviewLoader} from './src/client/preview-loader.ts'; export {createCuratorTransport} from './src/client/transport.ts'; export {createSourcingSkills} from './src/client/sourcing-skills.tsx'; export {createSourcingPolicy} from './src/client/sourcing-policy.tsx'; export {createCropSettings} from './src/client/crop-settings.tsx'; export {zh} from './src/client/workbench-locale.ts'`
const compiled = await build({ stdin: { contents: contents + "\nexport * as officialUi from '../../../packages/client/ui-primitives/src/client/index.ts'", resolveDir: root, loader: 'ts' }, outfile: resolve(root, 'tests/direct-crop-memory.cjs'), bundle: true, write: false, external: ['react', 'react/*', 'react-dom', 'react-dom/*'], platform: 'node', format: 'cjs', loader: { '.css': 'empty', '.webp': 'empty' }, logLevel: 'silent' })
const filename = resolve(root, 'tests/direct-crop-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles.find(file => file.path.endsWith('.cjs')).text, filename)
const { ui: primitives, createDirectCropPage, createServerQueue, zh } = capsule.exports
const imageConfig = { ownerScopeId: 'profile-a', wallpaperImage: { imageProvider: 'autoflow-codex', imageSourceId: '', imageModel: '' }, imageSources: { apiKeys: [] } }
const imageOptions = { settings: wallpaperSettingsSchema.parse({}), models: [{ id: 'gpt-image-1.5', name: 'GPT Image' }], providers: [{ id: 'autoflow-codex', name: 'Codex', models: [{ id: 'gpt-image-1.5', name: 'GPT Image' }], sources: [] }, { id: 'visual-curator-openai', name: 'OpenAI API', models: [{ id: 'gpt-image-2', name: 'GPT Image 2' }], sources: [{ id: 'key-one', name: 'Personal key', available: true, models: [{ id: 'gpt-image-2', name: 'GPT Image 2' }] }] }] }
// Decorative icons do not own form semantics in this isolated DOM check.
const ui = { ...capsule.exports.officialUi, ...primitives, ...Object.fromEntries(['IconSettingsOutlineRegular', 'IconEditOutlineRegular', 'IconSkillOutlineRegular', 'IconShieldOutlineRegular', 'IconEllipsisOutlineRegular', 'IconPlusOutlineRegular', 'IconFolderOpenOutlineRegular', 'IconChevronLeftOutlineRegular', 'IconChevronRightOutlineRegular', 'IconChevronDownOutlineRegular', 'IconRefreshOutlineRegular', 'IconBrowseOutlineRegular', 'IconTrashOutlineRegular', 'IconSearchOutlineRegular', 'IconPinOutlineRegular', 'IconInfoOutlineRegular', 'IconCloseOutlineRegular'].map(name => [name, () => React.createElement('span', { 'aria-hidden': true })])) }

test('image catalogs preload, survive dialog reopening and ignore late replies after switching sources', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), calls = [], codex = Promise.withResolvers(), api = Promise.withResolvers()
  const configuration = { ...imageConfig, ownerScopeId: 'catalog-prefetch', revision: 'first-config', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 20 * 1024 * 1024, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'catalog-prefetch', pickLocalReferences: async () => ({ files: [{ path: 'C:/isolated/source.png', name: 'source.png', size: 1024, readable: true }] }), directCrop: async (operation, args, signal) => {
    if (operation === 'direct-crop-list') return { batches: [], total: 0 }
    if (operation === 'wallpaper-options') { calls.push({ args, signal }); if (calls.length === 1) return codex.promise; if (calls.length === 2) return api.promise; if (calls.length === 3) throw new Error('Isolated catalog failure'); return imageOptions }
    if (operation === 'crop-test-options') return { workspaces: [{ id: 'default', title: 'Default', path: 'D:/default' }], defaultWorkspaceId: 'default', models: [] }
    throw new Error('Unexpected operation')
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const chooseProvider = async label => {
    await act(async () => document.querySelector('button[aria-label="' + zh.imageGenerationSource + '"]').click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === label).click())
  }
  const openImport = async () => {
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.directCropLocal).click())
  }
  const props = config => React.createElement(Page, { visible: true, refreshKey: 0, configuration: config, actions, t: key => zh[key], onManageAccounts() {} })
  try {
    await act(async () => rendered.render(props(configuration)))
    assert.equal(calls.length, 1, 'The selected catalog starts before opening the import dialog')
    await openImport()
    assert(document.querySelector('[role="dialog"]').textContent.includes(expected.imageCatalog.loading))
    await act(async () => codex.resolve(imageOptions))
    assert.equal(document.querySelector('button[aria-label="' + zh.wallpaperImageModel + '"]').disabled, false)
    await act(async () => button(zh.cancel).click())
    await openImport()
    assert.equal(calls.length, 1, 'Reopening the same route reuses its validated catalog')
    assert.equal(button(zh.directCropStart).disabled, false)
    await chooseProvider('OpenAI API')
    assert.equal(calls.length, 2)
    assert.equal(document.querySelector('button[aria-label="' + zh.imageGenerationAccount + '"]').disabled, true)
    await chooseProvider('Codex')
    assert.equal(calls.length, 2, 'Returning to the retained Codex catalog does not wait for the API request')
    assert.equal(calls[1].signal.aborted, true)
    await act(async () => api.resolve({ ...imageOptions, providers: imageOptions.providers.map(provider => provider.id === 'autoflow-codex' ? { ...provider, models: [] } : provider) }))
    assert.equal(button(zh.directCropStart).disabled, false, 'A late result cannot erase the active catalog')
    await act(async () => rendered.render(props({ ...configuration, revision: 'updated-config' })))
    assert.equal(document.querySelector('[role="alert"]').textContent.replace(zh.retry, '').trim(), zh.imageGenerationLoadError)
    assert.equal(button(zh.directCropStart).disabled, true, 'A changed configuration cannot use the old catalog')
    await act(async () => button(zh.retry).click())
    assert.equal(button(zh.directCropStart).disabled, false)
    assert.deepEqual(calls.map(call => call.args.provider), expected.imageCatalog.requestedProviders)
  } finally {
    codex.resolve(imageOptions); api.resolve(imageOptions)
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('imports stay available during admission and independently accepted batches remain in the list', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), calls = [], admissions = [], batches = []
  let picks = 0
  const configuration = { ...imageConfig, ownerScopeId: 'concurrent-imports', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 1024000, maxClientRequestBytes: 8192, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'concurrent-imports', pickLocalReferences: async () => ({ files: [{ path: `D:/source-${++picks}.png`, name: `source-${picks}.png` }] }), directCrop: async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'direct-crop-list') return { batches: [...batches], total: batches.length }
    if (operation === 'wallpaper-options') return imageOptions
    if (operation === 'crop-test-options') return { workspaces: [{ id: 'default', title: 'Default', path: 'D:/default' }], defaultWorkspaceId: 'default', models: [] }
    assert.equal(operation, 'direct-crop-start')
    const reply = Promise.withResolvers(); admissions.push({ args, reply }); return reply.promise
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const click = element => act(async () => { assert(element); element.click() })
  const importOne = async () => {
    await click(button(zh.directCropAddImages))
    await click([...document.querySelectorAll('[role="menuitem"]')].find(element => element.textContent === zh.directCropLocal))
    await click(button(zh.directCropStart))
  }
  const accept = async index => {
    const { args, reply } = admissions[index], runId = `batch-${index}`
    batches.push({ runId, name: args.name, directCrop: true, removable: false, kind: 'crop', origin: 'local', status: 'running', createdAt: '2026-11-25T12:00:00Z', taskBrief: args.name, matched: 1, unavailable: false, images: [], wallpaper: { runId, status: 'running', total: 1, planned: 0, rendered: 0, reviewed: 0, passed: 0, attention: 0, budgetStopped: false, counts: {} } })
    await act(async () => reply.resolve({ runId }))
  }
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await importOne()
    assert.equal(!button(zh.directCropAddImages).disabled, expected.concurrentImports.importEnabled)
    await importOne()
    assert.equal(admissions.length, expected.concurrentImports.inFlight)
    assert.notEqual(admissions[0].args.operationId, admissions[1].args.operationId)
    assert.equal(admissions[0].args.source.files[0].path, 'D:/source-1.png')
    assert.equal(admissions[1].args.source.files[0].path, 'D:/source-2.png')
    await accept(1); await accept(0)
    assert.equal(document.querySelectorAll('.vc-direct-batch-table tbody tr').length, expected.concurrentImports.batches)
    assert.equal(calls.some(call => call.operation === 'wallpaper-read'), expected.concurrentImports.canvasOpened)
    assert.equal(JSON.parse(window.localStorage.getItem('visual-curator:direct-route:concurrent-imports')).runId, '')
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('crop-test admission defaults to the configured vision model and keeps local originals in one batch', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), calls = [], picks = []
  const configuration = { ...imageConfig, ownerScopeId: 'crop-test-admission', revision: 'crop-test-config', visionConfigured: false, limits: { pageSize: 20, maxImportFiles: 2, maxImportBytes: 1024000, maxClientRequestBytes: 8192, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const defaultModel = { provider: 'configured', model: 'vision-default' }
  const workspaces = [{ id: 'dsh-root', title: 'DSH', path: 'D:/isolated/dsh' }, { id: 'alternate-root', title: 'Other workspace', path: 'D:/isolated/other' }]
  const files = ['flower.png', 'dog.png', 'car.png'].map(name => ({ path: `D:/isolated/${name}`, name }))
  const actions = {
    directScope: () => 'crop-test-admission',
    pickLocalReferences: async kind => { picks.push(kind); return { files } },
    directCrop: async (operation, args) => {
      calls.push({ operation, args })
      if (operation === 'direct-crop-list') return { batches: [], total: 0 }
      if (operation === 'wallpaper-options') return imageOptions
      if (operation === 'crop-test-options') return { workspaces, defaultWorkspaceId: 'dsh-root', models: [{ ...defaultModel, label: 'Configured vision' }, { provider: 'another', model: 'vision-second', label: 'Second vision' }], defaultModel }
      assert.equal(operation, 'direct-crop-start')
      return { runId: 'crop-test-source' }
    },
  }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const field = label => document.querySelector('button[aria-label="' + label + '"]')
  const click = element => act(async () => { assert(element); element.click() })
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    assert.equal(button(zh.cropTest).hidden, true)
    await click(button(zh.cropTest))
    assert.equal(field(zh.cropTestWorkspace).textContent, 'DSH · D:/isolated/dsh')
    assert.equal(field(zh.cropTestModel).textContent, 'Configured vision')
    assert.equal(field(zh.imageGenerationSource), null)
    await click(button(zh.directCropAddLocalFolders))
    assert.deepEqual(picks, ['folders'])
    assert.equal(button(zh.cropTestStart).disabled, true)
    assert(document.querySelector('[role="dialog"]').textContent.includes(zh.cropTestBatchLimit))
    await click(field(`${zh.directCropRemove} car.png`))
    await click(field(zh.cropTestModel))
    await click([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === 'Second vision'))
    await click(button(zh.cropTestStart))
    const submitted = calls.filter(call => call.operation === 'direct-crop-start')
    assert.equal(submitted.length, 1)
    assert.deepEqual(submitted[0].args.source, { kind: 'local', files: files.slice(0, 2) })
    assert.deepEqual(submitted[0].args.cropTest, { workspaceId: 'dsh-root', model: { provider: 'another', model: 'vision-second' } })
    assert.equal('imageRoute' in submitted[0].args, false)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('expansion tests submit local originals with the native vision Session and Codex subscription route', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui)
  const usualRoute = { imageProvider: 'visual-curator-openai', imageSourceId: 'key-one', imageModel: 'gpt-image-2' }
  const configuration = { ...imageConfig, ownerScopeId: 'expansion-test-admission', wallpaperImage: usualRoute, revision: 'expansion-test-config', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 2, maxImportBytes: 1024000, maxClientRequestBytes: 8192, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const files = [{ path: 'D:/isolated/fox.png', name: 'fox.png' }], submitted = []
  const workspace = { id: 'dsh-root', title: 'DSH', path: 'D:/isolated' }
  const model = { provider: 'configured', model: 'vision-main' }
  const actions = {
    directScope: () => 'expansion-test-admission',
    pickLocalReferences: async kind => { assert.equal(kind, 'folders'); return { files } },
    directCrop: async (operation, args) => {
      if (operation === 'direct-crop-list') return { batches: [], total: 0 }
      if (operation === 'wallpaper-options') return imageOptions
      if (operation === 'crop-test-options') return { workspaces: [workspace], defaultWorkspaceId: workspace.id, models: [{ ...model, label: 'Configured vision' }], defaultModel: model }
      assert.equal(operation, 'direct-crop-start')
      submitted.push(args)
      return { runId: 'expansion-test-source' }
    },
  }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const click = element => act(async () => { assert(element); element.click() })
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await click(button(zh.expansionTest))
    const provider = document.querySelector('button[aria-label="' + zh.imageGenerationSource + '"]')
    assert.equal(provider.textContent, 'Codex')
    assert.equal(provider.disabled, true)
    await click(button(zh.directCropAddLocalFolders))
    await click(button(zh.expansionTestStart))
    assert.equal(submitted.length, 1)
    assert.equal(submitted[0].expansionTest, true)
    assert.equal('cropTest' in submitted[0], false)
    assert.deepEqual(submitted[0].expansionSession, { workspaceId: workspace.id, model })
    assert.deepEqual(submitted[0].source, { kind: 'local', files })
    assert.deepEqual(submitted[0].imageRoute, imageConfig.wallpaperImage)
    const preferences = JSON.parse(dom.window.localStorage.getItem('visual-curator:direct-image-routes:expansion-test-admission'))
    assert.deepEqual(preferences.selected, usualRoute)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('crop and expansion preparation admits one native batch without authorizing generation by default', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui)
  const configuration = { ...imageConfig, ownerScopeId: 'preparation-admission', revision: 'preparation-config', visionConfigured: false, limits: { pageSize: 20, maxImportFiles: 2, maxImportBytes: 1024000, maxClientRequestBytes: 8192, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const files = [{ path: 'D:/isolated/fox.png', name: 'fox.png' }], submitted = []
  const workspace = { id: 'dsh-root', title: 'DSH', path: 'D:/isolated' }
  const model = { provider: 'configured', model: 'vision-main' }
  const actions = {
    directScope: () => 'preparation-admission',
    pickLocalReferences: async () => ({ files }),
    directCrop: async (operation, args) => {
      if (operation === 'direct-crop-list') return { batches: [], total: 0 }
      if (operation === 'wallpaper-options') return imageOptions
      if (operation === 'crop-test-options') return { workspaces: [workspace], defaultWorkspaceId: workspace.id, models: [{ ...model, label: 'Configured vision' }], defaultModel: model }
      assert.equal(operation, 'direct-crop-start')
      submitted.push(args)
      return { runId: 'preparation-source' }
    },
  }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const click = element => act(async () => { assert(element); element.click() })
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await click(button(zh.preparationPreview))
    assert.equal(document.querySelector(`button[aria-label="${zh.imageGenerationSource}"]`), null)
    await click(button(zh.directCropAddLocalFolders))
    assert.equal(button(zh.preparationPreviewStart).disabled, false)
    await click(button(zh.preparationPreviewStart))
    assert.equal(submitted.length, 1)
    assert.deepEqual(submitted[0].source, { kind: 'local', files })
    assert.deepEqual(submitted[0].preparationPreview, { workspaceId: workspace.id, model })
    assert.equal('imageRoute' in submitted[0], false)
    assert.equal('cropTest' in submitted[0], false)
    assert.equal('expansionTest' in submitted[0], false)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('direct import requires no collection, retains selection after failure and reuses the same request identity', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), calls = []
  const workspaces = [{ id: 'first', title: 'First', path: 'D:/first' }, { id: 'default', title: 'Default', path: 'D:/default' }]
  const accepted = Promise.withResolvers()
  let fail = new Error('Isolated network interruption'), pendingGallery, pickedCalls = 0
  const configuration = { ...imageConfig, ownerScopeId: 'profile-a', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 20 * 1024 * 1024, maxClientRequestBytes: 64 * 1024, pollIntervalMs: 2000, deadlineMs: 60000, requestTimeoutMs: 10000, maxGalleryReferenceFiles: 1000 }, source: { unsplash: { accounts: [{ id: 'account', label: 'Gallery account' }], defaultAccountId: 'account' } } }
  const actions = { directScope: () => 'profile-a', directCrop: async (operation, args, signal) => { signal?.throwIfAborted(); calls.push({ operation, args, signal }); if (operation === 'direct-crop-list') return { batches: [], total: 0 }; if (operation === 'wallpaper-options') return imageOptions; if (operation === 'crop-test-options') return { workspaces, defaultWorkspaceId: 'default', models: [] }; if (operation === 'direct-crop-start') { if (fail) throw fail; return accepted.promise } throw new Error('Unexpected operation') }, pickLocalReferences: async (_kind, signal, title) => {
    signal.throwIfAborted(); assert.equal(title, zh.directCropChoosePhotos)
    if (++pickedCalls === 1) throw { code: 'capability-unavailable', stage: 'local-reference' }
    return { files: [
      { path: 'C:/isolated/source.png', name: 'source.png', size: 2_822_163, readable: true },
      { path: 'C:/isolated/large.png', name: 'large.png', size: 36_746_496, readable: true },
      { path: 'C:/isolated/empty.png', name: 'empty.png', size: 0, readable: true },
      { path: 'C:/isolated/missing.png', name: 'missing.png', size: 12, readable: false },
    ], cancelled: false }
  }, galleryRead: async (_operation, _args, signal) => new Promise((_resolve, reject) => { pendingGallery = signal; signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }) }) }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const menuItem = label => [...document.querySelectorAll('[role="menuitem"]')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  try {
    await act(async () => rendered.render(React.createElement(React.StrictMode, null, React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} }))))
    assert(document.body.textContent.includes(zh.directCropEmpty))
    await act(async () => button(zh.directCropAddImages).click())
    assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent), [zh.directCropLocal, zh.directCropLocalFolders, zh.directCropGallery, zh.serverQueue])
    await act(async () => menuItem(zh.directCropLocal).click())
    assert.equal(document.querySelector('[role="alert"]').textContent.replace(zh.retry, ''), expected.pickerError)
    await act(async () => button(zh.retry).click())
    assert.equal(pickedCalls, 2, 'Retry reopens the failed picker instead of refreshing the batch list')
    const workspaceField = () => document.querySelector('button[aria-label="' + zh.cropTestWorkspace + '"]')
    assert.equal(workspaceField().textContent, expected.workspaceSelection.defaultLabel)
    await act(async () => workspaceField().click())
    await act(async () => menuItem('First · D:/first').click())
    assert.equal(workspaceField().textContent, expected.workspaceSelection.selectedLabel)
    assert.equal(document.querySelector('button[aria-label="' + zh.cropTestModel + '"]'), null)
    assert(document.querySelector('[role="dialog"]').textContent.includes('source.png'))
    assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropTooLarge.replace('{limit}', '20 MiB')))
    assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropEmptyFile))
    assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropUnreadable))
    const largeRow = [...document.querySelectorAll('.vc-direct-file')].find(row => row.querySelector('span').textContent === 'large.png')
    assert.deepEqual({name:largeRow.querySelector('span').textContent,size:largeRow.querySelector('small').textContent,reason:largeRow.querySelector('p').textContent,startDisabled:button(zh.directCropStart).disabled}, expected.oversized)
    assert.equal(calls.filter(call => call.operation === 'direct-crop-start').length, 0)
    for (const name of ['large.png', 'empty.png', 'missing.png']) await act(async () => document.querySelector('button[aria-label="' + zh.directCropRemove + ' ' + name + '"]').click())
    await act(async () => document.querySelector('button[aria-label="' + zh.imageGenerationSource + '"]').click())
    await act(async () => menuItem('OpenAI API').click())
    await act(async () => document.querySelector('button[aria-label="' + zh.imageGenerationAccount + '"]').click())
    await act(async () => menuItem('Personal key').click())
    assert.equal(button(zh.directCropStart).disabled, false)
    await act(async () => button(zh.directCropStart).click())
    assert.equal(document.querySelector('[role="dialog"]'), null, 'A failed admission stays in the table instead of reopening its dialog')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'The import error is displayed once in its table row')
    assert.equal(document.querySelector('.vc-direct-admission-message').textContent, expected.startError)
    await act(async () => rendered.render(React.createElement(React.StrictMode, null, React.createElement(Page, { visible: true, refreshKey: 1, configuration, actions, t: key => zh[key], onManageAccounts() {} }))))
    assert(document.querySelector('[role="alert"]').textContent.includes(zh.directCropStartError), 'Successful background reads cannot erase admission errors')
    for (const stage of ['wallpaper-batch-workspace', 'crop-test-workspace']) {
      fail = { code: 'configuration-required', stage }
      await act(async () => button(zh.retry).click())
      assert.equal(document.querySelector('.vc-direct-admission-message').textContent, zh.directCropWorkspaceRequired)
      assert(!document.querySelector('[role="alert"]').textContent.includes(zh.directCropUnreadable))
      assert(!document.querySelector('[role="alert"]').textContent.includes(zh.imageStorageManage))
      assert(document.querySelector('[data-import-admission]').textContent.includes(zh.directCropSelected + ' 1'))
    }
    fail = false
    await act(async () => button(zh.retry).click())
    assert.deepEqual({ dialogOpen: !!document.querySelector('[role="dialog"]'), label: document.querySelector('[data-import-admission] [role="status"]').textContent, selectedCountVisible: document.querySelector('[data-import-admission]').textContent.includes(zh.directCropSelected + ' 1'), inTable: !!document.querySelector('.vc-direct-batch-table [data-import-admission]'), separateCard: !!document.querySelector('.vc-direct-import-progress') }, expected.importing)
    assert.equal(calls.filter(call => call.operation === 'direct-crop-start').at(-1).signal?.aborted ?? false, false, 'Closing the confirmation must not cancel original acquisition')
    await act(async () => accepted.resolve({ runId: 'accepted' }))
    const starts = calls.filter(call => call.operation === 'direct-crop-start')
    assert(starts.every(call => call.args.workspaceId === expected.workspaceSelection.submittedId))
    assert(starts.every(call => call.args.cropTest === undefined))
    assert.equal(starts.length, 4); assert.equal(new Set(starts.map(call => call.args.operationId)).size, 1)
    assert.deepEqual(starts[1].args.source, { kind: 'local', files: [{ path: 'C:/isolated/source.png', name: 'source.png' }] })
    assert.deepEqual(starts[1].args.imageRoute, { imageProvider: 'visual-curator-openai', imageSourceId: 'key-one', imageModel: 'gpt-image-2' })
    assert.equal('styleId' in starts[1].args, false); assert.equal('sourceRunId' in starts[1].args, false)
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert(button(zh.directCropAddImages), 'The empty batch projection keeps the import entry reachable')
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => menuItem(zh.directCropGallery).click())
    assert(pendingGallery && !pendingGallery.aborted)
    await act(async () => button(zh.close).click())
    assert.equal(pendingGallery.aborted, true)
    assert(calls.every(call => call.operation.startsWith('direct-crop-') || call.operation === 'wallpaper-options' || call.operation === 'crop-test-options'))
    const chooserExpected=JSON.parse(await readFile(new URL('./fixtures/direct-crop-dialog-controls.expected.json',import.meta.url),'utf8')).gallery
    configuration.limits.maxImportFiles=2
    actions.referenceState=async()=>{throw new Error('Direct selection must not request training membership')}
    actions.startGalleryReferences=async()=>{throw new Error('Direct selection must not import training references')}
    actions.galleryRead=async operation=>operation==='gallery-collections'?{items:[{id:'collection',title:'Test originals',totalPhotos:3}],nextCursor:null}:{items:[1,2,3].map(n=>({id:'photo-'+n,title:'Original '+n,width:1000,height:1500,referenceUrl:'https://unsplash.com/photos/photo-'+n,thumbnailUrl:'https://images.unsplash.com/photo-'+n,photographer:'Fixture'})),nextCursor:null}
    await act(async()=>button(zh.directCropAddImages).click())
    await act(async()=>menuItem(zh.directCropGallery).click())
    assert(document.querySelector('.vc-gallery-reference-modal'))
    await act(async()=>[...document.querySelectorAll('.vc-gallery-folder')].find(e=>e.textContent.includes('Test originals')).click())
    const inputs=()=>[...document.querySelectorAll('.vc-gallery-photos figcaption input[type="checkbox"]')]
    assert.equal(inputs().length,3)
    const all=document.querySelector('.vc-gallery-selection-actions input[type="checkbox"]')
    await act(async()=>all.click());assert.equal(all.checked,true);assert.equal(inputs()[0].checked,true);assert.equal(inputs()[1].checked,true)
    assert.equal(inputs()[2].disabled,true)
    await act(async()=>inputs()[0].click());await act(async()=>inputs()[2].click())
    const chosenButton=()=>[...document.querySelectorAll(".vc-gallery-reference-footer button")].find(e=>e.textContent.startsWith(zh.directCropChooseOriginals))
    assert.equal(chosenButton().disabled,false)
    await act(async()=>chosenButton().click())
    assert.equal(document.querySelector('.vc-gallery-reference-modal'),null)
    assert.deepEqual([...document.querySelectorAll('.vc-direct-file > span')].map(e=>e.textContent),chooserExpected.selectedTitles)
    assert.equal(calls.filter(call=>call.operation==='direct-crop-start').length,4)
    await act(async()=>button(zh.cancel).click())
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('appending folders keeps the import draft and accepts more originals than one processing batch', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui)
  const configuration = { ...imageConfig, ownerScopeId: 'folder-test', revision: 'folder-test', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 4, maxImportBytes: 20 * 1024 * 1024, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const file = name => ({ path: 'C:/isolated/' + name, name, size: 1024, readable: true })
  const late = Promise.withResolvers(), requests = []
  const replies = [
    { files: [file('one.png'), file('two.jpg')] },
    { files: [file('one.png'), file('three.webp')] },
    { files: [file('four.png'), file('five.png')] },
    { files: [file('four.png')] },
    { files: [], cancelled: true },
    late.promise,
  ]
  const actions = {
    directScope: () => 'folder-test',
    directCrop: async operation => operation === 'direct-crop-list' ? { batches: [], total: 0 } : imageOptions,
    pickLocalReferences: async (kind, signal) => { requests.push({ kind, signal }); return replies.shift() },
  }
  const click = async (label, selector = 'button') => act(async () => [...document.querySelectorAll(selector)].find(element => element.textContent === label || element.getAttribute('aria-label') === label).click())
  const selectedNames = () => [...document.querySelectorAll('.vc-direct-file > span')].map(element => element.textContent)
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await click(zh.directCropAddImages)
    await click(zh.directCropLocalFolders, '[role="menuitem"]')
    assert.deepEqual(selectedNames(), ['one.png', 'two.jpg'])
    const name = document.querySelector('.vc-direct-name input').value
    await click(zh.directCropAddLocalFolders)
    await click(zh.directCropAddLocalFolders)
    assert.deepEqual(selectedNames(), ['one.png', 'two.jpg', 'three.webp', 'four.png', 'five.png'])
    assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropQueueHint))
    await click(zh.directCropAddLocalFiles)
    await click(zh.directCropAddLocalFiles)
    assert.deepEqual(selectedNames(), ['one.png', 'two.jpg', 'three.webp', 'four.png', 'five.png'])
    assert.equal(document.querySelector('.vc-direct-name input').value, name)
    await click(zh.directCropAddLocalFolders)
    assert(document.querySelector('[role="dialog"] [role="status"]').textContent.includes(zh.directCropReadingLocal))
    await click(zh.cancel)
    assert.equal(requests.at(-1).signal.aborted, true)
    await act(async () => late.resolve({ files: [file('late.png')] }))
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.deepEqual(requests.map(({ kind }) => kind), ['folders', 'folders', 'folders', 'file', 'file', 'folders'])
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('67 local originals enter bounded requests in order and a failed request leaves the following groups queued', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui)
  const configuration = { ...imageConfig, ownerScopeId: 'bulk-import-test', revision: 'bulk-import-test', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 20 * 1024 * 1024, maxClientRequestBytes: 4096, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const originals = Array.from({ length: 67 }, (_, index) => ({
    path: 'C:/isolated/' + (index < 30 ? '' : '测试目录/'.repeat(30)) + index + '.png',
    name: index + '.png',
  }))
  const starts = [], first = Promise.withResolvers()
  const actions = {
    directScope: () => 'bulk-import-test',
    pickLocalReferences: async () => ({ files: originals }),
    directCrop: async (operation, args) => {
      if (operation === 'direct-crop-list') return { batches: [], total: 0 }
      if (operation === 'wallpaper-options') return imageOptions
      assert.equal(operation, 'direct-crop-start')
      starts.push(args)
      if (starts.length === 1) await first.promise
      if (starts.length === 2) throw new Error('One isolated group failed to import')
      return { runId: 'accepted-' + starts.length }
    },
  }
  const click = async label => act(async () => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label).click())
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await click(zh.directCropLocalFolders)
    assert.equal(document.querySelectorAll('.vc-direct-file').length, 67)
    await click(zh.directCropStart)
    assert.equal(starts.length, 1)
    assert(document.querySelector('[data-admission-state="queued"]').textContent.includes(zh.directCropQueued))
    await act(async () => first.resolve())
    assert.equal(starts[0].source.files.length, 30)
    assert(starts.length > 3, 'Long Unicode paths reach the request byte limit before the per-group image count')
    assert.deepEqual(starts.flatMap(args => args.source.files), originals)
    for (const [index, args] of starts.entries()) {
      assert(args.source.files.length <= configuration.limits.maxImportFiles)
      assert(Buffer.byteLength(JSON.stringify({ operation: 'direct-crop-start', args })) <= configuration.limits.maxClientRequestBytes)
      assert(args.name.endsWith(`(${index + 1}/${starts.length})`))
    }
    const failedOperation = starts[1].operationId
    await click(zh.retry)
    assert.equal(starts.at(-1).operationId, failedOperation)
    assert.deepEqual(starts.at(-1).source, starts[1].source)
  } finally {
    first.resolve()
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('server selection confirms generation settings before admission and shows page progress through retry', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), calls = []
  const first = Promise.withResolvers(), retry = Promise.withResolvers()
  let accepted = false
  const options = { ...imageOptions, providers: imageOptions.providers.map(provider => provider.id === 'autoflow-codex' ? { ...provider, sources: [{ id: 'fixture-account', name: 'Fixture account', available: true }] } : provider) }
  const configuration = { ...imageConfig, ownerScopeId: 'server-confirmation', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 20, maxImportBytes: 20 * 1024 * 1024, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'server-confirmation', saveCredential: async () => {}, directCrop: async (operation, args, signal) => {
    calls.push({ operation, args, signal })
    if (operation === 'wallpaper-options') return options
    if (operation === 'crop-test-options') return { workspaces: [{ id: 'default', title: 'Default', path: 'D:/default' }], defaultWorkspaceId: 'default', models: [] }
    if (operation === 'direct-crop-list') return { batches: [], total: 0, imports: accepted ? [{ runId: 'server-admission', name: args.name || 'Server originals', status: 'importing', saved: 0, total: 1, receivedBytes: 1024 }] : [] }
    if (operation === 'server-queue-read') return { settings: { baseUrl: 'https://api.example', allowedMediaOrigins: ['https://images.example'] }, snapshotId: 'server-snapshot', pendingKnown: true, total: 1, items: [{ id: '69671', name: 'server-original.png', serverPending: true, imported: false, phase: 'waiting' }] }
    if (operation === 'server-queue-start') return calls.filter(call => call.operation === operation).length === 1 ? first.promise : retry.promise
    throw Error('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const menuItem = label => [...document.querySelectorAll('[role="menuitem"]')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => menuItem(zh.serverQueue).click())
    await act(async () => document.querySelector('.vc-server-table tbody input[type="checkbox"]').click())
    await act(async () => button(zh.directCropChooseOriginals).click())
    assert.equal(document.querySelector('.vc-server-modal'), null)
    assert(document.querySelector('.vc-direct-import-modal'))
    assert.deepEqual([...document.querySelectorAll('.vc-direct-file > span')].map(item => item.textContent), expected.serverConfirmation.selectedNames)
    assert.equal(calls.filter(call => call.operation === 'server-queue-start').length, 0)
    await act(async () => document.querySelector('button[aria-label="' + zh.imageGenerationAccount + '"]').click())
    await act(async () => menuItem('Fixture account').click())
    await act(async () => document.querySelector('button[aria-label="' + zh.wallpaperImageModel + '"]').click())
    await act(async () => menuItem('GPT Image').click())
    await act(async () => button(zh.serverStart).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert(document.querySelector('.vc-direct-batch-table [data-import-admission]')); assert.equal(document.querySelector('.vc-direct-import-progress'), null)
    const request = calls.find(call => call.operation === 'server-queue-start')
    assert.deepEqual(request.args.ids, expected.serverConfirmation.ids)
    assert.deepEqual(request.args.imageRoute, expected.serverConfirmation.imageRoute)
    assert.equal(request.args.snapshotId, 'server-snapshot')
    assert.equal(request.signal.aborted, false)
    await act(async () => first.reject(new Error('Isolated admission failure')))
    assert.equal(document.querySelector('.vc-direct-import-modal'), null)
    assert.equal(document.querySelector('.vc-direct-admission-message').textContent, expected.startError)
    await act(async () => button(zh.directCropEditImport).click())
    assert(document.querySelector('.vc-direct-import-modal'))
    await act(async () => document.querySelector('.vc-direct-import-modal button[aria-label="' + zh.close + '"]').click())
    assert.equal(document.querySelector('.vc-direct-import-modal'), null, 'The explicit close button always dismisses the failed confirmation')
    await act(async () => button(zh.directCropEditImport).click())
    await act(async () => button(zh.cancel).click())
    assert.equal(document.querySelector('.vc-direct-import-modal'), null, 'Cancel also dismisses an edited failed admission')
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 1, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    assert.equal(document.querySelector('.vc-direct-import-modal'), null)
    await act(async () => button(zh.retry).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    const retried = calls.filter(call => call.operation === 'server-queue-start').at(-1)
    assert.deepEqual(retried.args, request.args)
    assert.equal(request.args.workspaceId, 'default')
    accepted = true
    await act(async () => retry.resolve({ runId: 'server-admission' }))
    assert(document.querySelector('[data-server-import="server-admission"]')); assert.equal(document.querySelector('[data-import-admission]'), null, 'The saved row replaces its temporary admission row')
    assert.equal(document.querySelector('.vc-direct-header-progress'), null)
    assert.equal(document.querySelector('.vc-direct-import-progress'), null)
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.equal(calls.some(call => call.operation === 'direct-crop-start'), false)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('batch table confirms removal, retains unknown outcomes for retry and ignores late list replies',async()=>{
 const keys=['window','document','HTMLElement', 'HTMLButtonElement', 'MutationObserver','IS_REACT_ACT_ENVIRONMENT'],old=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),dom=new JSDOM('<div id="root"></div>',{url:'https://isolated.example/',pretendToBeVisual:true})
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true})
 const rendered=createRoot(document.getElementById('root')),Page=createDirectCropPage(React,ui),expected=JSON.parse(await readFile(new URL('./fixtures/direct-crop-batches.expected.json',import.meta.url),'utf8'))
 const rows=expected.batches.map((row,index)=>({...row,directCrop:true,removable:['completed','failed','cancelled'].includes(row.status),kind:'crop',origin:'local',createdAt:'2026-11-10T00:00:00Z',taskBrief:row.name,matched:2,unavailable:false,images:[],wallpaper:{runId:row.runId+'-latest',status:row.status,total:2,planned:2,rendered:1,reviewed:1,passed:1,attention:index===1?0:1,budgetStopped:false,counts:{passed:1}}}))
 const calls=[],hidden=new Set();let hold=false,late,loseReply=true
 const configuration={...imageConfig, ownerScopeId: 'batch-table-fixture',visionConfigured:true,limits:{pageSize:20,maxImportFiles:30,maxImportBytes:20*1024*1024,pollIntervalMs:60000,deadlineMs:10000},source:{unsplash:{accounts:[]}}}
 const actions={directScope:()=> 'batch-table-fixture',directCrop:async(operation,args)=>{calls.push({operation,args});if(operation==='direct-crop-list'){if(hold){hold=false;return new Promise(resolve=>{late=resolve})}const batches=rows.filter(row=>!hidden.has(row.runId));return {batches,total:batches.length}}if(operation==='direct-crop-delete'){hidden.add(args.runId);if(loseReply){loseReply=false;throw new Error('Isolated receipt loss after commit')}return {runId:args.runId,deleted:true}}throw new Error('Unexpected operation: '+operation)}}
 const button=text=>[...document.querySelectorAll('button')].find(e=>e.textContent===text),remove=row=>document.querySelector('button[aria-label="'+zh.directCropDelete+' '+row.name+'"]')
 try{
  await act(async()=>rendered.render(React.createElement(Page,{ visible: true, refreshKey: 0,configuration,actions,t:key=>zh[key],onManageAccounts(){},onManageAccounts(){}})))
  assert.equal(document.querySelectorAll('.vc-direct-batch-table tbody tr[data-run-id]').length,3)
  assert.deepEqual([...document.querySelectorAll('.vc-direct-batch-table th')].map(e=>e.textContent),expected.columns)
  assert.equal(document.querySelector('.vc-direct-batch-delete').closest('.vc-direct-batch-open'),null)
  assert.equal(remove(rows[1]).disabled,true);assert.equal(remove(rows[2]).disabled,true)
  assert.equal(document.querySelectorAll('.vc-direct-batch')[2].querySelector('.vc-direct-batch-state').textContent,zh.paused)
  await act(async()=>remove(rows[0]).click())
  assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropDeleteHint));assert(!document.querySelector('.vc-direct-flow'))
  assert.equal(calls.filter(c=>c.operation==='direct-crop-delete').length,0)
  await act(async()=>button(zh.cancel).click());assert.equal(document.querySelector('[role="dialog"]'),null)
  hold=true;await act(async () => rendered.render(React.createElement(Page,{ visible: true, refreshKey: 1,configuration,actions,t:key=>zh[key],onManageAccounts(){},onManageAccounts(){}})));assert(late)
  await act(async()=>remove(rows[0]).click());await act(async()=>button(zh.directCropDeleteConfirm).click())
  assert(document.querySelector('[role="alert"]').textContent.includes(zh.directCropDeleteError));assert.equal(button(zh.directCropDeleteConfirm).disabled,false)
  await act(async()=>button(zh.directCropDeleteConfirm).click())
  const deletions=calls.filter(c=>c.operation==='direct-crop-delete');assert.equal(deletions.length,2);assert.equal(deletions[0].args.operationId,deletions[1].args.operationId)
  assert.equal(document.querySelector('[role="dialog"]'),null)
  await act(async()=>late({batches:rows,total:rows.length}));await act(async () => rendered.render(React.createElement(Page,{ visible: true, refreshKey: 1,configuration,actions,t:key=>zh[key],onManageAccounts(){},onManageAccounts(){}})))
  assert.deepEqual([...document.querySelectorAll('.vc-direct-batch-name')].map(e=>e.textContent),expected.remainingNames)
  assert.equal(calls.filter(c=>c.operation==='direct-crop-start').length,0)
 }finally{await act(async()=>rendered.unmount());dom.window.close();for(const key of keys){const descriptor=old.get(key);if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}}
})


test('bulk table removal confirms all pages, excludes later batches and retries an unknown receipt without repeating other deletions',async()=>{
 const keys=['window','document','HTMLElement', 'HTMLButtonElement', 'MutationObserver','IS_REACT_ACT_ENVIRONMENT'],old=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),dom=new JSDOM('<div id="root"></div>',{url:'https://isolated.example/',pretendToBeVisual:true})
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true})
 const rendered=createRoot(document.getElementById('root')),Page=createDirectCropPage(React,ui),expected=JSON.parse(await readFile(new URL('./fixtures/direct-crop-batches.expected.json',import.meta.url),'utf8')).bulk
 const row=(id,status='completed')=>({runId:'batch-'+id,name:'Batch '+id.toUpperCase(),directCrop:true,removable:['completed','failed','cancelled'].includes(status),kind:'crop',origin:'local',status,createdAt:'2026-11-10T00:00:00Z',taskBrief:'Batch '+id,matched:1,unavailable:false,images:[],wallpaper:{runId:'wallpaper-'+id,status,total:1,planned:1,rendered:1,reviewed:1,passed:status==='completed'?1:0,attention:status==='completed'?0:1,budgetStopped:false,counts:{passed:status==='completed'?1:0}}})
 const rows=[row('a'),{...row('b','cancelled'),removable:false},row('c'),row('d','paused'),row('e')],hidden=new Set(),calls=[]
 let loseReply=true,listChanged=false
 const configuration={...imageConfig, ownerScopeId: 'bulk-table-fixture',visionConfigured:true,limits:{pageSize:2,maxImportFiles:30,maxImportBytes:20*1024*1024,pollIntervalMs:60000,deadlineMs:10000},source:{unsplash:{accounts:[]}}}
 const actions={directScope:()=> 'bulk-table-fixture',directCrop:async(operation,args,signal)=>{
  signal?.throwIfAborted();calls.push({operation,args})
  if(operation==='direct-crop-list'){
   const available=rows.filter(row=>!hidden.has(row.runId)),offset=args.offset??0
   return {batches:available.slice(offset,offset+2),total:available.length+(listChanged&&offset===2?1:0),...(offset+2<available.length?{nextOffset:offset+2}:{})}
  }
  if(operation==='direct-crop-delete'){
   assert(!['batch-b','batch-d','batch-f'].includes(args.runId),'Running, paused and later batches must not be submitted for deletion')
   hidden.add(args.runId)
   if(args.runId==='batch-c'&&loseReply){loseReply=false;throw new Error('Isolated receipt lost after commit')}
   return {runId:args.runId,deleted:true}
  }
  throw new Error('Unexpected operation '+operation)
 }}
 const button=text=>[...document.querySelectorAll('button')].find(e=>e.textContent===text)
 const checkbox=()=>document.querySelector('.vc-direct-table-toolbar input[type="checkbox"]')
 const summary=()=>[...document.querySelectorAll('.vc-direct-delete-summary strong')].map(e=>Number(e.textContent))
 try{
  await act(async()=>rendered.render(React.createElement(Page,{ visible: true, refreshKey: 0,configuration,actions,t:key=>zh[key],onManageAccounts(){},onManageAccounts(){}})))
  assert.equal(document.querySelectorAll('.vc-direct-batch-table tbody tr').length,2)
  await act(async()=>checkbox().click())
  assert.equal(document.querySelectorAll('.vc-direct-batch-table tbody input:checked').length,2)
  await act(async()=>button(zh.directCropDeleteSelected).click());assert.deepEqual(summary(),[2,1,1])
  await act(async()=>button(zh.cancel).click())
  assert.equal(calls.filter(c=>c.operation==='direct-crop-delete').length,0)
  listChanged=true
  await act(async()=>button(zh.directCropDeleteAll).click())
  assert.equal(document.querySelector('[role="dialog"]'),null)
  assert.equal(document.querySelector('[role="alert"]').textContent,zh.directCropListChanged)
  assert.equal(calls.filter(c=>c.operation==='direct-crop-delete').length,0)
  listChanged=false
  const from=calls.length
  await act(async()=>button(zh.directCropDeleteAll).click())
  assert.deepEqual(calls.slice(from).map(c=>c.args.offset),[0,2,4,0])
  assert.deepEqual(summary(),[5,3,2]);assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropDeleteAllHint))
  assert(document.querySelector('.vc-direct-delete-explanation').textContent.includes(zh.directCropDeleteHint))
  assert.equal(document.querySelector('.vc-direct-delete-records h3').textContent,zh.directCropDeleteListTitle)
  assert.equal(document.querySelectorAll('.vc-direct-delete-list li').length,2)
  assert.equal(document.querySelectorAll('.vc-direct-delete-list li[data-retained]').length,1)
  assert.equal(calls.filter(c=>c.operation==='direct-crop-delete').length,0)
  rows.push(row('f'))
  await act(async()=>button(zh.directCropDeleteConfirm).click())
  assert.deepEqual(calls.filter(c=>c.operation==='direct-crop-delete').map(c=>c.args.runId),['batch-a','batch-c'])
  assert(document.querySelector('[role="dialog"]'));assert(document.querySelector('[role="alert"]').textContent.includes(zh.directCropDeleteError))
  assert.equal(button(zh.directCropDeleteConfirm).disabled,false)
  await act(async()=>button(zh.directCropDeleteConfirm).click())
  const deletions=calls.filter(c=>c.operation==='direct-crop-delete')
  assert.deepEqual(deletions.map(c=>c.args.runId),expected.deletionIds)
  assert.equal(deletions[1].args.operationId,deletions[2].args.operationId)
  assert.equal(document.querySelector('[role="dialog"]'),null)
  assert.equal(document.querySelector('.vc-direct-delete-notice').textContent,expected.summary)
  assert.deepEqual(rows.filter(row=>!hidden.has(row.runId)).map(row=>row.runId),expected.retainedIds)
  await act(async()=>button(zh.directCropLoadMore).click())
  assert.deepEqual([...document.querySelectorAll('.vc-direct-batch-table tbody tr')].map(e=>e.dataset.runId),expected.retainedIds)
 }finally{await act(async()=>rendered.unmount());dom.window.close();for(const key of keys){const descriptor=old.get(key);if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}}
})

test('explicit bulk stop and delete keeps its confirmed scope, waits for receipts and retains failures for retry', async () => {
 const keys=['window','document','HTMLElement','HTMLButtonElement','MutationObserver','IS_REACT_ACT_ENVIRONMENT'],old=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),dom=new JSDOM('<div id="root"></div>',{url:'https://isolated.example/',pretendToBeVisual:true})
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,HTMLButtonElement:dom.window.HTMLButtonElement,MutationObserver:dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true})
 const rendered=createRoot(document.getElementById('root')),Page=createDirectCropPage(React,ui),expected=JSON.parse(await readFile(new URL('./fixtures/direct-crop-batches.expected.json',import.meta.url),'utf8')).stopDelete
 const row=(id,status)=>({runId:'batch-'+id,name:'Batch '+id.toUpperCase(),directCrop:true,removable:status==='completed',kind:'crop',origin:'local',status,createdAt:'2026-11-23T00:00:00Z',taskBrief:'Batch '+id,matched:1,unavailable:false,images:[]})
 const rows=[row('a','completed'),row('b','running'),row('c','paused'),row('d','pausing')],hidden=new Set(),calls=[],first=Promise.withResolvers()
 let stopFailure=true
 const configuration={...imageConfig, ownerScopeId: 'bulk-stop-delete-fixture',visionConfigured:true,limits:{pageSize:2,maxImportFiles:30,maxImportBytes:20*1024*1024,pollIntervalMs:60000,deadlineMs:10000},source:{unsplash:{accounts:[]}}}
 const actions={directScope:()=> 'bulk-stop-delete-fixture',directCrop:async(operation,args,signal)=>{
  signal?.throwIfAborted();calls.push({operation,args})
  if(operation==='direct-crop-list'){
   const available=rows.filter(row=>!hidden.has(row.runId)),offset=args.offset??0
   return {batches:available.slice(offset,offset+2),total:available.length,...(offset+2<available.length?{nextOffset:offset+2}:{})}
  }
  if(operation==='direct-crop-stop-delete'){
   assert.equal(args.stopActive,true)
   assert(!args.runIds.includes('batch-later'))
   await first.promise
   return {results:args.runIds.map(runId=>{
    if(runId==='batch-b'&&stopFailure)return {runId,deleted:false,error:{code:'constraint-conflict',stage:'direct-crop-delete-stop'}}
    hidden.add(runId)
    return {runId,deleted:true}
   })}
  }
  throw new Error('Unexpected operation '+operation)
 }}
 const button=text=>[...document.querySelectorAll('button')].find(element=>element.textContent===text)
 try{
  await act(async()=>rendered.render(React.createElement(Page,{ visible: true, refreshKey: 0,configuration,actions,t:key=>zh[key],onManageAccounts(){},onManageAccounts(){}})))
  await act(async()=>button(zh.directCropDeleteAll).click())
  assert(document.querySelector('[role="dialog"]').textContent.includes(zh.directCropDeleteStopHint))
  assert.equal(button(zh.directCropDeleteConfirm).disabled,false)
  assert.equal(button(zh.directCropDeleteStopConfirm).disabled,false)
  assert.equal(calls.filter(call=>call.operation==='direct-crop-stop-delete').length,0)
  rows.push(row('later','running'))
  await act(async()=>button(zh.directCropDeleteStopConfirm).click())
  assert.equal(button(zh.directCropDeleteStopping).disabled,true)
  assert.equal(button(zh.directCropDeleteConfirm).disabled,true)
  assert.equal(button(zh.cancel).disabled,true)
  assert.equal(hidden.size,0)
  await act(async()=>first.resolve())
  const deletions=calls.filter(call=>call.operation==='direct-crop-stop-delete')
  assert.deepEqual(deletions.flatMap(call=>call.args.runIds),expected.initialDeletionIds)
  assert.equal(document.querySelector('[role="alert"]').textContent,zh.directCropDeleteStopFailed)
  assert.equal(document.querySelector('.vc-direct-delete-failures').textContent,'Batch B · '+zh.directCropDeleteStopFailed)
  assert.equal(button(zh.directCropDeleteConfirm).disabled,true)
  assert.equal(button(zh.directCropDeleteStopConfirm).disabled,false)
  assert.deepEqual(rows.filter(row=>!hidden.has(row.runId)).map(row=>row.runId),expected.retainedAfterFailure)
  stopFailure=false
  await act(async()=>button(zh.directCropDeleteStopConfirm).click())
  const retried=calls.filter(call=>call.operation==='direct-crop-stop-delete')
  assert.deepEqual(retried.flatMap(call=>call.args.runIds),[...expected.initialDeletionIds,'batch-b'])
  assert.equal(retried[0].args.operationId,retried[1].args.operationId)
  assert.equal(document.querySelector('[role="dialog"]'),null)
  assert.equal(document.querySelector('.vc-direct-delete-notice').textContent,expected.summary)
  assert.deepEqual(rows.filter(row=>!hidden.has(row.runId)).map(row=>row.runId),['batch-later'])
 }finally{first.resolve();await act(async()=>rendered.unmount());dom.window.close();for(const key of keys){const descriptor=old.get(key);if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}}
})

test('server connection opens separately and pending-list loads retain receipts after failure', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/server-queue-client.expected.json', import.meta.url), 'utf8'))
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
  // React DOM loads before JSDOM in this file, so its legacy input observer needs DOM event aliases.
  dom.window.HTMLElement.prototype.attachEvent = function (name, listener) { this.addEventListener(name.slice(2), listener) }
  dom.window.HTMLElement.prototype.detachEvent = function (name, listener) { this.removeEventListener(name.slice(2), listener) }
  const rendered = createRoot(document.getElementById('root')), Queue = createServerQueue(React, ui), calls = [], selections = []
  let resolvePull, rejectPull, failConfiguration = true
  const view = { settings: { baseUrl: 'https://api.example', auth: { kind: 'credential', ref: 'EXISTING_TOKEN' }, allowedMediaOrigins: ['https://images.example'] }, snapshotId: 'saved-list', total: 6, items: [{ id: '69670', name: 'first.jpg', imported: true, runId: 'first', phase: 'approved', transfer: { status: 'unknown' } }, { id: '69674', name: 'second.jpg', imported: true, runId: 'second', phase: 'approved', transfer: { status: 'uploaded', current: true } }] }
  const invoke = async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'server-queue-read') return view
    if (operation === 'server-queue-pull') return new Promise((resolve, reject) => { resolvePull = resolve; rejectPull = reject })
    if (operation === 'server-queue-configure') { if (failConfiguration) throw { code: 'source-protocol-error' }; return { ...view, settings: args } }
    throw Error('Unexpected isolated operation: ' + operation)
  }
  const button = (text, root = document) => [...root.querySelectorAll('button')].find(element => element.textContent === text || element.getAttribute('aria-label') === text)
  const dialogs = () => [...document.querySelectorAll('[role="dialog"]')]
  try {
    await act(async () => rendered.render(React.createElement(React.StrictMode, null, React.createElement(Queue, { ready: true, invoke, t: key => zh[key], pollMs: 60000, limit: 20, onClose() {}, onStarted() { throw Error('Must not start image work') }, onSelected(value) { selections.push(value) } }))))
    assert.equal(dialogs().length, 1)
    await act(async () => [...document.querySelectorAll('button[aria-pressed]')].find(element => element.textContent.trim().startsWith(zh.serverFilterAll)).click())
    await act(async () => button(zh.serverSettings).click())
    assert.deepEqual(dialogs().map(dialog => dialog.getAttribute('aria-label')), fixture.dialogs)
    assert.equal(document.querySelector('.vc-server-modal .vc-server-settings'), null)
    assert(document.querySelector('.vc-server-settings-modal textarea'))
    await act(async () => document.querySelector('button[aria-label="' + zh.serverAuth + '"]').click())
    assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent), fixture.authenticationChoices)
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.serverPostman).click())
    assert(document.querySelector('.vc-server-settings-modal').textContent.includes(zh.serverAuthPath))
    await act(async () => button(zh.cancel, dialogs().at(-1)).click())
    assert.equal(dialogs().length, 1)
    await act(async () => button(zh.serverSettings).click())
    assert.equal(document.querySelector('button[aria-label="' + zh.serverAuth + '"]').textContent, zh.serverCredential)
    await act(async () => button(zh.serverSave, dialogs().at(-1)).click())
    assert.equal(dialogs().length, 2)
    assert.equal(dialogs().at(-1).querySelector('[role="alert"]').textContent, zh.serverProtocolError)
    failConfiguration = false
    await act(async () => button(zh.serverSave, dialogs().at(-1)).click())
    assert.equal(dialogs().length, 1)
    assert.deepEqual(calls.filter(call => call.operation === 'server-queue-configure').map(call => call.args.auth), [{ kind: 'credential', ref: 'EXISTING_TOKEN' }, { kind: 'credential', ref: 'EXISTING_TOKEN' }])
    await act(async () => button(zh.serverPull).click())
    assert.equal(document.querySelector('.vc-server-table').getAttribute('aria-busy'), 'true')
    assert(document.querySelector('.vc-server-table .vc-skeleton-fill'))
    assert.equal(button(zh.serverPull).disabled, true)
    await act(async () => rejectPull({ code: 'source-protocol-error' }))
    assert.equal(document.querySelector('.vc-server-table').getAttribute('aria-busy'), null)
    assert.equal(document.querySelector('.vc-server-table .vc-skeleton-fill'), null)
    const receipts = () => [...document.querySelectorAll('.vc-server-table tbody tr')].map(row => ({ id: row.querySelector('.vc-server-file small').textContent, upload: row.cells[3].textContent, completed: row.cells[2].textContent === zh.serverCompleted, selectable: !row.querySelector('input').disabled, actions: [...row.querySelectorAll('button')].map(button => button.textContent) }))
    assert.deepEqual(receipts(), fixture.retainedReceipts)
    await act(async () => button(zh.serverPull).click())
    assert.equal(document.querySelector('.vc-server-table').getAttribute('aria-busy'), 'true')
    await act(async () => resolvePull(view))
    assert.deepEqual(receipts(), fixture.retainedReceipts)
    assert.equal(document.querySelector('[role="alert"]'), null)
    assert(calls.every(call => ['server-queue-read', 'server-queue-pull', 'server-queue-configure'].includes(call.operation)))
    view.items = fixture.selectionStates.map(({ completed, ...row }) => ({ ...row, name: row.id + '.png', imported: true, serverPending: false }))
    await act(async () => button(zh.serverPull).click())
    await act(async () => resolvePull(view))
    const rows = [...document.querySelectorAll('.vc-server-table tbody tr')]
    assert.deepEqual(rows.map(row => row.querySelector('input').disabled), [false, false, false, false, false, false, false, false, false, false, true])
    assert.deepEqual(rows.map(row => row.cells[2].textContent === zh.serverCompleted), [false, false, false, false, false, false, false, false, false, false, true])
    await act(async () => document.querySelector('.vc-server-table thead input').click())
    await act(async () => button(zh.directCropChooseOriginals).click())
    assert.deepEqual(selections[0].photos.map(photo => photo.id), ['81', '82', '83', '84', '85', '86', '87', '88', '89', '90'])
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})


test('server scrolling appends once and select all finishes pagination before selecting, retaining rows after a failed page', async () => {
  const expected = JSON.parse(await readFile(new URL('./fixtures/server-queue-client.expected.json', import.meta.url), 'utf8')).pagination
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Queue = createServerQueue(React, ui), requests = [], calls = [], selections = [], rowCounts = []
  const page = loaded => ({ settings: { baseUrl: 'https://api.example', auth: { kind: 'credential', ref: 'EXISTING' }, allowedMediaOrigins: ['https://images.example'] }, pendingKnown: true, snapshotId: 'page-' + loaded, total: 65, pagination: { loaded, hasMore: loaded < 65 }, items: Array.from({ length: loaded }, (_, index) => ({ id: String(index + 1), name: 'image-' + (index + 1), imported: false, serverPending: true, phase: 'waiting' })) })
  let view = page(20)
  const invoke = async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'server-queue-read') return view
    if (operation === 'server-queue-pull') return new Promise((resolve, reject) => requests.push({ resolve, reject }))
    throw Error('Unexpected pagination operation')
  }
  const props = { ready: true, invoke, t: key => zh[key], pollMs: 60000, limit: 30, onClose() {}, onStarted() { throw Error('Must not start image work') }, onSelected(value) { selections.push(value) } }
  const rows = () => [...document.querySelectorAll('.vc-server-table tbody tr')]
  const all = () => document.querySelector('.vc-server-table thead input')
  try {
    await act(async () => rendered.render(React.createElement(Queue, props)))
    rowCounts.push(rows().length)
    await act(async () => rows()[0].querySelector('input').click())
    const scroller = document.querySelector('.vc-server-table-scroll')
    for (const [key, value] of Object.entries({ clientHeight: 500, scrollHeight: 1500, scrollTop: 1200 })) Object.defineProperty(scroller, key, { value, configurable: true })
    await act(async () => { for (let count = 0; count < 5; count++) scroller.dispatchEvent(new dom.window.Event('scroll')) })
    assert.equal(requests.length, 1, 'Repeated bottom events share the active page request')
    assert.equal(rows().length, 20)
    assert.equal(document.querySelector('.vc-server-table .vc-skeleton-fill'), null)
    await act(async () => requests.shift().resolve(view = page(40)))
    rowCounts.push(rows().length)
    assert.equal(rows()[0].querySelector('input').checked, true)
    await act(async () => all().click())
    await act(async () => requests.shift().resolve(view = page(60)))
    assert(document.body.textContent.includes(zh.serverSelectingAll.replace('{loaded}', '60').replace('{total}', '65')))
    await act(async () => requests.shift().reject({ code: 'remote-timeout' }))
    rowCounts.push(rows().length)
    assert.equal(rows().filter(row => row.querySelector('input').checked).length, 1, 'A failed full load keeps the earlier explicit selection')
    assert(document.querySelector('[role="alert"]'))
    await act(async () => all().click())
    await act(async () => requests.shift().resolve(view = page(65)))
    rowCounts.push(rows().length)
    assert.equal(all().checked, true)
    assert.equal(rows().filter(row => row.querySelector('input').checked).length, expected.selected)
    assert(document.body.textContent.includes(zh.serverNeedSelection.replace('{count}', '30')))
    assert.equal([...document.querySelectorAll('button')].find(button => button.textContent === zh.directCropChooseOriginals).disabled, true)
    await act(async () => rendered.render(React.createElement(Queue, { ...props, limit: 100 })))
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === zh.directCropChooseOriginals).click())
    assert.equal(selections[0].photos.length, expected.selected)
    assert.deepEqual(rowCounts, expected.loadedRows)
    assert.equal(calls.filter(call => call.operation === 'server-queue-pull').length, expected.pageRequests)
    assert(calls.filter(call => call.operation === 'server-queue-pull').every(call => call.args.next === true))
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('All loads 376 server rows without selecting them and can continue an active scroll request', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']
  const old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root'))
  const Queue = createServerQueue(React, ui)
  const requests = []
  const records = Array.from({ length: 376 }, (_, index) => ({
    id: String(index + 1), name: 'image-' + (index + 1), imported: false, serverPending: true,
    ...(index === 375 ? { phase: 'approved', transfer: { status: 'uploaded', current: true } } : { phase: 'waiting' }),
  }))
  const page = loaded => ({
    settings: { baseUrl: 'https://api.example', auth: { kind: 'credential', ref: 'EXISTING' }, allowedMediaOrigins: ['https://images.example'] },
    snapshotId: 'same-list', pendingKnown: true, total: 376, pagination: { loaded, hasMore: loaded < 376 }, items: records.slice(0, loaded),
  })
  const view = page(80)
  const invoke = async (operation, args) => {
    if (operation === 'server-queue-read') return view
    assert.equal(operation, 'server-queue-pull')
    assert.deepEqual(args, { next: true })
    return new Promise((resolve, reject) => requests.push({ resolve, reject }))
  }
  const rows = () => [...document.querySelectorAll('.vc-server-table tbody tr')]
  const allTab = () => [...document.querySelectorAll('.vc-server-filters button')].find(button => button.textContent.startsWith(zh.serverFilterAll))
  const checked = () => document.querySelectorAll('.vc-server-table tbody input:checked').length
  try {
    await act(async () => rendered.render(React.createElement(Queue, {
      ready: true, invoke, t: key => zh[key], pollMs: 60000, limit: 400,
      onClose() {}, onStarted() { assert.fail('Must not start image work') }, onSelected() { assert.fail('Must not import images') },
    })))
    assert.equal(rows().length, 80)
    await act(async () => allTab().click())
    assert.equal(requests.length, 1, 'Clicking All starts loading the remaining pages immediately')
    await act(async () => requests.shift().resolve(page(100)))
    assert(document.body.textContent.includes(zh.serverSelectingAll.replace('{loaded}', '100').replace('{total}', '376')))
    await act(async () => requests.shift().reject({ code: 'remote-timeout' }))
    assert.equal(rows().length, 100, 'An interrupted full load keeps the pages it received')
    assert(document.querySelector('[role="alert"]'))

    const scroller = document.querySelector('.vc-server-table-scroll')
    for (const [key, value] of Object.entries({ clientHeight: 500, scrollHeight: 1500, scrollTop: 1200 })) Object.defineProperty(scroller, key, { value, configurable: true })
    await act(async () => scroller.dispatchEvent(new dom.window.Event('scroll')))
    assert.equal(requests.length, 1)
    assert.equal(allTab().disabled, false)
    await act(async () => allTab().click())
    assert.equal(requests.length, 1, 'Clicking All continues the active page instead of issuing a duplicate')
    for (let loaded = 120; loaded <= 380; loaded += 20) {
      assert.equal(requests.length, 1)
      await act(async () => requests.shift().resolve(page(Math.min(loaded, 376))))
    }
    assert.equal(requests.length, 0)
    assert.equal(rows().length, 376)
    assert.equal(checked(), 0)
    await act(async () => document.querySelector('.vc-server-table thead input').click())
    assert.equal(checked(), 375)
    assert.equal(rows().at(-1).querySelector('input').disabled, true)
    assert.equal(requests.length, 0)
  } finally {
    await act(async () => rendered.unmount())
    dom.window.close()
    for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('manual server token uses credential storage, never enters connection data, and preserves the local Postman option', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.HTMLElement.prototype.attachEvent = function (name, listener) { this.addEventListener(name.slice(2), listener) }
  dom.window.HTMLElement.prototype.detachEvent = function (name, listener) { this.removeEventListener(name.slice(2), listener) }
  const rendered = createRoot(document.getElementById('root')), Queue = createServerQueue(React, ui), writes = [], calls = [], token = 'isolated-manual-token'
  let failWrite = true, view = { settings: { baseUrl: 'https://api.example/api/', auth: { kind: 'postman', path: 'D:/isolated/postman.json' }, allowedMediaOrigins: ['https://images.example'] }, snapshotId: '', total: 0, items: [] }
  const invoke = async (operation, args) => { calls.push({ operation, args }); if (operation === 'server-queue-read') return view; if (operation === 'server-queue-configure') return view = { ...view, settings: args }; throw Error('Unexpected operation') }
  const saveCredential = async (ref, value) => { if (failWrite) throw Error('Isolated credential storage failure'); writes.push({ ref, value }) }
  const button = text => [...document.querySelectorAll('button')].find(element => element.textContent === text || element.getAttribute('aria-label') === text)
  const choose = async text => { await act(async () => document.querySelector('button[aria-label="' + zh.serverAuth + '"]').click()); await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === text || item.getAttribute('aria-label') === text).click()) }
  try {
    await act(async () => rendered.render(React.createElement(Queue, { ready: true, invoke, saveCredential, t: key => zh[key], pollMs: 60000, limit: 20, onClose() {}, onStarted() {} })))
    await act(async () => button(zh.serverSettings).click())
    assert.equal(document.querySelector('.vc-server-settings-modal input[id$="-auth-value"]').value, 'D:/isolated/postman.json')
    await choose(zh.serverManualToken)
    let input = document.querySelector('input[type="password"]'); assert(input); assert.equal(input.value, '')
    await act(async () => button(zh.serverSave).click())
    assert.equal(document.querySelector('[role="alert"]').textContent, zh.serverTokenRequired)
    await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, token); input.dispatchEvent(new window.Event('input', { bubbles: true })) })
    await act(async () => button(zh.serverSave).click())
    assert.equal(document.querySelector('[role="alert"]').textContent, zh.serverTokenSaveError)
    assert.equal(calls.filter(call => call.operation === 'server-queue-configure').length, 0)
    assert.equal(input.value, token)
    failWrite = false
    await act(async () => button(zh.serverSave).click())
    assert.equal(writes.length, 1); assert.equal(writes[0].value, token); assert.match(writes[0].ref, /^VISUAL_CURATOR_SERVER_MANUAL_/)
    assert.equal(JSON.stringify(calls).includes(token), false)
    assert.equal(view.settings.baseUrl, 'https://api.example/api')
    assert.deepEqual(view.settings.auth, { kind: 'credential', ref: writes[0].ref })
    await act(async () => button(zh.serverSettings).click())
    input = document.querySelector('input[type="password"]'); assert.equal(input.value, ''); assert.equal(input.placeholder, zh.serverTokenKeep)
    await act(async () => button(zh.serverSave).click()); assert.equal(writes.length, 1)
    await act(async () => button(zh.serverSettings).click()); await choose(zh.serverPostman)
    assert.equal(document.querySelector('input[id$="-auth-value"]').value, 'D:/isolated/postman.json')
    await act(async () => button(zh.serverSave).click()); assert.deepEqual(view.settings.auth, { kind: 'postman', path: 'D:/isolated/postman.json' })
    assert.equal(JSON.stringify(calls).includes(token), false)
  } finally { await act(async () => rendered.unmount()); dom.window.close(); for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] } }
})

test('direct page shows and polls a background import with no batches, preserves it when the modal closes, and restores it on reopening', { timeout: 10000 }, async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })
  let rendered = createRoot(document.getElementById('root')), reads = 0
  const Page = createDirectCropPage(React, ui), polled = Promise.withResolvers(), calls = []
  let entry = { runId: 'background-batch', name: 'Queued originals', status: 'importing', saved: 0, total: 2, receivedBytes: 1024 }
  const configuration = { ...imageConfig, ownerScopeId: 'background-profile', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 20, pollIntervalMs: 20 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'background-profile', saveCredential: async () => {}, directCrop: async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'direct-crop-list') { if (++reads >= 2) polled.resolve(); return { batches: [], total: 0, imports: [entry] } }
    if (operation === 'server-queue-read') return { settings: { baseUrl: 'https://api.example', auth: { kind: 'credential', ref: 'EXISTING' }, allowedMediaOrigins: ['https://images.example'] }, snapshotId: 'saved', total: 0, items: [] }
    if (operation === 'server-queue-import-retry') { entry = { ...entry, status: 'importing' }; return { runId: entry.runId } }
    throw Error('Unexpected operation')
  } }
  const props = { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onBack() {}, onManageAccounts() {} }
  window.localStorage.setItem('visual-curator:direct-route:background-profile', JSON.stringify({runId:'background-batch'}))
  const button = text => [...document.querySelectorAll('button')].find(element => element.textContent === text || element.getAttribute('aria-label') === text)
  try {
    await act(async () => rendered.render(React.createElement(Page, props)))
    assert(document.querySelector('[data-server-import="background-batch"]')); assert.equal(document.querySelector('.vc-direct-empty'), null)
    assert.equal(document.querySelector('.vc-direct-import-pending'), null)
    assert(document.querySelector('.vc-direct-batch-table tbody tr[data-server-import]'))
    assert.equal(document.querySelector('.vc-direct-header-progress'), null)
    assert.equal(document.querySelector('[data-server-import] progress').value, 0)
    await act(async () => { await polled.promise })
    assert(reads >= 2, 'The empty batch list must continue polling its pending import')
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.serverQueue).click())
    assert(document.querySelector('[role="dialog"]'))
    await act(async () => button(zh.close).click())
    assert.equal(document.querySelector('[role="dialog"]'), null); assert(document.querySelector('[data-server-import="background-batch"]'))
    entry = { ...entry, status: 'interrupted', saved: 1, receivedBytes: 0 }
    await act(async () => rendered.render(React.createElement(Page, { ...props, refreshKey: 1 })))
    assert.equal(document.querySelector('[data-server-import] progress').value, 1)
    assert(document.querySelector('[data-server-import]').textContent.includes(zh.serverImportInterrupted))
    await act(async () => rendered.unmount()); rendered = createRoot(document.getElementById('root'))
    await act(async () => rendered.render(React.createElement(Page, props)))
    assert.equal(document.querySelector('[data-server-import] progress').value, 1)
    await act(async () => button(zh.serverImportResume).click())
    assert(calls.some(call => call.operation === 'server-queue-import-retry' && call.args.runId === 'background-batch'))
    assert(document.querySelector('[data-server-import]').textContent.includes(zh.serverImportPhaseRunning))
    assert.equal(calls.some(call => call.operation === 'server-queue-start'), false)
    entry = { ...entry, status: 'failed', errorCode: 'source-protocol-error' }
    await act(async () => rendered.render(React.createElement(Page, { ...props, refreshKey: 1 })))
    assert(document.querySelector('[data-server-import]').textContent.includes(zh.serverImportChanged))
  } finally { await act(async () => rendered.unmount()); dom.window.close(); for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] } }
})


test('import image choices persist across openings, source changes and remounts without switching a missing account', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), requests = []
  const configuration = { ...imageConfig, ownerScopeId: 'remembered-profile', wallpaperImage: { imageProvider: 'visual-curator-openai', imageSourceId: 'key-one', imageModel: 'gpt-image-2' }, revision: 'preferences-test', visionConfigured: true, limits: { maxImportFiles: 20, maxImportBytes: 20 * 1024 * 1024, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  let accountAvailable = true
  const actions = { directScope: () => 'remembered-profile', pickLocalReferences: async () => ({ files: [{ path: 'C:/isolated/source.png', name: 'source.png', size: 1024, readable: true }] }), directCrop: async (operation, args) => {
    if (operation === 'direct-crop-list') return { batches: [], total: 0 }
    if (operation === 'wallpaper-options') return { ...imageOptions, providers: imageOptions.providers.map(provider => provider.id === 'autoflow-codex' ? { ...provider, models: [...provider.models, { id: 'gpt-image-2', name: 'GPT Image 2' }], sources: accountAvailable ? [{ id: 'chosen-account', name: 'Chosen subscription', available: true }] : [] } : provider) }
    if (operation === 'direct-crop-start') { requests.push(args); throw { code: 'budget-exhausted', stage: 'media' } }
    throw new Error('Unexpected operation')
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const field = label => document.querySelector('button[aria-label="' + label + '"]')
  const select = async (label, option) => {
    await act(async () => field(label).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === option).click())
  }
  const open = async () => {
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.directCropLocal).click())
  }
  const paint = (key, scopedActions = actions) => act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, key, configuration: { ...configuration, ownerScopeId: scopedActions.directScope() }, actions: scopedActions, t: key => zh[key], onManageAccounts() {} })))
  try {
    await paint('initial')
    await open()
    await select(zh.imageGenerationSource, 'Codex')
    await select(zh.imageGenerationAccount, 'Chosen subscription')
    await select(zh.wallpaperImageModel, 'GPT Image 2')
    await act(async () => button(zh.cancel).click())
    await open()
    assert.equal(field(zh.imageGenerationSource).textContent, 'Codex')
    assert.equal(field(zh.imageGenerationAccount).textContent, 'Chosen subscription')
    assert.equal(field(zh.wallpaperImageModel).textContent, 'GPT Image 2')
    await select(zh.imageGenerationSource, 'OpenAI API')
    assert.equal(field(zh.imageGenerationAccount).textContent, 'Personal key')
    await select(zh.imageGenerationSource, 'Codex')
    assert.equal(field(zh.imageGenerationAccount).textContent, 'Chosen subscription')
    assert.equal(field(zh.wallpaperImageModel).textContent, 'GPT Image 2')
    await paint('remounted')
    await open()
    assert.equal(field(zh.imageGenerationSource).textContent, 'Codex')
    assert.equal(field(zh.imageGenerationAccount).textContent, 'Chosen subscription')
    await act(async () => button(zh.directCropStart).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.deepEqual(requests[0].imageRoute, expected.imagePreferences.submittedRoute)
    const notice = document.querySelector('.vc-direct-admission-notice [role="alert"]')
    assert.equal(notice.querySelector('.vc-direct-admission-message').textContent, expected.imagePreferences.storageLimitError)
    assert.equal(notice.closest('td').colSpan, 8)
    assert.equal(document.querySelector('[data-import-admission] [aria-label^="' + zh.directCropDismissImport + '"]').classList.contains('vc-direct-batch-delete'), true)
    accountAvailable = false
    await paint('missing-account')
    await open()
    assert.equal(field(zh.imageGenerationSource).textContent, 'Codex')
    assert.equal(button(zh.directCropStart).disabled, true)
    assert.equal(requests.length, 1, 'A missing saved account cannot silently dispatch through automatic selection')
    await paint('another-profile', { ...actions, directScope: () => 'other-profile' })
    await open()
    assert.equal(field(zh.imageGenerationSource).textContent, 'OpenAI API')
    assert.equal(field(zh.imageGenerationAccount).textContent, 'Personal key')
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = previous.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('the current workbench opens image storage and requires an explicit second confirmation before cleanup', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'], previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = capsule.exports.createWorkbench(React, ui, async () => { throw Error('This storage test has no thumbnail requests') }), cleanRequests = [], moveRequests = [], resumeRequests = []
  let storage = { directory: 'C:/isolated-profile/visual-curator', revision: 'preview-before', usedBytes: 4 * 1024 ** 3 - 1000, limitBytes: 4 * 1024 ** 3, retainedBytes: 4 * 1024 ** 3 - 1000 - 1024 ** 2, reclaimableBytes: 1024 ** 2, reclaimableFiles: 2, cleanupAllowed: true }
  const configuration = { ...imageConfig, ownerScopeId: 'storage-profile', revision: 'storage-config', visionConfigured: true, limits: { maxImportFiles: 20, maxImportBytes: 20 * 1024 * 1024, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { reload: async () => {}, directScope: () => 'storage-profile', directCrop: async (operation, args) => {
    if (operation === 'sourcing-skills-list') return { skills: [] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 60000 }
    if (operation === 'direct-crop-list') return { batches: [], total: 0 }
    if (operation === 'wallpaper-options') return imageOptions
    if (operation === 'image-storage-read') return storage
    if (operation === 'image-storage-directory-pick') return { directory: 'D:/new-library' }
    if (operation === 'image-storage-migrate') { moveRequests.push(args); storage = { ...storage, cleanupAllowed: false, migration: { id: args.operationId, status: 'running', phase: 'copying', sourceDirectory: storage.directory, targetDirectory: args.directory, totalBytes: 100, totalFiles: 2, copiedBytes: 50, copiedFiles: 1, verifiedBytes: 0, verifiedFiles: 0, removedBytes: 0, removedFiles: 0 } }; return { directory: storage.directory, migration: storage.migration } }
    if (operation === 'image-storage-migration-resume') { resumeRequests.push(args); storage = { ...storage, cleanupAllowed: false, migration: { ...storage.migration, status: 'running', phase: 'preparing' } }; return { directory: storage.directory, migration: storage.migration } }
    if (operation === 'image-storage-clean') { cleanRequests.push(args); storage = { ...storage, revision: 'preview-after', usedBytes: storage.retainedBytes, reclaimableBytes: 0, reclaimableFiles: 0, freedBytes: 1024 ** 2, freedFiles: 2 }; return storage }
    throw new Error('Unexpected operation')
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const openStorage = async () => {
    await act(async () => button(zh.moreActions).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.imageStorageTitle).click())
  }
  try {
    await act(async () => rendered.render(React.createElement(Page, { useConfiguration: select => select({ configuration, loading: false, readError: null, saving: false, saveError: null }), useVisionModels: select => select({ status: 'ready', value: { models: [] } }), actions, t: key => zh[key], logoImage: new URL('../assets/plugin-logo-v2.webp', import.meta.url).href })))
    await openStorage()
    assert(document.querySelector('.vc-image-storage-modal'))
    assert(document.querySelector('.vc-image-storage-modal').textContent.includes(zh.imageStorageHint))
    assert.equal(cleanRequests.length, 0)
    assert.equal(button(zh.imageStorageSaveLimit).disabled, true)
    await act(async () => button(zh.imageStorageClean).click())
    assert.equal(cleanRequests.length, 0, 'The first click only presents the deletion scope')
    assert(document.querySelector('[role="alert"]').textContent.includes('1.00 MiB'))
    await act(async () => button(zh.cancel).click())
    assert(document.querySelector('.vc-image-storage-modal'))
    assert.equal(cleanRequests.length, 0)
    await act(async () => button(zh.imageStorageClean).click())
    await act(async () => button(zh.imageStorageConfirmClean).click())
    assert.deepEqual(cleanRequests, [{ revision: 'preview-before', confirm: true }])
    assert(document.querySelector('.vc-image-storage-result').textContent.includes('1.00 MiB'))
    assert.equal(button(zh.imageStorageClean).disabled, true)
    await act(async () => button(zh.close).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    storage = { ...storage, cleanupAllowed: false, reclaimableFiles: 2, reclaimableBytes: 1024 ** 2 }
    await openStorage()
    assert.equal(button(zh.imageStorageClean).disabled, true, 'Active work prevents cleanup while preserving the preview')
    assert(document.querySelector('.vc-image-storage-modal').textContent.includes(zh.imageStorageBusy))
    await act(async () => button(zh.close).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    storage = { ...storage, cleanupAllowed: true }
    await openStorage()
    await act(async () => button(zh.imageStorageChooseDirectory).click())
    assert.equal(moveRequests.length, 0, 'Picking a directory does not move files before confirmation')
    assert(document.querySelector('.vc-image-storage-confirm').textContent.includes('D:/new-library'))
    await act(async () => button(zh.imageStorageStartMove).click())
    assert.equal(moveRequests.length, 1)
    assert.equal(moveRequests[0].sourceDirectory, 'C:/isolated-profile/visual-curator')
    assert.equal(moveRequests[0].confirm, true)
    assert.equal(button(zh.imageStorageChooseDirectory).disabled, true)
    const progress = document.querySelector('.vc-image-storage-transfer')
    assert.deepEqual({ label: progress.querySelector('strong').textContent, background: progress.textContent.includes(zh.imageStorageMoveBackground), closeEnabled: !button(zh.close).disabled }, expected.storageMigration)
    await act(async () => button(zh.close).click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    await openStorage()
    assert(document.querySelector('.vc-image-storage-transfer').textContent.includes(zh.imageStorageMoveCopying))
    assert.equal(moveRequests.length, 1, 'Reopening reads progress without starting a second transfer')
    await act(async () => button(zh.close).click())
    storage = { ...storage, cleanupAllowed: true, migration: { ...storage.migration, status: 'failed', phase: 'preparing', totalBytes: 0, totalFiles: 0, copiedBytes: 0, copiedFiles: 0, errorCode: 'reference-unavailable' } }
    await openStorage()
    const failure = document.querySelector('.vc-image-storage-transfer')
    assert.deepEqual({ label: failure.querySelector('strong').textContent, progressVisible: !!failure.querySelector('progress'), zeroCountsVisible: failure.textContent.includes('0 / 0'), backgroundContinuing: failure.textContent.includes(zh.imageStorageMoveBackground), recoveryInFooter: button(zh.imageStorageResumeMove).closest('.vc-image-storage-actions') !== null, quotaCollapsed: !document.querySelector('.vc-image-storage-limit').open }, expected.storageMigrationStates.failed)
    await act(async () => button(zh.imageStorageResumeMove).click())
    assert.deepEqual(resumeRequests, [{ id: moveRequests[0].operationId }])
    assert.deepEqual({ indeterminate: !document.querySelector('.vc-image-storage-transfer progress').hasAttribute('value'), zeroCountsVisible: document.querySelector('.vc-image-storage-transfer').textContent.includes('0 / 0') }, expected.storageMigrationStates.preparing)
    await act(async () => button(zh.close).click())
    storage = { ...storage, cleanupAllowed: true, migration: { ...storage.migration, status: 'completed', totalFiles: 2, totalBytes: 100, missingFiles: 1356 } }
    await openStorage()
    assert.equal(document.querySelector('.vc-image-storage-transfer'), null, 'Completed migrations do not displace storage controls')
    await act(async () => button(zh.close).click())
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = previous.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('import dialog defaults reasoning effort to high and forwards user selection across submissions', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), starts = []
  const configuration = { ...imageConfig, ownerScopeId: 'effort-pref', revision: 'effort-test', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 20 * 1024 * 1024, maxClientRequestBytes: 65536, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'effort-pref', pickLocalReferences: async () => ({ files: [{ path: 'D:/effort.png', name: 'effort.png', size: 1024, readable: true }] }), directCrop: async (operation, args) => {
    if (operation === 'direct-crop-list') return { batches: [], total: 0 }
    if (operation === 'wallpaper-options') return imageOptions
    if (operation === 'crop-test-options') return { workspaces: [{ id: 'ws-1', title: 'Main', path: 'D:/ws' }], defaultWorkspaceId: 'ws-1', models: [] }
    if (operation === 'direct-crop-start') { starts.push(args); return { runId: `run-${starts.length}` } }
    throw new Error('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const openImport = async () => {
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.directCropLocal).click())
  }
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await openImport()
    const trigger = document.querySelector('button[aria-label="' + zh.directCropReasoningEffort + '"]')
    assert(trigger, 'Import dialog renders reasoning effort selector')
    assert.match(trigger.textContent ?? '', new RegExp(zh.directCropReasoningEffortHigh))
    await act(async () => button(zh.directCropStart).click())
    assert.equal(starts[0]?.reasoningEffort, 'high')
    await openImport()
    await act(async () => document.querySelector('button[aria-label="' + zh.directCropReasoningEffort + '"]').click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.directCropReasoningEffortMedium).click())
    assert.equal(window.localStorage.getItem('visual-curator:direct-reasoning-effort:effort-pref'), 'medium')
    await act(async () => button(zh.directCropStart).click())
    assert.equal(starts[1]?.reasoningEffort, 'medium')
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = previous.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('sourcing status and potential filters intersect, update counts and preserve unrated history', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const pass = { decision: 'pass', evidence: 'The fixture shows the required features.' }
  const candidates = [
    ['portrait', 'passed', 'ready'], ['horizontal', 'passed', 'crop-outpaint'], ['historical', 'passed'],
    ['attire', 'blocked', 'crop-outpaint'], ['truncated', 'style-rejected', 'unsuitable'],
  ].map(([id, status, potential]) => ({ id, name: id, status, reviewStage: 'original', review: {
    policy: { R1: status === 'blocked' ? { ...pass, decision: 'fail' } : pass, R2: pass, R3: pass, R4: pass, R5: pass }, style: pass,
    ...(potential && { adaptation: { potential, hint: `Guidance for ${id}.` } }),
  } }))
  const run = { id: 'fixture', skill: documentarySkill, query: 'portrait', mode: 'local', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-skills-list') return { skills: [], unsplashConfigured: true, unsplashAuthorized: true }
    throw new Error(`Unexpected operation ${operation}`)
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const cards = () => [...document.querySelectorAll('.vc-sourcing-candidate:not([hidden]) .vc-sourcing-candidate-name')].map(element => element.textContent)
  const pill = (group, label, count) => {
    const region = document.querySelector(`[aria-label="${zh[group]}"][role="${group === 'sourcingReviewStatus' ? 'tablist' : 'group'}"]`)
    const button = [...region.querySelectorAll('button')].find(element => element.textContent === `${zh[label]} ${count}`)
    assert.ok(button, `${label} should show ${count} in ${region.textContent}`)
    return button
  }
  assert.deepEqual(cards(), ['truncated', 'attire', 'historical', 'horizontal', 'portrait'])
  await act(async () => pill('sourcingReviewStatus', 'sourcingPassed', 3).click())
  await act(async () => pill('sourcingPotential', 'sourcingCropOutpaint', 1).click())
  assert.deepEqual(cards(), ['horizontal'])
  assert.equal(document.querySelector('.vc-sourcing-candidate input[type="checkbox"]'), null)
  await act(async () => pill('sourcingReviewStatus', 'sourcingBlocked', 1).click())
  assert.deepEqual(cards(), ['attire'])
  assert.equal(document.querySelector('.vc-sourcing-candidate input[type="checkbox"]'), null)
  await act(async () => pill('sourcingPotential', 'sourcingReady', 0).click())
  assert.deepEqual(cards(), [])
  assert.equal(document.querySelector('.vc-sourcing-empty p').textContent, zh.sourcingNoMatches)
  await act(async () => pill('sourcingPotential', 'sourcingAllPotential', 1).click())
  await act(async () => pill('sourcingReviewStatus', 'sourcingPassed', 3).click())
  assert.deepEqual(cards(), ['historical', 'horizontal', 'portrait'])
})

test('sourcing sample strip and library use remote URLs and retain the local resource fallback', async t => {
  const { rendered, controls } = sourcingDom(t)
  const SourcingSkills = capsule.exports.createSourcingSkills(React, controls)
  const thumbnailUrl = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/28/1124336825.jpg?x-oss-process=image/resize,m_lfit,w_480/format,webp'
  const previewUrl = 'https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/28/1124336825.jpg?x-oss-process=image/resize,m_lfit,w_1600/format,webp'
  const skill = { ...documentarySkill, samples: [
    { imageId: 'remote-sample', name: 'Remote sample', role: 'positive', grade: 'S', thumbnailUrl, previewUrl },
    { imageId: 'local sample', name: 'Local sample', role: 'positive', grade: 'A' },
  ] }
  const actions = { async directCrop(operation) { throw new Error(`Unexpected operation ${operation}`) } }
  await act(async () => rendered.render(React.createElement(SourcingSkills, { skills: [skill], actions, t: key => zh[key], onChanged() {}, onDeleted() {}, onUseSkill() {}, onRefresh() {} })))
  assert(document.querySelector('.vc-skills-roster-button'))
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + skill.id + '"]').click())
  const assertThumbnails = selector => {
    const thumbnails = [...document.querySelectorAll(selector + ' .vc-sample-thumbnail img')]
    assert.equal(thumbnails.length, 2)
    assert.equal(thumbnails[0].getAttribute('src'), thumbnailUrl)
    assert.equal(thumbnails[1].getAttribute('src'), '/api/visual-curator/resource?imageVersionId=local+sample&preview=thumbnail')
  }
  assertThumbnails('.vc-skills-sample-strip-grid')
  await act(async () => document.querySelector('.vc-skills-sample-strip-grid .vc-sample-thumbnail').click())
  assert.equal(document.querySelector('[role="dialog"] img').getAttribute('src'), previewUrl)
  await act(async () => document.querySelector('[role="dialog"] button[aria-label="' + zh.close + '"]').click())
  const samplesTab = [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent.startsWith(zh.sourcingSkillTabSamples))
  await act(async () => samplesTab.click())
  assert.equal(samplesTab.getAttribute('aria-selected'), 'true')
  assertThumbnails('.vc-skills-library-grid')
  await act(async () => [...document.querySelectorAll('.vc-skills-library-grid .vc-sample-thumbnail')][1].click())
  assert.equal(document.querySelector('[role="dialog"] img').getAttribute('src'), '/api/visual-curator/resource?imageVersionId=local+sample')
})


function sourcingDom(t, { intersectImmediately = true } = {}) {
  const observers = []
  class IntersectionObserver {
    targets = new Set()
    constructor(receive) { this.receive = receive; observers.push(this) }
    observe(target) { this.targets.add(target); if (intersectImmediately && target.classList.contains('vc-sourcing-image')) this.intersect(target, true) }
    unobserve(target) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
    intersect(target, visible) { if (this.targets.has(target)) this.receive([{ target, isIntersecting: visible, time: performance.now() }]) }
  }
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
  const globals = { requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), Node: dom.window.Node, ResizeObserver, IntersectionObserver, window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, HTMLInputElement: dom.window.HTMLInputElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root'))
  t.after(async () => {
    try { await act(async () => rendered.unmount()) } finally {
      dom.window.close()
      for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
    }
  })
  const controls = new Proxy(ui, { get(target, name) { return name === 'ImageGenerationSkeleton' ? () => React.createElement('canvas', { 'data-image-generation-skeleton': '' }) : typeof name === 'string' && name.startsWith('Icon') ? () => null : target[name] } })
  return { dom, rendered, controls, observers }
}

test('saved Skills show a grouped roster, open details and return from an empty draft', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Skills = capsule.exports.createSourcingSkills(React, controls)
  const builtin = { ...documentarySkill, id: 'warm-human-life' }
  const another = { ...documentarySkill, id: 'another-skill', criteria: { ...documentarySkill.criteria, name: 'Another style', queries: ['first phrase', 'second phrase'] }, samples: [{ imageId: 'another-image', name: 'Another sample', role: 'positive', grade: 'A' }] }
  const skills = [builtin, another], used = []
  const props = { skills, actions: { async directCrop() { assert.fail('Selecting and creating drafts do not mutate saved Skills') } }, t: key => zh[key], onChanged() {}, onDeleted() {}, onUseSkill: skill => used.push(skill.id), onRefresh() {} }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const entry = id => document.querySelector('[data-sourcing-skill-id="' + id + '"]')
  const name = () => document.querySelector('.vc-skills-editor input')
  await act(async () => rendered.render(React.createElement(Skills, props)))
  assert.equal(document.querySelector('.vc-skills-editor'), null)
  assert.equal(document.querySelector('button[aria-label="' + zh.sourcingSelectSkill + '"]'), null)
  const groups = [...document.querySelectorAll('.vc-skills-group')]
  assert.equal(groups.length, 2)
  assert.notEqual(entry(builtin.id).closest('.vc-skills-group'), entry(another.id).closest('.vc-skills-group'))
  assert.equal(document.querySelectorAll('.vc-skills-roster-button').length, 3)
  assert(entry(another.id).textContent.includes(another.criteria.name))
  assert(entry(another.id).textContent.includes(zh.sourcingSkillQueryCount.replace('{count}', '2')))
  assert(entry(another.id).textContent.includes(zh.sourcingSkillSampleCount.replace('{count}', '1')))
  await act(async () => entry(another.id).click())
  assert.equal(name().value, another.criteria.name)
  assert.equal(document.querySelector('.vc-skills-sample-strip-grid .vc-sample-thumbnail img').getAttribute('src'), '/api/visual-curator/resource?imageVersionId=another-image&preview=thumbnail')
  await act(async () => button(zh.sourcingUseSkill).click())
  assert.deepEqual(used, [another.id])
  const criteriaTab = [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === zh.sourcingSkillTabCriteria)
  const samplesTab = [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent.startsWith(zh.sourcingSkillTabSamples))
  assert.equal(criteriaTab.getAttribute('aria-selected'), 'true')
  await act(async () => samplesTab.click())
  assert.equal(samplesTab.getAttribute('aria-selected'), 'true')
  assert.equal(document.querySelector('.vc-skills-editor').closest('[role="tabpanel"]').hidden, true)
  assert.equal(document.querySelectorAll('.vc-skills-library-grid .vc-sample-thumbnail').length, 1)
  await act(async () => button(zh.sourcingSkills).click())
  assert.equal(document.querySelectorAll('.vc-skills-roster-button').length, 3)
  await act(async () => entry('new').click())
  assert.equal(name().value, '')
  assert.equal(document.querySelector('.vc-skills-editor textarea').value, '')
  assert.equal(button(zh.sourcingUseSkill), undefined)
  assert.equal(button(zh.sourcingAddSamples).disabled, true)
  assert.equal(document.querySelector('.vc-skills-samples-empty').textContent, zh.sourcingSaveBeforeSamples)
  await act(async () => button(zh.sourcingSkills).click())
  await act(async () => entry(builtin.id).click())
  assert.equal(name().value, builtin.criteria.name)
  assert.equal(document.querySelectorAll('.vc-skills-sample-strip-grid .vc-sample-thumbnail').length, Math.min(6, builtin.samples.length))
})

test('sourcing sessions switch immediately and allow a new task while another task is running', async t => {
  const { rendered, controls } = sourcingDom(t)
  const focusFrames = new Map()
  let frameId = 0
  t.mock.method(window, 'requestAnimationFrame', callback => { focusFrames.set(++frameId, callback); return frameId })
  t.mock.method(window, 'cancelAnimationFrame', id => focusFrames.delete(id))
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const first = { id: 'first-session', skill: documentarySkill, query: 'Running portrait search', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, targetPassedCount: 5, candidates: [{ id: 'first-candidate', name: 'First session candidate', status: 'passed' }] }
  const second = { ...first, id: 'second-session', query: 'Completed landscape search', status: 'complete', candidates: [{ id: 'second-candidate', name: 'Second session candidate', status: 'passed' }] }
  const anotherSkill = { ...documentarySkill, id: 'parallel-skill', criteria: { ...documentarySkill.criteria, name: 'Another search style', queries: ['A new style query'] } }
  const third = { ...first, id: 'third-session', skill: anotherSkill, query: anotherSkill.criteria.queries[0], candidates: [{ id: 'third-candidate', name: 'New session candidate', status: 'pending' }] }
  const reading = Promise.withResolvers(), calls = []
  t.after(() => reading.resolve({ run: second }))
  const actions = { async directCrop(operation, args, signal) {
    calls.push({ operation, args, signal })
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill, anotherSkill] }
    if (operation === 'sourcing-runs-list') return { runs: [first, second], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-read') { assert.equal(args.id, second.id); return reading.promise }
    if (operation === 'sourcing-run-start') return { run: third }
    assert.fail('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const sessions = () => [...document.querySelectorAll('.vc-sourcing-session-item')]
  const sidebar = () => document.querySelector('.vc-sourcing-inspector')
  const names = () => [...document.querySelectorAll('.vc-sourcing-candidate-name')].map(element => element.textContent)
  const field = key => document.querySelector('button[aria-label="' + zh[key] + '"]')
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  assert.equal(sidebar().dataset.open, 'true')
  assert.equal(sidebar().querySelector('h3').textContent, zh.sourcingSessions)
  assert.equal(sessions().length, 2)
  assert.equal(sessions()[0].dataset.active, 'true')
  assert(sessions()[0].querySelector('[aria-label="' + zh.sourcingRunRunning + '"]'))
  assert(sessions()[0].textContent.includes(documentarySkill.criteria.name))
  assert.equal(sessions()[0].querySelector('.vc-sourcing-session-progress').textContent, '1/5')
  assert.equal(document.querySelector('.vc-sourcing-running-count').textContent, zh.sourcingRunningCount.replace('{count}', '1'))
  const options = document.querySelector('.vc-sourcing-command-options')
  for (const key of ['sourcingSkill', 'sourcingSearchMode', 'sourcingSeedSample', 'sourcingOrientation', 'sourcingTargetPassed']) assert(options.contains(field(key)), key)
  assert.equal(options.contains(document.querySelector('.vc-sourcing-source-tabs')), false)
  await act(async () => sessions()[1].querySelector('.vc-sourcing-session-open').click())
  assert.deepEqual(names(), [second.candidates[0].name])
  assert.equal(sessions()[1].dataset.active, 'true')
  assert.equal(document.querySelector('.vc-sourcing-command-input input').disabled, false)
  assert.equal(field('sourcingSkill').disabled, false)
  assert.equal(button(zh.sourcingStart).disabled, false)
  await act(async () => field('sourcingSkill').click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === anotherSkill.criteria.name).click())
  assert.equal(document.querySelector('.vc-sourcing-command-input input').value, anotherSkill.criteria.queries[0])
  await act(async () => button(zh.sourcingStart).click())
  const starts = calls.filter(call => call.operation === 'sourcing-run-start')
  assert.equal(starts.length, 1)
  assert.equal(starts[0].args.skillId, anotherSkill.id)
  assert.equal(starts[0].args.query, anotherSkill.criteria.queries[0])
  assert.equal(sessions().length, 3)
  assert.equal(sessions().find(item => item.textContent.includes(first.query)).dataset.status, 'running')
  assert.deepEqual(names(), [third.candidates[0].name])
  assert.equal(button(zh.sourcingStart).disabled, false)
  await act(async () => reading.resolve({ run: second }))
  assert.deepEqual(names(), [third.candidates[0].name], 'A delayed read refreshes its task without replacing the newly selected task')
  await act(async () => document.querySelector('.vc-sourcing-candidate-open').click())
  assert(sidebar().textContent.includes(third.candidates[0].name))
  assert.equal(sidebar().querySelector('.vc-sourcing-session-list'), null)
  await act(async () => button(zh.sourcingBackToSessions).click())
  assert.equal(sidebar().dataset.open, 'true')
  assert.equal(sidebar().querySelector('h3').textContent, zh.sourcingSessions)
  assert.equal(sessions().length, 3)
  await act(async () => document.querySelector('.vc-sourcing-inspector-close').click())
  assert.equal(sidebar().dataset.open, 'false')
  const toggle = document.querySelector('.vc-sourcing-inspector-toggle')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  for (const [id, callback] of [...focusFrames]) { focusFrames.delete(id); callback(0) }
  assert(document.activeElement === toggle, `Closing the sidebar returns focus to its toggle; active element: ${document.activeElement?.tagName}.${document.activeElement?.className}`)
  await act(async () => toggle.click())
  assert.equal(sidebar().dataset.open, 'true')
  assert.equal(sessions().length, 3)
})

test('online sourcing supports custom target counts and hides local image controls', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const calls = []
  const actions = { async directCrop(operation, args) {
    calls.push({ operation, args })
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-start') return { run: { id: 'online-run', skill: documentarySkill, query: args.query, mode: args.mode, createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] } }
    assert.fail('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  assert.equal(zh.sourcingUnsplash, 'Unsplash')
  assert.equal(document.querySelector('.vc-sourcing-command-banner'), null)
  assert.equal(document.querySelector('input[type="password"]'), null)
  assert.equal(button(zh.sourcingStart).disabled, false)
  await act(async () => button(zh.sourcingStart).click())
  const starts = calls.filter(call => call.operation === 'sourcing-run-start')
  assert.equal(starts.length, 1)
  assert.equal(document.querySelector('.vc-sourcing-orientation-picker').textContent, zh.sourcingOrientationPortrait)
  assert.equal(starts[0].args.targetPassedCount, 10)
  assert.equal(starts[0].args.searchMode, 'hybrid')
  assert.equal('seedImageId' in starts[0].args, false)
  assert.equal(starts[0].args.orientation, 'portrait')
  assert.equal(starts[0].args.mode, 'unsplash-api')
  assert.equal(starts[0].args.skillId, documentarySkill.id)
  assert.equal(starts[0].args.query, documentarySkill.criteria.queries[0])
  assert.equal(typeof starts[0].args.operationId, 'string')
  const target = document.querySelector('button[aria-label="' + zh.sourcingTargetPassed + '"]')
  assert.equal(target.textContent, zh.sourcingTargetCount.replace('{count}', '10'))
  await act(async () => target.click())
  assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent), ['5', '10', '15', '20'].map(count => zh.sourcingTargetCount.replace('{count}', count)).concat(zh.sourcingSinglePage))
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.sourcingSinglePage).click())
  await act(async () => button(zh.sourcingStart).click())
  assert.equal('targetPassedCount' in calls.filter(call => call.operation === 'sourcing-run-start')[1].args, false)
  assert.equal(document.querySelector('.vc-sourcing-source-tabs'), null)
  assert.equal([...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent === zh.sourcingLocal), false)
  await act(async () => target.click())
  const custom = document.querySelector('.vc-target-custom-input')
  const setNumber = async value => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(custom, value)
    custom.dispatchEvent(new window.Event('input', { bubbles: true }))
    custom.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await setNumber('12')
  assert.equal(button(zh.sourcingApply).disabled, false)
  await setNumber('0')
  assert.equal(button(zh.sourcingApply).disabled, true)
  await setNumber('99')
  assert.equal(button(zh.sourcingApply).disabled, true)
  await setNumber('12')
  assert.equal(button(zh.sourcingApply).disabled, false)
  await act(async () => button(zh.sourcingApply).click())
  assert.equal(target.textContent, zh.sourcingTargetCount.replace('{count}', '12'))
  await act(async () => button(zh.sourcingStart).click())
  assert.equal(calls.filter(call => call.operation === 'sourcing-run-start')[2].args.targetPassedCount, 12)
})

test('crop settings expose vision, gallery, image generation and storage tabs', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Settings = capsule.exports.createCropSettings(React, controls)
  const config = { ...imageConfig, revision: 'settings-three-tabs', vision: { backend: 'native', provider: 'fixture', model: 'vision' }, visionConfigured: true, sourceConfigured: false, source: { provider: 'unsplash', unsplash: { accounts: [] } }, limits: { requestTimeoutMs: 10000, maxRetryAttempts: 1, deadlineMs: 60000 } }
  const actions = { imageOptions: async () => imageOptions, async loadVisionModels() { assert.fail('Ready catalog is already loaded') } }
  function Page() {
    const [panel, onPanelChange] = React.useState('vision')
    return React.createElement(Settings, { panel, onPanelChange, config, actions, t: key => zh[key], saving: false, saveError: null, useVisionModels: select => select({ status: 'ready', value: { models: [{ provider: 'fixture', providerName: 'Fixture', id: 'vision', name: 'Vision' }], unavailable: [] } }) })
  }
  await act(async () => rendered.render(React.createElement(Page)))
  const tabs = () => [...document.querySelectorAll('.vc-settings-tabs [role="tab"]')]
  assert.deepEqual(tabs().map(tab => tab.textContent), [zh.vision, zh.gallery, zh.imageGenerationSource, zh.imageStorageTitle])
  assert.equal(document.querySelector('.vc-settings').dataset.panel, 'vision')
  await act(async () => tabs()[1].click())
  assert.equal(document.querySelector('.vc-settings').dataset.panel, 'source')
  assert(document.querySelector('.vc-gallery-settings'))
  await act(async () => tabs()[2].click())
  assert.equal(document.querySelector('.vc-settings').dataset.panel, 'image')
  assert(document.querySelector('.vc-image-settings-grid'))
  assert.equal(tabs().length, 4)
  assert.equal(document.querySelector('[data-panel="unsplash"]'), null)
  assert.equal(zh.sourcingSettingsIntro.includes('API'), false)
})


test('sourcing seed menu sorts positive samples, forwards choices and clears them when changing Skills', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const skill = { ...documentarySkill, samples: [
    { imageId: 'ungraded', name: 'Ungraded example', role: 'positive' },
    { imageId: 'negative', name: 'Excluded example', role: 'negative', grade: 'S' },
    { imageId: 'a-sample', name: 'A example', role: 'positive', grade: 'A' },
    { imageId: 's-sample', name: 'S example with a very long descriptive filename', role: 'positive', grade: 'S' },
  ] }
  const emptySkill = { ...documentarySkill, id: 'empty-skill', criteria: { ...documentarySkill.criteria, name: 'No examples' } }
  const calls = []
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [skill, emptySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-start') {
      calls.push(args)
      return { run: { id: 'seed-run', skill, query: args.query, mode: args.mode, searchMode: args.searchMode, createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] } }
    }
    assert.fail('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const field = key => document.querySelector('button[aria-label="' + zh[key] + '"]')
  const choose = async (key, label) => {
    await act(async () => field(key).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === label).click())
  }
  function Page() {
    const [view, setView] = React.useState('search')
    return React.createElement(SourcingWorkspace, { view, refreshKey: 0, actions, t: key => zh[key], onEditSkills: () => setView('skills'), onSearch: () => setView('search') })
  }
  await act(async () => rendered.render(React.createElement(Page)))
  assert.equal(field('sourcingSearchMode').textContent, zh.sourcingSearchHybrid)
  assert.equal(field('sourcingSeedSample').textContent, zh.sourcingSeedAutomatic)
  await act(async () => field('sourcingSeedSample').click())
  const items = [...document.querySelectorAll('[role="menuitem"]')]
  assert.deepEqual(items.map(item => item.textContent), [zh.sourcingSeedAutomatic, 'S · ' + skill.samples[3].name, 'A · A example', zh.sourcingSampleUngraded + ' · Ungraded example'])
  await act(async () => items[2].click())
  await choose('sourcingOrientation', zh.sourcingOrientationLandscape)
  await act(async () => button(zh.sourcingStart).click())
  assert.equal(calls[0].searchMode, 'hybrid')
  assert.equal(calls[0].seedImageId, 'a-sample')
  assert.equal(calls[0].orientation, 'landscape')
  await choose('sourcingSearchMode', zh.sourcingSearchKeyword)
  assert.equal(field('sourcingSeedSample'), null)
  await act(async () => button(zh.sourcingStart).click())
  assert.equal(calls[1].searchMode, 'keyword')
  assert.equal('seedImageId' in calls[1], false)
  assert.equal(calls[1].orientation, 'landscape')
  await choose('sourcingSearchMode', zh.sourcingSearchVisual)
  await act(async () => button(zh.sourcingStart).click())
  assert.equal(calls[2].searchMode, 'visual')
  assert.equal(calls[2].seedImageId, 'a-sample')
  await choose('sourcingSkill', emptySkill.criteria.name)
  assert.equal(field('sourcingSeedSample').textContent, zh.sourcingSeedAutomatic)
  assert.equal(button(zh.sourcingStart).disabled, true)
  assert.equal(document.querySelector('.vc-sourcing-command [role="status"]').textContent, zh.sourcingVisualNeedsSample)
  await choose('sourcingSkill', skill.criteria.name)
  assert.equal(field('sourcingSeedSample').textContent, zh.sourcingSeedAutomatic)
  assert.equal(button(zh.sourcingStart).disabled, false)
  await choose('sourcingSeedSample', 'S · ' + skill.samples[3].name)
  await act(async () => button(zh.sourcingEditSkills).click())
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + skill.id + '"]').click())
  await act(async () => button(zh.sourcingUseSkill).click())
  assert.equal(field('sourcingSeedSample').textContent, zh.sourcingSeedAutomatic)
})

test('sourcing visual mode without positive samples disables search while keyword and hybrid remain available', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const skill = { ...documentarySkill, samples: [{ imageId: 'negative-only', name: 'Counterexample', role: 'negative', grade: 'S' }] }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [skill] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    assert.fail('No search should be submitted: ' + operation)
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const start = () => document.querySelector('.vc-sourcing-command-submit')
  const mode = () => document.querySelector('button[aria-label="' + zh.sourcingSearchMode + '"]')
  const chooseMode = async label => {
    await act(async () => mode().click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === label).click())
  }
  assert.equal(start().disabled, false)
  await chooseMode(zh.sourcingSearchVisual)
  assert.equal(start().disabled, true)
  assert.equal(document.querySelector('.vc-sourcing-command [role="status"]').textContent, zh.sourcingVisualNeedsSample)
  await act(async () => document.querySelector('.vc-sourcing-command').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })))
  await chooseMode(zh.sourcingSearchKeyword)
  assert.equal(start().disabled, false)
  assert.equal(document.querySelector('.vc-sourcing-command [role="status"]'), null)
  await chooseMode(zh.sourcingSearchHybrid)
  assert.equal(start().disabled, false)
})

test('sourcing related searches overlap independently from blocked and pending cards and keep the source gallery selected', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const candidates = [
    { id: 'both-candidate', name: 'Both candidate', status: 'blocked', retrievalSource: 'both', canStartRelated: true },
    { id: 'visual-candidate', name: 'Visual candidate', status: 'pending', retrievalSource: 'visual', canStartRelated: true },
    { id: 'keyword-candidate', name: 'Local candidate', status: 'blocked', retrievalSource: 'keyword', canStartRelated: false },
    { id: 'related-candidate', name: 'Related candidate', status: 'style-rejected', retrievalSource: 'related', canStartRelated: true },
  ]
  const run = { id: 'related-run', skill: documentarySkill, query: 'Portrait', mode: 'unsplash-api', searchMode: 'hybrid', retrievalNotice: 'visual-fallback-keyword', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates }
  const calls = []
  const actions = { async directCrop(operation, args, signal) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-related-start') { const reply = Promise.withResolvers(); calls.push({ args, signal, reply }); return reply.promise }
    assert.fail('Unexpected operation: ' + operation)
  } }
  t.after(() => { for (const call of calls) call.reply.resolve({ run }) })
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  assert.equal(document.querySelector('.vc-sourcing-run-expand-btn').getAttribute('aria-expanded'), 'false')
  await act(async () => document.querySelector('.vc-sourcing-run-expand-btn').click())
  assert(document.querySelector('.vc-sourcing-run-strip').textContent.includes(zh.sourcingSearchHybrid))
  assert.equal(document.querySelector('.vc-sourcing-toast-stack [role="status"]').textContent, zh.sourcingVisualFallbackKeyword)
  const cards = candidates.map(candidate => [...document.querySelectorAll('.vc-sourcing-candidate')].find(card => card.querySelector('.vc-sourcing-candidate-name').textContent === candidate.name))
  const similar = scope => [...scope.querySelectorAll('button')].find(button => button.textContent === zh.sourcingFindSimilar)
  for (const [index, key] of ['sourcingRetrievalBoth', 'sourcingRetrievalVisual', 'sourcingRetrievalKeyword', 'sourcingRetrievalRelated'].entries()) {
    assert(cards[index].textContent.includes(zh[key]))
    assert(cards[index].querySelector('footer.vc-sourcing-candidate-footer'))
    assert(similar(cards[index]), 'Every card keeps its related-search action visible')
  }
  assert.equal(similar(cards[2]).disabled, true)
  assert(cards[2].textContent.includes(zh.sourcingRelatedUnavailable))
  await act(async () => similar(cards[0]).click())
  await act(async () => similar(cards[1]).click())
  assert.equal(calls.length, 2, 'The second request is admitted before the first settles')
  assert.deepEqual(calls.map(call => ({ id: call.args.id, candidateId: call.args.candidateId })), candidates.slice(0, 2).map(candidate => ({ id: run.id, candidateId: candidate.id })))
  assert.notEqual(calls[0].args.operationId, calls[1].args.operationId)
  for (const call of calls) assert.match(call.args.operationId, /^[0-9a-f-]{36}$/)
  assert.equal(calls[0].signal.aborted, false)
  assert.equal(similar(cards[0]).disabled, true)
  assert.equal(similar(cards[1]).disabled, true)
  assert.equal(similar(cards[3]).disabled, false)
  assert.equal(document.querySelector('.vc-sourcing-command-input input').disabled, false)
  const child = index => ({ ...run, id: `child-${index}`, query: `Similar to ${candidates[index].name}`, candidates: [], relatedSource: { runId: run.id, candidateId: candidates[index].id, name: candidates[index].name } })
  await act(async () => calls[1].reply.resolve({ run: child(1) }))
  await act(async () => calls[0].reply.resolve({ run: child(0) }))
  assert.equal(document.querySelectorAll('.vc-sourcing-session-item').length, 3)
  assert.equal(document.querySelector('.vc-sourcing-session-item[data-active] .vc-sourcing-session-query').textContent, run.query)
  assert.deepEqual([...document.querySelectorAll('.vc-sourcing-candidate-name')].map(element => element.textContent), candidates.toReversed().map(candidate => candidate.name))
  assert.equal(similar(cards[0]).disabled, true, 'An already running child disables only its own seed')
  await act(async () => cards[3].querySelector('.vc-sourcing-candidate-open').click())
  const inspector = document.querySelector('.vc-sourcing-inspector')
  assert(inspector.textContent.includes(zh.sourcingRetrievalRelated))
  assert.equal(similar(inspector).disabled, false)
  await act(async () => similar(inspector).click())
  assert.equal(calls[2].args.id, run.id)
  assert.equal(calls[2].args.candidateId, candidates[3].id)
  await act(async () => calls[2].reply.resolve({ run: child(3) }))
  assert(inspector.textContent.includes(candidates[3].name))
  assert.equal(similar(inspector).disabled, true)
})


test('sourcing target progress, status tabs and uniform card actions preserve inspector attribution', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const pass = { decision: 'pass', evidence: 'Clothing covers the required areas.' }
  const candidates = [
    { id: 'selected-candidate', name: 'A long descriptive candidate name', status: 'passed', photographer: 'Fixture photographer', photographerUrl: 'https://unsplash.com/@fixture', photoUrl: 'https://unsplash.com/photos/fixture', canFindRelated: true, canStartRelated: true, retrievalSource: 'both' },
    { id: 'unclear-candidate', name: 'Unclear style', status: 'needs-review', review: { policy: { R1: pass, R2: pass, R3: pass, R4: pass }, style: { decision: 'unclear', evidence: 'Style needs an owner decision.' } } },
  ]
  let run = { id: 'target-run', skill: documentarySkill, query: 'Portrait', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, targetPassedCount: 5, candidates }
  const calls = []
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-candidate-decide') { calls.push(args); return { run: { ...run, candidates: candidates.map(candidate => candidate.id === args.candidateId ? { ...candidate, status: 'passed', styleAccepted: true } : candidate) } } }
    assert.fail('Unexpected operation: ' + operation)
  } }
  const props = refreshKey => ({ view: 'search', refreshKey, actions, t: key => zh[key] })
  const progress = () => document.querySelector('.vc-sourcing-target-progress').textContent
  const format = key => zh[key].replace('{passed}', '1').replace('{target}', '5')
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(0))))
  assert.equal(progress(), format('sourcingTargetProgress'))
  assert.equal(document.querySelector('.vc-sourcing-topbar .vc-sourcing-heading p'), null)
  assert.equal(document.querySelector('.vc-sourcing-command').firstElementChild.className, 'vc-sourcing-command-input-row')
  assert.equal(document.querySelector('.vc-sourcing-run-strip .vc-sourcing-selection'), null)
  assert.equal(document.querySelector('.vc-sourcing-run-expand-btn').getAttribute('aria-expanded'), 'false')
  const tabs = () => [...document.querySelectorAll('.vc-sourcing-status-tabs [role="tab"]')]
  assert(tabs().some(tab => tab.textContent.startsWith(zh.sourcingPending)))
  assert.equal(tabs().some(tab => tab.textContent.startsWith(zh.sourcingError)), false)
  assert.equal(document.querySelector('.vc-sourcing-status-tabs').dataset.size, 'sm')
  run = { ...run, status: 'complete' }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(1))))
  assert.equal(progress(), format('sourcingTargetLimit'))
  assert.equal(tabs().some(tab => tab.textContent.startsWith(zh.sourcingPending)), false)
  const cards = candidates.map(candidate => [...document.querySelectorAll('.vc-sourcing-candidate')].find(card => card.querySelector('.vc-sourcing-candidate-name').textContent === candidate.name))
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-name').title, candidates[0].name)
  assert.equal(cards[0].querySelector('.vc-sourcing-credit'), null)
  assert.equal(cards[0].querySelector('a'), null)
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-select-btn'), null)
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-footer button').textContent, zh.sourcingFindSimilar)
  const selectionButtons = () => [...document.querySelectorAll('.vc-sourcing-selection button')]
  assert.equal(selectionButtons().some(button => button.textContent === zh.sourcingClearSelection), false)
  await act(async () => cards[0].dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  assert.equal(cards[0].dataset.selected, 'true')
  assert(selectionButtons().some(button => button.textContent === zh.sourcingClearSelection))
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-select-btn').getAttribute('aria-pressed'), 'true')
  await act(async () => cards[0].querySelector('.vc-sourcing-candidate-select-btn').click())
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-select-btn').getAttribute('aria-pressed'), 'false')
  await act(async () => cards[0].querySelector('.vc-sourcing-candidate-select-btn').click())
  await act(async () => selectionButtons().find(button => button.textContent === zh.sourcingClearSelection).click())
  assert.equal(cards[0].querySelector('.vc-sourcing-candidate-select-btn'), null)
  assert.equal(document.querySelector('.vc-sourcing-selection'), null)
  assert.equal(cards[1].querySelector('.vc-sourcing-candidate-footer button').textContent, zh.sourcingFindSimilar)
  await act(async () => cards[1].querySelector('.vc-sourcing-candidate-menu').click())
  const details = [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.sourcingDetails)
  assert(details)
  await act(async () => details.click())
  assert.equal(document.querySelector('.vc-sourcing-inspector').dataset.open, 'true')
  assert(document.querySelector('.vc-sourcing-inspector').textContent.includes(candidates[1].name))
  const detailHeader = document.querySelector('.vc-sourcing-inspector-head')
  assert.equal(detailHeader.querySelectorAll('button').length, 1)
  assert.equal(detailHeader.textContent, zh.sourcingBackToSessions)
  assert.equal(document.querySelector('.vc-sourcing-inspector').getAttribute('aria-label'), zh.sourcingInspector)
  await act(async () => detailHeader.querySelector('button').click())
  assert.equal(document.querySelector('.vc-sourcing-inspector-head h3').textContent, zh.sourcingSessions)
  assert(document.querySelector('.vc-sourcing-inspector-close'))
  await act(async () => cards[0].querySelector('.vc-sourcing-candidate-open').click())
  const credit = document.querySelector('.vc-sourcing-inspector .vc-sourcing-credit')
  assert(credit.textContent.includes(candidates[0].photographer))
  assert.equal(credit.querySelectorAll('a').length, 2)
  await act(async () => cards[1].querySelector('.vc-sourcing-candidate-menu').click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(button => button.textContent === zh.sourcingAcceptStyle).click())
  assert.deepEqual(calls, [{ id: run.id, candidateId: candidates[1].id }])
  run = { ...run, candidates: Array.from({ length: 5 }, (_, index) => ({ ...candidates[0], id: 'reached-' + index })) }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(2))))
  assert.equal(progress(), zh.sourcingTargetReached.replace('{passed}', '5').replace('{target}', '5'))
  await act(async () => tabs()[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  assert.equal(tabs()[1].getAttribute('aria-selected'), 'true')
  assert.equal(document.getElementById(tabs()[1].getAttribute('aria-controls')).getAttribute('aria-labelledby'), tabs()[1].id)
})


test('sourcing sidebar supports bounded pointer and keyboard resizing and inert collapse', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    assert.fail(operation)
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const handle = document.querySelector('.vc-sourcing-inspector-resizer')
  const page = document.querySelector('.vc-sourcing-search-page')
  const width = () => page.style.getPropertyValue('--vc-sourcing-inspector')
  const key = async key => act(async () => handle.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  await key('ArrowLeft'); assert.equal(width(), '328px')
  await key('ArrowRight'); assert.equal(width(), '312px')
  const pointer = (type, x) => {
    const event = new dom.window.MouseEvent(type, { clientX: x, button: 0, bubbles: true, cancelable: true })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    return event
  }
  await act(async () => handle.dispatchEvent(pointer('pointerdown', 800)))
  await act(async () => window.dispatchEvent(pointer('pointermove', 100)))
  assert.equal(width(), '560px')
  await act(async () => window.dispatchEvent(pointer('pointerup', 1000)))
  assert.equal(width(), '240px')
  assert.equal(window.localStorage.getItem('vc.sourcing.inspectorWidth'), '240')
  await key('Home'); assert.equal(width(), '312px')
  await act(async () => document.querySelector('.vc-sourcing-inspector-close').click())
  const aside = document.querySelector('.vc-sourcing-inspector')
  assert.equal(aside.getAttribute('aria-hidden'), 'true')
  assert.equal(aside.inert, true)
  assert.equal(handle.tabIndex, -1)
})

test('sourcing sample dialog navigates, edits grades, removes samples and restores focus', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Skills = capsule.exports.createSourcingSkills(React, controls)
  const calls = []
  let skill = { ...documentarySkill, samples: [
    { imageId: 'sample-one', name: 'First sample', role: 'positive', grade: 'S' },
    { imageId: 'sample-two', name: 'Second sample', role: 'positive', grade: 'A' },
  ] }
  const actions = { async directCrop(operation, args) {
    calls.push({ operation, args })
    skill = { ...skill, revision: skill.revision + 1, samples: operation === 'sourcing-skill-remove-sample' ? skill.samples.filter(sample => sample.imageId !== args.imageId) : skill.samples.map(sample => sample.imageId === args.imageId ? { ...sample, grade: args.grade } : sample) }
    return { skill }
  } }
  function Page() {
    const [saved, setSaved] = React.useState(skill)
    return React.createElement(Skills, { skills: [saved], actions, t: key => zh[key], onChanged: setSaved, onDeleted() {}, onUseSkill() {}, onRefresh() {} })
  }
  await act(async () => rendered.render(React.createElement(Page)))
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + skill.id + '"]').click())
  assert(document.querySelector('.vc-skills-criteria-grid'))
  await act(async () => document.querySelector('.vc-sample-thumbnail').click())
  assert(document.querySelector('.vc-sample-preview-aside').textContent.includes(zh.sourcingSkillSampleFile))
  await act(async () => document.querySelector('.vc-sample-preview-next').click())
  assert(document.querySelector('[role="dialog"] img').src.includes('sample-two'))
  await act(async () => document.querySelector('.vc-sample-preview-previous').click())
  const grade = document.querySelector('.vc-sample-preview-aside .vc-select-trigger')
  await act(async () => grade.click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === 'A').click())
  assert.equal(calls[0].args.grade, 'A')
  assert(document.querySelector('[role="dialog"]'))
  await act(async () => document.querySelector('.vc-sample-preview-remove').click())
  assert(document.querySelector('[role="dialog"] img').src.includes('sample-two'))
  await act(async () => document.querySelector('.vc-sample-preview-remove').click())
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert.equal(document.activeElement, document.querySelector('.vc-skills-detail-title-row h2'))
})

test('sourcing policy separates rules, review stages and outcomes', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Policy = capsule.exports.createSourcingPolicy(React, controls)
  await act(async () => rendered.render(React.createElement(Policy, { t: key => zh[key] })))
  assert(document.querySelector('.vc-policy-scope-bar'))
  assert.equal(document.querySelectorAll('.vc-policy-rules-sheet > li').length, 5)
  assert.equal(document.querySelectorAll('.vc-policy-pipeline > li').length, 3)
  assert.equal(document.querySelectorAll('.vc-policy-outcome-card').length, 3)
})


test('sourcing searches omit duplicate permission by default and submit it only when checked', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const calls = [], reads = []
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') { reads.push(operation); return { skills: [documentarySkill] } }
    if (operation === 'sourcing-runs-list') { reads.push(operation); return { runs: [], pollIntervalMs: 30000 } }
    assert.equal(operation, 'sourcing-run-start')
    calls.push(args)
    return { run: { id: 'duplicate-run-' + calls.length, skill: documentarySkill, query: args.query, mode: args.mode, createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [], ...(args.allowDuplicates ? { allowDuplicates: true } : {}) } }
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const checkbox = () => document.querySelector('.vc-sourcing-dedup-controls input[type="checkbox"]')
  const start = () => document.querySelector('.vc-sourcing-command-submit')
  assert.equal(checkbox().checked, false)
  assert.equal(checkbox().closest('label').textContent, zh.sourcingAllowDuplicates)
  assert.deepEqual(reads.sort(), ['sourcing-runs-list', 'sourcing-skills-list'])
  await act(async () => start().click())
  assert.equal(Object.hasOwn(calls[0], 'allowDuplicates'), false)
  await act(async () => checkbox().click())
  await act(async () => start().click())
  assert.equal(calls[1].allowDuplicates, true)
  assert(document.querySelector('.vc-sourcing-run-meta').textContent.includes(zh.sourcingAllowDuplicatesBadge))
  assert.notEqual(calls[0].operationId, calls[1].operationId)
  await act(async () => checkbox().click())
  await act(async () => start().click())
  assert.equal(Object.hasOwn(calls[2], 'allowDuplicates'), false)
  assert.equal(document.querySelector('.vc-sourcing-run-meta').textContent.includes(zh.sourcingAllowDuplicatesBadge), false)
})

test('sourcing skipped counts explain empty completed searches while running and legacy runs keep their messages', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  let run = { id: 'skipped-run', skill: documentarySkill, query: 'Portrait', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [], skippedDuplicateCount: 17 }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    assert.equal(operation, 'sourcing-runs-list')
    return { runs: [run], pollIntervalMs: 30000 }
  } }
  const render = refreshKey => act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey, actions, t: key => zh[key] })))
  await render(0)
  assert.equal(document.querySelector('.vc-sourcing-skipped-tag').textContent, zh.sourcingSkippedDuplicates.replace('{count}', '17'))
  assert.equal(document.querySelector('.vc-sourcing-empty p').textContent, zh.sourcingAllSkippedEmpty.replace('{count}', '17'))
  run = { ...run, status: 'running' }
  await render(1)
  assert.equal(document.querySelectorAll('[data-image-generation-skeleton]').length, 6)
  run = { ...run, status: 'complete', candidates: [{ id: 'new-candidate', name: 'New image', status: 'passed' }] }
  await render(2)
  assert.equal(document.querySelectorAll('.vc-sourcing-candidate').length, 1)
  assert.equal(document.querySelector('.vc-sourcing-skipped-tag').textContent, zh.sourcingSkippedDuplicates.replace('{count}', '17'))
  const { skippedDuplicateCount, ...legacy } = run
  run = { ...legacy, candidates: [] }
  await render(3)
  assert.equal(document.querySelector('.vc-sourcing-skipped-tag'), null)
  assert.equal(document.querySelector('.vc-sourcing-empty p').textContent, zh.sourcingEmptyResults)
})

test('sourcing history reset requires confirmation and reports pending, failure, cleared and empty results', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const alternate = { ...documentarySkill, id: 'alternate-style', criteria: { ...documentarySkill.criteria, name: 'Alternate style' } }
  const calls = [], reset = Promise.withResolvers()
  let fail = true, cleared = 4
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill, alternate] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    if (operation === 'sourcing-skill-reset-history') {
      calls.push(args)
      if (fail) throw new Error('Isolated reset failure')
      if (calls.length === 2) return reset.promise
      return { reset: true, cleared }
    }
    assert.equal(operation, 'sourcing-run-start')
    return { run: { id: 'reset-search', skill: documentarySkill, query: args.query, mode: args.mode, createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] } }
  } }
  const props = { view: 'search', refreshKey: 0, actions, t: key => zh[key] }
  const open = () => document.querySelector('.vc-sourcing-dedup-controls button[aria-label="' + zh.sourcingResetHistory + '"]')
  const dialogButton = label => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === label)
  const notice = () => [...document.querySelectorAll('.vc-notice[role="status"]')].map(element => element.textContent)
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props)))
  assert.equal(open().getAttribute('aria-label'), zh.sourcingResetHistory)
  await act(async () => open().click())
  assert(document.querySelector('[role="dialog"]').textContent.includes(zh.sourcingResetHistoryConfirm.replace('{name}', documentarySkill.criteria.name)))
  await act(async () => dialogButton(zh.cancel).click())
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert.deepEqual(calls, [])
  await act(async () => open().click())
  await act(async () => dialogButton(zh.sourcingResetHistory).click())
  assert.equal(document.querySelector('[role="dialog"] [role="alert"]').textContent, zh.sourcingResetHistoryError)
  assert.deepEqual(calls, [{ id: documentarySkill.id }])
  fail = false
  await act(async () => dialogButton(zh.sourcingResetHistory).click())
  assert.equal(dialogButton(zh.sourcingResetHistory).disabled, true)
  assert.equal(dialogButton(zh.cancel).disabled, true)
  assert.equal(open().disabled, true)
  await act(async () => reset.resolve({ reset: true, cleared }))
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert(notice().includes(zh.sourcingResetHistoryDone.replace('{name}', documentarySkill.criteria.name).replace('{count}', '4')))
  await act(async () => document.querySelector('button[aria-label="' + zh.sourcingSkill + '"]').click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === alternate.criteria.name).click())
  assert.deepEqual(notice(), [])
  cleared = 0
  await act(async () => open().click())
  await act(async () => dialogButton(zh.sourcingResetHistory).click())
  assert.deepEqual(calls.at(-1), { id: alternate.id })
  assert(notice().includes(zh.sourcingResetHistoryEmpty.replace('{name}', alternate.criteria.name)))
  await act(async () => document.querySelector('.vc-sourcing-command-submit').click())
  assert.deepEqual(notice(), [])
})

test('saved built-in and custom Skill details reset dedup history without changing criteria, samples or drafts', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Skills = capsule.exports.createSourcingSkills(React, controls)
  const builtin = { ...documentarySkill, id: 'warm-human-life' }
  const custom = { ...documentarySkill, id: 'custom-history-style', criteria: { ...documentarySkill.criteria, name: 'Custom style' } }
  const calls = []
  let fail = true, cleared = 2
  const props = { skills: [builtin, custom], t: key => zh[key], actions: { async directCrop(operation, args) {
    assert.equal(operation, 'sourcing-skill-reset-history')
    calls.push(args)
    if (fail) throw new Error('Isolated reset failure')
    return { reset: true, cleared }
  } }, onChanged() { assert.fail('Resetting history does not change a Skill') }, onDeleted() { assert.fail('Resetting history does not delete a Skill') }, onUseSkill() {}, onRefresh() { assert.fail('Resetting history does not reload Skills') } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const confirmButton = () => [...document.querySelectorAll('[role="dialog"] button')].find(element => element.textContent === zh.sourcingResetHistory)
  const notice = () => [...document.querySelectorAll('.vc-skills-detail .vc-notice[role="status"]')].map(element => element.textContent)
  await act(async () => rendered.render(React.createElement(Skills, props)))
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + builtin.id + '"]').click())
  assert.equal(document.querySelector('.vc-skills-editor input').readOnly, true)
  await act(async () => button(zh.sourcingSkillEdit).click())
  const name = document.querySelector('.vc-skills-editor input')
  await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name, 'Unsaved history draft'); name.dispatchEvent(new window.Event('input', { bubbles: true })) })
  await act(async () => button(zh.sourcingResetHistory).click())
  assert(document.querySelector('[role="dialog"]').textContent.includes(builtin.criteria.name))
  await act(async () => button(zh.cancel).click())
  assert.deepEqual(calls, [])
  await act(async () => button(zh.sourcingResetHistory).click())
  await act(async () => confirmButton().click())
  assert.equal(document.querySelector('[role="dialog"] [role="alert"]').textContent, zh.sourcingResetHistoryError)
  assert.deepEqual(calls, [{ id: builtin.id }])
  fail = false
  await act(async () => confirmButton().click())
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert(notice().includes(zh.sourcingResetHistoryDone.replace('{name}', builtin.criteria.name).replace('{count}', '2')))
  assert.equal(document.querySelector('.vc-skills-editor input').value, 'Unsaved history draft')
  await act(async () => button(zh.sourcingSkills).click())
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + custom.id + '"]').click())
  assert.deepEqual(notice(), [])
  cleared = 0
  await act(async () => button(zh.sourcingResetHistory).click())
  await act(async () => confirmButton().click())
  assert.deepEqual(calls.at(-1), { id: custom.id })
  assert(notice().includes(zh.sourcingResetHistoryEmpty.replace('{name}', custom.criteria.name)))
})


test('saved Skills require explicit editing, cancel drafts and keep sample grade actions in a menu', async t => {
  const { rendered, controls } = sourcingDom(t)
  const Skills = capsule.exports.createSourcingSkills(React, controls)
  const calls = []
  let saved = { ...documentarySkill, samples: [{ imageId: 'menu-sample', name: 'Menu sample', role: 'positive', grade: 'S' }] }
  const actions = { async directCrop(operation, args) {
    calls.push({ operation, args })
    if (operation === 'sourcing-skill-update-sample') saved = { ...saved, revision: saved.revision + 1, samples: saved.samples.map(sample => ({ ...sample, grade: args.grade })) }
    else if (operation === 'sourcing-skill-remove-sample') saved = { ...saved, revision: saved.revision + 1, samples: [] }
    else assert.fail(operation)
    return { skill: saved }
  } }
  function Page() {
    const [skill, setSkill] = React.useState(saved)
    return React.createElement(Skills, { skills: [skill], actions, t: key => zh[key], onChanged: setSkill, onDeleted() {}, onUseSkill() {}, onRefresh() {} })
  }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const menuItem = label => [...document.querySelectorAll('[role="menuitem"]')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  await act(async () => rendered.render(React.createElement(Page)))
  await act(async () => document.querySelector('[data-sourcing-skill-id="' + saved.id + '"]').click())
  const name = () => document.querySelector('.vc-skills-editor input')
  assert.equal(name().readOnly, true)
  assert([...document.querySelectorAll('.vc-skills-editor textarea')].every(field => field.readOnly))
  assert.equal(document.querySelector('[data-field="subject"] textarea').rows, 5)
  assert.equal(document.querySelector('[data-field="markdown"] textarea').rows, 9)
  assert.equal(document.querySelector('[data-field="queries"] textarea').rows, 4)
  await act(async () => button(zh.sourcingSkillEdit).click())
  assert.equal(name().readOnly, false)
  await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name(), 'Draft name'); name().dispatchEvent(new window.Event('input', { bubbles: true })) })
  assert.equal(name().value, 'Draft name')
  await act(async () => button(zh.sourcingSkillCancelEdit).click())
  assert.equal(name().readOnly, true)
  assert.equal(name().value, saved.criteria.name)
  await act(async () => [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent.startsWith(zh.sourcingSkillTabSamples)).click())
  assert(document.querySelector('.vc-skills-import-grade .vc-select-trigger'))
  assert.equal(document.querySelector('.vc-skills-library-meta .vc-select'), null)
  assert.equal(button(zh.sourcingRemoveSample)?.closest('.vc-skills-library-meta') ?? null, null)
  await act(async () => document.querySelector('.vc-skills-card-menu-btn').click())
  assert(menuItem('A'))
  await act(async () => menuItem('A').click())
  assert.equal(calls[0].operation, 'sourcing-skill-update-sample')
  assert.equal(calls[0].args.grade, 'A')
  await act(async () => document.querySelector('.vc-skills-card-menu-btn').click())
  await act(async () => menuItem(zh.sourcingRemoveSample).click())
  assert.equal(calls[1].operation, 'sourcing-skill-remove-sample')
  assert.equal(document.querySelector('.vc-skills-library-card'), null)
  await act(async () => button(zh.sourcingSkills).click())
  await act(async () => document.querySelector('[data-sourcing-skill-id="new"]').click())
  assert.equal(name().readOnly, false)
})

test('sourcing run summary starts collapsed, exposes menu actions and surfaces selection controls', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  let run = { id: 'summary-run', skill: documentarySkill, query: 'Portrait', mode: 'unsplash-api', searchMode: 'hybrid', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: true, candidates: [{ id: 'summary-pass', name: 'Portrait candidate', status: 'passed' }] }
  const calls = []
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    calls.push({ operation, args })
    if (operation === 'sourcing-run-more') return { run }
    assert.fail(operation)
  } }
  const render = refreshKey => act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey, actions, t: key => zh[key] })))
  const item = label => [...document.querySelectorAll('[role="menuitem"]')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const open = () => act(async () => document.querySelector('.vc-sourcing-run-menu-btn').click())
  await render(0)
  assert.equal(document.querySelector('.vc-sourcing-run-expand-btn').getAttribute('aria-expanded'), 'false')
  assert.equal(document.querySelector('.vc-sourcing-run-details'), null)
  assert.equal(document.querySelector('.vc-sourcing-selection'), null)
  await open()
  assert(item(zh.sourcingSelectPassed)); assert(item(zh.sourcingMore)); assert(item(zh.sourcingDeleteRun))
  await act(async () => item(zh.sourcingMore).click())
  assert.equal(calls[0].operation, 'sourcing-run-more')
  await open()
  await act(async () => item(zh.sourcingSelectPassed).click())
  assert(document.querySelector('.vc-sourcing-selection').textContent.includes(zh.sourcingCreateBatch))
  assert.equal(document.querySelector('.vc-sourcing-candidate-select-btn').getAttribute('aria-pressed'), 'true')
  await act(async () => document.querySelector('.vc-sourcing-run-expand-btn').click())
  assert(document.querySelector('.vc-sourcing-run-details').textContent.includes(zh.sourcingSearchHybrid))
  await open()
  await act(async () => item(zh.sourcingDeleteRun).click())
  assert(document.querySelector('[role="dialog"]').textContent.includes(zh.sourcingDeleteRunConfirm.replace('{name}', run.query)))
  await act(async () => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === zh.cancel).click())
  run = { ...run, status: 'running' }
  await render(1)
  assert([...document.querySelectorAll('.vc-sourcing-run-bar-controls button')].some(button => button.textContent === zh.sourcingStop))
  await open()
  assert.equal(item(zh.sourcingDeleteRun), undefined)
  assert.equal(item(zh.sourcingMore), undefined)
})


test('sourcing related retries retain their operation id, surface task limits per card and abort only on unmount', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const source = { id: 'retry-source', skill: documentarySkill, query: 'Source gallery', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [
    { id: 'retry-seed', name: 'Retry seed', status: 'pending', canStartRelated: true },
    { id: 'limit-seed', name: 'Limit seed', status: 'blocked', canStartRelated: true },
  ] }
  const other = { ...source, id: 'other-gallery', query: 'Other gallery', status: 'complete', candidates: [] }
  const retry = Promise.withResolvers(), calls = []
  const actions = { async directCrop(operation, args, signal) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [source, other], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-read') return { run: other }
    if (operation === 'sourcing-related-start') {
      calls.push({ args, signal })
      if (args.candidateId === 'limit-seed') throw Object.assign(new Error('Concurrent task limit'), { code: 'SOURCING_RUN_LIMIT' })
      if (calls.length === 1) throw new Error('Transport reply lost')
      return retry.promise
    }
    assert.fail(operation)
  } }
  const props = view => ({ view, refreshKey: 0, actions, t: key => zh[key] })
  const cards = () => source.candidates.map(candidate => [...document.querySelectorAll('.vc-sourcing-candidate')].find(card => card.querySelector('.vc-sourcing-candidate-name').textContent === candidate.name))
  const similar = card => [...card.querySelectorAll('button')].find(button => button.textContent === zh.sourcingFindSimilar)
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props('search'))))
  await act(async () => similar(cards()[0]).click())
  assert(cards()[0].textContent.includes(zh.sourcingRelatedStartError))
  await act(async () => similar(cards()[0]).click())
  assert.equal(calls[0].args.operationId, calls[1].args.operationId)
  await act(async () => similar(cards()[1]).click())
  assert(cards()[1].textContent.includes(zh.sourcingRelatedLimit))
  assert.equal(similar(cards()[1]).disabled, false)
  const otherCard = [...document.querySelectorAll('.vc-sourcing-session-item')].find(item => item.textContent.includes(other.query))
  await act(async () => otherCard.querySelector('.vc-sourcing-session-open').click())
  assert.equal(calls[1].signal.aborted, false, 'Changing galleries does not cancel a child admission')
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props('hidden'))))
  assert.equal(calls[1].signal.aborted, false, 'Leaving the sourcing tab retains the admission')
  await act(async () => rendered.render(null))
  assert.equal(calls[1].signal.aborted, true)
  await act(async () => retry.resolve({ run: { ...source, id: 'late-child', candidates: [] } }))
  assert.equal(document.querySelector('.vc-sourcing-session-item'), null)
})

test('sourcing task cards poll actual activity text, expose terminal status and keep actions below a divider', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const timers = new Map(), interval = 731
  let token = 0, reads = 0
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { timers.set(++token, { callback, delay }); return token })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  let run = { id: 'activity-task', skill: documentarySkill, query: 'Activity portrait', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [], activity: { phase: 'waiting', text: '', updatedAt: '2026-01-01T00:00:01.000Z', activeRequests: 1 } }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') { reads += 1; return { runs: [run], pollIntervalMs: interval } }
    assert.fail(operation)
  } }
  const poll = async () => {
    const [id, timer] = [...timers].find(([, timer]) => timer.delay === interval) ?? []
    assert(timer, 'The host interval schedules task updates')
    timers.delete(id)
    await act(async () => timer.callback())
  }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const card = () => document.querySelector('.vc-sourcing-session-item')
  const preview = () => card().querySelector('.vc-sourcing-session-activity')
  assert(card().querySelector('.vc-sourcing-session-state').textContent.includes(zh.sourcingRunRunning))
  assert.equal(preview().textContent, zh.sourcingActivityWaiting)
  assert.equal(preview().getAttribute('aria-live'), null)
  run = { ...run, activity: { ...run.activity, phase: 'reasoning', text: 'Provider supplied reasoning one', updatedAt: '2026-01-01T00:00:02.000Z', requestId: 'activity-request' } }
  await poll()
  assert.equal(reads, 2)
  assert.equal(preview().textContent, zh.sourcingActivityLiveReasoning + run.activity.text)
  assert.equal(preview().title, run.activity.text)
  assert.equal(card().querySelector('.vc-sourcing-session-open').children.length, 3)
  run = { ...run, activity: { ...run.activity, phase: 'operating', contentKind: 'operation', operation: 'download-preview', operationStatus: 'running', text: '' } }
  await poll()
  assert.equal(preview().textContent, zh.sourcingActivityLiveOperation + zh.sourcingOperationDownloadPreview + ' · ' + zh.sourcingExecutionRunning)
  run = { ...run, activity: { ...run.activity, phase: 'responding', contentKind: 'response', text: 'Actual provider response' } }
  await poll()
  assert.equal(preview().textContent, zh.sourcingActivityLiveResponse + run.activity.text)
  run = { ...run, status: 'complete', activity: { ...run.activity, phase: 'complete', activeRequests: 0, text: 'Last actual provider output', updatedAt: '2026-01-01T00:00:03.000Z' } }
  await poll()
  assert.equal(card().querySelector('.vc-sourcing-session-state').textContent, zh.sourcingRunComplete)
  assert.equal(preview().textContent, zh.sourcingActivitySaved + run.activity.text)
  assert.equal([...timers.values()].some(timer => timer.delay === interval), false)
  const footer = card().querySelector('footer.vc-sourcing-session-footer')
  assert.deepEqual([...footer.querySelectorAll('button')].map(button => button.textContent), [zh.sourcingExecutionTitle, zh.sourcingDeleteRun])
  const css = await readFile(new URL('../src/client/sourcing.css', import.meta.url), 'utf8')
  assert.match(css, /\.vc-sourcing-session-footer\s*\{[^}]*border-block-start:\s*1px solid/)
  assert.match(css, /\.vc-sourcing-candidate-footer\s*\{[^}]*border-block-start:\s*1px solid/)
  assert.match(css, /\.vc-sourcing-session-activity\s*\{[^}]*white-space:\s*nowrap/)
  assert.doesNotMatch(css, /\.vc-sourcing-session-open:hover\s*\{[^}]*background/)
  assert.doesNotMatch(css, /\.vc-sourcing-session-item\[data-active\]\s*\{[^}]*background/)
})

test('sourcing execution shows native payloads, returned reasoning, raw responses and honest historical gaps', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = { id: 'execution-task', skill: documentarySkill, query: 'Recorded task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [{ id: 'recorded-candidate', name: 'Recorded portrait', status: 'blocked', preview: 'https://images.example/portrait.jpg' }] }
  const first = { requestId: 'native-request', runId: run.id, candidateId: 'recorded-candidate', label: 'Recorded portrait', stage: 'preview', status: 'error', attempt: 1, createdAt: run.createdAt, elapsedMs: 2345, hasReasoning: true, hasResponse: true, historical: false, issue: 'Provider stopped after returning partial output' }
  const historical = { ...first, requestId: 'historical-request', label: 'Historical portrait', status: 'complete', issue: undefined, hasReasoning: false, hasResponse: false, historical: true }
  const noReasoning = { ...historical, requestId: 'empty-reasoning-request', label: 'No reasoning portrait', historical: false }
  const detail = { ...first, descriptor: { saved: 'Description only' }, request: { model: 'native-model', messages: [{ role: 'user', content: 'Exact native prompt' }], temperature: 0 }, metadata: { provider: 'recorded-provider', model: 'recorded-model', usage: { inputTokens: 29, outputTokens: 13 }, finish: 'length' }, reasoning: 'Actual reasoning returned by the provider', response: '{"partialNativeResponse":true', result: { accepted: false }, outputRecorded: true, truncated: true }
  const historicalDetail = { ...historical, descriptor: { saved: 'Historical request descriptor' }, reasoning: '', response: '', result: { savedReview: true }, outputRecorded: false, truncated: false }
  const emptyDetail = { ...noReasoning, descriptor: { saved: 'Recorded request descriptor' }, reasoning: '', response: '', outputRecorded: true, truncated: false }
  const calls = [], factories = [], copied = []
  t.mock.method(ui, 'writeClipboard', async value => { copied.push(value); return true })
  const actions = { async directCrop(operation, args, signal) {
    calls.push({ operation, args, signal })
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-list') return { requests: args.cursor ? [historical, noReasoning] : [first], nextCursor: args.cursor ? null : 'older-page', pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-read') return { detail: args.requestId === first.requestId ? detail : args.requestId === historical.requestId ? historicalDetail : emptyDetail }
    assert.fail(operation)
  } }
  const renderFactorySlot = (name, props) => { factories.push({ name, props }); return React.createElement('pre', { 'data-shared-reasoning': true }, props.text) }
  const props = { view: 'search', refreshKey: 0, actions, t: key => zh[key], renderFactorySlot }
  const dialog = () => document.querySelector('[role="dialog"]')
  const tab = key => [...dialog().querySelectorAll('[role="tab"]')].find(button => button.textContent === zh[key])
  const button = key => [...dialog().querySelectorAll('button')].find(button => button.textContent === zh[key])
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props)))
  assert.equal(calls.some(call => call.operation.startsWith('sourcing-execution-')), false)
  const opener = document.querySelector('.vc-sourcing-session-execution')
  opener.focus()
  await act(async () => opener.click())
  assert(dialog().classList.contains('vc-sourcing-execution-modal'))
  assert.equal(tab('sourcingExecutionOutput').getAttribute('aria-selected'), 'true')
  assert(factories.some(item => item.name === 'conversation.chat.reasoning.content' && item.props.text === detail.reasoning && item.props.running === false))
  assert.deepEqual(factories.at(-1), { name: 'conversation.chat.assistant.content', props: { text: detail.response, streaming: false, interrupted: false } })
  assert.equal(dialog().querySelector('[data-shared-reasoning]').textContent, detail.reasoning)
  assert(dialog().textContent.includes('recorded-provider'))
  assert(dialog().textContent.includes('recorded-model'))
  assert(dialog().textContent.includes(zh.sourcingExecutionTruncated))
  assert(dialog().textContent.includes(first.issue))
  await act(async () => tab('sourcingExecutionRequest').click())
  const native = dialog().querySelector('[aria-label="' + zh.sourcingExecutionNativeRequest + '"]')
  assert(native.textContent.includes('Exact native prompt'))
  assert.equal(native.textContent.includes('Description only'), false)
  await act(async () => native.querySelector('button').click())
  assert.equal(copied.at(-1), JSON.stringify(detail.request, null, 2))
  assert(native.textContent.includes(zh.sourcingExecutionCopied))
  await act(async () => tab('sourcingExecutionResponse').click())
  assert.equal(dialog().querySelector('[aria-label="' + zh.sourcingExecutionRawResponse + '"] code').textContent, detail.response)
  assert.equal(dialog().querySelector('[aria-label="' + zh.sourcingExecutionParsedResult + '"] code').textContent, JSON.stringify(detail.result, null, 2))
  await act(async () => button('sourcingExecutionLoadMore').click())
  assert(calls.some(call => call.operation === 'sourcing-execution-list' && call.args.cursor === 'older-page'))
  assert.equal(dialog().querySelectorAll('.vc-sourcing-execution-request').length, 3)
  await act(async () => [...dialog().querySelectorAll('.vc-sourcing-execution-request')].find(item => item.textContent.includes(historical.label)).click())
  assert.equal(tab('sourcingExecutionOutput').getAttribute('aria-selected'), 'true')
  assert(dialog().textContent.includes(zh.sourcingExecutionHistoricalMissing))
  assert.equal(dialog().querySelector('[data-shared-reasoning]'), null)
  await act(async () => tab('sourcingExecutionRequest').click())
  assert(dialog().querySelector('[aria-label="' + zh.sourcingExecutionDescriptor + '"]').textContent.includes('Historical request descriptor'))
  assert.equal(dialog().querySelector('[aria-label="' + zh.sourcingExecutionNativeRequest + '"]'), null)
  await act(async () => tab('sourcingExecutionResponse').click())
  assert.equal(dialog().querySelector('[aria-label="' + zh.sourcingExecutionRawResponse + '"]'), null)
  assert(dialog().querySelector('[aria-label="' + zh.sourcingExecutionParsedResult + '"]').textContent.includes('savedReview'))
  await act(async () => [...dialog().querySelectorAll('.vc-sourcing-execution-request')].find(item => item.textContent.includes(noReasoning.label)).click())
  assert(dialog().textContent.includes(zh.sourcingExecutionNoReasoning))
  await act(async () => dialog().querySelector('.vc-sourcing-execution-request').click())
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { ...props, renderFactorySlot: undefined })))
  assert.equal(dialog().querySelector('pre[aria-label="' + zh.sourcingExecutionReasoning + '"]').textContent, detail.reasoning)
  await act(async () => dialog().querySelector('button[aria-label="' + zh.close + '"]').click())
  assert.equal(dialog(), null)
  assert.equal(document.activeElement, opener)
  assert.equal(calls.some(call => call.operation === 'sourcing-run-stop'), false)
})

test('sourcing execution closing aborts its reads and ignores late replies from another task', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const makeRun = id => ({ id, skill: documentarySkill, query: `Task ${id}`, mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] })
  const a = makeRun('task-a'), b = makeRun('task-b')
  const summary = run => ({ requestId: `request-${run.id}`, runId: run.id, label: `Request ${run.id}`, stage: 'preview', status: 'complete', attempt: 1, createdAt: run.createdAt, hasReasoning: true, hasResponse: true, historical: false })
  const detail = run => ({ ...summary(run), descriptor: { task: run.id }, reasoning: `Reasoning for ${run.id}`, response: `Response for ${run.id}`, outputRecorded: true, truncated: false })
  const firstList = Promise.withResolvers(), bRead = Promise.withResolvers(), calls = []
  let aLists = 0
  const actions = { async directCrop(operation, args, signal) {
    calls.push({ operation, args, signal })
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [a, b], pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-list') {
      if (args.id === a.id && ++aLists === 1) return firstList.promise
      return { requests: [summary(args.id === a.id ? a : b)], nextCursor: null, pollIntervalMs: 30000 }
    }
    if (operation === 'sourcing-execution-read') return args.id === b.id ? bRead.promise : { detail: detail(a) }
    assert.fail(operation)
  } }
  const dialog = () => document.querySelector('[role="dialog"]')
  const close = () => act(async () => dialog().querySelector('button[aria-label="' + zh.close + '"]').click())
  const open = async id => { const button = [...document.querySelectorAll('.vc-sourcing-session-item')].find(item => item.textContent.includes(`Task ${id}`)).querySelector('.vc-sourcing-session-execution'); button.focus(); await act(async () => button.click()) }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  await open(a.id)
  const pendingList = calls.find(call => call.operation === 'sourcing-execution-list')
  await close()
  assert.equal(pendingList.signal.aborted, true)
  await open(b.id)
  const pendingRead = calls.find(call => call.operation === 'sourcing-execution-read' && call.args.id === b.id)
  assert(pendingRead)
  await act(async () => firstList.resolve({ requests: [summary(a)], nextCursor: null, pollIntervalMs: 30000 }))
  assert(dialog().textContent.includes(`Request ${b.id}`))
  assert.equal(dialog().textContent.includes(`Request ${a.id}`), false)
  await close()
  assert.equal(pendingRead.signal.aborted, true)
  await open(a.id)
  assert(dialog().textContent.includes(detail(a).reasoning))
  await act(async () => bRead.resolve({ detail: detail(b) }))
  assert(dialog().textContent.includes(detail(a).reasoning))
  assert.equal(dialog().textContent.includes(detail(b).reasoning), false)
  await close()
  assert.equal(calls.some(call => call.operation === 'sourcing-run-stop'), false)
})


test('sourcing execution rejects wrong owners, waits for first output and polls actual partial reasoning only while open', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const timers = new Map(), pollIntervalMs = 419
  let token = 0, lists = 0, reads = 0
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { timers.set(++token, { callback, delay }); return token })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  const run = { id: 'waiting-task', skill: documentarySkill, query: 'Waiting task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [] }
  let summary = { requestId: 'waiting-request', runId: run.id, label: 'Waiting request', stage: 'preview', status: 'running', attempt: 1, createdAt: run.createdAt, hasReasoning: false, hasResponse: false, historical: false }
  let detail = { ...summary, descriptor: { review: 'Waiting review' }, reasoning: '', response: '', outputRecorded: false, truncated: false }
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 313 }
    if (operation === 'sourcing-execution-list') {
      assert.equal('limit' in args, false, 'The host chooses a valid configured page size')
      return { requests: [++lists === 1 ? { ...summary, runId: 'another-task', label: 'Wrong task summary' } : summary], nextCursor: null, pollIntervalMs }
    }
    if (operation === 'sourcing-execution-read') return { detail: ++reads === 1 ? { ...detail, requestId: 'another-request', reasoning: 'Wrong request output' } : detail }
    assert.fail(operation)
  } }
  const dialog = () => document.querySelector('[role="dialog"]')
  const tab = key => [...dialog().querySelectorAll('[role="tab"]')].find(button => button.textContent === zh[key])
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  await act(async () => document.querySelector('.vc-sourcing-session-execution').click())
  assert(dialog().textContent.includes(zh.sourcingExecutionLoadError))
  assert.equal(dialog().textContent.includes('Wrong task summary'), false)
  await act(async () => dialog().querySelector('.vc-sourcing-execution-list [role="alert"] button').click())
  assert(dialog().textContent.includes(zh.sourcingExecutionReadError))
  assert.equal(dialog().textContent.includes('Wrong request output'), false)
  await act(async () => dialog().querySelector('.vc-sourcing-execution-detail [role="alert"] button').click())
  assert(dialog().textContent.includes(zh.sourcingExecutionWaiting))
  assert.equal(dialog().textContent.includes(zh.sourcingExecutionHistoricalMissing), false)
  await act(async () => tab('sourcingExecutionResponse').click())
  assert(dialog().querySelector('[role="tabpanel"]').textContent.includes(zh.sourcingExecutionWaiting))
  assert.equal(dialog().textContent.includes(zh.sourcingExecutionHistoricalMissing), false)
  await act(async () => tab('sourcingExecutionOutput').click())
  summary = { ...summary, hasReasoning: true, hasResponse: true }
  detail = { ...detail, ...summary, reasoning: 'Actual partial reasoning delta', response: 'Actual partial response', outputRecorded: true }
  const tick = [...timers].filter(([, timer]) => timer.delay === pollIntervalMs)
  assert.equal(tick.length, 2, 'Summary and selected-request polling use independent scopes')
  await act(async () => { for (const [id, timer] of tick) { timers.delete(id); timer.callback() } })
  assert.equal(dialog().querySelector('pre[aria-label="' + zh.sourcingExecutionReasoning + '"]').textContent, detail.reasoning)
  assert.equal(document.querySelectorAll('.vc-sourcing-execution-request').length, 1)
  await act(async () => dialog().querySelector('button[aria-label="' + zh.close + '"]').click())
  assert.equal([...timers.values()].some(timer => timer.delay === pollIntervalMs), false)
  assert.equal(document.querySelector('.vc-sourcing-session-item').dataset.status, 'running')
})

test('sourcing execution displays actual operations with input and result while keeping model reasoning separate', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = { id: 'operation-task', skill: documentarySkill, query: 'Operation task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] }
  const summary = { requestId: 'operation-request', runId: run.id, label: '', kind: 'operation', operation: 'search-related', stage: 'retrieval', status: 'complete', attempt: 0, createdAt: run.createdAt, elapsedMs: 320, hasReasoning: false, hasResponse: false, historical: false }
  const detail = { ...summary, descriptor: { operation: 'search-related' }, request: { photoId: 'seed-photo', page: 2 }, reasoning: '', response: '', result: { candidateCount: 7 }, outputRecorded: false, truncated: false }
  const calls = [], factories = []
  const actions = { async directCrop(operation, args) {
    calls.push(operation)
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-list') return { requests: [summary], nextCursor: null, pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-read') { assert.equal(args.requestId, summary.requestId); return { detail } }
    assert.fail(operation)
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key], renderFactorySlot: (...args) => { factories.push(args); return null } })))
  await act(async () => document.querySelector('.vc-sourcing-session-execution').click())
  const dialog = document.querySelector('[role="dialog"]')
  assert(dialog.querySelector('h3').textContent.includes(zh.sourcingOperationSearchRelated))
  assert.deepEqual([...dialog.querySelectorAll('[role="tab"]')].map(tab => tab.textContent), [zh.sourcingExecutionRequest, zh.sourcingExecutionResponse])
  assert.equal(dialog.querySelector('[role="tab"][aria-selected="true"]').textContent, zh.sourcingExecutionRequest)
  assert(dialog.querySelector('[aria-label="' + zh.sourcingExecutionOperationInput + '"]').textContent.includes('seed-photo'))
  assert.equal(dialog.textContent.includes(zh.sourcingExecutionHistoricalMissing), false)
  assert.equal(dialog.textContent.includes(zh.sourcingExecutionNoReasoning), false)
  await act(async () => [...dialog.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === zh.sourcingExecutionResponse).click())
  assert.equal(dialog.querySelector('[aria-label="' + zh.sourcingExecutionOperationResult + '"] code').textContent, JSON.stringify(detail.result, null, 2))
  assert.equal(dialog.querySelector('[aria-label="' + zh.sourcingExecutionRawResponse + '"]'), null)
  assert.equal(factories.length, 0)
  assert.equal(calls.some(operation => operation === 'sourcing-run-start' || operation === 'sourcing-run-stop'), false)
})


test('sourcing filters retain candidate cards and cached previews, newest cards lead and running placeholders shrink from six to one', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { createPreviewLoader } = capsule.exports
  const reads = [], releases = []
  const loader = createPreviewLoader({ concurrency: 2, fetch: async src => { reads.push(src); return new Response(new Blob(['image'])) }, createObjectURL: () => 'blob:retained-preview', revokeObjectURL: url => releases.push(url) })
  t.after(() => loader.dispose())
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, loader.load)
  let run = { id: 'cached-task', skill: documentarySkill, query: 'Cached task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [] }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    assert.fail(operation)
  } }
  const props = refreshKey => ({ view: 'search', refreshKey, actions, t: key => zh[key] })
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(0))))
  assert.equal(document.querySelectorAll('[data-image-generation-skeleton]').length, 6)
  const placeholders = [...document.querySelectorAll('.vc-sourcing-candidate-placeholder')]
  assert.equal(placeholders.length, 6)
  for (const placeholder of placeholders) {
    assert.ok(placeholder.querySelector('.vc-sourcing-placeholder-media > canvas[data-image-generation-skeleton]'))
    assert.ok(placeholder.querySelector('.vc-sourcing-placeholder-body'))
    assert.ok(placeholder.querySelector('.vc-sourcing-placeholder-footer'))
  }
  assert.equal(document.querySelectorAll('.vc-sourcing-placeholder-search').length, 0)
  assert.equal(placeholders[0].hasAttribute('data-searching'), true)
  assert.equal(placeholders[0].hasAttribute('data-sourcing-deck'), true)
  assert.equal(placeholders.slice(1).some(item => item.hasAttribute('data-searching')), false)
  run = { ...run, candidates: [{ id: 'first', name: 'First', status: 'passed', preview: 'https://images.example/shared.jpg' }, { id: 'second', name: 'Second', status: 'blocked', preview: 'https://images.example/shared.jpg' }] }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(1))))
  assert.equal(document.querySelectorAll('[data-image-generation-skeleton]').length, 1)
  const leading = document.querySelector('.vc-sourcing-results-grid > :first-child')
  assert.ok(leading.classList.contains('vc-sourcing-candidate-placeholder'))
  assert.equal(leading.hasAttribute('data-searching'), true)
  assert.equal(leading.hasAttribute('data-sourcing-deck'), true)
  assert.equal(document.querySelectorAll('.vc-sourcing-placeholder-search').length, 0)
  assert.ok(leading.nextElementSibling.classList.contains('vc-sourcing-candidate'))
  assert.deepEqual([...document.querySelectorAll('.vc-sourcing-candidate-name')].map(item => item.textContent), ['Second', 'First'])
  assert.deepEqual(reads, ['https://images.example/shared.jpg'])
  const first = [...document.querySelectorAll('.vc-sourcing-candidate')].find(item => item.textContent.includes('First'))
  await act(async () => { await new Promise(resolve => setImmediate(resolve)) })
  const image = first.querySelector('img')
  assert.ok(image)
  assert.ok(first.querySelector('.vc-sourcing-card-flight > .vc-sourcing-card-front'))
  assert.ok(first.querySelector('.vc-sourcing-card-back[aria-hidden]'))
  assert.ok(first.querySelector('.vc-sourcing-card-sheen[aria-hidden]'))
  const tab = key => [...document.querySelectorAll('.vc-sourcing-status-tabs [role="tab"]')].find(item => item.textContent.startsWith(zh[key]))
  await act(async () => tab('sourcingBlocked').click())
  assert.equal(first.hidden, true)
  await act(async () => tab('sourcingPassed').click())
  assert.equal(first.hidden, false)
  assert.equal(first.querySelector('img').src, image.src)
  await act(async () => first.querySelector('.vc-sourcing-candidate-open').click())
  assert.equal(document.querySelector('.vc-sourcing-inspector img').src, 'blob:retained-preview')
  assert.equal(reads.length, 1, 'The candidate and inspector share the cached blob')
  assert.equal(releases.length, 1, 'Switching between disjoint filters releases the old shared URL while the cached blob avoids another fetch')
  run = { ...run, status: 'complete' }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, props(2))))
  assert.equal(document.querySelectorAll('[data-image-generation-skeleton]').length, 0)
  const css = await readFile(new URL('../src/client/sourcing.css', import.meta.url), 'utf8')
  assert.match(css, /\.vc-sourcing-candidate\[hidden\][^{]*\{\s*display:\s*none/)
})

test('sourcing deletion keeps dedup history checked by default and forwards explicit opt-out', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = { id: 'delete-task', skill: documentarySkill, query: 'Delete task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [] }
  const calls = []
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-delete') { calls.push(args); return { deleted: true } }
    assert.fail(operation)
  } }
  const render = refreshKey => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey, actions, t: key => zh[key] }))
  const confirmDelete = () => [...document.querySelectorAll('[role="dialog"] button')].find(item => item.textContent === zh.sourcingDeleteRun)
  await act(async () => render(0))
  await act(async () => document.querySelector('.vc-sourcing-session-action').click())
  assert.equal(document.querySelector('[role="dialog"] input[type="checkbox"]').checked, true)
  assert(document.querySelector('[role="dialog"]').classList.contains('vc-sourcing-confirm-modal'))
  await act(async () => confirmDelete().click())
  assert.deepEqual(calls[0], { id: run.id, preserveHistory: true })
  await act(async () => render(1))
  await act(async () => document.querySelector('.vc-sourcing-session-action').click())
  await act(async () => document.querySelector('[role="dialog"] input[type="checkbox"]').click())
  await act(async () => confirmDelete().click())
  assert.deepEqual(calls[1], { id: run.id, preserveHistory: false })
})

test('sourcing image history pages deleted task records and refreshes current dedup membership after confirmed removal', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const row = (id, inDedup, deleted = false) => ({ id: `history-task:${id}`, runId: 'history-task', candidateId: id, skillId: documentarySkill.id, skillName: documentarySkill.criteria.name, query: 'History query', createdAt: '2026-01-01T00:00:00.000Z', deleted, inDedup, ...(inDedup ? { dedupOutcome: 'passed' } : {}), candidate: { id, name: id, status: 'passed' } })
  const calls = []
  let removed = false
  const actions = { async directCrop(operation, args) {
    calls.push({ operation, args })
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [], pollIntervalMs: 30000 }
    if (operation === 'sourcing-history-list') return args.cursor ? { removeLimit: 200, entries: [row('older', false)], nextCursor: null } : { removeLimit: 200, entries: [row('deleted', !removed, true), { ...row('sample', true), dedupOutcome: 'sample' }], nextCursor: 'history-task:sample' }
    if (operation === 'sourcing-history-remove') { assert.deepEqual(args, { ids: ['history-task:deleted'] }); removed = true; return { removed: 1 } }
    assert.fail(operation)
  } }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  await act(async () => [...document.querySelectorAll('button')].find(item => item.textContent === zh.sourcingHistory).click())
  const history = () => document.querySelector('.vc-sourcing-history-modal')
  assert(history().textContent.includes(zh.sourcingHistoryDeletedTask))
  const rowNode = name => [...history().querySelectorAll('.vc-sourcing-history-row')].find(item => item.querySelector('.vc-sourcing-history-name').textContent === name)
  assert.equal(rowNode('sample').querySelector('input').disabled, true)
  await act(async () => [...history().querySelectorAll('button')].find(item => item.textContent === zh.sourcingExecutionLoadMore).click())
  assert.equal(history().querySelectorAll('.vc-sourcing-history-row').length, 3)
  assert.deepEqual(calls.filter(call => call.operation === 'sourcing-history-list').map(call => call.args), [{}, { cursor: 'history-task:sample' }], 'Loading another page does not replay the first page')
  await act(async () => rowNode('deleted').querySelector('input').click())
  await act(async () => [...history().querySelectorAll('button')].find(item => item.textContent === zh.sourcingHistoryRemoveSelected).click())
  assert.equal(calls.some(call => call.operation === 'sourcing-history-remove'), false)
  const confirmation = [...document.querySelectorAll('[role="dialog"]')].at(-1)
  await act(async () => [...confirmation.querySelectorAll('button')].find(item => item.textContent === zh.sourcingHistoryRemoveSelected).click())
  assert.equal(rowNode('deleted').querySelector('input').disabled, true)
  assert(rowNode('deleted').textContent.includes(zh.sourcingHistoryOutsideDedup))
  assert.equal(history().querySelectorAll('.vc-sourcing-history-row').length, 3, 'Removal refreshes every loaded page')
})

test('sourcing SSE streams native reasoning and assistant text, pauses scroll following and aborts on close', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = { id: 'stream-task', skill: documentarySkill, query: 'Stream task', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [] }
  const summary = { requestId: 'stream-request', runId: run.id, kind: 'model', label: 'Real model request', stage: 'preview', status: 'running', attempt: 1, createdAt: run.createdAt, hasReasoning: false, hasResponse: false, historical: false }
  let detail = { ...summary, descriptor: { operation: 'review' }, reasoning: '', response: '', outputRecorded: false, truncated: false }
  let stream, signal
  const requests = []
  const transport = capsule.exports.createCuratorTransport({ baseUrl: 'https://isolated.example/', signal: new AbortController().signal, async fetch(url, init) {
    requests.push({ url: String(url), body: JSON.parse(init.body) }); signal = init.signal
    return new Response(new ReadableStream({ start(controller) { stream = controller } }), { headers: { 'content-type': 'text/event-stream' } })
  } })
  const calls = [], factories = []
  const actions = { followSourcingExecution: transport.followSourcingExecution, async directCrop(operation) {
    calls.push(operation)
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    if (operation === 'sourcing-execution-list') return { requests: [summary], nextCursor: null, pollIntervalMs: 30000 }
    assert.fail(operation)
  } }
  const renderFactorySlot = (name, props) => { factories.push({ name, props }); return React.createElement('pre', { 'data-native-output': name }, props.text) }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key], renderFactorySlot })))
  await act(async () => document.querySelector('.vc-sourcing-session-execution').click())
  assert.deepEqual(requests, [{ url: 'https://isolated.example/api/visual-curator/sourcing-execution-stream', body: { operation: 'sourcing-execution-follow', args: { id: run.id, requestId: summary.requestId } } }])
  const push = async next => { detail = { ...detail, ...next }; await act(async () => { stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ detail })}\n\n`)); await new Promise(resolve => setImmediate(resolve)) }) }
  await push({ reasoning: 'Real streamed reasoning', hasReasoning: true })
  assert(factories.some(item => item.name === 'conversation.chat.reasoning.content' && item.props.text === detail.reasoning && item.props.running))
  assert(document.querySelector('[role="timer"]'))
  const viewport = document.querySelector('.vc-sourcing-execution-live')
  Object.defineProperties(viewport, { scrollHeight: { configurable: true, value: 900 }, clientHeight: { configurable: true, value: 200 } })
  viewport.scrollTop = 50
  await act(async () => viewport.dispatchEvent(new dom.window.Event('scroll', { bubbles: true })))
  await push({ reasoning: 'Real streamed reasoning continued', response: 'Actual assistant response', hasResponse: true })
  assert(factories.some(item => item.name === 'conversation.chat.assistant.content' && item.props.text === detail.response && item.props.streaming))
  assert.equal(viewport.scrollTop, 50)
  assert.equal(factories.filter(item => item.name === 'conversation.chat.assistant.content').at(-1).props.interrupted, false)
  await push({ status: 'cancelled' })
  assert.equal(factories.filter(item => item.name === 'conversation.chat.assistant.content').at(-1).props.interrupted, true)
  assert.equal(calls.includes('sourcing-execution-read'), false, 'The production stream does not poll selected output')
  await act(async () => document.querySelector('.vc-sourcing-execution-modal button[aria-label="' + zh.close + '"]').click())
  assert.equal(signal.aborted, true)
  stream.close()
})

function sourcingHistoryRow(id, candidate = {}) {
  return { id: `history-task:${id}`, runId: 'history-task', candidateId: id, skillId: documentarySkill.id, skillName: documentarySkill.criteria.name, query: 'History query', createdAt: '2026-01-01T00:00:00.000Z', deleted: true, inDedup: true, dedupOutcome: 'passed', candidate: { id, name: id, status: 'passed', ...candidate } }
}

test('sourcing history observes its nearest scroll container, requests only the next cursor and stops after a page error', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const observers = [], calls = [], pending = Promise.withResolvers()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
  class Observer {
    constructor(callback, options) { this.callback = callback; this.options = options; observers.push(this) }
    observe(target) { this.target = target }
    disconnect() { this.disconnected = true }
    intersect() { this.callback([{ isIntersecting: true, target: this.target }]) }
  }
  Object.assign(globalThis, { IntersectionObserver: Observer })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'IntersectionObserver', previous); else delete globalThis.IntersectionObserver })
  const History = capsule.exports.createSourcingHistory(React, controls, async src => ({ url: src, release() {} }))
  const invoke = async (operation, args, signal) => {
    assert.equal(operation, 'sourcing-history-list'); calls.push({ args, signal })
    if (!args.cursor) return { removeLimit: 200, entries: [sourcingHistoryRow('first')], nextCursor: 'history-task:first', deletedCount: 3 }
    if (args.cursor === 'history-task:first') return pending.promise
    throw new Error('Isolated next-page failure')
  }
  await act(async () => rendered.render(React.createElement(History, { invoke, skills: [documentarySkill], t: key => zh[key], onClose() {} })))
  const first = observers.at(-1)
  assert.equal(first.options.rootMargin, '160px')
  const scrollRoot = first.target.parentElement
  scrollRoot.style.overflowY = 'auto'
  await act(async () => { first.intersect(); first.intersect() })
  assert.equal(first.disconnected, true)
  assert.equal(calls.length, 2, 'Repeated observer notifications share one in-flight cursor request')
  assert.equal(calls[1].args.cursor, 'history-task:first')
  assert(document.querySelector('[role="status"]').textContent.includes(zh.sourcingHistoryLoadingMore))
  await act(async () => pending.resolve({ removeLimit: 200, entries: [sourcingHistoryRow('first'), sourcingHistoryRow('second')], nextCursor: 'history-task:second', deletedCount: 4 }))
  assert.equal(document.querySelectorAll('.vc-sourcing-history-row').length, 2)
  assert.equal(observers.at(-1).options.root, scrollRoot)
  const errorObserver = observers.at(-1)
  await act(async () => errorObserver.intersect())
  assert.equal(calls.length, 3)
  assert.equal(calls[2].args.cursor, 'history-task:second')
  assert(document.querySelector('[role="alert"]').textContent.includes(zh.sourcingHistoryLoadError))
  await act(async () => errorObserver.intersect())
  assert.equal(calls.length, 3, 'The failed cursor requires an explicit retry')
  assert.equal([...document.querySelectorAll('button')].find(button => button.textContent === zh.sourcingExecutionLoadMore).disabled, true)
  await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === zh.sourcingHistoryClearDeleted).click())
  assert(document.querySelector('.vc-sourcing-confirm-modal').textContent.includes(zh.sourcingHistoryClearConfirm.replace('{count}', '4')))
  await act(async () => window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
})

test('sourcing history aborts pending pages on filter change, refresh and unmount and ignores stale replies', async t => {
  const { rendered, controls } = sourcingDom(t)
  const History = capsule.exports.createSourcingHistory(React, controls, async src => ({ url: src, release() {} }))
  const requests = [], pending = []
  const invoke = async (operation, args, signal) => {
    assert.equal(operation, 'sourcing-history-list'); requests.push({ args, signal })
    if (!args.cursor) return { removeLimit: 200, entries: [sourcingHistoryRow(args.status ?? 'first')], nextCursor: 'history-task:first' }
    const reply = Promise.withResolvers(); pending.push(reply); return reply.promise
  }
  await act(async () => rendered.render(React.createElement(History, { invoke, skills: [documentarySkill], t: key => zh[key], onClose() {} })))
  const button = label => [...document.querySelectorAll('button')].find(item => item.textContent === label)
  await act(async () => button(zh.sourcingExecutionLoadMore).click())
  const first = requests.at(-1)
  await act(async () => document.querySelector('button[aria-label="' + zh.sourcingReviewStatus + '"]').click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.sourcingBlocked).click())
  assert.equal(first.signal.aborted, true)
  await act(async () => pending[0].resolve({ removeLimit: 200, entries: [sourcingHistoryRow('stale')], nextCursor: null }))
  assert.deepEqual([...document.querySelectorAll('.vc-sourcing-history-name')].map(item => item.textContent), ['blocked'])
  await act(async () => button(zh.sourcingExecutionLoadMore).click())
  const second = requests.at(-1)
  await act(async () => button(zh.sourcingHistoryRefresh).click())
  assert.equal(second.signal.aborted, true)
  await act(async () => pending[1].resolve({ removeLimit: 200, entries: [sourcingHistoryRow('stale-refresh')], nextCursor: null }))
  assert.deepEqual([...document.querySelectorAll('.vc-sourcing-history-name')].map(item => item.textContent), ['blocked'])
  await act(async () => button(zh.sourcingExecutionLoadMore).click())
  const last = requests.at(-1)
  await act(async () => rendered.render(null))
  assert.equal(last.signal.aborted, true)
  await act(async () => pending[2].resolve({ removeLimit: 200, entries: [sourcingHistoryRow('stale-unmount')], nextCursor: null }))
})

test('sourcing history clears deleted records only after counted confirmation and keeps dedup removal opt-in', async t => {
  const { rendered, controls } = sourcingDom(t)
  const History = capsule.exports.createSourcingHistory(React, controls, async src => ({ url: src, release() {} }))
  const calls = []
  let deletedCount, cleared = false, fail = true
  const invoke = async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'sourcing-history-list') return { removeLimit: 200, entries: cleared ? [] : [sourcingHistoryRow('deleted')], nextCursor: null, ...(deletedCount === undefined ? {} : { deletedCount }) }
    assert.equal(operation, 'sourcing-history-clear')
    if (fail) throw new Error('Isolated clear failure')
    cleared = true; deletedCount = 0
    return { cleared: 4, removedDedup: 1 }
  }
  await act(async () => rendered.render(React.createElement(History, { invoke, skills: [documentarySkill], t: key => zh[key], onClose() {} })))
  const button = label => [...document.querySelectorAll('button')].find(item => item.textContent === label)
  assert.equal(button(zh.sourcingHistoryClearDeleted).disabled, true, 'Older hosts without a deleted count cannot clear history')
  deletedCount = 4
  await act(async () => button(zh.sourcingHistoryRefresh).click())
  await act(async () => document.querySelector('button[aria-label="' + zh.sourcingSkill + '"]').click())
  await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === documentarySkill.criteria.name).click())
  await act(async () => button(zh.sourcingHistoryClearDeleted).click())
  const confirmation = () => document.querySelector('.vc-sourcing-confirm-modal')
  assert(confirmation().textContent.includes(zh.sourcingHistoryClearConfirm.replace('{count}', '4')))
  assert.equal(confirmation().querySelector('input').checked, false)
  assert.equal(calls.filter(call => call.operation === 'sourcing-history-clear').length, 0)
  const confirm = () => [...confirmation().querySelectorAll('button')].find(item => item.textContent === zh.sourcingHistoryClearDeleted)
  await act(async () => confirm().click())
  assert.deepEqual(calls.at(-1).args, { skillId: documentarySkill.id, clearDedup: false })
  assert(confirmation().querySelector('[role="alert"]').textContent.includes(zh.sourcingHistoryClearError))
  assert.equal(document.querySelectorAll('.vc-sourcing-history-row').length, 1)
  await act(async () => confirmation().querySelector('input').click())
  fail = false
  await act(async () => confirm().click())
  assert.deepEqual(calls.filter(call => call.operation === 'sourcing-history-clear').at(-1).args, { skillId: documentarySkill.id, clearDedup: true })
  assert.equal(confirmation(), null)
  assert.equal(document.querySelectorAll('.vc-sourcing-history-row').length, 0)
  assert.equal(button(zh.sourcingHistoryClearDeleted).disabled, true)
  assert.equal(calls.at(-1).args.cursor, undefined, 'A successful clear restarts from the first page')
})

test('sourcing history previews use reviewed-image leases, navigate loaded images and close without dismissing history', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const initial = Promise.withResolvers(), retry = Promise.withResolvers(), leases = [], requests = []
  let fallbackReads = 0, closed = 0
  const loadPreview = async (src, signal) => {
    requests.push({ src, signal })
    if (src === '/reviewed-first') return initial.promise
    if (src === '/fallback-second' && ++fallbackReads > 1) {
      if (fallbackReads === 2) throw new Error('Isolated preview failure')
      return retry.promise
    }
    const lease = { url: 'blob:' + src, released: false, release() { this.released = true } }; leases.push(lease); return lease
  }
  const History = capsule.exports.createSourcingHistory(React, controls, loadPreview)
  const invoke = async operation => { assert.equal(operation, 'sourcing-history-list'); return { removeLimit: 200, entries: [sourcingHistoryRow('first', { preview: '/thumbnail-first', reviewImage: '/reviewed-first' }), sourcingHistoryRow('second', { preview: '/fallback-second' }), sourcingHistoryRow('unavailable')], nextCursor: null } }
  await act(async () => rendered.render(React.createElement(History, { invoke, skills: [documentarySkill], t: key => zh[key], onClose() { closed += 1 } })))
  const thumbnails = [...document.querySelectorAll('button.vc-sourcing-history-image')]
  assert.equal(thumbnails.length, 2)
  assert.equal([...document.querySelectorAll('.vc-sourcing-history-row')].at(-1).querySelector('button'), null)
  assert.equal(thumbnails[0].getAttribute('aria-label'), zh.sourcingHistoryPreview.replace('{name}', 'first'))
  await act(async () => thumbnails[0].click())
  assert(document.querySelector('.vc-sourcing-history-preview [role="status"]').textContent.includes(zh.galleryPreviewLoading))
  assert.equal(requests.at(-1).src, '/reviewed-first')
  const firstLease = { url: 'blob:reviewed-first', released: false, release() { this.released = true } }
  await act(async () => initial.resolve(firstLease))
  let preview = [...document.querySelectorAll('[role="dialog"]')].at(-1)
  assert.equal(preview.querySelector('img').getAttribute('src'), firstLease.url)
  assert.equal(document.activeElement.getAttribute('aria-label'), zh.close)
  await act(async () => preview.querySelector('button[aria-label="' + zh.wallpaperGalleryNext + '"]').click())
  assert.equal(firstLease.released, true)
  assert(document.querySelector('.vc-sourcing-history-preview [role="alert"]').textContent.includes(zh.galleryPreviewError))
  await act(async () => [...document.querySelectorAll('.vc-sourcing-history-preview button')].find(item => item.textContent === zh.retry).click())
  const fallbackLease = { url: 'blob:fallback-second', released: false, release() { this.released = true } }
  await act(async () => retry.resolve(fallbackLease))
  preview = [...document.querySelectorAll('[role="dialog"]')].at(-1)
  assert.equal(preview.querySelector('img').getAttribute('src'), fallbackLease.url)
  assert.equal(preview.querySelector('button[aria-label="' + zh.wallpaperGalleryNext + '"]').disabled, true, 'Navigation skips images without a preview')
  assert.equal(document.activeElement.getAttribute('aria-label'), zh.close)
  await act(async () => window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(document.querySelectorAll('[role="dialog"]').length, 1)
  assert(document.querySelector('.vc-sourcing-history-modal'))
  assert.equal(closed, 0)
  assert.equal(fallbackLease.released, true)
  assert.equal(document.activeElement, thumbnails[0])
  assert.equal(requests.filter(request => request.src === '/reviewed-first').every(request => request.signal.aborted), true)
})

test('sourcing deal motion flips only new IDs, rebases overlaps and settles without residual styles', t => {
  const dom = new JSDOM('<ul><li data-sourcing-deck></li></ul>', { pretendToBeVisual: true })
  t.after(() => dom.window.close())
  const { window } = dom, grid = window.document.querySelector('ul')
  const frames = new Map(), preference = new window.EventTarget()
  preference.matches = false
  window.matchMedia = () => preference
  let now = 0, sequence = 0
  t.mock.method(window.performance, 'now', () => now)
  window.requestAnimationFrame = callback => { frames.set(++sequence, callback); return sequence }
  window.cancelAnimationFrame = id => frames.delete(id)
  const deck = grid.firstElementChild
  deck.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 350 })
  const positions = new Map()
  function card(id, left, top = 0) {
    const node = window.document.createElement('li')
    node.dataset.candidateId = id
    node.innerHTML = '<div class="vc-sourcing-card-flight"><div class="vc-sourcing-card-front"><img></div><div class="vc-sourcing-card-back"></div><div class="vc-sourcing-card-sheen"></div></div>'
    positions.set(id, { left, top })
    node.getBoundingClientRect = () => {
      const offset = node.style.transform.match(/translate3d\(([-.\d]+)px,([-.\d]+)px/)
      const position = positions.get(id)
      return { left: position.left + Number(offset?.[1] ?? 0), top: position.top + Number(offset?.[2] ?? 0), width: 200, height: 350 }
    }
    grid.append(node)
    return node
  }
  function advance(time) { now = time; const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(now) }
  const existing = card('existing', 220), image = existing.querySelector('img')
  window.document.body.append(grid)
  const motion = capsule.exports.createSourcingCardMotion(grid)
  t.after(() => motion.dispose())
  const view = { runId: 'run', context: 'all:all', active: true }
  motion.update(view)
  assert.equal(frames.size, 0, 'Existing history establishes a static baseline')
  positions.set('existing', { left: 440, top: 0 })
  const first = card('first', 220)
  motion.update(view)
  assert.equal(first.dataset.dealing, 'entry')
  assert.equal(existing.dataset.dealing, 'shift')
  assert.match(first.querySelector('.vc-sourcing-card-flight').style.transform, /rotateY\(176deg\)/)
  assert.equal(first.querySelector('.vc-sourcing-card-front').style.visibility, 'hidden')
  assert.equal(first.querySelector('.vc-sourcing-card-back').style.visibility, 'visible')
  assert.equal(existing.querySelector('img'), image)
  advance(300)
  const beforeFlip = first.querySelector('.vc-sourcing-card-flight').style.transform.match(/rotateY\(([^)]+)\)/)[1]
  const beforeX = Number(first.style.transform.match(/translate3d\(([^p]+)px/)[1])
  positions.set('first', { left: 440, top: 0 })
  positions.set('existing', { left: 0, top: 370 })
  card('second', 220)
  motion.update(view)
  assert.equal(first.querySelector('.vc-sourcing-card-flight').style.transform.match(/rotateY\(([^)]+)\)/)[1], beforeFlip, 'Overlap preserves the flip clock')
  assert.ok(Math.abs(Number(first.style.transform.match(/translate3d\(([^p]+)px/)[1]) - (beforeX - 220)) < .01)
  advance(500)
  assert.equal(first.querySelector('.vc-sourcing-card-front').style.visibility, 'visible')
  assert.equal(first.querySelector('.vc-sourcing-card-back').style.visibility, 'hidden')
  advance(1300)
  for (const node of [first, existing]) {
    assert.equal(node.hasAttribute('data-dealing'), false)
    assert.equal(node.style.transform, '')
    assert.equal(node.style.zIndex, '')
    assert.equal(node.style.willChange, '')
    assert.equal(node.querySelector('.vc-sourcing-card-flight').style.transform, '')
    assert.equal(node.querySelector('.vc-sourcing-card-front').style.visibility, '')
    assert.equal(node.querySelector('.vc-sourcing-card-sheen').style.opacity, '')
  }
  motion.update({ ...view, context: 'passed:all' })
  motion.update(view)
  assert.equal(frames.size, 0, 'Filtering does not replay arrivals')
  motion.update({ ...view, runId: 'other' })
  assert.equal(frames.size, 0, 'Switching runs does not replay arrivals')
})

test('sourcing deal motion caps each arrival batch and cancels for reduced motion, resize, hidden and completion', t => {
  const dom = new JSDOM('<ul><li data-sourcing-deck></li></ul>', { pretendToBeVisual: true })
  t.after(() => dom.window.close())
  const { window } = dom, grid = window.document.querySelector('ul'), preference = new window.EventTarget(), frames = new Map()
  preference.matches = false; window.matchMedia = () => preference
  let frame = 0
  window.requestAnimationFrame = callback => { frames.set(++frame, callback); return frame }
  window.cancelAnimationFrame = id => frames.delete(id)
  grid.firstElementChild.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 350 })
  window.document.body.append(grid)
  const motion = capsule.exports.createSourcingCardMotion(grid)
  t.after(() => motion.dispose())
  const view = { runId: 'run', context: 'all:all', active: true }
  motion.update(view)
  const add = id => {
    const node = window.document.createElement('li'); node.dataset.candidateId = id
    node.innerHTML = '<div class="vc-sourcing-card-flight"><div class="vc-sourcing-card-front"></div><div class="vc-sourcing-card-back"></div><div class="vc-sourcing-card-sheen"></div></div>'
    node.getBoundingClientRect = () => ({ left: 220, top: 0, width: 200, height: 350 }); grid.append(node); return node
  }
  for (let i = 0; i < 10; i++) add(String(i))
  motion.update(view)
  assert.equal(grid.querySelectorAll('[data-dealing="entry"]').length, 8)
  const assertClean = () => { assert.equal(frames.size, 0); assert.equal(grid.querySelectorAll('[data-dealing]').length, 0) }
  preference.matches = true; preference.dispatchEvent(new window.Event('change')); assertClean()
  preference.matches = false; add('reduced'); motion.update(view)
  window.dispatchEvent(new window.Event('resize')); assertClean()
  add('resize'); motion.update(view)
  Object.defineProperty(window.document, 'hidden', { configurable: true, value: true })
  window.document.dispatchEvent(new window.Event('visibilitychange')); assertClean()
  Object.defineProperty(window.document, 'hidden', { configurable: true, value: false })
  add('completion'); motion.update(view); motion.update({ ...view, active: false }); assertClean()
  motion.update(view); add('unmount'); motion.update(view); motion.dispose(); assertClean()
})

test('sourcing capacity notice clears when capacity returns or a session is selected while other failures remain', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  let first = { id: 'capacity-first', skill: documentarySkill, query: 'First session', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [] }
  const second = { ...first, id: 'capacity-second', query: 'Second session', status: 'complete' }
  let code = 'SOURCING_RUN_LIMIT'
  const actions = { async directCrop(operation, args) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [first, second], pollIntervalMs: 30000 }
    if (operation === 'sourcing-run-start') throw { code }
    if (operation === 'sourcing-run-read') return { run: args.id === first.id ? first : second }
    assert.fail(operation)
  } }
  const render = refreshKey => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey, actions, t: key => zh[key] }))
  const start = () => document.querySelector('.vc-sourcing-command-submit').click()
  const notice = key => [...document.querySelectorAll('[role="alert"]')].find(element => element.textContent === zh[key])
  await act(async () => render(0))
  await act(async () => start())
  assert.ok(notice('sourcingRunLimit'))
  first = { ...first, status: 'complete' }
  await act(async () => render(1))
  assert.equal(notice('sourcingRunLimit'), undefined, 'A lower running count clears only the capacity notice')
  first = { ...first, status: 'running' }
  await act(async () => render(2))
  code = 'unexpected'
  await act(async () => start())
  assert.ok(notice('sourcingRunStartError'))
  first = { ...first, status: 'complete' }
  await act(async () => render(3))
  assert.ok(notice('sourcingRunStartError'), 'Capacity changes retain unrelated failures')
  code = 'SOURCING_RUN_LIMIT'
  await act(async () => start())
  assert.ok(notice('sourcingRunLimit'))
  await act(async () => [...document.querySelectorAll('.vc-sourcing-session-open')].find(element => element.textContent.includes(second.query)).click())
  assert.equal(notice('sourcingRunLimit'), undefined, 'Selecting a session clears the old mutation notice')
})


test('sourcing previews follow page, filter, inspector and viewport visibility and release late leases', async t => {
  const { rendered, controls, observers, dom } = sourcingDom(t, { intersectImmediately: false })
  const reads = [], delayed = Promise.withResolvers()
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async (src, signal) => {
    const call = { src, signal, released: 0, url: `blob:visible-${reads.length}` }
    reads.push(call)
    const lease = { url: call.url, release() { call.released++ } }
    if (reads.length === 3) { await delayed.promise; return lease }
    return lease
  })
  t.after(() => delayed.resolve())
  const run = { id: 'visible-previews', skill: documentarySkill, query: 'Preserved search', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [
    { id: 'passed', name: 'Passed image', status: 'passed', preview: 'https://images.example/passed.jpg' },
    { id: 'blocked', name: 'Blocked image', status: 'blocked', preview: 'https://images.example/blocked.jpg' },
  ] }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    assert.fail(operation)
  } }
  const render = view => act(async () => rendered.render(React.createElement(SourcingWorkspace, { view, refreshKey: 0, actions, t: key => zh[key] })))
  const card = id => document.querySelector(`[data-candidate-id="${id}"]`)
  const intersect = (element, visible) => act(async () => { for (const observer of observers) observer.intersect(element, visible) })
  const setBrowserHidden = hidden => act(async () => { Object.defineProperty(document, 'hidden', { configurable: true, value: hidden }); document.dispatchEvent(new dom.window.Event('visibilitychange')) })
  await render('search')
  assert.equal(reads.length, 0, 'Mounted offscreen candidates acquire no preview lease')
  const passed = card('passed'), blocked = card('blocked'), passedFrame = passed.querySelector('.vc-sourcing-image'), blockedFrame = blocked.querySelector('.vc-sourcing-image')
  await intersect(passedFrame, true); await intersect(blockedFrame, true)
  assert.equal(reads.length, 2)
  const command = document.querySelector('.vc-sourcing-command-input input')
  await intersect(passedFrame, false)
  assert.equal(reads[0].signal.aborted, true); assert.equal(reads[0].released, 1)
  assert.equal(passed.querySelector('img'), null)
  await intersect(passedFrame, true)
  assert.equal(reads.length, 3)
  await render('hidden')
  assert.equal(reads[1].released, 1); assert.equal(reads[2].signal.aborted, true)
  await act(async () => delayed.resolve())
  assert.equal(reads[2].released, 1, 'A loader that finishes after cancellation releases its late lease')
  assert.equal(passed.querySelector('img'), null)
  await render('search')
  assert.equal(card('passed'), passed, 'Navigation preserves the candidate instance')
  assert.equal(document.querySelector('.vc-sourcing-command-input input'), command, 'The command draft keeps its input instance')
  assert.equal(reads.length, 5)
  const resumedPassed = reads.slice(3).find(read => read.src === run.candidates[0].preview)
  const resumedBlocked = reads.slice(3).find(read => read.src === run.candidates[1].preview)
  const tab = key => [...document.querySelectorAll('.vc-sourcing-status-tabs [role="tab"]')].find(item => item.textContent.startsWith(zh[key]))
  await act(async () => tab('sourcingPassed').click())
  assert.equal(blocked.hidden, true)
  assert.equal(resumedBlocked.released, 1, 'Filtered cards release their object URL while staying mounted')
  await act(async () => passed.querySelector('.vc-sourcing-candidate-open').click())
  const inspectorFrame = document.querySelector('.vc-sourcing-inspector .vc-sourcing-image')
  assert.ok(inspectorFrame)
  assert.equal(reads.length, 5, 'An offscreen inspector acquires no preview')
  await intersect(inspectorFrame, true)
  assert.equal(reads.length, 6)
  await act(async () => document.querySelector('.vc-sourcing-inspector-toggle').click())
  assert.equal(reads[5].released, 1, 'Closing a mounted inspector releases its preview')
  await setBrowserHidden(true)
  assert.equal(resumedPassed.released, 1)
  const count = reads.length
  await intersect(passedFrame, false); await intersect(passedFrame, true)
  assert.equal(reads.length, count, 'Viewport callbacks cannot acquire resources in the background')
  await setBrowserHidden(false)
  assert.equal(reads.length, count + 1)
  await act(async () => rendered.unmount())
  assert.equal(reads.at(-1).released, 1)
  assert.ok(observers.every(observer => observer.targets.size === 0), 'Unmount disconnects every shared visibility target')
  assert.ok(reads.every(read => read.released === 1), 'Each acquired lease is released exactly once')
})

test('sourcing background pages abort polling and refresh once on return while retaining the mounted search', async t => {
  const { rendered, controls, dom } = sourcingDom(t)
  const timers = new Map(), calls = [], delayed = Promise.withResolvers()
  let token = 0
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { timers.set(++token, { callback, delay }); return token })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = { id: 'background-poll', skill: documentarySkill, query: 'Retained running search', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'running', hasMore: false, candidates: [] }
  const actions = { async directCrop(operation, args, signal) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    assert.equal(operation, 'sourcing-runs-list')
    calls.push({ signal })
    if (calls.length === 2) return delayed.promise
    return { runs: [run], pollIntervalMs: 30000 }
  } }
  const setHidden = hidden => act(async () => { Object.defineProperty(document, 'hidden', { configurable: true, value: hidden }); document.dispatchEvent(new dom.window.Event('visibilitychange')) })
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const input = document.querySelector('.vc-sourcing-command-input input')
  const poll = [...timers].find(([, timer]) => timer.delay === 30000)
  assert.ok(poll)
  await act(async () => { timers.delete(poll[0]); poll[1].callback() })
  assert.equal(calls.length, 2)
  await setHidden(true)
  assert.equal(calls[1].signal.aborted, true)
  await act(async () => delayed.resolve({ runs: [], pollIntervalMs: 30000 }))
  assert.equal(document.querySelectorAll('.vc-sourcing-session-item').length, 1, 'A cancelled late poll cannot erase saved sessions')
  assert.equal([...timers.values()].some(timer => timer.delay === 30000), false)
  await setHidden(false)
  assert.equal(calls.length, 3, 'Returning to the browser performs one immediate summary read')
  assert.equal(document.querySelector('.vc-sourcing-command-input input'), input)
  assert.equal([...timers.values()].filter(timer => timer.delay === 30000).length, 1)
})


test('sourcing previews recover from load and image errors after returning to a visible candidate', async t => {
  const { rendered, controls, observers, dom } = sourcingDom(t, { intersectImmediately: false })
  const reads = []
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async (src, signal) => {
    const call = { signal, released: 0 }; reads.push(call)
    if (reads.length === 1) throw new Error('Preview fetch failed')
    return { url: `blob:recovered-${reads.length}`, release() { call.released++ } }
  })
  const run = { id: 'retry-preview', skill: documentarySkill, query: 'Retry preview', mode: 'unsplash-api', createdAt: '2026-01-01T00:00:00.000Z', status: 'complete', hasMore: false, candidates: [{ id: 'preview', name: 'Retry image', status: 'passed', preview: 'https://images.example/retry.jpg' }] }
  const actions = { async directCrop(operation) {
    if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
    if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
    assert.fail(operation)
  } }
  const render = view => act(async () => rendered.render(React.createElement(SourcingWorkspace, { view, refreshKey: 0, actions, t: key => zh[key] })))
  await render('search')
  const frame = document.querySelector('.vc-sourcing-image')
  const intersect = visible => act(async () => { for (const observer of observers) observer.intersect(frame, visible) })
  await intersect(true)
  assert.equal(frame.querySelector('img'), null)
  assert.equal(frame.textContent, zh.sourcingImageUnavailable)
  await intersect(false); await intersect(true)
  assert.equal(frame.querySelector('img').src, 'blob:recovered-2', 'A successful reacquisition clears the previous load failure')
  await act(async () => frame.querySelector('img').dispatchEvent(new dom.window.Event('error')))
  assert.equal(frame.querySelector('img'), null)
  assert.equal(frame.textContent, zh.sourcingImageUnavailable)
  await render('hidden')
  assert.equal(reads[1].released, 1)
  await render('search')
  assert.equal(frame.querySelector('img').src, 'blob:recovered-3', 'Returning to a candidate clears its previous image decode failure')
  await act(async () => rendered.unmount())
  assert.equal(reads[2].released, 1)
  assert.equal(reads[0].signal.aborted, true)
})

test('import dialog switches between OPPO and daily crop pipelines, defaults daily reasoning effort to low, and renders pipeline tags', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Page = createDirectCropPage(React, ui), starts = [], batches = []
  const configuration = { ...imageConfig, ownerScopeId: 'profile-switch', revision: 'profile-test', visionConfigured: true, limits: { pageSize: 20, maxImportFiles: 30, maxImportBytes: 20 * 1024 * 1024, maxClientRequestBytes: 65536, pollIntervalMs: 60000 }, source: { unsplash: { accounts: [] } } }
  const actions = { directScope: () => 'profile-switch', pickLocalReferences: async () => ({ files: [{ path: 'D:/astronaut.png', name: 'astronaut.png', size: 1024, readable: true }] }), directCrop: async (operation, args) => {
    if (operation === 'direct-crop-list') return { batches: [...batches], total: batches.length }
    if (operation === 'wallpaper-options') return imageOptions
    if (operation === 'crop-test-options') return { workspaces: [{ id: 'ws-1', title: 'Main', path: 'D:/ws' }], defaultWorkspaceId: 'ws-1', models: [] }
    if (operation === 'direct-crop-start') {
      starts.push(args)
      const runId = `run-${starts.length}`
      batches.push({ runId, name: args.name, directCrop: true, ...(args.cropProfile ? { cropProfile: args.cropProfile } : {}), removable: true, kind: 'crop', origin: 'local', status: 'completed', createdAt: '2026-12-15T08:00:00Z', taskBrief: args.name, matched: 1, unavailable: false, images: [], wallpaper: { runId, status: 'completed', total: 1, planned: 1, rendered: 1, reviewed: 1, passed: 1, attention: 0, budgetStopped: false, counts: {} } })
      return { runId }
    }
    throw new Error('Unexpected operation: ' + operation)
  } }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  const openImport = async () => {
    await act(async () => button(zh.directCropAddImages).click())
    await act(async () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.directCropLocal).click())
  }
  try {
    await act(async () => rendered.render(React.createElement(Page, { visible: true, refreshKey: 0, configuration, actions, t: key => zh[key], onManageAccounts() {} })))
    await openImport()
    assert.equal(document.querySelector('[role="tab"][aria-selected="true"]').textContent, zh.directCropProfileOppo)
    assert.equal(document.querySelector('button[aria-label="' + zh.directCropReasoningEffort + '"]').textContent, zh.directCropReasoningEffortHigh)
    await act(async () => [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === zh.directCropProfileDaily).click())
    assert.equal(document.querySelector('[role="tab"][aria-selected="true"]').textContent, zh.directCropProfileDaily)
    assert.equal(document.querySelector('button[aria-label="' + zh.directCropReasoningEffort + '"]').textContent, zh.directCropReasoningEffortLow)
    await act(async () => button(zh.directCropStart).click())
    assert.equal(starts[0]?.cropProfile, 'daily')
    assert.equal(starts[0]?.reasoningEffort, 'low')
    assert.equal(window.localStorage.getItem('visual-curator:direct-crop-profile:profile-switch'), 'daily')
    assert.ok(document.querySelector('[data-run-id="run-1"]').textContent.includes(zh.directCropProfileDaily))
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = previous.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

test('visual fallback notice surfaces specific timeout cause as a dismissible top-right notification', async t => {
  const { rendered, controls } = sourcingDom(t)
  const { SourcingWorkspace } = capsule.exports.createSourcingWorkbench(React, controls, async src => ({ url: src, release() {} }))
  const run = {
    id: 'timeout-fallback-run',
    skill: documentarySkill,
    query: 'Park bicycle',
    mode: 'unsplash-api',
    searchMode: 'hybrid',
    retrievalNotice: 'visual-fallback-keyword',
    retrievalIssue: 'source-request-timeout',
    issue: 'source-request-timeout',
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'error',
    hasMore: false,
    candidates: [],
  }
  const actions = {
    async directCrop(operation) {
      if (operation === 'sourcing-skills-list') return { skills: [documentarySkill] }
      if (operation === 'sourcing-runs-list') return { runs: [run], pollIntervalMs: 30000 }
      assert.fail('Unexpected operation: ' + operation)
    },
  }
  await act(async () => rendered.render(React.createElement(SourcingWorkspace, { view: 'search', refreshKey: 0, actions, t: key => zh[key] })))
  const toasts = () => [...document.querySelectorAll('.vc-sourcing-toast-stack .vc-sourcing-toast')]
  assert.equal(toasts().length, 2)
  assert.deepEqual(toasts().map(node => node.textContent), [zh.sourcingVisualFallbackTimeout, zh.sourcingRunIssue])
  await act(async () => toasts()[0].querySelector('.vc-sourcing-toast-close').click())
  assert.equal(toasts().length, 1)
  assert.equal(toasts()[0].textContent, zh.sourcingRunIssue)
  await act(async () => toasts()[0].querySelector('.vc-sourcing-toast-close').click())
  assert.equal(document.querySelector('.vc-sourcing-toast-stack'), null)
})
