/** Sourcing history retains saved candidates while paging and removing deduplication membership. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { serviceFixture } from './helpers/service-fixture.ts'
import { builtinSourcingSkills } from '../src/host/builtin-sourcing-skills.ts'
import { sourcingHistoryListSchema } from '../src/shared/sourcing.ts'

const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
const compiled = await build({ stdin: { contents: "export {createSourcingHistory} from './src/client/sourcing-history.tsx'; export {zh} from './src/client/workbench-locale.ts'", resolveDir: root, loader: 'ts' }, bundle: true, write: false, packages: 'external', platform: 'node', format: 'cjs', logLevel: 'silent' })
const filename = resolve(root, 'tests/workbench-history-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles[0].text, filename)
const { createSourcingHistory, zh } = capsule.exports, t = key => zh[key]
const ui = new Proxy({
  Button: ({ children, variant, size, ...props }) => h('button', props, children),
  Checkbox: ({ checked, disabled, label, className, onChange }) => h('label', { className }, h('input', { type: 'checkbox', checked, disabled, onChange: event => onChange(event.currentTarget.checked) }), label),
  Menu: ({ anchor, open, items, onSelect }) => h(React.Fragment, null, anchor, open && h('div', { role: 'menu' }, items.map(item => h('button', { key: item.id, disabled: item.disabled, onClick: () => onSelect(item.id) }, item.label)))),
  Tag: ({ children }) => h('span', null, children), StateDot: ({ state }) => h('i', { 'data-state': state }),
  Modal: ({ open, className, contentClassName, title, closeLabel, onClose, children, footer }) => open && h('section', { role: 'dialog', 'aria-label': title, className }, h('h2', null, title), h('button', { 'aria-label': closeLabel, onClick: onClose }, closeLabel), h('div', { className: contentClassName }, children), footer),
}, { get: (target, key) => target[key] ?? (() => null) })

async function historyFixture(context, { count = 3, limits = {}, observers } = {}) {
  const host = await serviceFixture(undefined, limits)
  context.after(() => host.cleanup())
  await host.service.initialize()
  const skill = builtinSourcingSkills[0], history = []
  for (let index = 1; index <= count; index += 1) {
    const id = `saved-${index}`, sourceKey = `photo-${index}`, createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()
    await host.repository.commit({ aggregateId: `sourcing:run:${id}`, expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: {
      schemaVersion: 1, id, requestDigest: `saved-request-${index}`, frozenConfig: host.service.config, skill, query: 'Saved image search', mode: 'unsplash-api', createdAt,
      status: 'complete', hasMore: false, candidates: [{ id: 'candidate', sourceKey, name: `Saved image ${index}`, status: 'passed', createdAt }],
      nextPage: 1, nextCursor: null, visionCalls: 1, reservedBytes: 0, handoffs: {}, deleted: true,
    } })
    history.push({ sourceKey, outcome: 'passed', runId: id, updatedAt: createdAt })
  }
  await host.repository.commit({ aggregateId: `sourcing:history:${skill.id}`, expectedRevision: 0, operationId: randomUUID(), request: {}, records: [], state: { schemaVersion: 1, entries: history } })
  const keys = ['window', 'document', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.invalid/' })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  delete globalThis.IntersectionObserver
  const rendered = createRoot(dom.window.document.getElementById('root'))
  context.after(async () => {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      if (!descriptor) delete globalThis[key]
    }
  })
  if (observers) globalThis.IntersectionObserver = class {
    connected = true
    constructor(callback) { this.callback = callback; observers.push(this) }
    observe() {}
    disconnect() { this.connected = false }
    intersect() { if (this.connected) this.callback([{ isIntersecting: true }]) }
  }
  const calls = [], transport = { beforeRequest: undefined }
  const invoke = async (operation, args, signal) => {
    calls.push({ operation, args, signal })
    await transport.beforeRequest?.(operation, args, signal)
    signal.throwIfAborted()
    return await host.action(operation, args)
  }
  const History = createSourcingHistory(React, ui, async src => ({ url: src, release() {} }))
  function App() {
    const [open, setOpen] = React.useState(false)
    return h(React.Fragment, null, h('button', { 'data-open-history': '', onClick: () => setOpen(true) }, zh.sourcingHistory), open && h(History, { invoke, skills: [], t, onClose: () => setOpen(false) }))
  }
  await act(async () => rendered.render(h(App)))
  const document = dom.window.document
  const click = async element => { assert.ok(element); await act(async () => element.click()) }
  const button = (label, scope = document) => { const found = [...scope.querySelectorAll('button')].find(button => button.textContent === label); assert.ok(found, `Missing button: ${label}`); return found }
  const rows = () => [...document.querySelectorAll('.vc-sourcing-history-timeline > li')]
  const loadAll = async () => { while (document.querySelector('.vc-sourcing-history-more')) await click(button(zh.sourcingExecutionLoadMore)) }
  const selectAll = async () => { await click(document.querySelector('.vc-sourcing-history-content label > input[type="checkbox"]')) }
  const confirm = () => button(zh.sourcingHistoryRemoveSelected, document.querySelector('.vc-sourcing-confirm-modal'))
  return { host, document, calls, transport, click, button, rows, loadAll, selectAll, confirm }
}

test('saved sourcing history opens without its original Skill, retains deleted tasks and closes without changing records', async context => {
  const f = await historyFixture(context, { limits: { pageSize: 2 } })
  assert.equal(f.document.querySelector('[role="dialog"]'), null)
  await f.click(f.document.querySelector('[data-open-history]'))
  assert.equal(f.rows().length, 2)
  assert.match(f.rows()[0].textContent, /Saved image 3/)
  assert.match(f.rows()[0].textContent, new RegExp(zh.sourcingHistoryDeletedTask))
  assert.match(f.rows()[0].textContent, new RegExp(builtinSourcingSkills[0].criteria.name))
  await f.loadAll(); assert.equal(f.rows().length, 3)
  await f.selectAll(); assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 3)
  await f.click(f.button(zh.sourcingHistoryRemoveSelected))
  await f.click(f.button(zh.cancel, f.document.querySelector('.vc-sourcing-confirm-modal')))
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 3)
  assert.equal(f.calls.some(call => call.operation === 'sourcing-history-remove'), false)
  await f.click(f.button(zh.close)); assert.equal(f.document.querySelector('[role="dialog"]'), null)
  await f.click(f.document.querySelector('[data-open-history]'))
  assert.equal(f.rows().length, 2)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 0)
  assert.equal((await f.host.action('sourcing-history-list', {})).deletedCount, 3)
})

test('history pagination retains loaded rows and selection after failure, stops observing and retries the same cursor', async context => {
  const observers = [], f = await historyFixture(context, { count: 3, limits: { pageSize: 1 }, observers })
  const pending = Promise.withResolvers()
  let rejectPage = true
  f.transport.beforeRequest = async (operation, args) => { if (operation === 'sourcing-history-list' && args.cursor && rejectPage) { rejectPage = false; await pending.promise } }
  await f.click(f.document.querySelector('[data-open-history]')); await f.selectAll()
  await act(async () => observers.at(-1).intersect())
  assert.ok(f.document.querySelector('[role="status"]'))
  await act(async () => observers[0].intersect())
  assert.equal(f.calls.filter(call => call.args.cursor).length, 1)
  await act(async () => pending.reject(new Error('next-page-failed')))
  assert.equal(f.rows().length, 1)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 1)
  assert.equal(observers.some(observer => observer.connected), false)
  await f.click(f.button(zh.retry)); assert.equal(f.rows().length, 1)
  await act(async () => observers.at(-1).intersect())
  assert.equal(f.rows().length, 2)
  assert.deepEqual(f.calls.filter(call => call.args.cursor).map(call => call.args.cursor), ['saved-3:candidate', 'saved-3:candidate'])
  assert.equal(new Set(f.rows().map(row => row.querySelector('.vc-sourcing-history-name').textContent)).size, 2)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 1)
})

for (const [count, maxCandidates] of [[201, 200], [7, 3]]) test(`removing ${count} selected history rows respects the configured ${maxCandidates}-ID limit without deleting history`, async context => {
  const f = await historyFixture(context, { count, limits: { maxCandidates, pageSize: 20 } })
  const list = sourcingHistoryListSchema.parse(await f.host.action('sourcing-history-list', {}))
  assert.equal(list.removeLimit, maxCandidates)
  assert.equal(list.entries.length, Math.min(count, 20, maxCandidates))
  await assert.rejects(f.host.action('sourcing-history-remove', { ids: Array.from({ length: maxCandidates + 1 }, (_, index) => `saved-${index + 1}:candidate`) }), { code: 'constraint-conflict' })
  await f.click(f.document.querySelector('[data-open-history]')); await f.loadAll()
  assert.equal(f.rows().length, count)
  await f.selectAll(); await f.click(f.button(zh.sourcingHistoryRemoveSelected)); await f.click(f.confirm())
  const batches = f.calls.filter(call => call.operation === 'sourcing-history-remove').map(call => call.args.ids)
  assert.deepEqual(batches.map(batch => batch.length), count === 201 ? [200, 1] : [3, 3, 1])
  assert.equal(new Set(batches.flat()).size, count)
  assert.equal(f.rows().length, count)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 0)
  assert.equal(f.document.querySelector('.vc-sourcing-confirm-modal'), null)
  assert.equal((await f.host.action('sourcing-history-list', { inDedup: true })).entries.length, 0)
  assert.equal((await f.host.action('sourcing-history-list', {})).deletedCount, count)
})

test('a failed later removal batch retains confirmed progress and retries only the remaining selection', async context => {
  const f = await historyFixture(context, { count: 7, limits: { maxCandidates: 3, pageSize: 20 } })
  const pending = Promise.withResolvers(), started = Promise.withResolvers()
  let calls = 0
  f.transport.beforeRequest = async operation => {
    if (operation !== 'sourcing-history-remove') return
    calls += 1
    if (calls !== 2) return
    started.resolve(); await pending.promise
  }
  await f.click(f.document.querySelector('[data-open-history]')); await f.loadAll(); await f.selectAll()
  await f.click(f.button(zh.sourcingHistoryRemoveSelected))
  await act(async () => { f.confirm().click(); await started.promise })
  assert.equal(f.document.querySelectorAll('.vc-sourcing-history-check input:checked').length, 4)
  assert.equal(f.confirm().disabled, true)
  await f.click(f.button(zh.close)); assert.ok(f.document.querySelector('.vc-sourcing-history-modal'))
  await act(async () => pending.reject(new Error('second-batch-failed')))
  assert.match(f.document.querySelector('.vc-sourcing-confirm-modal [role="alert"]').textContent, new RegExp(zh.sourcingHistoryRemoveError))
  assert.equal(f.rows().length, 7)
  const completed = f.calls.find(call => call.operation === 'sourcing-history-remove').args.ids
  for (const row of f.rows()) {
    const index = Number(row.querySelector('.vc-sourcing-history-name').textContent.match(/\d+$/)[0])
    assert.equal(row.querySelector('input').checked, !completed.includes(`saved-${index}:candidate`))
    if (completed.includes(`saved-${index}:candidate`)) assert.match(row.textContent, new RegExp(zh.sourcingHistoryOutsideDedup))
  }
  assert.equal((await f.host.action('sourcing-history-list', { inDedup: true })).entries.length, 3)
  await f.click(f.confirm())
  const batches = f.calls.filter(call => call.operation === 'sourcing-history-remove').map(call => call.args.ids)
  assert.deepEqual(batches.map(batch => batch.length), [3, 3, 3, 1])
  assert.deepEqual(batches[2], batches[1])
  assert.equal(batches.slice(2).flat().some(id => completed.includes(id)), false)
  assert.equal((await f.host.action('sourcing-history-list', { inDedup: true })).entries.length, 0)
  assert.equal(f.rows().length, 7)
  assert.equal(f.document.querySelector('.vc-sourcing-confirm-modal'), null)
})
