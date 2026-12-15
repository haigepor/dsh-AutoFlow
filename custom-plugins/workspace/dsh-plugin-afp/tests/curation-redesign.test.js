import test from 'node:test'
import assert from 'node:assert/strict'
import { AFP_CURATION_SKILLS, getAfpCurationSkill, resolveSkillSearchQuery } from '../src/shared/afp-curation-skills.js'
import { createAfpClientStore } from '../src/client/afp-client-store.js'
import { createSkillsPage } from '../src/client/skills-page.tsx'
import { createPolicyPage } from '../src/client/policy-page.tsx'
import { createSearchPage } from '../src/client/search-page.tsx'
import { createWorkbenchGallery } from '../src/client/gallery.tsx'
import { WorkbenchData } from '../src/host/afp-workbench-data.js'

function element(type, props, ...children) { return { type, props: { ...props, children } } }
function nodes(tree, match) {
  if (Array.isArray(tree)) return tree.flatMap(item => nodes(item, match))
  if (!tree || typeof tree !== 'object') return []
  return [...(match(tree) ? [tree] : []), ...nodes(tree.props?.children, match)]
}
const UI = Object.fromEntries(['Button', 'Input', 'Tag', 'Checkbox', 'StateDot', 'Tooltip', 'Menu', 'Modal', 'SegmentedTabs', 'Toast', 'Switch', 'GlideHighlight', 'DisclosureRow'].map(name => [name, Symbol(name)]))
const React = {
  createElement: element,
  Fragment: Symbol('Fragment'),
  useId: () => 'id',
  useRef: () => ({ current: null }),
  useEffect() {},
  useLayoutEffect() {},
  useMemo: factory => factory(),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
}
const t = key => key

test('movie poster skill resolves language-specific phrases without raw movie poster pollution', () => {
  assert.equal(getAfpCurationSkill('movie-poster').portraitCards, true)
  assert.equal(resolveSkillSearchQuery('movie-poster', '', { posterLanguage: 'english' }), 'American poster')
  assert.equal(resolveSkillSearchQuery('movie-poster', '', { posterLanguage: 'french' }), 'French poster')
  assert.equal(resolveSkillSearchQuery('movie-poster', '', { posterLanguage: 'multilingual' }), 'Affiche internationale')
  assert.equal(resolveSkillSearchQuery('movie-poster', 'The Odyssey'), 'The Odyssey')
})

test('host photoSearch applies movie-poster skill query expansion, release year guard and metadata projection', async () => {
  const captured = []
  const currentYear = new Date().getUTCFullYear()
  const workbench = new WorkbenchData({
    ctx: { profileContext: { dir: '/tmp/profile', name: 'test' } },
    config: { language: 'en', pageSize: 20, targetPerCategory: 10, threshold: 0.9 },
    store: {},
    connection: {
      async open() {
        return {
          client: {
            async searchPhotos(request) {
              captured.push(request)
              return {
                hasMore: false,
                docs: [
                  {
                    id: 'poster-recent',
                    title: 'The Odyssey',
                    caption: `American movie poster for "The Odyssey". Year : ${currentYear} USA.`,
                    partner: { gcp: { provider_code: 'PHOTOS12-PH' } },
                    contentCreated: `${currentYear}-03-18T00:00:00Z`,
                  },
                  {
                    id: 'poster-vintage',
                    title: 'Star Wars (1977)',
                    caption: 'Affiche américaine originale "Star Wars" (1977)',
                    partner: { gcp: { provider_code: 'CCL-PH' } },
                    contentCreated: `${currentYear}-06-01T00:00:00Z`,
                  },
                ],
              }
            },
          },
        }
      },
    },
  })

  const result = await workbench.photoSearch({
    query: '',
    skillId: 'movie-poster',
    posterLanguage: 'english',
    maxReleaseAgeYears: 2,
    contentType: 'all',
  })

  assert.equal(captured[0].variables.input.query, 'caption="American poster"')
  assert.deepEqual(result.items.map(item => item.id), ['poster-recent'])
  assert.equal(result.items[0].moviePosterMetadata.releaseYear, currentYear)
  assert.equal(result.items[0].moviePosterMetadata.posterLanguage, 'english')
  await workbench.dispose()
})

test('store skill selection synchronizes thresholds, query and portrait Find Images rendering', async () => {
  const calls = []
  const fetchImpl = async (_url, init) => {
    calls.push(JSON.parse(init.body))
    return { ok: true, json: async () => ({ ok: true, value: { items: [{ id: 'p1', title: 'Poster 1' }], hasMore: false, cursor: null } }) }
  }
  const store = createAfpClientStore({}, { fetchImpl, baseURI: 'https://profile.test/' })
  store.selectSkill('movie-poster', { syncQuery: true, switchToSearch: true })
  assert.equal(store.getSnapshot().activeSkillId, 'movie-poster')
  assert.equal(store.getSnapshot().threshold, 0.9)
  assert.equal(store.getSnapshot().queryDraft, 'American poster')

  await store.searchPhotos({ useSkill: true })
  assert.equal(calls[0].args.skillId, 'movie-poster')
  assert.equal(calls[0].args.maxReleaseAgeYears, 2)

  const gallery = createWorkbenchGallery(React, UI, t, store)
  const SearchPage = createSearchPage(React, UI, t, store, gallery)
  assert.equal(store.getSnapshot().searchMode, 'visual')
  const visualTree = SearchPage({ state: { ...store.getSnapshot(), runId: 'run-1', regions: { ...store.getSnapshot().regions, run: { data: { run: { runId: 'run-1', status: 'running', categories: [{ category: 'movie-poster', reviewed: 1, kept: 1, target: 10 }] }, items: [{ id: 'p1', category: 'movie-poster', keep: true }], hasMore: false }, loading: false, error: '' } } }, onOpenAccount() {} })
  const visualGrid = nodes(visualTree, node => node.type?.name === 'ReportGallery')[0]
  assert.equal(visualGrid.props.portrait, true)
  assert.equal(visualGrid.props.dealing, true)

  const searchTree = SearchPage({ state: { ...store.getSnapshot(), searchMode: 'metadata' }, onOpenAccount() {} })
  const grid = nodes(searchTree, node => node.type?.name === 'PhotoGrid')[0]
  assert.equal(grid.props.portrait, true)

  const SkillsPage = createSkillsPage(React, UI, t, store)
  const skillsTree = SkillsPage({ state: store.getSnapshot(), onOpenPolicy() {} })
  assert.equal(nodes(skillsTree, node => node.props?.['data-skill-id']).length, AFP_CURATION_SKILLS.length)

  const PolicyPage = createPolicyPage(React, UI, t, store)
  const policyTree = PolicyPage({ state: store.getSnapshot() })
  assert.equal(nodes(policyTree, node => node.props?.className === 'afp-policy-cell').length, 4)

  await store.dispose()
})
