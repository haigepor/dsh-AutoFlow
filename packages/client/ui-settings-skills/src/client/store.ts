/** Application-wide operation feedback and cached view state survive leaving the skills page. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { MarketplaceSkill, RepositorySkill, SkillDirectoryId } from '@deepseek-ai/dsh-skill-manager/types'
import type { SkillsLocaleKey } from './locales.ts'

export type SkillTab = 'global' | 'project' | 'discover' | 'trash'
export type SkillFilter = 'all' | 'enabled' | 'disabled' | 'shadowed' | 'invalid'
export type SkillDiscoverView = 'market' | 'repository'

/** Persistent discovery selections shared across tab unmounts within one registration. */
export interface SkillDiscoverState {
  view: SkillDiscoverView
  catalog: MarketplaceSkill['catalog']
  query: string
  activeTopic: string | null
  activeMarketKey: string
  destination: SkillDirectoryId | undefined
  repository: string
  ref: string
  activeRepoKey: string
}

const MAX_CACHE_ENTRIES = 24

/** Build a stable cache key for a remote skill marketplace query.
 * @param catalog - remote skill catalog identifier.
 * @param query - search term sent to the catalog.
 * @returns normalized lookup key.
 */
export function marketCacheKey(catalog: MarketplaceSkill['catalog'], query: string): string {
  return `${catalog}\0${query.trim().toLowerCase()}`
}

/** Build a stable cache key for a GitHub repository browse request.
 * @param repository - repository address or owner/repo slug.
 * @param ref - branch, tag, or commit reference.
 * @returns normalized lookup key.
 */
export function repoCacheKey(repository: string, ref: string): string {
  return `${repository.trim().toLowerCase()}@${ref.trim()}`
}

function pruneCache<T>(cache: Record<string, T>): Record<string, T> {
  const keys = Object.keys(cache)
  if (keys.length <= MAX_CACHE_ENTRIES) return cache
  return Object.fromEntries(Object.entries(cache).slice(-MAX_CACHE_ENTRIES))
}

interface State {
  busy: boolean
  seq: number
  notice: { key: SkillsLocaleKey; success: boolean; seq: number } | null
  embeddedTab: SkillTab
  settingsTab: SkillTab
  workspace: string
  listQuery: string
  listFilter: SkillFilter
  categoryFilter: string
  discover: SkillDiscoverState
  marketCache: Record<string, MarketplaceSkill[]>
  repoCache: Record<string, RepositorySkill[]>
  cacheEpoch: number
}

type Actions = {
  busy(state: State, value: boolean): void
  announce(state: State, key: SkillsLocaleKey, success: boolean): void
  dismiss(state: State): void
  setTab(state: State, embedded: boolean, tab: SkillTab): void
  setWorkspace(state: State, workspace: string): void
  setListQuery(state: State, query: string): void
  setListFilter(state: State, filter: SkillFilter): void
  setCategoryFilter(state: State, category: string): void
  patchDiscover(state: State, patch: Partial<SkillDiscoverState>): void
  setMarketResults(state: State, key: string, items: MarketplaceSkill[]): void
  setRepoResults(state: State, key: string, items: RepositorySkill[]): void
  invalidateDiscoverCache(state: State): void
}

/** Create registration-owned operation state and cross-tab view cache.
 *
 * @returns root store declaration shared by the page, marketplace tab, and overlay.
 */
export function createSkillSettingsStore(): EngineStoreHandle<State, Actions> {
  return defineStore({
    init: () => ({
      busy: false,
      seq: 0,
      notice: null as { key: SkillsLocaleKey; success: boolean; seq: number } | null,
      embeddedTab: 'discover' as SkillTab,
      settingsTab: 'global' as SkillTab,
      workspace: '',
      listQuery: '',
      listFilter: 'all' as SkillFilter,
      categoryFilter: '',
      discover: {
        view: 'market',
        catalog: 'skills.sh',
        query: '',
        activeTopic: 'popular',
        activeMarketKey: marketCacheKey('skills.sh', 'skill'),
        destination: undefined,
        repository: '',
        ref: 'HEAD',
        activeRepoKey: '',
      } as SkillDiscoverState,
      marketCache: {} as Record<string, MarketplaceSkill[]>,
      repoCache: {} as Record<string, RepositorySkill[]>,
      cacheEpoch: 0,
    }),
    actions: {
      busy(state, value: boolean) {
        state.busy = value
      },
      announce(state, key: SkillsLocaleKey, success: boolean) {
        state.notice = { key, success, seq: ++state.seq }
      },
      dismiss(state) {
        state.notice = null
      },
      setTab(state, embedded: boolean, tab: SkillTab) {
        if (embedded) state.embeddedTab = tab
        else state.settingsTab = tab
      },
      setWorkspace(state, workspace: string) {
        state.workspace = workspace
      },
      setListQuery(state, query: string) {
        state.listQuery = query
      },
      setListFilter(state, filter: SkillFilter) {
        state.listFilter = filter
      },
      setCategoryFilter(state, category: string) {
        state.categoryFilter = category
      },
      patchDiscover(state, patch: Partial<SkillDiscoverState>) {
        state.discover = { ...state.discover, ...patch }
      },
      setMarketResults(state, key: string, items: MarketplaceSkill[]) {
        state.marketCache = pruneCache({ ...state.marketCache, [key]: items })
      },
      setRepoResults(state, key: string, items: RepositorySkill[]) {
        state.repoCache = pruneCache({ ...state.repoCache, [key]: items })
      },
      invalidateDiscoverCache(state) {
        state.marketCache = {}
        state.repoCache = {}
        state.cacheEpoch += 1
      },
    },
  })
}
