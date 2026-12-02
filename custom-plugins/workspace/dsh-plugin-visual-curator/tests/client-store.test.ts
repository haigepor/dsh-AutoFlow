import test from 'node:test'
import assert from 'node:assert/strict'
import { createCuratorStore, encodeUpload, safeResourcePath } from '../src/client/store.ts'
import type { CuratorSnapshot, ImageView, RunView, StyleView } from '../src/client/contract.ts'
import { resolveConfig } from '../src/host/config.ts'

function snapshot(): CuratorSnapshot {
  const config = resolveConfig({})
  return { styles: [], images: [], usages: [], runs: [], splits: [], evaluations: [], exports: [], suggestions: [], configuration: {
    ...config, revision: 'r1', sourceConfigured: false, visionConfigured: false, sourceCredentialConfigured: false, visionCredentialConfigured: false, imageSources: { apiKeys: [] }, wallpaperImage: { imageProvider: 'autoflow-codex', imageSourceId: '', imageModel: '' },
  } }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

test('Session navigation publishes its target immediately and returning during admission ignores the late grant', async () => {
  const grant = deferred<{ sessionToken: string }>(), owner = snapshot()
  let ownerReads = 0
  const store = createCuratorStore({ invoke: async operation => {
    if (operation === 'session-open') return grant.promise
    if (operation === 'snapshot') { ownerReads++; return owner }
    throw new Error(operation)
  } })
  try {
    await store.reload()
    const ownerView = store.getSnapshot().snapshot
    const opening = store.openSession('pending-session')
    assert.equal(store.getSnapshot().scopeSessionId, 'pending-session', 'the target scope is visible before its grant arrives')
    assert.equal(store.getSnapshot().loading, true)
    await store.ensureLoaded()
    assert.equal(ownerReads, 1, 'mounting the target must not read an owner snapshot while admission is pending')
    store.closeSession()
    assert.equal(store.getSnapshot().snapshot, ownerView)
    assert.equal(store.getSnapshot().scopeSessionId, '')
    grant.resolve({ sessionToken: 'late-grant' }); await opening
    assert.equal(store.getSnapshot().scopeSessionId, '')
    assert.equal(store.getSnapshot().sessionToken, '')
    assert.deepEqual(store.getSnapshot().snapshot, ownerView)
  } finally { grant.resolve({ sessionToken: 'cleanup' }); store.dispose() }
})

test('task result filters change immediately, restore their own cached pages and ignore an older filter response', async () => {
  const image = (id: string, resultCategory: NonNullable<ImageView['resultCategory']>): ImageView => ({ imageVersionId: id, assetId: id, familyId: id, width: 100, height: 100,
    kind: 'normalized', previewPath: `/api/visual-curator/resource?imageVersionId=${id}`, name: id, source: 'fixture', exportPermission: 'references-only', groupingStatus: 'confirmed', resultCategory })
  const run: RunView = { runId: 'filter-run', kind: 'search', status: 'completed', counts: {}, results: [image('all-image', 'selected')], taskBrief: 'Filter fixture', warnings: [], resultFilter: 'all' }
  const review = deferred<RunView>(), all = deferred<RunView>()
  let snapshotReads = 0, hold = false
  const calls: Record<string, unknown>[] = []
  const store = createCuratorStore({ invoke: async (operation, args) => {
    if (operation === 'snapshot') { snapshotReads++; return { ...snapshot(), runs: [run] } }
    if (operation !== 'run-get') throw new Error(operation)
    calls.push(args)
    return hold ? args.resultFilter === 'review' ? review.promise : all.promise : run
  } })
  try {
    await store.reload()
    const cached = store.getSnapshot().snapshot?.runs[0]?.results
    hold = true
    const pendingReview = store.loadRun(run.runId, false, 'review')
    assert.equal(store.getSnapshot().snapshot?.runs[0]?.resultFilter, 'review', 'the pressed tab must not wait for network')
    assert.deepEqual(store.getSnapshot().snapshot?.runs[0]?.results, [], 'a new category must not display another category images')
    const pendingAll = store.loadRun(run.runId, false, 'all')
    assert.equal(store.getSnapshot().snapshot?.runs[0]?.resultFilter, 'all')
    assert.equal(store.getSnapshot().snapshot?.runs[0]?.results, cached, 'a known category is visible while its refresh is pending')
    review.resolve({ ...run, resultFilter: 'review', results: [image('review-image', 'review')] }); await pendingReview
    assert.equal(store.getSnapshot().snapshot?.runs[0]?.resultFilter, 'all')
    assert.equal(store.getSnapshot().runLoading, false, 'the restored category remains usable while its background refresh is pending')
    all.resolve(run); await pendingAll
    assert.deepEqual(store.getSnapshot().snapshot?.runs[0]?.results.map(item => item.imageVersionId), ['all-image'])
    assert.equal(snapshotReads, 1)
    assert.equal(calls.length, 3)
  } finally { review.resolve(run); all.resolve(run); store.dispose() }
})

test('opening a task selects its route before admission and loads only that task without reference pages or another Session grant', async () => {
  const grant = deferred<{ sessionToken: string }>()
  const wanted: RunView = { runId: 'wanted', styleId: 'collection', kind: 'search', status: 'completed', counts: {}, results: [], taskBrief: 'Wanted task', warnings: [] }
  const unrelated = { ...wanted, runId: 'unrelated' }
  const style: StyleView = { styleId: 'collection', name: 'Collection', archived: false, revision: 1, draftId: 'draft', draftRevision: 1, rules: [], conflicts: [], referenceIds: [], releases: [], candidates: [] }
  const calls: { operation: string; args: Record<string, unknown> }[] = []
  const store = createCuratorStore({ invoke: async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'session-open') return grant.promise
    if (operation === 'snapshot') return args.sessionToken ? { ...snapshot(), collectionPaging: true, styles: [style], runs: [unrelated] } : snapshot()
    if (operation === 'run-get') return wanted
    throw new Error(operation)
  } })
  try {
    await store.reload()
    const opening = store.openTask(wanted.runId, 'session')
    assert.equal(store.getSnapshot().workspace, 'tasks')
    assert.equal(store.getSnapshot().taskTarget?.runId, wanted.runId)
    assert.equal(store.getSnapshot().runId, wanted.runId)
    assert.equal(store.getSnapshot().snapshot, null, 'the old page is withdrawn while its new Session is opening')
    grant.resolve({ sessionToken: 'grant' }); await opening
    assert.equal(store.getSnapshot().snapshot?.runs.find(run => run.runId === wanted.runId)?.taskBrief, 'Wanted task')
    assert.deepEqual(calls.filter(call => call.operation === 'run-get').map(call => call.args.runId), [wanted.runId])
    const snapshots = calls.filter(call => call.operation === 'snapshot').length
    await store.openTask(wanted.runId, 'session')
    assert.equal(calls.filter(call => call.operation === 'session-open').length, 1)
    assert.equal(calls.filter(call => call.operation === 'snapshot').length, snapshots)
    assert.equal(calls.some(call => call.operation === 'references-list'), false)
  } finally { grant.resolve({ sessionToken: 'cleanup' }); store.dispose() }
})

test('creating a collection reads only its current style and empty page without waiting for a full workspace refresh', async () => {
  const first: StyleView = { styleId: 'first', name: 'First', archived: false, revision: 1, draftId: 'draft-first', draftRevision: 1, rules: [], conflicts: [], referenceIds: [], releases: [], candidates: [] }
  const oldRun: RunView = { runId: 'old-run', styleId: first.styleId, kind: 'search', status: 'completed', counts: {}, results: [], taskBrief: '', warnings: [] }
  let current: CuratorSnapshot = { ...snapshot(), collectionPaging: true, styles: [first], runs: [oldRun] }
  const reads: string[] = []
  let snapshotReads = 0
  const store = createCuratorStore({ invoke: async (operation, args) => {
    if (operation === 'style-create') { current = { ...current, styles: [...current.styles, { ...first, styleId: 'new', draftId: 'draft-new', name: 'New' }] }; return { id: 'new' } }
    if (operation === 'snapshot') { snapshotReads++; if (snapshotReads > 1) throw new Error('Creation must not wait for a workspace snapshot'); return current }
    if (operation === 'style-get') { reads.push('new-style'); return current.styles.find(style => style.styleId === args.styleId) }
    if (operation === 'run-get') { reads.push('old-task'); return oldRun }
    if (operation === 'references-list') { reads.push(String(args.styleId)); return { styleId: args.styleId, revision: 1, draftRevision: 1, referenceIds: [], total: 0, counts: { all: 0, positive: 0, negative: 0, undecided: 0 }, images: [], endPageToken: 'end' } }
    throw new Error(operation)
  } })
  try {
    await store.reload(); reads.length = 0
    await store.execute('style-create', { operationId: 'create', name: 'New' })
    assert.deepEqual(reads, ['new-style', 'new'])
    assert.equal(snapshotReads, 1)
    assert.equal(store.getSnapshot().snapshot?.styles.at(-1)?.name, 'New')
    assert.equal(store.getSnapshot().styleId, 'new')
    assert.equal(store.getSnapshot().runId, '')
  } finally { store.dispose() }
})

test('refresh replaces an archived or missing selected collection and leaves no selection after the last removal', async () => {
  const style = (styleId: string, archived = false): StyleView => ({ styleId, name: styleId, archived, revision: 1, draftId: styleId + '-draft', draftRevision: 1, rules: [], conflicts: [], referenceIds: [], releases: [], candidates: [] })
  let current: CuratorSnapshot = { ...snapshot(), styles: [style('first', true), style('second'), style('third')] }
  const store = createCuratorStore({ invoke: async () => current })
  try {
    await store.reload()
    assert.equal(store.getSnapshot().styleId, 'second')
    store.selectStyle('third')
    await store.reload()
    assert.equal(store.getSnapshot().styleId, 'third')
    current = { ...current, styles: [style('first', true), style('second')] }
    await store.reload()
    assert.equal(store.getSnapshot().styleId, 'second')
    current = { ...current, styles: current.styles.map(item => ({ ...item, archived: true })) }
    await store.reload()
    assert.equal(store.getSnapshot().styleId, '')
  } finally { store.dispose() }
})

test('choosing a collection exits the pinned task and background refresh cannot restore its previous collection', async () => {
  const style = (styleId: string): StyleView => ({ styleId, name: styleId, archived: false, revision: 1, draftId: styleId + '-draft', draftRevision: 1, rules: [], conflicts: [], referenceIds: [], releases: [], candidates: [] })
  const run: RunView = { runId: 'old-task', styleId: 'old', kind: 'search', status: 'completed', counts: {}, results: [], taskBrief: '', warnings: [] }
  const current = { ...snapshot(), styles: [style('old'), style('new')], runs: [run] }
  const store = createCuratorStore({ invoke: async operation => operation === 'session-open' ? { sessionToken: 'grant' } : operation === 'run-get' ? run : current })
  try {
    await store.openTask(run.runId, 'session')
    store.selectStyle('new')
    await store.reload()
    assert.equal(store.getSnapshot().styleId, 'new')
    assert.equal(store.getSnapshot().taskTarget, null)
    assert.equal(store.getSnapshot().runId, '')
  } finally { store.dispose() }
})

test('background refresh retains filters, image selection, open preview and task identity', async () => {
  let current = snapshot()
  const store = createCuratorStore({ invoke: async () => current })
  await store.reload()
  store.selectWorkspace('tasks'); store.selectRun('run-open'); store.setFilter('needs-review'); store.setPage(2)
  store.select('image-open'); store.preview('image-open')
  current = { ...snapshot(), configuration: { ...snapshot().configuration, revision: 'r2' } }
  await store.reload()
  const state = store.getSnapshot()
  assert.equal(state.snapshot?.configuration.revision, 'r2')
  assert.equal(state.runId, 'run-open'); assert.equal(state.workspace, 'tasks'); assert.equal(state.filter, 'needs-review'); assert.equal(state.page, 2)
  assert.deepEqual(state.selectedImageIds, ['image-open']); assert.equal(state.previewId, 'image-open')
  store.dispose()
})

test('failed refresh retains visible records and exposes no raw transport secrets', async () => {
  let fail = false
  const store = createCuratorStore({ invoke: async () => { if (fail) throw new Error('Bearer secret-token https://signed.invalid/?token=secret'); return snapshot() } })
  await store.reload(); const original = store.getSnapshot().snapshot
  fail = true; await store.reload()
  assert.equal(store.getSnapshot().snapshot, original)
  assert.equal(store.getSnapshot().error?.code, 'operation-failed')
  assert.doesNotMatch(JSON.stringify(store.getSnapshot().error), /secret|Bearer|signed\.invalid/)
  store.dispose()
})

test('connection reset suppresses an old response without cancelling durable Host tasks', async () => {
  const first = deferred<CuratorSnapshot>(), second = deferred<CuratorSnapshot>()
  let calls = 0
  const operations: string[] = []
  const signals: (AbortSignal | undefined)[] = []
  const store = createCuratorStore({ invoke: (operation, args, signal) => {
    operations.push(operation); signals.push(signal)
    assert.deepEqual(args, { includeStyleSamples: false, includeImages: false, includeRunSummaries: false })
    return ++calls === 1 ? first.promise : second.promise
  } })
  const oldRead = store.reload()
  store.reset()
  assert.equal(signals[0]?.aborted, true)
  assert.equal(signals[1]?.aborted, false)
  second.resolve({ ...snapshot(), configuration: { ...snapshot().configuration, revision: 'new-host' } })
  await second.promise; await Promise.resolve()
  first.resolve({ ...snapshot(), configuration: { ...snapshot().configuration, revision: 'stale-host' } })
  await oldRead
  assert.equal(store.getSnapshot().snapshot?.configuration.revision, 'new-host')
  assert.deepEqual(operations, ['snapshot', 'snapshot'])
  store.dispose()
})

test('disposing aborts the current snapshot and a late response cannot publish a workspace', async () => {
  const response = deferred<CuratorSnapshot>()
  let signal: AbortSignal | undefined
  const store = createCuratorStore({ invoke: (_operation, _args, lifetime) => { signal = lifetime; return response.promise } })
  const loading = store.reload()
  assert.equal(signal?.aborted, false)
  store.dispose()
  assert.equal(signal?.aborted, true)
  response.resolve(snapshot()); await loading
  assert.equal(store.getSnapshot().snapshot, null)
})

test('an idle reset rejects old responses without preloading, and the next workbench read loads fresh data', async () => {
  const stale = deferred<CuratorSnapshot>()
  let reads = 0
  const store = createCuratorStore({ invoke: async operation => {
    assert.equal(operation, 'snapshot')
    if (++reads === 2) return stale.promise
    return { ...snapshot(), configuration: { ...snapshot().configuration, revision: reads === 1 ? 'first-host' : 'new-host' } }
  } })
  try {
    await store.reload()
    const oldRead = store.reload()
    store.reset(false)
    assert.equal(reads, 2)
    assert.equal(store.getSnapshot().snapshot, null)
    assert.equal(store.getSnapshot().loading, false)
    stale.resolve({ ...snapshot(), configuration: { ...snapshot().configuration, revision: 'stale-host' } })
    await oldRead
    assert.equal(store.getSnapshot().snapshot, null)
    await store.ensureLoaded()
    assert.equal(reads, 3)
    assert.equal(store.getSnapshot().snapshot?.configuration.revision, 'new-host')
  } finally { stale.resolve(snapshot()); store.dispose() }
})

test('duplicate mutation gestures share the in-flight guard; failures retain user selection', async () => {
  const action = deferred<unknown>()
  let mutations = 0
  const store = createCuratorStore({ invoke: async operation => { if (operation === 'snapshot') return snapshot(); mutations++; return action.promise } })
  store.select('image-a')
  const first = store.execute('feedback-confirm', { operationId: 'same-operation' })
  assert.equal(await store.execute('feedback-confirm', { operationId: 'same-operation' }), undefined)
  action.resolve({ feedbackId: 'feedback-a' }); await first
  assert.equal(mutations, 1); assert.deepEqual(store.getSnapshot().selectedImageIds, ['image-a'])
  assert.equal(store.getSnapshot().toast?.success, true); assert.deepEqual(store.getSnapshot().pending, [])
  store.dispose()
})

test('a committed import refreshes past an older in-flight snapshot before the next batch', async () => {
  const stale = deferred<CuratorSnapshot>()
  let reads = 0
  const fresh = { ...snapshot(), configuration: { ...snapshot().configuration, revision: 'after-import' } }
  const store = createCuratorStore({ invoke: async operation => operation !== 'snapshot' ? { saved: true } : ++reads === 2 ? stale.promise : reads > 2 ? fresh : snapshot() })
  try {
    await store.reload()
    const oldRead = store.reload(), mutation = store.execute('reference-import', { operationId: 'batch' })
    await Promise.resolve(); await Promise.resolve()
    stale.resolve(snapshot())
    await Promise.all([oldRead, mutation])
    assert.equal(store.getSnapshot().snapshot?.configuration.revision, 'after-import')
    assert.equal(reads, 3)
  } finally { store.dispose() }
})

test('mutation rejection keeps data and publishes a structured failure for the long-lived overlay', async () => {
  const store = createCuratorStore({ invoke: async operation => {
    if (operation === 'snapshot') return snapshot()
    throw { code: 'revision-conflict', stage: 'feedback', retryable: false, safeMessage: 'Record changed', suggestedAction: 'Refresh' }
  } })
  await store.reload(); store.select('image-a')
  await assert.rejects(store.execute('feedback-confirm', {}), error => typeof error === 'object' && error !== null && 'code' in error && error.code === 'revision-conflict')
  assert.equal(store.getSnapshot().toast?.code, 'revision-conflict'); assert.equal(store.getSnapshot().snapshot?.configuration.revision, 'r1')
  assert.deepEqual(store.getSnapshot().selectedImageIds, ['image-a']); assert.deepEqual(store.getSnapshot().pending, [])
  store.dispose()
})

test('Session scope requires an authenticated grant and injects it into later reads and mutations', async () => {
  const calls: { operation: string; args: Record<string, unknown> }[] = []
  const store = createCuratorStore({ invoke: async (operation, args) => {
    calls.push({ operation, args })
    if (operation === 'session-open') return { sessionToken: 'private-memory-grant', sessionId: 'session-a' }
    return operation === 'snapshot' ? snapshot() : { saved: true }
  } })
  await store.reload(); store.select('profile-image'); store.preview('profile-image')
  await store.openSession('session-a')
  assert.equal(store.getSnapshot().scopeSessionId, 'session-a')
  assert.deepEqual(store.getSnapshot().selectedImageIds, []); assert.equal(store.getSnapshot().previewId, '')
  await store.execute('feedback-confirm', {})
  const confirmation = calls.find(call => call.operation === 'feedback-confirm')
  assert.equal(confirmation?.args.sessionToken, 'private-memory-grant')
  assert.deepEqual(calls.find(call => call.operation === 'session-open')?.args, { sessionId: 'session-a' })
  store.closeSession(); await store.reload()
  assert.equal(store.getSnapshot().sessionToken, '')
  assert.equal(calls.at(-1)?.args.sessionToken, undefined)
  store.dispose()
})

test('only exact private resource routes become image or download destinations', () => {
  assert.equal(safeResourcePath('api/visual-curator/resource?imageVersionId=image-a'), '/api/visual-curator/resource?imageVersionId=image-a')
  assert.equal(safeResourcePath('/api/visual-curator/resource?exportId=export-a&sessionId=s1'), '/api/visual-curator/resource?exportId=export-a&sessionId=s1')
  for (const path of ['https://cdn.invalid/image.jpg', '//evil.invalid/api/visual-curator/resource?x=1', 'javascript:alert(1)',
    '/api/visual-curator/resource/../../admin', '/api/visual-curator/resource\n?imageVersionId=a', '/api/other?imageVersionId=a']) assert.equal(safeResourcePath(path), '')
})

test('an expired Session grant withdraws the private snapshot before an old read can republish it', async () => {
  let expired = false
  const store = createCuratorStore({ invoke: async operation => {
    if (operation === 'session-open') return { sessionToken: 'grant', sessionId: 'session' }
    if (expired) throw { code: 'owner-denied', safeMessage: 'Expired', stage: 'session-channel', suggestedAction: 'Reopen' }
    return snapshot()
  } })
  await store.openSession('session')
  assert.ok(store.getSnapshot().snapshot)
  expired = true; await store.reload()
  assert.equal(store.getSnapshot().snapshot, null); assert.equal(store.getSnapshot().sessionToken, '')
  assert.equal(store.getSnapshot().error?.code, 'owner-denied')
  store.dispose()
})

test('server page tokens load more images and selected run results without polling away loaded pages', async () => {
  const image = (id: string): ImageView => ({ imageVersionId: id, assetId: `asset-${id}`, familyId: `family-${id}`, width: 100, height: 100,
    kind: 'normalized', previewPath: `/api/visual-curator/resource?imageVersionId=${id}`, name: id, source: 'local-import', exportPermission: 'references-only', groupingStatus: 'confirmed' })
  const a = image('a'), b = image('b')
  const run: RunView = { runId: 'run-a', kind: 'search', status: 'completed', taskBrief: 'Green', counts: {}, results: [], warnings: [] }
  const calls: string[] = []
  const store = createCuratorStore({ invoke: async (operation, args) => {
    calls.push(`${operation}:${String(args.pageToken ?? 'first')}`)
    if (operation === 'run-get') return { ...run, results: args.pageToken ? [b] : [a], ...args.pageToken ? {} : { pageToken: 'run-two' } }
    return { ...snapshot(), runs: [run], images: args.pageToken ? [b] : [a], ...args.pageToken ? {} : { nextPageToken: 'images-two' } }
  } })
  await store.reload()
  assert.deepEqual(store.getSnapshot().snapshot?.runs[0]?.results.map(item => item.imageVersionId), ['a'])
  await store.loadMoreImages(); await store.loadRun('run-a', true)
  store.select('b'); store.preview('b'); store.setFilter('pass')
  await store.reload()
  assert.deepEqual(store.getSnapshot().snapshot?.images.map(item => item.imageVersionId), ['a', 'b'])
  assert.deepEqual(store.getSnapshot().snapshot?.runs[0]?.results.map(item => item.imageVersionId), ['a', 'b'])
  assert.equal(store.getSnapshot().snapshot?.nextPageToken, undefined)
  assert.equal(store.getSnapshot().snapshot?.runs[0]?.pageToken, undefined)
  assert.deepEqual(store.getSnapshot().selectedImageIds, ['b']); assert.equal(store.getSnapshot().previewId, 'b'); assert.equal(store.getSnapshot().filter, 'pass')
  assert.ok(calls.includes('snapshot:images-two')); assert.ok(calls.includes('run-get:run-two'))
  store.dispose()
})

test('upload encoding preserves binary bytes', () => {
  const bytes = Uint8Array.from({ length: 20_000 }, (_, index) => index % 256)
  assert.deepEqual(Buffer.from(encodeUpload(bytes), 'base64'), Buffer.from(bytes))
})

test('changing result filters discards late candidate pages and their errors', async () => {
  const run: RunView = { runId: 'filtered', kind: 'search', status: 'completed', taskBrief: 'Garden', counts: {}, results: [], warnings: [] }
  const image: ImageView = { imageVersionId: 'selected', assetId: 'asset', familyId: 'family', width: 100, height: 100, kind: 'crop', previewPath: '/api/visual-curator/resource?imageVersionId=selected', name: 'Selected', source: 'images', exportPermission: 'references-only', groupingStatus: 'confirmed' }
  let read: Promise<RunView> | undefined
  const store = createCuratorStore({ invoke: async (operation, args) => operation === 'snapshot' ? { ...snapshot(), runs: [run] } : args.resultFilter === 'selected' ? { ...run, results: [image] } : read ?? run })
  try {
    await store.reload()
    for (const fails of [false, true]) {
      const late = deferred<RunView>()
      read = late.promise.then(value => { if (fails) throw new Error('stale transport'); return value })
      const old = store.loadRun(run.runId, false, 'all')
      await store.loadRun(run.runId, false, 'selected')
      late.resolve({ ...run, results: [{ ...image, imageVersionId: 'source' }], pageToken: 'old-all-page' })
      await old
      assert.deepEqual(store.getSnapshot().snapshot?.runs[0]?.results.map(item => item.imageVersionId), ['selected'])
      assert.equal(store.getSnapshot().snapshot?.runs[0]?.pageToken, undefined)
      assert.equal(store.getSnapshot().runError, null)
    }
  } finally { store.dispose() }
})

test('inline crop refreshes its child job while retaining the source task, selection and loaded results on failure', async () => {
  const source: RunView = { runId: 'search', kind: 'search', status: 'completed', taskBrief: 'Source', counts: {}, results: [], warnings: [] }
  const crop: RunView = { ...source, runId: 'crop', kind: 'crop', status: 'running' }
  const image: ImageView = { imageVersionId: 'derivative', assetId: 'asset', familyId: 'family', width: 90, height: 160,
    kind: 'crop', previewPath: '/api/visual-curator/resource?imageVersionId=derivative', name: 'Crop', source: 'images', exportPermission: 'references-only', groupingStatus: 'confirmed', parentImageVersionId: 'original' }
  let failCrop = false, complete = false
  const reads: string[] = []
  const store = createCuratorStore({ invoke: async (operation, args) => {
    if (operation === 'snapshot') return { ...snapshot(), runs: [source, crop] }
    reads.push(String(args.runId))
    if (args.runId === 'crop') {
      if (failCrop) throw new Error('offline')
      return { ...crop, status: complete ? 'completed' : 'running', results: complete ? [image] : [] }
    }
    return source
  } })
  await store.reload(); store.selectCandidate('original')
  await store.followCrop('crop', store.getSnapshot().cropSelection)
  assert.equal(store.getSnapshot().runId, 'search')
  reads.length = 0; complete = true
  await store.reload()
  assert.deepEqual(reads, ['search', 'crop'])
  assert.equal(store.getSnapshot().snapshot?.runs.find(run => run.runId === 'crop')?.status, 'completed')
  failCrop = true; await store.reload()
  assert.equal(store.getSnapshot().runError?.code, 'operation-failed')
  assert.equal(store.getSnapshot().candidateId, 'original')
  assert.equal(store.getSnapshot().cropRunId, 'crop')
  assert.deepEqual(store.getSnapshot().snapshot?.runs.find(run => run.runId === 'crop')?.results, [image])
  failCrop = false; await store.reload()
  assert.equal(store.getSnapshot().runError, null)
  assert.equal(store.getSnapshot().runId, 'search')
  store.dispose()
})

test('a delayed crop start cannot attach after candidate, filter, page, task, workspace or authorization changes', async () => {
  const store = createCuratorStore({ invoke: async operation => operation === 'session-open' ? { sessionToken: 'grant' } : snapshot() })
  await store.reload()
  for (const change of [() => store.selectCandidate('other'), () => store.setFilter('reject'), () => store.setPage(1),
    () => store.selectRun('other-run'), () => store.selectWorkspace('styles'), () => store.openSession('session'), () => store.closeSession(), () => store.reset()]) {
    store.selectCandidate('original')
    const epoch = store.getSnapshot().cropSelection
    await store.followCrop('current', epoch)
    assert.equal(store.getSnapshot().cropRunId, 'current')
    await change()
    await store.followCrop('late', epoch)
    assert.equal(store.getSnapshot().cropRunId, '')
  }
  store.dispose()
})
