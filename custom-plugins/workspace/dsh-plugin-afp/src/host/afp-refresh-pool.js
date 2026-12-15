import { candidateTitleKey } from '../vendor/auto-afp-img/afp-photo-search.mjs'

/** FIFO permits shared by all refresh jobs of this Host. */
function limitRequests(limit) {
  let active = 0
  const queue = new Set()
  return async (signal, operation) => {
    signal.throwIfAborted()
    if (active < limit) active++
    else await new Promise((resolve, reject) => {
      const grant = () => {
        queue.delete(grant)
        signal.removeEventListener('abort', abort)
        resolve()
      }
      const abort = () => { queue.delete(grant); reject(signal.reason) }
      queue.add(grant)
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      signal.throwIfAborted()
      return await operation()
    } finally {
      if (queue.size) queue.values().next().value()
      else active--
    }
  }
}

function keys(photo, category) {
  const result = ['id:' + photo.id]
  if (photo.guid) result.push('guid:' + photo.guid)
  if (category === 'movie-poster' && photo.title) result.push('title:' + candidateTitleKey(photo))
  return result
}

/** Reservations live until the owner exits; committed approvals cover overlapping history readers. */
export class RefreshPool {
  constructor(config) {
    this.accounts = new Map()
    this.search = limitRequests(config.searchConcurrency)
    this.preview = limitRequests(config.concurrency)
    this.vision = limitRequests(config.concurrency)
    this.collection = limitRequests(config.collectionConcurrency)
  }

  memberships(client, signal) {
    const reader = { listSelections: () => this.collection(signal, () => client.listSelections()) }
    if (typeof client.photoSelectionsByIds === 'function') {
      reader.photoSelectionsByIds = ids => this.search(signal, () => client.photoSelectionsByIds(ids))
    }
    return reader
  }

  clients({ client, previewClient, visionClient }, signal) {
    return {
      client: { searchPhotos: (...args) => this.search(signal, () => client.searchPhotos(...args)) },
      previewClient: { getPreviewBytes: (...args) => this.preview(signal, () => previewClient.getPreviewBytes(...args)) },
      visionClient: { classify: (...args) => this.vision(signal, () => visionClient.classify(...args)) },
    }
  }

  enter(run, account) {
    const group = this.accounts.get(account) ?? { runs: new Set(), owners: new Map() }
    this.accounts.set(account, group)
    group.runs.add(run.id)
    const held = new Set(), approved = new Set()
    const conflicts = (photo, category) => keys(photo, category).some(key => {
      const owner = group.owners.get(key)
      return owner !== undefined && owner !== run.id
    })
    const claim = (photo, category) => {
      if (conflicts(photo, category)) return false
      for (const key of keys(photo, category)) {
        group.owners.set(key, run.id)
        held.add(key)
      }
      return true
    }
    const committed = current => {
      approved.clear()
      const photos = new Map(Object.values(current.groups).flatMap(group => group.candidates.map(photo => [photo.id, photo])))
      for (const decision of current.decisions) {
        if (!decision.keep || decision.reason === 'preview or vision request failed') continue
        const photo = photos.get(decision.id) ?? { id: decision.id }
        if (claim(photo, decision.category)) for (const key of keys(photo, decision.category)) approved.add(key)
      }
    }
    committed(run)
    return { conflicts, claim, committed, release: () => {
      for (const key of held) if (!approved.has(key)) group.owners.delete(key)
      group.runs.delete(run.id)
      if (!group.runs.size) this.accounts.delete(account)
    } }
  }
}
