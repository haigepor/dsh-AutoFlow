import test from 'node:test'
import assert from 'node:assert/strict'
import { createAfpWorkbench } from '../src/client/workbench.tsx'
import { createSearchPage } from '../src/client/search-page.tsx'
import { createTasksFeature } from '../src/client/tasks-page.tsx'
import { createChangesPage } from '../src/client/changes-page.tsx'
import { createWorkbenchGallery } from '../src/client/gallery.tsx'
import { createAfpClientStore } from '../src/client/afp-client-store.js'

function element(type, props, ...children) { return { type, props: { ...props, children } } }
function nodes(tree, match) {
  if (Array.isArray(tree)) return tree.flatMap(item => nodes(item, match))
  if (!tree || typeof tree !== 'object') return []
  return [...(match(tree) ? [tree] : []), ...nodes(tree.props?.children, match)]
}
function textOf(tree) {
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  if (!tree || typeof tree !== 'object') return String(tree ?? '')
  return textOf(tree.props?.children)
}
const UI = Object.fromEntries(['Button', 'Input', 'Tag', 'Checkbox', 'StateDot', 'Tooltip', 'Menu', 'Modal', 'SegmentedTabs', 'Toast', 'Switch', 'GlideHighlight'].map(name => [name, Symbol(name)]))
const React = {
  createElement: element,
  Fragment: Symbol('Fragment'),
  useId: () => 'tabs',
  useRef: () => ({ current: null }),
  useEffect() {},
  useLayoutEffect() {},
  useMemo: factory => factory(),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
}
const t = key => key

function search(state, store) {
  const gallery = createWorkbenchGallery(React, UI, t, store)
  const SearchPage = createSearchPage(React, UI, t, store, gallery)
  return SearchPage({ state, onOpenAccount() {} })
}
function tasks(state, store, reactImpl = React) {
  const gallery = createWorkbenchGallery(reactImpl, UI, t, store)
  const { TasksPage } = createTasksFeature(reactImpl, UI, t, store, gallery)
  return TasksPage({ state, onOpenAccount() {}, onOpenChanges() {}, onOpenActivity() {} })
}
function readyState(store) {
  return { ...store.getSnapshot(), status: { features: ['read', 'refresh', 'write'], tasks: [] },
    account: { visionConfigured: true, credentials: { accessTokenRef: { configured: true }, visionKeyRef: { configured: true } } },
    selected: ['animals'], targetPerCategory: 100, threshold: .8 }
}

test('screening controls reject out-of-range values before submitting a task', () => {
  const store = createAfpClientStore({}), calls = []
  store.invoke = (...args) => calls.push(args)
  const initial = readyState(store)
  for (const values of [{ targetPerCategory: 0 }, { targetPerCategory: 1001 }, { targetPerCategory: 1.5 }, { threshold: .79 }, { threshold: NaN }, { threshold: 1.01 }]) {
    const tree = tasks({ ...initial, ...values }, store)
    assert.equal(nodes(tree, node => node.type === UI.Button && node.props.type === 'submit')[0].props.disabled, true)
    nodes(tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  }
  assert.equal(calls.length, 0)
  for (const [targetPerCategory, threshold] of [[1, .8], [1000, 1]]) {
    const tree = tasks({ ...initial, targetPerCategory, threshold }, store)
    assert.equal(nodes(tree, node => node.type === UI.Button && node.props.type === 'submit')[0].props.disabled, false)
    nodes(tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  }
  assert.equal(calls.length, 2)
  store.dispose()
})

test('search distinguishes empty results from an initial prompt and exposes busy controls', () => {
  const store = createAfpClientStore({}), state = { ...readyState(store), searchMode: 'metadata' }
  const describe = tree => {
    const submit = nodes(tree, node => node.type === UI.Button && node.props.type === 'submit')[0]
    return {
      empty: nodes(tree, node => node.props?.className === 'afp-empty').map(node => textOf(nodes(node, row => row.type === 'p')[0])),
      busy: submit.props['aria-busy'] ?? false,
      spinners: nodes(submit, node => node.type === UI.StateDot).length,
    }
  }
  const initialTree = search(state, store)
  assert.deepEqual(describe(initialTree), { empty: ['searchPrompt'], busy: false, spinners: 0 })
  const emptyTree = search({ ...state, regions: { ...state.regions, search: { data: { items: [], hasMore: false }, loading: false, error: '' } } }, store)
  const grid = nodes(emptyTree, node => node.type?.name === 'PhotoGrid')[0]
  assert.equal(nodes(grid.type(grid.props), node => node.props?.className === 'afp-empty').length, 1)
  const busyTree = search({ ...state, regions: { ...state.regions, search: { data: null, loading: true, error: '' } } }, store)
  assert.deepEqual(describe(busyTree), { empty: [], busy: true, spinners: 1 })
  store.dispose()
})

test('load-more uses gallery-sized skeletons and keeps its loading state off the search button', () => {
  const store = createAfpClientStore({}), state = { ...readyState(store), searchMode: 'metadata' }
  const more = { ...state, regions: { ...state.regions, search: { data: { items: [{ id: '1' }], hasMore: true }, loading: true, loadMode: 'more', error: '' } } }
  const tree = search(more, store)
  const searchButton = nodes(tree, node => node.type === UI.Button && node.props.type === 'submit')[0]
  assert.equal(searchButton.props['aria-busy'], false)
  const gallery = nodes(tree, node => node.type?.name === 'PhotoGrid')[0]
  assert.equal(gallery.props.loading, true)
  store.dispose()
})

test('pagination failure retries the retained page rather than restarting search', () => {
  const store = createAfpClientStore({}), state = { ...readyState(store), searchMode: 'metadata' }, calls = []
  store.searchPhotos = args => calls.push(args)
  const failed = { ...state, regions: { ...state.regions, search: { data: { items: [{ id: '1' }], hasMore: true }, loading: false, loadMode: 'more', error: 'failure' } } }
  const tree = search(failed, store)
  nodes(tree, node => node.type === UI.Button && textOf(node) === 'retry')[0].props.onClick()
  assert.deepEqual(calls, [{ more: true }])
  store.dispose()
})

test('opening a report shows its loading or retry state alongside the report history inspector', () => {
  const store = createAfpClientStore({}), state = readyState(store), calls = []
  store.openRun = (...args) => calls.push(args)
  const render = region => tasks({ ...state, runId: 'report-id', regions: { ...state.regions, run: region } }, store)
  const loading = render({ data: null, loading: true, error: '' })
  assert.equal(nodes(loading, node => node.props?.['aria-busy'] === true).length >= 1, true)
  assert.equal(nodes(loading, node => node.type === UI.StateDot).length >= 1, true)
  const failed = render({ data: null, loading: false, error: 'unavailable' })
  assert.equal(nodes(failed, node => node.props?.role === 'alert').length, 1)
  const retry = nodes(failed, node => node.type === UI.Button && textOf(node) === 'retry')[0]
  retry.props.onClick()
  assert.deepEqual(calls, [['report-id', { category: '', decision: 'all' }]])
  store.dispose()
})

test('change setup previews first and requires explicit confirmation before writing', () => {
  const store = createAfpClientStore({}), state = readyState(store), calls = []
  store.previewPlan = () => calls.push('preview')
  store.confirmPlan = () => calls.push('confirm')
  const ChangesPage = createChangesPage(React, UI, t, store)
  const render = patch => ChangesPage({ state: { ...state, ...patch } })
  const action = tree => nodes(tree, node => node.type === UI.Button && textOf(node) === 'previewWrite')[0]
  assert.equal(action(render({ operation: 'append', runId: '' })).props.disabled, true)
  action(render({ operation: 'clear' })).props.onClick()
  assert.deepEqual(calls, ['preview'])
  const plan = { expiresAt: Date.now() + 60000, categories: [{ category: 'animals', selectionName: 'Target', existing: 4, remove: 4, add: 0 }] }
  const card = patch => {
    const tree = render({ plan, operation: 'clear', ...patch })
    return nodes(tree, node => node.type?.name === 'PlanCard')[0].type({ state: { ...state, plan, ...patch } })
  }
  const confirm = tree => nodes(tree, node => node.type === UI.Button && textOf(node) === 'confirm')[0]
  assert.equal(confirm(card({ confirmChecked: false })).props.disabled, true)
  assert.equal(confirm(card({ confirmChecked: true })).props.disabled, false)
  assert.equal(confirm(card({ confirmChecked: true, plan: { ...plan, expiresAt: 0 } })).props.disabled, true)
  assert.equal(nodes(card({}), node => node.props?.className === 'afp-callout').length, 1)
  store.dispose()
})

test('workbench renders left-rail navigation with aria-current and keeps all six views available', () => {
  const store = createAfpClientStore({})
  const Workbench = createAfpWorkbench(React, UI)
  const tree = Workbench({ ctx: { locale: { resolveText: value => String(value) } }, t, store, ConfigurationForm: () => null, logoImage: 'logo.webp' })
  const navItems = nodes(tree, node => node.type === 'button' && node.props?.className === 'afp-nav-item' && node.props['aria-haspopup'] !== 'menu')
  assert.equal(navItems.length, 6)
  assert.equal(navItems[0].props['aria-current'], 'page')
  assert.equal(navItems[1].props['aria-current'], undefined)
  store.dispose()
})

test('report card actions inspect any photo but only expose selection for completed passes', () => {
  const calls = [], store = { openPhoto: photo => calls.push(['details', photo.id]),
    selectPhoto: photo => calls.push(['select', photo.id]), removePhoto: id => calls.push(['remove', id]) }
  const gallery = createWorkbenchGallery(React, UI, t, store)
  const items = [{ id: 'passed', category: 'food', keep: true }, { id: 'rejected', keep: false },
    { id: 'failed', keep: true, requestFailed: true }, { id: 'pending' }]
  const render = selectedPhotos => gallery.PhotoGrid({ items, report: true, selectedPhotos })
  const cards = nodes(render({}), node => node.type === 'li' && node.props?.className === 'afp-candidate')
  assert.equal(cards.length, 4)
  cards.forEach((card, index) => {
    const footer = nodes(card, node => node.type === 'footer' && node.props?.className === 'afp-card-footer')[0]
    const detailsBtn = nodes(footer, node => node.type === UI.Button)[0]
    assert.equal(textOf(detailsBtn), 'photoDetails')
    detailsBtn.props.onClick()
    const selectBtns = nodes(card, node => node.type === 'button' && node.props?.className === 'afp-card-select-btn')
    assert.equal(selectBtns.length, index === 0 ? 1 : 0)
  })
  const selectedCard = nodes(render({ passed: items[0] }), node => node.type === 'li' && node.props?.className === 'afp-candidate')[0]
  const deselectBtn = nodes(selectedCard, node => node.type === 'button' && node.props?.className === 'afp-card-select-btn')[0]
  deselectBtn.props.onClick({ stopPropagation() {} })
  assert.deepEqual(calls, [['details', 'passed'], ['details', 'rejected'], ['details', 'failed'], ['details', 'pending'], ['remove', 'passed']])
})
