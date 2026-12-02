/** Keyless replay of stopped activity, rating counts and the read-only gallery. */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
const names = ['Modal', 'Button', 'ImageLightbox', 'Input', 'TextArea', 'Switch', 'SegmentedControl', 'Menu']
const contents = names.map(name => `import {${name}} from '../../../packages/client/ui-primitives/src/${name}.tsx'`).join('\n') + `
  import { MenuItemButton } from '../../../packages/client/ui-primitives/src/Menu.tsx'
  import { IconRefreshOutlineRegular, IconClockOutlineRegular, IconChevronDownOutlineRegular } from '../../../packages/client/ui-primitives/src/icons/index.tsx'
  export const ui = { ${names.join(',')}, MenuItemButton, IconRefreshOutlineRegular, IconClockOutlineRegular, IconChevronDownOutlineRegular }
  export { createScheduledPipelineUi } from './src/client/scheduled-pipeline.tsx'
  export { scheduledPipelinePrompt, readScheduledPipeline } from './src/shared/scheduled-pipeline.ts'
  export { createScheduledRatings } from './src/client/scheduled-ratings.tsx'
  export { activeScheduledTaskIds } from './src/client/scheduled-activity.ts'
  export { zh } from './src/client/workbench-locale.ts'
`
const compiled = await build({ stdin: { contents, resolveDir: root, loader: 'ts' }, outfile: resolve(root, 'tests/scheduled-ui-memory.cjs'), bundle: true, write: false, external: ['react', 'react/*', 'react-dom', 'react-dom/*'], platform: 'node', format: 'cjs', loader: { '.css': 'empty', '.webp': 'empty' }, logLevel: 'silent' })
const filename = resolve(root, 'tests/scheduled-ui-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles.find(file => file.path.endsWith('.cjs')).text, filename)
const { ui, createScheduledRatings, activeScheduledTaskIds, zh } = capsule.exports
const expected = JSON.parse(await readFile(new URL('./fixtures/scheduled-ratings.expected.json', import.meta.url), 'utf8'))

test('terminal pipeline status clears activity even when a retained item says cropping', () => {
  const entry = { scheduleId: 'sa', status: 'stopped', items: [{ stage: 'cropping' }] }
  for (const status of ['stopped', 'completed', 'failed']) assert.deepEqual([...activeScheduledTaskIds({ entries: [{ ...entry, status }] }, null)], expected.terminalActivity)
  assert.deepEqual([...activeScheduledTaskIds({ entries: [{ ...entry, status: 'running' }] }, null)], ['sa'])
  const launch = { status: 'stopped', input: { automation: { scheduleId: 'sa' } }, wallpaper: { status: 'running' } }
  assert.deepEqual([...activeScheduledTaskIds(null, { entries: [{ launch, run: { status: 'running' } }] })], [])
  assert.deepEqual([...activeScheduledTaskIds(null, { entries: [{ launch: { ...launch, status: 'accepted' }, run: { status: 'completed' } }] })], ['sa'])
})

test('rating skeletons resolve into shared counts and paged S/A previews; failed reads can retry', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver, Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(document.getElementById('root')), Ratings = createScheduledRatings(React, ui), response = Promise.withResolvers(), calls = []
  const catalog = { snapshotId: '2d46bd88-82f2-434a-85af-fb3330667784', startDate: '2026-11-01', endDate: '2026-11-28', ignored: 0, items: Array.from({ length: 44 }, (_, i) => ({ key: i.toString(16).padStart(64, '0'), itemId: String(i), name: `Image ${i}`, grade: i < 42 ? 'S' : 'A', score: i, previewPath: `/api/visual-curator/resource?serverReference=${i}` })) }
  const invoke = async (operation, args, signal) => { calls.push({ operation, signal }); return response.promise }
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label)
  try {
    await act(async () => rendered.render(React.createElement(Ratings, { invoke, t: key => zh[key], selected: ['S'], onToggle() {} })))
    assert.equal(document.querySelectorAll('.vc-sa-rating-count-skeleton').length, 2)
    assert.equal(button(zh.scheduledPipelineViewImages).disabled, true)
    await act(async () => response.resolve(catalog))
    assert.deepEqual([...document.querySelectorAll('.vc-sa-rating-count')].map(x => x.textContent), expected.counts)
    await act(async () => button(zh.scheduledPipelineViewImages).click())
    assert.equal(document.querySelectorAll('figure').length, expected.initialPreviewImages)
    await act(async () => button(`${zh.taskMoreResults} · 40 / 42`).click())
    assert.equal(document.querySelectorAll('figure').length, expected.expandedPreviewImages)
    await act(async () => button(`${zh.scheduledPipelineGradeA} · 2`).click())
    assert.equal(document.querySelectorAll('figure').length, expected.aPreviewImages)
    assert.equal(calls.length, 1, 'Viewing either grade reuses the exact catalog counted by the form')
    await act(async () => document.querySelector('button[aria-label="' + zh.close + '"]').click())
    assert.equal(document.querySelector('[role="dialog"]'), null)
    let attempts = 0
    const retryInvoke = async () => { if (++attempts === 1) throw new Error('Fixture read unavailable'); return { ...catalog, items: [] } }
    await act(async () => rendered.render(React.createElement(Ratings, { invoke: retryInvoke, t: key => zh[key], selected: ['S'], onToggle() {} })))
    assert.equal(document.querySelector('[role="alert"]').textContent, zh.serverReferenceReadError)
    await act(async () => button(zh.retry).click())
    assert.equal(document.querySelector('[role="alert"]'), null)
    assert.deepEqual([...document.querySelectorAll('.vc-sa-rating-count')].map(x => x.textContent), expected.emptyCounts)
    await act(async () => rendered.unmount())
    assert(calls[0].signal.aborted)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})


test('the task menu retries only failed items of the latest pipeline and disables active or fully processed tasks', async () => {
  const keys = ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'MutationObserver', 'Element', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']
  const old = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])), dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  for (const key of keys.filter(key => !['getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'].includes(key))) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: dom.window[key] })
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window); globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const rendered = createRoot(document.getElementById('root')), Actions = capsule.exports.createScheduledPipelineUi(React, ui, () => () => null).ContextActions
  const latest = { id: '73d60bf5-ac4e-4d4f-87d8-7fc55d4c61a1', scheduleId: 'sa-task', status: 'failed', items: [{ stage: 'failed' }, { stage: 'awaiting-upload' }, { stage: 'completed' }] }
  let progress = { value: { entries: [latest] } }, closed = 0, refreshed = 0
  const pending = Promise.withResolvers(), calls = []
  const props = { task: { id: 'sa-task' }, disabled: false, t: key => zh[key], useScheduledPipelineProgress: selector => selector(progress), invoke: async (operation, args) => { calls.push({ operation, args }); return pending.promise }, refreshScheduledPipeline() { refreshed++ }, onClose() { closed++ } }
  try {
    await act(async () => rendered.render(React.createElement(Actions, props)))
    const button = () => document.querySelector('button')
    assert.equal(button().textContent, `${zh.scheduledPipelineRetryFailed} · 1`)
    await act(async () => button().click())
    assert.equal(button().disabled, true)
    assert.deepEqual(calls, JSON.parse(await readFile(new URL('./fixtures/sa-ui-failed-retry.expected.json', import.meta.url), 'utf8')).requests)
    await act(async () => pending.resolve({}))
    assert.equal(closed, 1); assert.equal(refreshed, 1)
    progress = { value: { entries: [{ ...latest, status: 'running' }] } }
    await act(async () => rendered.render(React.createElement(Actions, props)))
    assert.equal(button().disabled, true)
    progress = { value: { entries: [{ ...latest, status: 'awaiting-upload', items: [{ stage: 'awaiting-upload' }] }, latest] } }
    await act(async () => rendered.render(React.createElement(Actions, props)))
    assert.equal(button().disabled, true)
    progress = { value: { entries: [latest] } }
    await act(async () => rendered.render(React.createElement(Actions, { ...props, disabled: true })))
    assert.equal(button().disabled, true)
  } finally {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const key of keys) { const descriptor = old.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})

async function openPipelineForm(t, initial) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://isolated.example/', pretendToBeVisual: true })
  const globals = {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    HTMLButtonElement: dom.window.HTMLButtonElement, MutationObserver: dom.window.MutationObserver,
    Element: dom.window.Element, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true,
  }
  const original = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const rendered = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => rendered.unmount())
    dom.window.close()
    for (const name of Object.keys(globals)) {
      if (original[name]) Object.defineProperty(globalThis, name, original[name])
      else delete globalThis[name]
    }
  })
  const calls = [], requests = [], saved = []
  const invoke = async operation => {
    calls.push(operation)
    switch (operation) {
      case 'search-launch-options': return {
        workspaces: [{ id: 'ws', title: 'Workspace', path: '/workspace' }],
        conversationModels: [{ provider: 'native', model: 'main', label: 'Coordinator' }],
        visionModels: [{ provider: 'native', providerName: 'Native', id: 'vision', name: 'Vision' }],
        defaultTargetCount: 4, maxTargetCount: 20, previewSearch: true, agentBatchExecution: true,
      }
      case 'config-read': return { vision: { provider: 'native', model: 'vision' }, visionConfigured: true }
      case 'server-reference-list': return { snapshotId: '2d46bd88-82f2-434a-85af-fb3330667784', startDate: '2026-11-01', endDate: '2026-11-28', ignored: 0, items: [] }
      case 'wallpaper-options': {
        const response = Promise.withResolvers()
        requests.push(response)
        return response.promise
      }
      default: throw new Error(`Unexpected operation ${operation}`)
    }
  }
  const pipeline = capsule.exports.createScheduledPipelineUi(React, ui, createScheduledRatings(React, ui))
  const button = label => [...document.querySelectorAll('button')].find(element => element.textContent === label)
  const named = label => document.querySelector(`button[aria-label="${label}"]`)
  const props = { invoke, t: key => zh[key], useScheduledPipelineProgress: select => select({ value: null }) }
  const save = prompt => saved.push(capsule.exports.readScheduledPipeline(prompt))
  const content = initial
    ? React.createElement(pipeline.Editor, { ...props, value: capsule.exports.scheduledPipelinePrompt(initial), onChange: save })
    : React.createElement(pipeline.Action, { ...props, onSelect: value => save(value.prompt) })
  await act(async () => rendered.render(content))
  const open = () => act(async () => button(initial ? zh.scheduledPipelineEdit : zh.scheduledPipeline).click())
  await open()
  return { button, named, open, saved, calls, requests }
}

test('search-only schedules can be saved while image options are pending or unavailable', async t => {
  const { button, named, open, requests, saved } = await openPipelineForm(t)
  const toggleCrop = () => act(async () => named(zh.scheduledPipelineDirectCrop).click())
  const status = () => document.querySelector('.vc-sa-notice-row[role="status"][aria-busy="true"]')
  assert.equal(document.querySelector('.vc-sa-skeleton'), null)
  assert.equal(named(zh.scheduledWorkspace).textContent, 'Workspace · /workspace')
  assert.equal(status().textContent, zh.scheduledPipelineImageOptionsLoading)
  assert.equal(button(zh.scheduledNext).disabled, true)
  await act(async () => document.querySelector('button[data-grade="A"]').click())
  await toggleCrop()
  assert.equal(status(), null)
  assert.equal(button(zh.scheduledNext).disabled, false)
  await act(async () => button(zh.scheduledNext).click())
  assert.deepEqual(saved[0].grades, ['S'])
  assert.equal(saved[0].directCrop, false)
  assert.equal(saved[0].imageRoute, undefined)

  await open()
  assert.equal(named(zh.scheduledPipelineDirectCrop).getAttribute('aria-checked'), 'false')
  await toggleCrop()
  await act(async () => requests.at(-1).reject(new Error('Image catalog unavailable')))
  const error = document.querySelector('.vc-sa-card [role="alert"]')
  assert.equal(error.textContent, zh.scheduledPipelineImageOptionsFailed)
  assert.equal(button(zh.scheduledNext).disabled, true)
  await toggleCrop()
  assert.equal(document.querySelector('[role="alert"]'), null)
  await act(async () => button(zh.scheduledNext).click())
  assert.equal(saved.length, 2)
  assert.equal(saved[1].directCrop, false)
})

test('retrying the image catalog keeps the edited schedule and its saved image account and model', async t => {
  const imageRoute = { imageProvider: 'visual-curator-openai', imageSourceId: 'pinned', imageModel: 'pinned-model' }
  const initial = {
    version: 1, grades: ['S', 'A'], maxImagesPerRun: 5, targetCountPerImage: 4, workspaceId: 'ws',
    taskBrief: 'Find mountain photographs', conversationModel: { provider: 'native', model: 'main' },
    visionModel: { provider: 'native', model: 'vision' }, reasoningEffort: 'high', directCrop: true, imageRoute,
  }
  const { button, named, requests, saved, calls } = await openPipelineForm(t, initial)
  assert.equal(button(zh.scheduledApply).disabled, true)
  const brief = document.querySelector('textarea')
  await act(async () => requests[0].reject(new Error('Image catalog unavailable')))
  assert.equal(document.querySelector('.vc-sa-card [role="alert"]').textContent, zh.scheduledPipelineImageOptionsFailed)
  await act(async () => document.querySelector('button[data-grade="S"]').click())
  await act(async () => button(zh.retry).click())
  assert.equal(document.querySelector('[role="alert"]'), null)
  assert.equal(document.querySelector('.vc-sa-notice-row[role="status"]').textContent, zh.scheduledPipelineImageOptionsLoading)
  assert.equal(requests.length, 2)
  const sources = ['default', 'pinned'].map(id => ({ id, name: `${id} key`, available: true, models: [{ id: `${id}-model`, name: `${id} model` }] }))
  const catalog = {
    settings: { imageProvider: 'visual-curator-openai', imageSourceId: 'default', imageModel: 'default-model' },
    providers: [{ id: 'visual-curator-openai', name: 'API key', models: [], sources }], models: [],
  }
  const failedSource = { ...sources[1], models: [], modelError: 'IMAGE_MODEL_CATALOG_FAILED' }
  await act(async () => requests[1].resolve({ ...catalog, providers: [{ ...catalog.providers[0], sources: [sources[0], failedSource] }] }))
  assert.match(document.querySelector('.vc-sa-card [role="alert"]').textContent, /IMAGE_MODEL_CATALOG_FAILED/)
  assert.equal(button(zh.scheduledApply).disabled, true)
  await act(async () => button(zh.retry).click())
  assert.equal(requests.length, 3, 'A user retry refreshes even a freshly cached catalog with a failed account')
  assert.equal(button(zh.retry).disabled, true)
  await act(async () => requests[2].resolve(catalog))
  assert.equal(document.querySelector('.vc-sa-card [role="alert"]'), null)
  assert.equal(document.querySelector('textarea'), brief)
  assert.equal(named(zh.imageGenerationApiKey).textContent, 'pinned key')
  assert.equal(named(zh.wallpaperImageModel).textContent, 'pinned model')
  assert.equal(button(zh.scheduledApply).disabled, false)
  await act(async () => button(zh.scheduledApply).click())
  assert.deepEqual(saved[0].imageRoute, imageRoute)
  assert.equal(saved[0].taskBrief, initial.taskBrief)
  assert.deepEqual(saved[0].grades, ['A'])
  assert.equal(calls.filter(operation => operation === 'config-read').length, 1)
  assert.equal(calls.filter(operation => operation === 'search-launch-options').length, 1)
})
