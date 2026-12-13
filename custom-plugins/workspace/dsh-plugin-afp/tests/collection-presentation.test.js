import test from 'node:test'
import assert from 'node:assert/strict'
import { createAfpWorkbench } from '../src/client/workbench.tsx'
import { createCollectionsPage } from '../src/client/collections-page.tsx'
import { createWorkbenchGallery } from '../src/client/gallery.tsx'
import { createAfpGallery } from '../src/client/afp-workbench-gallery.js'
import { createAfpClientStore } from '../src/client/afp-client-store.js'

function element(type, props, ...children) { return { type, props: { ...props, children } } }
function nodes(tree, match) {
  if (Array.isArray(tree)) return tree.flatMap(item => nodes(item, match))
  if (!tree || typeof tree !== 'object') return []
  return [...(match(tree) ? [tree] : []), ...nodes(tree.props?.children, match), ...nodes(tree.props?.footer, match)]
}
function textOf(tree) {
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  if (!tree || typeof tree !== 'object') return String(tree ?? '')
  return textOf(tree.props?.children)
}
const UI = Object.fromEntries(['Button', 'Input', 'Tag', 'Checkbox', 'GlideHighlight', 'Tooltip', 'Menu', 'Modal', 'StateDot', 'Toast', 'Switch', 'SegmentedTabs'].map(name => [name, Symbol(name)]))
const region = data => ({ data, loading: false, error: '' })
const baseReact = {
  createElement: element,
  Fragment: Symbol('Fragment'),
  useId: () => 'sidebar',
  useEffect() {},
  useLayoutEffect() {},
  useMemo: factory => factory(),
  useRef: () => ({ current: null }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
}

test('gallery placeholders append inside the same responsive grid and retain photo keys', () => {
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, {})
  const describe = (items, loading) => {
    const tree = gallery.PhotoGrid({ items, loading })
    const gridNode = nodes(tree, node => node.type === 'ul' && node.props?.className === 'afp-results-grid')[0]
    return {
      grid: gridNode?.props.className,
      photoKeys: nodes(tree, node => node.type === 'li' && node.props?.className === 'afp-candidate').map(row => row.props.key),
      placeholders: nodes(tree, node => node.type?.name === 'PhotoSkeleton').length,
    }
  }
  assert.deepEqual(describe([], true), { grid: 'afp-results-grid', photoKeys: [], placeholders: 6 })
  assert.deepEqual(describe([{ id: 'first', title: 'First' }], true), { grid: 'afp-results-grid', photoKeys: ['first'], placeholders: 6 })
  assert.deepEqual(describe([{ id: 'first', title: 'First' }, { id: 'second', title: 'Second' }], false), { grid: 'afp-results-grid', photoKeys: ['first', 'second'], placeholders: 0 })
  const placeholder = gallery.PhotoSkeleton({})
  assert.equal(placeholder.props['aria-hidden'], 'true')
})

test('collections guide an unconfigured account to settings and keep retry for configured accounts', () => {
  const store = createAfpClientStore({})
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const CollectionsPage = createCollectionsPage(baseReact, UI, key => key, store, gallery)
  const snapshot = store.getSnapshot()
  const regions = { ...snapshot.regions, collections: { data: null, error: 'failure', loading: false } }
  let opened = false
  const render = credentials => CollectionsPage({
    state: { ...snapshot, regions, account: { credentials } },
    onAccount() { opened = true }, onTasks() {},
  })
  const panel = render({})
  assert.match(textOf(panel), /collectionsAccountRequired/)
  nodes(panel, node => node.type === UI.Button && textOf(node) === 'openAccountSettings')[0].props.onClick()
  assert.equal(opened, true)
  const configured = { configured: true }
  for (const credentials of [undefined, { accessTokenRef: configured }, { usernameRef: configured, passwordRef: configured }]) {
    assert.match(textOf(render(credentials)), /regionReadFailed/)
  }
  store.dispose()
})

test('collection pagination retry keeps its scroll content and calls load-more', () => {
  const store = createAfpClientStore({}), calls = []
  store.openCollection = id => calls.push(['first', id])
  store.loadMoreCollection = () => calls.push(['more'])
  const state = { ...store.getSnapshot(), collectionId: 'a', regions: { ...store.getSnapshot().regions,
    collection: { data: { items: [{ id: '1' }], total: 2, hasMore: true }, loading: false, loadMode: 'more', error: 'failure' } } }
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const CollectionsPage = createCollectionsPage(baseReact, UI, key => key, store, gallery)
  const panel = CollectionsPage({ state, onAccount() {}, onTasks() {} })
  const retry = nodes(panel, node => node.type === UI.Button && textOf(node) === 'retry')[0]
  retry.props.onClick()
  assert.deepEqual(calls, [['more']])
  assert.equal(nodes(panel, node => node.type?.name === 'PhotoGrid').length, 1)
  store.dispose()
})

test('collection roster groups named private and read-only entries and opens detail on click', () => {
  const store = createAfpClientStore({})
  const opened = []
  store.openCollection = id => { opened.push(id); store.set({ collectionId: id }) }
  store.set({ tab: 'collections', collectionId: '', regions: { ...store.getSnapshot().regions,
    collections: region({ items: [{ id: 'unfiled', name: '' }, { id: 'whitespace', name: '  ' },
      { id: 'travel', name: '旅游', readOnly: true, count: 0 }, { id: 'private', name: '私人', isPrivate: true, count: 5 }] }),
  } })
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const CollectionsPage = createCollectionsPage(baseReact, UI, key => key, store, gallery)
  const render = () => CollectionsPage({ state: store.getSnapshot(), onAccount() {}, onTasks() {} })
  const initial = render()
  const groups = nodes(initial, node => node.type?.name === 'RosterGroup')
  const rows = groups.flatMap(group => nodes(group.type(group.props), node => node.type === 'button' && node.props.className === 'afp-roster-button'))
  assert.deepEqual(rows.map(node => node.props['data-collection-id']), ['private', 'travel'])
  const privateRow = rows[0]
  privateRow.props.onClick()
  assert.deepEqual(opened, ['private'])
  assert.equal(store.getSnapshot().collectionId, 'private')
  store.set({ collectionId: '', collectionFilter: '旅游' })
  const filteredGroups = nodes(render(), node => node.type?.name === 'RosterGroup')
  const filteredRows = filteredGroups.flatMap(group => nodes(group.type(group.props), node => node.type === 'button' && node.props.className === 'afp-roster-button'))
  assert.deepEqual(filteredRows.map(node => node.props['data-collection-id']), ['travel'])
  store.dispose()
})

test('first collection load fetches the roster without forcing a collection open', async () => {
  const calls = []
  const store = createAfpClientStore({}, { baseURI: 'https://fixture.test/', fetchImpl: async (_url, init) => {
    const input = JSON.parse(init.body); calls.push(input)
    return Response.json({ ok: true, value: { items: [{ id: 'unfiled', name: '' }, { id: 'travel', name: '旅游' }] } })
  } })
  const Workbench = createAfpWorkbench(baseReact, UI)
  const tree = Workbench({ ctx: { locale: { resolveText: value => String(value) } }, t: key => key, store, ConfigurationForm: () => null, logoImage: 'logo.webp' })
  const collectionsNav = nodes(tree, node => node.type === 'button' && node.props?.className === 'afp-nav-item' && textOf(node).includes('tab_collections'))[0]
  collectionsNav.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().collectionId, '')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].operation, 'collection-list')
  store.dispose()
})

test('photo clicks open details while circular select button and context click toggle selection with source collections', () => {
  const store = createAfpClientStore({}), photo = { id: 'p1', title: 'Sample' }
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const render = () => gallery.PhotoGrid({ items: [photo], selectedPhotos: store.getSnapshot().selectedPhotos, sourceCollectionId: 'favorites-1' })
  const tile = tree => nodes(tree, node => node.type === 'li' && node.props?.className === 'afp-candidate')[0]
  const first = tile(render())
  const selectBtn = nodes(first, node => node.type === 'button' && node.props?.className === 'afp-card-select-btn')[0]
  assert.equal(selectBtn.props['aria-pressed'], false)
  selectBtn.props.onClick({ stopPropagation() {} })
  assert.deepEqual(store.getSnapshot().photoSources.p1, ['favorites-1'])
  const selected = tile(render())
  const selectedBtn = nodes(selected, node => node.type === 'button' && node.props?.className === 'afp-card-select-btn')[0]
  assert.equal(selectedBtn.props['aria-pressed'], true)
  const context = { prevented: false, preventDefault() { this.prevented = true } }
  selected.props.onContextMenu(context)
  assert.equal(context.prevented, true)
  assert.deepEqual(store.getSnapshot().selectedPhotos, {})
  const media = nodes(first, node => node.props?.className === 'afp-card-media')[0]
  media.props.onClick()
  assert.equal(store.getSnapshot().detail.id, photo.id)
  store.dispose()
})

test('report clicks review photos while context clicks open details without changing decisions', () => {
  const store = createAfpClientStore({}), opened = [], reviewed = []
  store.openPhoto = photo => opened.push(photo.id)
  const photo = { id: 'photo', category: 'food', title: 'Sample', keep: true }
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const tree = gallery.PhotoGrid({ items: [photo], report: true, onReview: item => reviewed.push(item.id) })
  nodes(tree, node => node.type?.name === 'ImagePreview')[0].props.open()
  nodes(tree, node => node.props?.className === 'afp-card-open')[0].props.onClick()
  assert.deepEqual(reviewed, ['photo', 'photo'])
  assert.deepEqual(opened, [])
  let prevented = false
  nodes(tree, node => node.type === 'li' && node.props?.className === 'afp-candidate')[0].props.onContextMenu({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  assert.deepEqual(opened, ['photo'])
  assert.equal(photo.keep, true)
  store.dispose()
})

test('review navigation respects category identity and keeps failed or rejected results out of selection', () => {
  const store = createAfpClientStore({}), moved = [], opened = []
  store.openPhoto = photo => opened.push(photo.id)
  const items = [
    { id: 'same', category: 'food', keep: true }, { id: 'same', category: 'animals', keep: false },
    { id: 'failed', category: 'food', keep: false, requestFailed: true }, { id: 'pending', category: 'food', keep: null },
  ]
  const original = JSON.stringify(items)
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const render = photo => gallery.ReviewModal({ photo, items, onChange: next => moved.push(next.category), onClose() {} })
  const button = (tree, label) => nodes(tree, node => node.type === UI.Button && textOf(node) === label)[0]
  const first = render(items[0])
  assert.equal(button(first, 'reviewPrevious').props.disabled, true)
  assert.equal(button(first, 'selectPhoto').props.disabled, false)
  button(first, 'selectPhoto').props.onClick()
  assert.equal(store.getSnapshot().selectedPhotos.same.id, 'same')
  button(render(items[0]), 'removeFromSelection').props.onClick()
  button(first, 'reviewNext').props.onClick()
  assert.deepEqual(moved, ['animals'])
  assert.equal(textOf(nodes(render(items[1]), node => node.props?.className === 'afp-review-position')[0]), '2 / 4')
  for (const item of items.slice(1)) assert.equal(button(render(item), 'selectPhoto').props.disabled, true)
  assert.equal(button(render(items.at(-1)), 'reviewNext').props.disabled, true)
  const modal = render(items[1])
  let prevented = false
  modal.props.onKeyDownCapture({ key: 'ArrowLeft', target: {}, preventDefault() { prevented = true }, stopPropagation() {} })
  assert.equal(prevented, true)
  assert.deepEqual(moved, ['animals', 'food'])
  nodes(modal, node => node.props?.className === 'afp-review-stage')[0].props.onContextMenu({ preventDefault() {} })
  assert.deepEqual(opened, ['same'])
  assert.equal(JSON.stringify(items), original)
  store.dispose()
})

test('selection inspector toggles from collections detail topbar and keeps single-photo removal independent', () => {
  const store = createAfpClientStore({})
  store.set({ collectionId: 'travel' })
  const photos = [{ id: 'p1', title: 'One' }, { id: 'p2', title: 'Two' }]
  photos.forEach(photo => store.selectPhoto(photo, 'travel'))
  const gallery = createWorkbenchGallery(baseReact, UI, key => key, store)
  const CollectionsPage = createCollectionsPage(baseReact, UI, key => key, store, gallery)
  const toggleBtn = () => nodes(CollectionsPage({ state: store.getSnapshot(), onAccount() {}, onTasks() {} }), node => node.type === UI.Button && node.props.className === 'afp-inspector-toggle')[0]
  assert.equal(toggleBtn().props['aria-expanded'], false)
  toggleBtn().props.onClick()
  assert.equal(store.getSnapshot().selectionOpen, true)
  toggleBtn().props.onClick()
  assert.equal(store.getSnapshot().selectionOpen, false)
  let opened
  const selTree = gallery.SelectionContent({ photos: Object.values(store.getSnapshot().selectedPhotos), onOpen: photo => { opened = photo.id } })
  const first = nodes(selTree, node => node.props?.className === 'afp-selection-item')[0]
  nodes(first, node => node.props?.className === 'afp-selection-open')[0].props.onClick()
  assert.equal(opened, 'p1')
  const remove = nodes(first, node => node.props?.className === 'afp-selection-remove')[0]
  assert.equal(remove.props['aria-label'], 'removePhoto One')
  remove.props.onClick()
  assert.deepEqual(Object.keys(store.getSnapshot().selectedPhotos), ['p2'])
  store.dispose()
})

test('legacy conversation preview gallery factory stays compatible for conversation views', () => {
  const store = createAfpClientStore({})
  const legacy = createAfpGallery(baseReact, UI, {}, key => key, store)
  assert.equal(typeof legacy.ImagePreview, 'function')
  assert.equal(typeof legacy.PreviewModal, 'function')
  store.dispose()
})
