/** Archived collection state must not hide saved task results. */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { createCuratorStore } from '../src/client/store.ts'
import { resolveCurrentConfig } from '../src/host/config.ts'

const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
const compiled = await build({ stdin: { contents: "export {createWorkbench} from './src/client/workbench.tsx'; export {createTaskHistory} from './src/client/task-history.tsx'; export {zh} from './src/client/workbench-locale.ts'", resolveDir: root, loader: 'ts' }, bundle: true, write: false, packages: 'external', platform: 'node', format: 'cjs', loader: { '.webp': 'dataurl' }, logLevel: 'silent' })
const filename = resolve(root, 'tests/workbench-history-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles[0].text, filename)
const { createWorkbench, createTaskHistory, zh } = capsule.exports, h = React.createElement
const ui = new Proxy({
  Button: ({ children, disabled, type, className, onClick }) => h('button', { disabled, type, className, onClick }, children),
  Menu: ({ anchor }) => anchor,
  Tag: ({ children }) => h('span', null, children),
  Modal: () => null,
}, { get: (target, key) => target[key] ?? (() => null) })
const Workbench = createWorkbench(React, ui), expected = JSON.parse(await readFile(new URL('./fixtures/archived-task.expected.json', import.meta.url), 'utf8'))

for (const archived of [true, 'missing']) test(`saved task remains visible when its collection is ${archived === true ? 'archived' : 'missing'}`, async () => {
  const previous = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])), dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.invalid/' })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const renderedRoot = createRoot(dom.window.document.getElementById('root'))
  const style = { styleId: 'archived', name: 'Archived cars', archived: true, revision: 1, draftId: 'draft', draftRevision: 1, rules: [], conflicts: [], referenceIds: [], releases: [], candidates: [] }
  const run = { runId: 'saved', styleId: style.styleId, kind: 'crop', status: 'completed', taskBrief: 'Saved twenty wallpapers', counts: { finalPassed: 20 }, warnings: [], results: [{ imageVersionId: 'final', name: 'Saved final wallpaper', width: 1845, height: 3280, kind: 'crop', previewPath: '/api/visual-curator/resource?imageVersionId=final', exportPermission: 'allowed', resultCategory: 'selected', selection: { kind: 'selected', qualification: 'auto-qualified', selectionId: 'selection', rank: 0, warnings: [] } }] }
  const unrelated = { ...style, styleId: 'unrelated', name: 'Other active collection', archived: false }
  const snapshot = { configuration: { ...resolveCurrentConfig({}), visionConfigured: true }, styles: [unrelated, ...(archived === true ? [style] : [])], images: [], runs: [{ ...run, results: [] }], usages: [], splits: [], evaluations: [], exports: [], suggestions: [] }
  const store = createCuratorStore({ invoke: async operation => operation === 'session-open' ? { sessionToken: 'fixture' } : operation === 'snapshot' ? snapshot : operation === 'run-get' ? run : Promise.reject(new Error(operation)) })
  try {
    await store.openTask(run.runId, 'saved-session')
    await store.reload(true, true)
    await act(async () => renderedRoot.render(h(Workbench, { useWorkbench: select => select(store.getSnapshot()), useVisionModels: select => select({ status: 'idle' }), useDatasets: select => select({ entries: [] }), useLaunches: select => select({ entries: [] }), actions: { ...store, datasets: {}, launches: {} }, t: key => zh[key], welcomeImage: '', logoImage: '', renderFactorySlot: () => null })))
    const document = dom.window.document
    assert.deepEqual({ welcome: !!document.querySelector('.vc-welcome'), results: document.querySelectorAll('.vc-result-card').length, image: document.querySelector('.vc-result-preview img')?.getAttribute('alt'), dimensions: document.querySelector('.vc-result-dimensions')?.textContent, archived: store.getSnapshot().snapshot.styles.find(item => item.styleId === style.styleId)?.archived ?? null }, { ...expected, archived: archived === true ? true : null })
    assert(document.body.textContent.includes('20'))
    assert.equal(document.querySelector('.vc-task-empty'), null)
  } finally { await act(async () => renderedRoot.unmount()); store.dispose(); dom.window.close(); for (const [key, descriptor] of Object.entries(previous)) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
})

test('result pagination observes the bottom, retains images after failure and retries the same filter without a more button', async () => {
  const expected = JSON.parse(await readFile(new URL('./fixtures/task-pagination.expected.json', import.meta.url), 'utf8'))
  const keys = ['window', 'document', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.invalid/' }), observers = [], calls = [], page = Promise.withResolvers()
  class Observer {
    connected = true
    constructor(callback) { this.callback = callback; observers.push(this) }
    observe() {}
    disconnect() { this.connected = false }
    intersect() { if (this.connected) this.callback([{ isIntersecting: true }]) }
  }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IntersectionObserver: Observer, IS_REACT_ACT_ENVIRONMENT: true })
  const image = id => ({ imageVersionId: id, name: id, width: 1600, height: 900, kind: 'remote-reference', previewPath: `/api/visual-curator/resource?imageVersionId=${id}`, resultCategory: 'selected', selection: { kind: 'selected', selectionId: id, qualification: 'auto-qualified', rank: 0, warnings: [] } })
  const run = { runId: 'pagination', kind: 'search', status: 'completed', taskBrief: 'Saved search', counts: {}, warnings: [], resultFilter: 'selected', outputKind: 'preview', results: [image('first')], pageToken: 'next' }
  const snapshot = { configuration: resolveCurrentConfig({}), styles: [], images: [], runs: [run], usages: [], splits: [], evaluations: [], exports: [], suggestions: [] }
  let fail = true
  const store = createCuratorStore({ invoke: async (operation, args) => {
    if (operation === 'session-open') return { sessionToken: 'fixture' }
    if (operation === 'snapshot') return snapshot
    assert.equal(operation, 'run-get')
    calls.push(args)
    if (!args.pageToken) return run
    if (fail) { fail = false; return page.promise }
    const { pageToken, ...fields } = run
    return { ...fields, results: [image('first'), image('second')] }
  } })
  const root = createRoot(document.getElementById('root')), History = createTaskHistory(React, ui)
  function App() {
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot)
    return h(History, { runs: state.snapshot.runs, selected: state.snapshot.runs.find(run => run.runId === state.runId), snapshot: state.snapshot,
      loading: state.runLoading, errorCode: state.runError?.code, t: key => zh[key], actions: store, onSelect() {}, report: work => { void work() }, fullHeight: true })
  }
  try {
    await store.openTask(run.runId, 'saved-session')
    await act(async () => root.render(h(App)))
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === zh.more), false)
    await act(async () => { observers.at(-1).intersect() })
    assert.equal(document.querySelector('.vc-task-pagination').getAttribute('role'), 'status')
    await act(async () => { observers[0].intersect() })
    assert.equal(calls.filter(call => call.pageToken).length, 1)
    await act(async () => page.reject(new Error('next-page-failed')))
    assert.equal(document.querySelectorAll('.vc-result-card').length, 1)
    assert.equal(observers.some(observer => observer.connected), false, 'Read failures stop automatic retries')
    const retry = document.querySelector('.vc-task-more')
    assert.equal(retry.textContent, zh.retry)
    await act(async () => retry.click())
    assert.deepEqual(calls.filter(call => call.pageToken).map(({ runId, resultFilter, pageToken }) => ({ runId, resultFilter, pageToken })), expected.requests)
    assert.deepEqual([...document.querySelectorAll('.vc-result-preview img')].map(image => image.alt), expected.images)
    assert.equal(document.querySelector('.vc-gallery-load-more'), null)
    assert.equal(document.querySelector('.vc-task-more'), null)
  } finally {
    page.resolve(run)
    await act(async () => root.unmount()); store.dispose(); dom.window.close()
    for (const key of keys) { const descriptor = previous.get(key); if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  }
})
