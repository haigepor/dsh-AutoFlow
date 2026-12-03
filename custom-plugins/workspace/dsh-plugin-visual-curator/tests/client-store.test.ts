import test from 'node:test'
import assert from 'node:assert/strict'
import { createConfigurationStore, safeResourcePath } from '../src/client/store.ts'
import type { ConfigurationView } from '../src/client/contract.ts'
import { resolveConfig } from '../src/host/config.ts'

function configuration(revision: string): ConfigurationView {
  return {
    ...resolveConfig({}), ownerScopeId: 'profile-fixture', revision,
    sourceConfigured: false, visionConfigured: false, sourceCredentialConfigured: false, visionCredentialConfigured: false,
    imageSources: { apiKeys: [] }, wallpaperImage: { imageProvider: 'autoflow-codex', imageSourceId: '', imageModel: '' },
  }
}

test('only mounted observers start configuration reads and refreshes', async t => {
  let reads = 0
  const store = createConfigurationStore({ async invoke() {
    reads++
    return configuration(`r${reads}`)
  } })
  t.after(() => store.dispose())
  await store.refreshIfObserved()
  assert.equal(reads, 0)
  const first = store.observe(() => {})
  const second = store.observe(() => {})
  assert.equal(reads, 1)
  await store.refreshIfObserved()
  assert.equal(reads, 2)
  first()
  await store.refreshIfObserved()
  assert.equal(reads, 3)
  second()
  second()
  await store.refreshIfObserved()
  assert.equal(reads, 3)
  const reopened = store.observe(() => {})
  assert.equal(reads, 4)
  reopened()
})

test('a refresh failure leaves the last configuration visible and a later refresh clears the read error', async t => {
  let response: unknown = configuration('r1')
  const store = createConfigurationStore({ async invoke(operation, args) {
    assert.equal(operation, 'config-read')
    assert.deepEqual(args, {})
    return response
  } })
  t.after(() => store.dispose())
  await store.reload()
  assert.equal(store.getSnapshot().configuration?.revision, 'r1')
  response = { revision: 'incomplete' }
  await store.reload()
  assert.equal(store.getSnapshot().configuration?.revision, 'r1')
  assert.equal(store.getSnapshot().readError, true)
  response = configuration('r2')
  await store.reload()
  assert.equal(store.getSnapshot().configuration?.revision, 'r2')
  assert.equal(store.getSnapshot().readError, false)
  assert.equal(store.getSnapshot().loading, false)
})

test('reset aborts the old read and prevents it from overwriting the next Host configuration', async t => {
  const stale = Promise.withResolvers<ConfigurationView>()
  const signals: (AbortSignal | undefined)[] = []
  const store = createConfigurationStore({ async invoke(_operation, _args, signal) {
    signals.push(signal)
    return signals.length === 1 ? stale.promise : configuration('new-host')
  } })
  t.after(() => store.dispose())
  const oldRead = store.reload()
  store.reset()
  assert.equal(signals[0]?.aborted, true)
  assert.equal(store.getSnapshot().configuration, undefined)
  await store.reload()
  stale.resolve(configuration('old-host'))
  await oldRead
  assert.equal(signals[1]?.aborted, false)
  assert.equal(store.getSnapshot().configuration?.revision, 'new-host')
})

test('a configuration save exposes safe failures and an explicit retry applies the Host receipt', async t => {
  const failure = { code: 'revision-conflict', stage: 'configuration', retryable: true, safeMessage: 'Settings changed.', suggestedAction: 'Refresh settings.' }
  const args = { expectedRevision: 'r1', provider: 'fixture' }
  let reply: unknown = failure
  const store = createConfigurationStore({ async invoke(operation, payload) {
    if (operation === 'config-read') return configuration('r1')
    assert.equal(operation, 'config-save')
    assert.deepEqual(payload, args)
    if (reply === failure || reply instanceof Error) throw reply
    return reply
  } })
  t.after(() => store.dispose())
  await store.reload()
  await assert.rejects(store.save(args), failure)
  assert.deepEqual(store.getSnapshot().saveError, failure)
  assert.equal(store.getSnapshot().configuration?.revision, 'r1')
  const rawFailure = new Error('Bearer fixture-secret')
  reply = rawFailure
  await assert.rejects(store.save(args), rawFailure)
  assert.equal(store.getSnapshot().saveError?.code, 'operation-failed')
  assert.doesNotMatch(JSON.stringify(store.getSnapshot().saveError), /fixture-secret/u)
  reply = { configuration: configuration('r2') }
  await store.save(args)
  assert.equal(store.getSnapshot().configuration?.revision, 'r2')
  assert.equal(store.getSnapshot().saveError, null)
  assert.equal(store.getSnapshot().saving, false)
})

test('a refresh requested during a save reads after the save receipt is applied', async t => {
  const receipt = Promise.withResolvers<{ configuration: ConfigurationView }>()
  const calls: string[] = []
  const store = createConfigurationStore({ async invoke(operation) {
    calls.push(operation)
    return operation === 'config-save' ? receipt.promise : configuration('fresh')
  } })
  t.after(() => store.dispose())
  const saving = store.save({})
  await store.reload()
  assert.equal(store.getSnapshot().saving, true)
  assert.deepEqual(calls, ['config-save'])
  receipt.resolve({ configuration: configuration('saved') })
  await saving
  assert.deepEqual(calls, ['config-save', 'config-read'])
  assert.equal(store.getSnapshot().configuration?.revision, 'fresh')
})

test('only exact private resource routes become image or download destinations', () => {
  assert.equal(safeResourcePath('api/visual-curator/resource?imageVersionId=image-a'), '/api/visual-curator/resource?imageVersionId=image-a')
  assert.equal(safeResourcePath('/api/visual-curator/resource?exportId=export-a&sessionId=s1'), '/api/visual-curator/resource?exportId=export-a&sessionId=s1')
  for (const path of ['https://cdn.invalid/image.jpg', '//evil.invalid/api/visual-curator/resource?x=1', 'javascript:alert(1)',
    '/api/visual-curator/resource/../../admin', '/api/visual-curator/resource\n?imageVersionId=a', '/api/other?imageVersionId=a']) assert.equal(safeResourcePath(path), '')
})
