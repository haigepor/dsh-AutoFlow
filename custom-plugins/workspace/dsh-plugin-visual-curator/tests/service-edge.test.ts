import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serviceFixture } from './helpers/service-fixture.ts'
import { importedRecords } from '../src/host/imports.ts'

test('human reads cannot authorize Session resources with only an image ID, query Session ID or fabricated channel token', async () => {
  const fixture = await serviceFixture(); await fixture.service.initialize()
  try {
    const actor = { kind: 'agent' as const, id: 'agent', profileId: fixture.profileId, sessionId: 'session-a' }
    // Private resource authorization is independent of how early a missing Session stops a search.
    const imported = await fixture.files.importBytes(fixture.http.image, 'image/png')
    const privateImage = importedRecords(fixture.profileId, actor, imported, { kind: 'provider', providerId: 'images', accountIdentity: 'fixture', providerAssetId: 'private-image', description: 'Private fixture image', obtainedAt: new Date().toISOString() })
    await fixture.repository.commit({ aggregateId: 'fixture:private-image', expectedRevision: 0, operationId: 'private-image', request: {}, records: privateImage.records, state: { imageVersionId: privateImage.image.id } })
    assert.equal(fixture.http.operations.length, 0, 'a missing original Session must prevent every visual provider call')
    const image = fixture.repository.list('imageVersion').find(image => {
      const asset = fixture.domain.require('asset', image.assetId)
      return asset.access.kind === 'session-run' && image.versionKind === 'normalized'
    })
    assert.ok(image)
    await assert.rejects(fixture.action('session-open', { sessionId: actor.sessionId }), { code: 'owner-denied' }, 'a fabricated Session ID absent from actual Session storage cannot grant access')
    for (const extra of ['', `&sessionId=${actor.sessionId}`, `&sessionId=${actor.sessionId}&sessionToken=fabricated-token`]) {
      const response = await fixture.service.resource(new Request(`https://owner.example/api/visual-curator/resource?imageVersionId=${image.id}${extra}`))
      assert.equal(response.status, 403)
    }
  } finally { await fixture.cleanup() }
})
