/** Marketplace search and pinned repository installs share one explicit installation target and cached results. */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Button,
  IconCloseOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconGlobeOutlineRegular,
  IconSkillOutlineRegular,
  Input,
  Pill,
  SegmentedTabs,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ManagedDirectory, MarketplaceSkill } from '@deepseek-ai/dsh-skill-manager/types'
import type { SkillSurfaceProps } from './contract.ts'
import type { SkillsLocaleKey } from './locales.ts'
import { marketCacheKey, repoCacheKey } from './store.ts'
import { SkillChoice } from './SkillChoice.tsx'
import { SkillSkeleton } from './SkillSkeleton.tsx'
import css from './SkillSettings.module.css'

const DISCOVER_TOPICS: readonly { readonly id: string; readonly query: string; readonly labelKey: SkillsLocaleKey }[] = [
  { id: 'popular', query: 'skill', labelKey: 'topicPopular' },
  { id: 'design', query: 'design', labelKey: 'topicDesign' },
  { id: 'react', query: 'react', labelKey: 'topicReact' },
  { id: 'python', query: 'python', labelKey: 'topicPython' },
  { id: 'testing', query: 'test', labelKey: 'topicTesting' },
  { id: 'docs', query: 'docs', labelKey: 'topicDocs' },
  { id: 'git', query: 'git', labelKey: 'topicGit' },
]

const RECOMMENDED_REPOS: readonly { readonly repo: string; readonly ref: string; readonly descKey: SkillsLocaleKey }[] = [
  { repo: 'anthropics/skills', ref: 'HEAD', descKey: 'recommendedRepoAnthropic' },
  { repo: 'vercel-labs/agent-skills', ref: 'HEAD', descKey: 'recommendedRepoVercel' },
  { repo: 'vercel-labs/skills', ref: 'HEAD', descKey: 'recommendedRepoSkills' },
]

function formatInstalls(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return String(count)
}

function summarizeRemoteSkill(description: string, source: string): string {
  const cleanDesc = description.trim()
  const cleanSource = source.trim()
  if (!cleanDesc || cleanDesc.toLowerCase() === cleanSource.toLowerCase()) return cleanSource
  return cleanSource ? `${cleanSource} · ${cleanDesc}` : cleanDesc
}

/** Discover remote skills through distinct market and repository views with cross-tab result caching.
 * @param props - registered workspaces, writable roots, persistent store and native discovery operations.
 * @returns one scoped installation surface with flat plugin-style result rows and repository subscriptions.
 */
export function SkillDiscover(
  props: SkillSurfaceProps & {
    directories: ManagedDirectory[]
    workspace: string
    workspaces: string[]
    onWorkspaceChange: (path: string) => void
  },
) {
  const { t, actions, marketplace, discover: discoverRepo } = props
  const id = useId()
  const busy = props.useStore(state => state.busy)
  const discover = props.useStore(state => state.discover)
  const marketCache = props.useStore(state => state.marketCache)
  const repoCache = props.useStore(state => state.repoCache)
  const cacheEpoch = props.useStore(state => state.cacheEpoch)
  const { view, catalog, query, activeTopic, activeMarketKey, destination, repository, ref, activeRepoKey } = discover
  const changeView = useCallback((nextView: typeof view) => { actions.patchDiscover({ view: nextView }) }, [actions])
  const target = props.directories.find(root => root.id === destination) ?? props.directories[0]
  const marketItems = marketCache[activeMarketKey]
  const repoItems = activeRepoKey ? repoCache[activeRepoKey] : undefined
  const marketCacheRef = useRef(marketCache)
  marketCacheRef.current = marketCache
  const repoCacheRef = useRef(repoCache)
  repoCacheRef.current = repoCache
  const [searching, setSearching] = useState(false)
  const searchSeq = useRef(0)
  const [browsing, setBrowsing] = useState(false)
  const browseSeq = useRef(0)
  const subscriptions = props.useResource<'skill-repositories'>('dsh-resource://skill-repositories/list')

  const runMarketSearch = useCallback((nextCatalog: MarketplaceSkill['catalog'], nextQuery: string, force = false): void => {
    const key = marketCacheKey(nextCatalog, nextQuery)
    actions.patchDiscover({ activeMarketKey: key })
    if (!force && marketCacheRef.current[key] !== undefined) {
      searchSeq.current += 1
      setSearching(false)
      return
    }
    const seq = ++searchSeq.current
    setSearching(true)
    void marketplace(nextCatalog, nextQuery)
      .then((result) => {
        if (searchSeq.current !== seq) return
        actions.setMarketResults(key, result ?? [])
      })
      .finally(() => {
        if (searchSeq.current === seq) setSearching(false)
      })
  }, [actions, marketplace])

  const initialQueryRef = useRef({ catalog, query, activeTopic, activeMarketKey })
  initialQueryRef.current = { catalog, query, activeTopic, activeMarketKey }

  useEffect(() => {
    const current = initialQueryRef.current
    if (marketCacheRef.current[current.activeMarketKey] !== undefined) return
    const topicMatch = current.activeTopic ? DISCOVER_TOPICS.find(item => item.id === current.activeTopic) : undefined
    const effectiveQuery = current.query.trim() || topicMatch?.query || (current.catalog === 'skills.sh' ? 'skill' : '')
    runMarketSearch(current.catalog, effectiveQuery, false)
    return () => { searchSeq.current += 1 }
  }, [cacheEpoch, runMarketSearch])

  const browse = useCallback(async (address: string, revision: string, force = false): Promise<void> => {
    const key = repoCacheKey(address, revision)
    actions.patchDiscover({ activeRepoKey: key })
    if (!force && repoCacheRef.current[key] !== undefined) {
      browseSeq.current += 1
      setBrowsing(false)
      return
    }
    const seq = ++browseSeq.current
    setBrowsing(true)
    try {
      const result = await discoverRepo(address, revision)
      if (browseSeq.current === seq && result !== undefined) actions.setRepoResults(key, result)
    } finally {
      if (browseSeq.current === seq) setBrowsing(false)
    }
  }, [actions, discoverRepo])

  const { subscribe, directories } = props
  const changeTarget = useCallback((value: string) => {
    actions.patchDiscover({ destination: directories.find(root => root.id === value)?.id })
  }, [actions, directories])
  const changeCatalog = useCallback((value: string) => {
    if (value === 'skills.sh' || value === 'clawhub') {
      actions.patchDiscover({ catalog: value, activeTopic: value === 'skills.sh' ? 'popular' : null })
      runMarketSearch(value, query.trim() || (value === 'skills.sh' ? 'skill' : ''), false)
    }
  }, [actions, query, runMarketSearch])
  const topics = useMemo(() => DISCOVER_TOPICS.map(topic => ({
    ...topic,
    select: () => {
      actions.patchDiscover({ activeTopic: topic.id, query: topic.id === 'popular' ? '' : topic.query })
      runMarketSearch('skills.sh', topic.query, false)
    },
  })), [actions, runMarketSearch])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    actions.patchDiscover({ query: event.target.value })
  }, [actions])
  const changeRepository = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    actions.patchDiscover({ repository: event.target.value })
  }, [actions])
  const changeRef = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    actions.patchDiscover({ ref: event.target.value })
  }, [actions])
  const subscribedRows = useMemo(() => subscriptions.value?.map(item => ({
    item,
    remove: () => { void subscribe(item.repository, item.ref, true) },
  })), [subscriptions.value, subscribe])

  return (
    <div className={css.discover} data-skill-discover>
      <div className={css.discoverTopBar}>
        <SegmentedTabs
          value={view}
          onChange={changeView}
          label={t('discoverSources')}
          variant="underline"
          items={[
            { value: 'market', label: t('publicMarket'), id: `${id}-market`, panelId: `${id}-panel` },
            { value: 'repository', label: t('githubRepositories'), id: `${id}-repository`, panelId: `${id}-panel` },
          ]}
        />
        <div className={css.installTargetInline}>
          <SkillChoice
            label={t('workspace')}
            showLabel
            value={props.workspace}
            items={[{ id: '', label: t('global') }, ...props.workspaces.map(path => ({ id: path, label: path }))]}
            onChange={props.onWorkspaceChange}
            disabled={busy}
          />
          <SkillChoice
            label={t('destination')}
            showLabel
            value={target?.id ?? ''}
            items={props.directories.map(root => ({ id: root.id, label: root.path }))}
            onChange={changeTarget}
            disabled={busy}
          />
        </div>
      </div>
      {!target ? <p className={css.notice}>{t('noDestination')}</p> : null}
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${view}`}>
        {view === 'market' ? (
          <section className={css.discoverPanel}>
            <form
              className={css.marketSearch}
              onSubmit={(event) => {
                event.preventDefault()
                const trimmed = query.trim()
                actions.patchDiscover({ activeTopic: null })
                runMarketSearch(catalog, trimmed || (catalog === 'skills.sh' ? 'skill' : ''), true)
              }}
            >
              <SkillChoice
                label={t('catalog')}
                value={catalog}
                disabled={searching}
                items={[
                  { id: 'skills.sh', label: t('skillsShName') },
                  { id: 'clawhub', label: t('clawhubName') },
                ]}
                onChange={changeCatalog}
              />
              <Input
                value={query}
                disabled={searching}
                aria-label={t('catalogQuery')}
                placeholder={t('marketSearchHint')}
                onChange={changeQuery}
              />
              <Button
                variant="primary"
                size="sm"
                type="submit"
                disabled={searching}
              >
                {t('catalogSearch')}
              </Button>
            </form>
            {catalog === 'skills.sh' ? (
              <div className={css.topicBar} role="group" aria-label={t('discoverSources')}>
                {topics.map(topic => (
                  <Pill
                    key={topic.id}
                    active={activeTopic === topic.id}
                    aria-pressed={activeTopic === topic.id}
                    disabled={searching}
                    onClick={topic.select}
                  >
                    {t(topic.labelKey)}
                  </Pill>
                ))}
              </div>
            ) : null}
            {searching && marketItems === undefined ? (
              <SkillSkeleton label={t('loading')} />
            ) : marketItems === undefined ? (
              <div className={css.discoverEmpty}>
                <IconGlobeOutlineRegular size={28} />
                <h3>{t('marketEmptyTitle')}</h3>
                <p>{t('marketEmptyHint')}</p>
              </div>
            ) : !marketItems.length ? (
              <div className={css.discoverEmpty}>
                <h3>{t('noMatches')}</h3>
                <p>{t('marketNoMatches')}</p>
              </div>
            ) : (
              <>
                <div className={css.resultsHeader}>
                  <h3>{t('searchResults')}</h3>
                  <span>{t('resultCount', { count: marketItems.length })}</span>
                </div>
                <ul className={css.skillList} aria-busy={searching || undefined}>
                  {marketItems.map(item => (
                    <InstallRow
                      key={`${item.catalog}:${item.owner}/${item.slug}`}
                      name={item.name}
                      description={item.description}
                      source={item.repository || `${item.owner}/${item.slug}`}
                      {...item.installs === undefined ? {} : { metaTag: t('installCount', { count: formatInstalls(item.installs) }) }}
                      disabled={busy || !target}
                      t={t}
                      onInstall={() => {
                        if (target) void props.installMarketplace(item, target.id, false, props.workspace)
                      }}
                    />
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : (
          <div className={css.repositoryLayout}>
            <section className={css.discoverPanel}>
              <form
                className={css.repositorySearch}
                onSubmit={(event) => {
                  event.preventDefault()
                  void browse(repository, ref, true)
                }}
              >
                <label className={css.field}>
                  {t('repository')}
                  <Input
                    required
                    value={repository}
                    disabled={browsing}
                    placeholder={t('repositoryPlaceholder')}
                    onChange={changeRepository}
                  />
                </label>
                <label className={css.field}>
                  {t('ref')}
                  <Input
                    required
                    value={ref}
                    disabled={browsing}
                    onChange={changeRef}
                  />
                </label>
                <div className={css.repositoryActions}>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={browsing || busy || !repository.trim() || !ref.trim()}
                  >
                    {t('browse')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || browsing || !repository.trim() || !ref.trim()}
                    onClick={() => {
                      void props.subscribe(repository, ref, false)
                    }}
                  >
                    {t('subscribe')}
                  </Button>
                </div>
              </form>
              {browsing && repoItems === undefined ? (
                <SkillSkeleton label={t('loading')} />
              ) : !repoItems?.length ? (
                <div className={css.discoverEmpty}>
                  <IconFolderOpenOutlineRegular size={28} />
                  <h3>{t(repoItems === undefined ? 'repositoryEmptyTitle' : 'repositoryNone')}</h3>
                  <p>{t(repoItems === undefined ? 'repositoryEmpty' : 'marketNoMatches')}</p>
                </div>
              ) : (
                <>
                  <div className={css.resultsHeader}>
                    <h3>{t('repositorySkills')}</h3>
                    <span>{t('resultCount', { count: repoItems.length })}</span>
                  </div>
                  <ul className={css.skillList} aria-busy={browsing || undefined}>
                    {repoItems.map(item => (
                      <InstallRow
                        key={item.path}
                        name={item.name}
                        description={item.description}
                        source={item.repository}
                        version={item.commit.slice(0, 12)}
                        disabled={busy || !target}
                        t={t}
                        onInstall={() => {
                          if (target) void props.install(item, target.id, false, props.workspace)
                        }}
                      />
                    ))}
                  </ul>
                </>
              )}
            </section>
            <aside className={css.subscriptionPanel} aria-label={t('subscriptions')}>
              <header className={css.groupHeader}>
                <h3>{t('recommendedRepos')}</h3>
              </header>
              <ul className={css.recommendedRepoList}>
                {RECOMMENDED_REPOS.map(item => (
                  <li key={item.repo}>
                    <button
                      type="button"
                      className={css.recommendedRepoBtn}
                      disabled={browsing}
                      onClick={() => {
                        actions.patchDiscover({ repository: item.repo, ref: item.ref })
                        void browse(item.repo, item.ref, false)
                      }}
                    >
                      <span className={css.recommendedRepoName}>{item.repo}</span>
                      <span className={css.recommendedRepoDesc}>{t(item.descKey)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <header className={css.groupHeader}>
                <h3>{t('subscriptions')}</h3>
                <span className={css.sourceCount}>{subscriptions.value?.length ?? 0}</span>
              </header>
              {subscriptions.status === 'failed' ? (
                <p className={css.notice}>
                  {t('loadFailed')}
                  <Button size="sm" onClick={props.refresh}>
                    {t('retry')}
                  </Button>
                </p>
              ) : !subscriptions.value?.length ? (
                <p className={css.groupEmpty}>{t('noSubscriptions')}</p>
              ) : (
                <ul className={css.subscriptionList}>
                  {subscribedRows?.map(({ item, remove }) => (
                    <li key={item.repository}>
                      <button
                        type="button"
                        className={css.subscriptionMain}
                        disabled={browsing}
                        onClick={() => {
                          actions.patchDiscover({ repository: item.repository, ref: item.ref })
                          void browse(item.repository, item.ref, false)
                        }}
                      >
                        <span>{item.repository}</span>
                        <span className={css.path}>{item.ref}</span>
                      </button>
                      <Tooltip label={t('unsubscribeRepository', { name: item.repository })} portal>
                        <Button
                          size="sm"
                          disabled={busy}
                          icon={<IconCloseOutlineRegular size={14} />}
                          aria-label={t('unsubscribeRepository', { name: item.repository })}
                          onClick={remove}
                        />
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  )
}

function InstallRow({
  name,
  description,
  source,
  version,
  metaTag,
  disabled,
  onInstall,
  t,
}: {
  name: string
  description: string
  source: string
  version?: string
  metaTag?: string
  disabled: boolean
  onInstall: () => void
  t: SkillSurfaceProps['t']
}) {
  const badge = metaTag ?? version
  const summary = summarizeRemoteSkill(description, source)
  return (
    <li className={css.skillRow}>
      <div className={css.skillRowHead}>
        <span className={css.skillRowIcon} aria-hidden="true">
          <IconSkillOutlineRegular size={20} />
        </span>
        <div className={css.skillRowMain}>
          <div className={css.skillTitleRow}>
            <h3 className={css.skillName}>{name}</h3>
            {badge ? <span className={css.skillMetaInline}>{badge}</span> : null}
          </div>
          <span className={css.skillRowDesc} title={summary}>{summary}</span>
        </div>
        <div className={css.skillRowEnd}>
          <Button variant="outline" size="sm" disabled={disabled} onClick={onInstall}>
            {t('install')}
          </Button>
        </div>
      </div>
    </li>
  )
}
