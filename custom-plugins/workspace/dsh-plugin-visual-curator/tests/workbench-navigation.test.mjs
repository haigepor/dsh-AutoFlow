/** Workbench navigation keeps local sourcing bound to the chosen files, Skill and existing task list. */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { serviceFixture } from './helpers/service-fixture.ts'
import { StructuredVisionProvider } from '../src/media/vision.ts'
import { documentarySkill, sourcingRunSchema } from '../src/shared/sourcing.ts'

const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url)
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
const compiled = await build({ stdin: { contents: "export {createWorkbench} from './src/client/workbench.tsx'; export {zh} from './src/client/workbench-locale.ts'", resolveDir: root, loader: 'ts' }, bundle: true, write: false, packages: 'external', platform: 'node', format: 'cjs', loader: { '.webp': 'dataurl' }, logLevel: 'silent', plugins: [{ name: 'unrelated-crop-view', setup(api) { api.onLoad({ filter: /src[\\/]client[\\/]direct-crop\.tsx$/ }, () => ({ contents: 'export function createDirectCropPage(){return function DirectCropFixture(){return null}}', loader: 'js' })) } }] })
const filename = resolve(root, 'tests/workbench-navigation-memory.cjs'), capsule = new Module(filename)
capsule.filename = filename; capsule.paths = Module._nodeModulePaths(dirname(filename)); capsule._compile(compiled.outputFiles[0].text, filename)
const { createWorkbench, zh } = capsule.exports, t = key => zh[key]
const ui = new Proxy({
  Button: ({ children, variant, size, ...props }) => h('button', { type: 'button', ...props }, children),
  Input: ({ icon, ...props }) => h('input', props),
  Checkbox: ({ checked, disabled, label, className, onChange }) => h('label', { className }, h('input', { type: 'checkbox', checked, disabled, onChange: event => onChange(event.currentTarget.checked) }), label),
  Menu: ({ anchor, open, items, onSelect }) => h(React.Fragment, null, anchor, open && h('div', { role: 'menu' }, items.filter(item => !item.type).map(item => h('button', { key: item.id, type: 'button', disabled: item.disabled, onClick: () => onSelect(item.id) }, item.label)))),
  SegmentedTabs: ({ items, value, onChange, label }) => h('div', { role: 'tablist', 'aria-label': label }, items.map(item => h('button', { key: item.value, type: 'button', role: 'tab', 'aria-selected': item.value === value, onClick: () => onChange(item.value) }, item.label))),
  Tag: ({ children }) => h('span', null, children), StateDot: ({ state }) => h('i', { 'data-state': state }),
  Modal: () => null,
}, { get: (target, key) => target[key] ?? (() => null) })
const Workbench = createWorkbench(React, ui, async src => ({ url: src, release() {} }))

class LocalVision extends StructuredVisionProvider {
  calls = []
  constructor() { super({ endpoint: 'https://fixture.invalid/', model: 'local-fixture', supportsMultiImage: true, maxImages: 16, maxImageBytes: 1_000_000, maxRequestBytes: 2_000_000, maxOutputTokens: 4000, temperature: 0 }) }
  async invoke(input, operation) {
    assert.equal(operation, 'sourcing-review'); this.calls.push(input)
    const pass = { decision: 'pass', evidence: 'The exact original pixels satisfy the rule.' }
    return { policy: { R1: pass, R2: pass, R3: pass, R4: pass, R5: pass }, style: pass, adaptation: { potential: 'ready', hint: 'Keep the original framing.' } }
  }
}

async function localFixture(context, { noSkills = false, nextQuery } = {}) {
  const picker = { response: null, wait: undefined, error: undefined, calls: [] }, transport = { loseReceipt: false }
  const host = await serviceFixture(undefined, { pollIntervalMs: 30000 }, { pickLocalPaths: async (kind, title, signal) => {
    picker.calls.push({ kind, title, signal })
    await picker.wait
    if (picker.error) throw picker.error
    signal.throwIfAborted()
    return picker.response
  } })
  context.after(() => host.cleanup())
  await host.service.initialize()
  const file = join(host.root, 'local-original.png'); await writeFile(file, host.http.image)
  const vision = new LocalVision(); host.providers.vision = async () => vision
  const first = (await host.action('sourcing-skill-save', { criteria: { ...documentarySkill.criteria, name: 'First local Skill' } })).skill
  const second = (await host.action('sourcing-skill-save', { criteria: { ...documentarySkill.criteria, name: 'Second local Skill' } })).skill
  const configuration = await host.action('config-read', {}), calls = []
  const actions = {
    async directCrop(operation, args, signal) {
      calls.push({ operation, args, signal }); signal.throwIfAborted()
      if (operation === 'sourcing-skills-list') return { skills: noSkills ? [] : [first, second], nextQueries: nextQuery ? { [first.id]: nextQuery } : {} }
      const response = await host.action(operation, args)
      if (operation === 'sourcing-run-start' && transport.loseReceipt) { transport.loseReceipt = false; throw new Error('receipt-lost') }
      return response
    },
    pickLocalReferences: (kind, signal, title) => host.service.action({ operation: 'local-reference-pick', args: { kind, title } }, host.actor, signal),
    reload: async () => {}, getConfiguration: () => configuration,
  }
  const keys = ['window', 'document', 'HTMLElement', 'getComputedStyle', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.invalid/', pretendToBeVisual: true })
  dom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  Object.assign(globalThis, { IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })
  const rendered = createRoot(dom.window.document.getElementById('root'))
  context.after(async () => {
    await act(async () => rendered.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      if (!descriptor) delete globalThis[key]
    }
  })
  await act(async () => rendered.render(h(Workbench, { actions, t, logoImage: '/fixture-logo.webp', renderFactorySlot: () => null, useConfiguration: select => select({ configuration, loading: false, readError: false, saving: false }), useVisionModels: select => select({ status: 'idle' }) })))
  const document = dom.window.document
  const click = async element => { assert.ok(element); await act(async () => element.click()) }
  const button = text => { const found = [...document.querySelectorAll('button')].find(button => button.textContent === text); assert.ok(found, `Missing button: ${text}`); return found }
  const idle = async () => {
    const deadline = performance.now() + 5000
    while (button(zh.sourcingLocal).disabled) {
      assert.ok(performance.now() < deadline, 'The local action did not settle')
      await act(async () => { await setImmediate() })
    }
  }
  const settle = async id => {
    const deadline = performance.now() + 5000
    while (performance.now() < deadline) {
      const { run } = await host.action('sourcing-run-read', { id })
      if (run.status !== 'running') return sourcingRunSchema.parse(run)
      await setImmediate()
    }
    assert.fail('The isolated local review did not settle')
  }
  return { host, file, picker, transport, first, second, vision, calls, document, click, button, idle, settle }
}

test('the search field uses the Host next query and falls back for Skills without a suggestion', async context => {
  const f = await localFixture(context, { nextQuery: 'next sport phrase' })
  const input = () => f.document.querySelector('input[aria-label="' + zh.sourcingQuery + '"]')
  assert.equal(input().value, 'next sport phrase')
  await f.click(f.document.querySelector('button[aria-label="' + zh.sourcingSkill + '"]'))
  await f.click(f.button(f.second.criteria.name))
  assert.equal(input().value, f.second.criteria.queries[0])
})

test('the local entry sends chosen files and Skill to the Host, preserves the task across navigation and needs no online search seed', async context => {
  const f = await localFixture(context)
  await f.click(f.document.querySelector('button[aria-label="' + zh.sourcingSkill + '"]'))
  await f.click(f.button(f.second.criteria.name))
  await f.click(f.document.querySelector('button[aria-label="' + zh.sourcingSearchMode + '"]'))
  await f.click(f.button(zh.sourcingSearchVisual))
  assert.equal(f.button(zh.sourcingStart).disabled, true)
  assert.equal(f.button(zh.sourcingLocal).disabled, false)
  f.picker.response = [f.file]
  await f.click(f.button(zh.sourcingLocal)); await f.idle()
  const starts = f.calls.filter(call => call.operation === 'sourcing-run-start')
  assert.equal(starts.length, 1)
  const { operationId, ...input } = starts[0].args
  assert.match(operationId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(input, { skillId: f.second.id, query: f.second.criteria.name, mode: 'local', autoCrop: true, files: [{ path: f.file, name: 'local-original.png' }] })
  assert.deepEqual(f.picker.calls.map(({ kind, title }) => ({ kind, title })), [{ kind: 'file', title: zh.sourcingPickImages }])
  assert.equal(f.document.querySelector('.vc-sourcing-session-item[data-active] .vc-sourcing-session-skill').textContent, f.second.criteria.name)
  const run = await f.settle(operationId)
  assert.equal(run.status, 'complete'); assert.equal(run.candidates.length, 1); assert.equal(run.candidates[0].reviewStage, 'original')
  assert.equal(f.vision.calls.length, 1)
  await f.click(f.button(zh.sourcingPolicy)); await f.click(f.button(zh.sourcingSearch))
  assert.equal(f.document.querySelector('.vc-sourcing-session-item[data-active] .vc-sourcing-session-skill').textContent, f.second.criteria.name)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-candidate').length, 1)
  assert.equal(f.calls.filter(call => call.operation === 'sourcing-run-start').length, 1)
})

test('canceling or returning no local files leaves the existing task list unchanged', async context => {
  const f = await localFixture(context)
  for (const response of [null, []]) {
    f.picker.response = response; await f.click(f.button(zh.sourcingLocal)); await f.idle()
    assert.equal(f.document.querySelector('[role="alert"]'), null)
    assert.equal(f.document.querySelectorAll('.vc-sourcing-session-item').length, 0)
  }
  assert.equal(f.calls.some(call => call.operation === 'sourcing-run-start'), false)
  assert.equal(f.button(zh.sourcingLocal).disabled, false)
})

test('local selection is disabled without a Skill and repeated clicks cannot open competing pickers', async context => {
  const empty = await localFixture(context, { noSkills: true })
  assert.equal(empty.button(zh.sourcingLocal).disabled, true)
  await empty.click(empty.button(zh.sourcingLocal)); assert.equal(empty.picker.calls.length, 0)
})

test('local picker errors are visible and duplicate clicks are contained until the picker settles', async context => {
  const f = await localFixture(context), waiting = Promise.withResolvers()
  f.picker.wait = waiting.promise
  await act(async () => { f.button(zh.sourcingLocal).click(); f.button(zh.sourcingLocal).click() })
  assert.equal(f.picker.calls.length, 1)
  assert.equal(f.button(zh.sourcingLocal).disabled, true)
  f.picker.error = new Error('picker-failed')
  await act(async () => waiting.resolve()); await f.idle()
  assert.match(f.document.querySelector('[role="alert"]').textContent, new RegExp(zh.sourcingPickError))
  assert.equal(f.calls.some(call => call.operation === 'sourcing-run-start'), false)
  f.picker.error = undefined; f.picker.wait = undefined; f.picker.response = [f.file]
  await f.click(f.button(zh.sourcingLocal)); await f.idle(); assert.equal(f.calls.filter(call => call.operation === 'sourcing-run-start').length, 1)
})

test('a lost local start receipt can retry the same operation without duplicating the Host task', async context => {
  const f = await localFixture(context)
  f.picker.response = [f.file]; f.transport.loseReceipt = true
  await f.click(f.button(zh.sourcingLocal)); await f.idle()
  assert.match(f.document.querySelector('[role="alert"]').textContent, new RegExp(zh.sourcingRunStartError))
  assert.equal(f.button(zh.sourcingLocal).disabled, false)
  await f.click(f.button(zh.sourcingLocal)); await f.idle()
  const starts = f.calls.filter(call => call.operation === 'sourcing-run-start')
  assert.equal(starts.length, 2); assert.deepEqual(starts[1].args, starts[0].args)
  assert.equal(f.document.querySelectorAll('.vc-sourcing-session-item').length, 1)
  assert.equal((await f.host.action('sourcing-runs-list', {})).runs.length, 1)
  assert.equal((await f.settle(starts[0].args.operationId)).status, 'complete')
})
