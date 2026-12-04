/** Registered entries remain idle until a workbench consumes the production store. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInThisContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import * as React from 'react'
import { serviceFixture } from './helpers/service-fixture.ts'
import { createScheduledSearchProgress } from '../src/client/scheduled-search-progress.ts'
import { createScheduledPipelineProgress } from '../src/client/scheduled-pipeline-progress.ts'

let bundledEntry
async function entrySource() {
  bundledEntry ??= build({ entryPoints: [fileURLToPath(new URL('../src/client/index.ts', import.meta.url))], bundle: true, write: false, platform: 'browser', format: 'cjs', external: ['react', 'react-dom', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'], plugins: [{ name: 'unrendered-entry-views', setup(api) {
    api.onLoad({ filter: /src[\\/]client[\\/](workbench|task-tool-view|conversation-task-dock)\.tsx$/ }, args => {
      const name = args.path.includes('conversation-task-dock') ? 'createConversationTaskDock' : args.path.includes('task-tool-view') ? 'createTaskToolView' : 'createWorkbench'
      return { contents: `export function ${name}(){return function UnrenderedFixtureView(){return null}}`, loader: 'js' }
    })
    api.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default ""', loader: 'js' }))
    api.onLoad({ filter: /assets[\\/].*\.(webp|png)$/ }, () => ({ contents: 'export default "fixture-art"', loader: 'js' }))
  } }] }).then(result => `window.__ModuleLoader__.load({id:'dsh-plugin-visual-curator',factory(require){const module={exports:{}};const exports=module.exports;\n${result.outputFiles[0].text}\nreturn module.exports;}});`)
  return bundledEntry
}

test('only mounted workbenches read and poll, and reopening or reconnecting refreshes their scope', async context => {
  const fixture = await serviceFixture(undefined, { idlePollIntervalMs: 30_000 })
  await fixture.service.initialize()
  await fixture.action('style-create', { operationId: 'entry-poll-style', name: 'Polling fixture collection' })
  const source = await entrySource(), previous = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }
  const counts = {}, pending = new Set(), registered = [], effects = [], events = new Map(), observers = new Set()
  const staleSnapshot = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
  let holdSnapshot = false
  let definition
  globalThis.window = { __ModuleLoader__: { load(module) { definition = module } } }
  const visibility = new Map()
  globalThis.document = { hidden: false, addEventListener: (name, listener) => visibility.set(name, listener), removeEventListener: name => visibility.delete(name), baseURI: 'http://fixture.invalid/', createElement: () => ({ textContent: '', remove() {} }), head: { append() {} } }
  globalThis.fetch = async (_url, init) => {
    const { operation, args } = JSON.parse(init.body)
    counts[operation] = (counts[operation] ?? 0) + 1
    if (operation === 'snapshot' && holdSnapshot) {
      holdSnapshot = false
      staleSnapshot.arrived.resolve(init.signal)
      await staleSnapshot.release.promise
    }
    const work = fixture.action(operation, args)
    pending.add(work)
    try { return new Response(JSON.stringify({ ok: true, value: await work }), { status: 200, headers: { 'content-type': 'application/json' } }) }
    finally { pending.delete(work) }
  }
  const flush = async () => { await setImmediate(); while (pending.size) { await Promise.all([...pending]); await setImmediate() } }
  const advance = async seconds => { for (let tick = 0; tick < seconds * 2; tick++) { context.mock.timers.tick(500); await flush() } }
  const scope = disposers => ({
    effect(work) { const dispose = work(); if (dispose) disposers.push(dispose) },
    on(name, callback) { events.set(name, callback); return () => events.delete(name) },
    get: name => name === 'uiWorkspace' ? { openSession() {} } : undefined,
    plugin(item) { const children = []; item.apply(scope(children)); return { async dispose() { for (const dispose of children.reverse()) await dispose() } } },
    slots: { inject(_name, register) { disposers.push(register()) }, register(options) { registered.push(options); return () => { const index = registered.indexOf(options); if (index >= 0) registered.splice(index, 1) } } },
    locale: { register: () => () => {}, bind: () => key => key },
    layout: { panelInfo: { getSnapshot: () => ({ activePanelId: null }) }, selectPanel() {} },
    uiConversation: { views: { register: () => () => {} }, events: { register: () => () => {} } },
    remote: { $on: () => () => {}, credentials: { async set() { throw new Error('The polling fixture cannot write credentials') } }, pluginManager: {
      async listBundles() { return { ok: true, value: [{ name: 'dsh-plugin-visual-curator', enabled: true, rows: [{ rowId: 'panel-row', entryId: 'fixture-entry' }], features: [{ id: 'ui-panel', rowId: 'panel-row', enabled: true }] }] } },
      async listPlugins() { return { ok: true, value: [{ entryId: 'fixture-entry', enabled: true, fiberPhase: 'active' }] } },
      async invokeAction() { throw new Error('Expected production reads to use the HTTP transport') },
    } },
  })
  const observe = hook => { const stop = hook.subscribe(() => {}); observers.add(stop); return () => { observers.delete(stop); stop() } }
  context.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    runInThisContext(source)
    definition.factory(name => name === 'react' ? React : {}).apply(scope(effects))
    await flush()
    assert.equal(registered.filter(item => item.name === 'main').length, 1)
    assert.deepEqual(registered.filter(item => item.name === 'conversation.chat.node').map(item => item.key), ['visual-curator-wallpaper-request', 'visual-curator-wallpaper-receipt', 'visual-curator-task'], 'only owned native event kinds receive custom cards')
    await advance(60)
    assert.deepEqual(counts, {}, 'registering an unopened entry must not read owner data')
    events.get('connection/reset')(); await flush()
    await advance(60)
    assert.deepEqual(counts, {}, 'initial connection and reconnect leave an unopened workbench idle')

    const face = registered.find(item => item.name === 'main').inject()
    const first = observe(face.hooks.workbench), second = observe(face.hooks.workbench)
    await flush()
    assert.equal(counts.snapshot, 1, 'multiple workbench hooks share the initial read')
    const closeLaunches = observe(face.hooks.launches)
    await flush()
    assert.equal(counts['search-launch-list'], 1)
    await advance(6)
    assert.equal(counts['gallery-reference-tasks'], undefined, 'idle workbenches do not poll every two seconds')
    assert.equal(counts['search-launch-list'], 1, 'an empty visible launch list stays idle')
    first(); await advance(24)
    assert.equal(counts['gallery-reference-tasks'], 1, 'one remaining workbench discovers external work after the idle interval')
    document.hidden = true; visibility.get('visibilitychange')(); const hidden = { ...counts }
    await advance(60)
    assert.deepEqual(counts, hidden, 'hidden workbenches stop directory polling')
    document.hidden = false; visibility.get('visibilitychange')(); await flush()
    assert.equal(counts.snapshot, hidden.snapshot + 1, 'returning to a visible workbench immediately refreshes')
    second(); closeLaunches()
    const closed = { ...counts }
    await advance(60)
    assert.deepEqual(counts, closed, 'the last consumer stops every directory polling loop')
    events.get('connection/reset')(); await flush()
    assert.deepEqual(counts, closed, 'reconnecting a closed workbench invalidates its view without preloading')

    const reopened = observe(face.hooks.workbench), reopenedLaunches = observe(face.hooks.launches)
    await flush()
    assert.equal(counts.snapshot, closed.snapshot + 1)
    assert.equal(counts['search-launch-list'], closed['search-launch-list'] + 1)
    await fixture.action('style-create', { operationId: 'entry-poll-external-style', name: 'External fixture collection' })
    const beforeExternal = counts['search-launch-list']
    await advance(30)
    assert.equal(counts['search-launch-list'], beforeExternal + 1, 'a changed workspace checks an idle launch directory')
    holdSnapshot = true
    visibility.get('visibilitychange')()
    const staleSignal = await staleSnapshot.arrived.promise
    const beforeReset = counts.snapshot
    events.get('connection/reset')()
    assert.equal(staleSignal.aborted, true)
    assert.equal(counts.snapshot, beforeReset, 'the reset waits for confirmed re-registration before reading')
    await flush()
    assert.equal(counts.snapshot, beforeReset + 1, 'a stalled old response does not delay the replacement read')
    staleSnapshot.release.resolve(); await flush()
    assert.equal(counts.snapshot, beforeReset + 1)
    assert.equal(registered.filter(item => item.name === 'main').length, 1)
    reopened(); reopenedLaunches()
  } finally {
    staleSnapshot.release.resolve()
    for (const stop of observers) stop()
    for (const dispose of effects.reverse()) await dispose()
    context.mock.timers.reset()
    Object.assign(globalThis, previous)
    await fixture.cleanup()
  }
})

const scheduleId = 'fixture-schedule', entryId = 'b8d43b1a-f042-489a-bfc7-56018628110b', createdAt = '2026-11-28T12:00:00.000Z'
const scheduledEntries = [
  ['scheduled-search-progress', createScheduledSearchProgress, { launch: { id: entryId, input: { operationId: entryId, workspaceId: 'workspace', modelProfileId: 'profile',
    taskBrief: 'Find reference matches', targetCount: 1, output: { kind: 'preview' }, automation: { scheduleId, deliveryMessageId: entryId, coordinatorSessionId: 'coordinator' } },
    sessionId: 'search-session', stage: 'submitting', status: 'working', createdAt, updatedAt: createdAt, runIds: [], qualified: 0 } }],
  ['scheduled-pipeline-progress', createScheduledPipelineProgress, { version: 1, id: entryId, scheduleId, coordinatorSessionId: 'coordinator', status: 'running', stage: 'processing',
    config: { version: 1, grades: ['S'], workspaceId: 'workspace', taskBrief: 'Find reference matches', maxImagesPerRun: 1, targetCountPerImage: 1,
      conversationModel: { provider: 'test', model: 'coordinator' }, visionModel: { provider: 'test', model: 'vision' } }, items: [], createdAt, updatedAt: createdAt }],
]
for (const [name, create, running] of scheduledEntries) test(`${name} slows down when idle and stops automatic reads while hidden`, async context => {
  const previous = globalThis.document, page = Object.assign(new EventTarget(), { hidden: false })
  globalThis.document = page
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0, active = false, hostIdleInterval
  const progress = create(async operation => {
    assert.equal(operation, name)
    calls++
    return { pollIntervalMs: 2000, ...(hostIdleInterval ? { idlePollIntervalMs: hostIdleInterval } : {}), entries: active ? [running] : [] }
  })
  const advance = async ms => { context.mock.timers.tick(ms); await setImmediate() }
  const unsubscribe = progress.subscribe(() => {})
  try {
    await setImmediate()
    assert.equal(calls, 1)
    await advance(29_999)
    assert.equal(calls, 1)
    await advance(1)
    assert.equal(calls, 2)
    hostIdleInterval = 12_000
    await progress.refresh()
    await advance(11_999)
    assert.equal(calls, 3)
    await advance(1)
    assert.equal(calls, 4, 'host-supplied idlePollIntervalMs is honored without workspace snapshot')
    hostIdleInterval = undefined
    active = true; await progress.refresh()
    assert.equal(progress.getSnapshot().failed, false)
    await advance(2000)
    assert.equal(calls, 6, 'active tasks still poll at their configured interval')
    page.hidden = true; page.dispatchEvent(new Event('visibilitychange'))
    await advance(60_000)
    assert.equal(calls, 6)
    active = false; await progress.refresh()
    assert.equal(calls, 7, 'an explicit refresh is immediate even while hidden')
    await advance(60_000)
    assert.equal(calls, 7, 'the explicit refresh does not restart hidden polling')
    page.hidden = false; page.dispatchEvent(new Event('visibilitychange')); await setImmediate()
    assert.equal(calls, 8)
    unsubscribe()
    await advance(60_000)
    assert.equal(calls, 8)
  } finally { progress.dispose(); globalThis.document = previous }
})
