/** Marketplace search and pinned repository installs share one explicit installation target and cached results. */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Button,
  IconBranchOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCloseOutlineRegular,
  IconDownloadOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconGlobeOutlineRegular,
  IconLinkOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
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
 * @returns one scoped installation surface with responsive skill cards and repository subscriptions.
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
  const commit = repoItems?.[0]?.commit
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
      actions.patchDiscover({ catalog: value, activeTopic: value === 'skills.sh' && !query.trim() ? 'popular' : null })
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
    actions.patchDiscover({ repository: event.target.value, activeRepoKey: '' })
  }, [actions])
  const changeRef = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    actions.patchDiscover({ ref: event.target.value, activeRepoKey: '' })
  }, [actions])
  const subscribedRows = useMemo(() => subscriptions.value?.map(item => ({
    item,
    remove: () => { void subscribe(item.repository, item.ref, true) },
  })), [subscriptions.value, subscribe])
  const handleSubscribe = useCallback(() => {
    void subscribe(repository, ref, false)
  }, [ref, repository, subscribe])
  const { install, installMarketplace, workspace } = props
  const handleInstallMarket = useCallback((item: MarketplaceSkill) => {
    if (target) void installMarketplace(item, target.id, false, workspace)
  }, [installMarketplace, target, workspace])
  const handleInstallRepo = useCallback((item: NonNullable<typeof repoItems>[number]) => {
    if (target) void install(item, target.id, false, workspace)
  }, [install, target, workspace])

  return (
    <div className={css.discover} data-skill-discover>
      <div className={css.discoverTopBar}>
        <SegmentedTabs
          value={view}
          onChange={changeView}
          label={t('discoverSources')}
          className={css.sourceTabs}
          variant="underline"
          items={[
            { value: 'market', label: <span className={css.sourceLabel}><IconGlobeOutlineRegular size={15} aria-hidden="true" />{t('publicMarket')}</span>, id: `${id}-market`, panelId: `${id}-panel` },
            { value: 'repository', label: <span className={css.sourceLabel}><IconBranchOutlineRegular size={15} aria-hidden="true" />{t('githubRepositories')}</span>, id: `${id}-repository`, panelId: `${id}-panel` },
          ]}
        />
        <div className={css.installTargetInline}>
          <SkillChoice
            label={t('workspace')}
            pathKind="workspace"
            value={props.workspace}
            items={[{ id: '', label: t('global') }, ...props.workspaces.map(path => ({ id: path, label: path }))]}
            onChange={props.onWorkspaceChange}
            disabled={busy}
          />
          <SkillChoice
            label={t('destination')}
            pathKind="directory"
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
                icon={<IconSearchOutlineRegular size={16} />}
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
                    className={css.topic}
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
                    <InstallCard
                      key={`${item.catalog}:${item.owner}/${item.slug}`}
                      item={item}
                      name={item.name}
                      summary={summarizeRemoteSkill(item.description, item.repository || `${item.owner}/${item.slug}`)}
                      {...item.installs === undefined ? {} : { installs: t('installCount', { count: formatInstalls(item.installs) }) }}
                      disabled={busy || !target}
                      t={t}
                      onInstall={handleInstallMarket}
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
                    icon={<IconLinkOutlineRegular size={16} aria-hidden="true" />}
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
                    icon={<IconBranchOutlineRegular size={16} aria-hidden="true" />}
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
                    onClick={handleSubscribe}
                  >
                    {t('subscribe')}
                  </Button>
                </div>
              </form>
              {browsing && repoItems === undefined ? (
                <SkillSkeleton label={t('loading')} />
              ) : repoItems === undefined ? null : !repoItems.length ? (
                <div className={css.discoverEmpty}>
                  <p>{t('repositoryNone')}</p>
                </div>
              ) : (
                <>
                  <div className={css.resultsHeader}>
                    <h3>{t('repositorySkills')}</h3>
                    <span>{t('resultCount', { count: repoItems.length })}</span>
                    {commit && (
                      <span className={css.commit} title={commit}>
                        <IconBranchOutlineRegular size={14} aria-hidden="true" />
                        {commit.slice(0, 12)}
                      </span>
                    )}
                  </div>
                  <ul className={css.skillList} aria-busy={browsing || undefined}>
                    {repoItems.map(item => (
                      <InstallCard
                        key={item.path}
                        item={item}
                        name={item.name}
                        summary={item.description}
                        path={item.path || '/'}
                        disabled={busy || !target}
                        t={t}
                        onInstall={handleInstallRepo}
                      />
                    ))}
                  </ul>
                </>
              )}
            </section>
            <section className={css.repositorySection}>
              <header className={css.resultsHeader}>
                <h3>{t('recommendedRepos')}</h3>
              </header>
              <ul className={css.recommendedRepoList}>
                {RECOMMENDED_REPOS.map(item => (
                  <li key={item.repo}>
                    <button
                      type="button"
                      className={css.recommendedRepoBtn}
                      aria-current={activeRepoKey === repoCacheKey(item.repo, item.ref) || undefined}
                      disabled={browsing}
                      onClick={() => {
                        actions.patchDiscover({ repository: item.repo, ref: item.ref })
                        void browse(item.repo, item.ref, false)
                      }}
                    >
                      <span className={css.repoIcon} aria-hidden="true"><IconFolderOpenOutlineRegular size={19} /></span>
                      <span className={css.recommendedRepoName}>{item.repo}</span>
                      <IconChevronRightOutlineRegular size={15} aria-hidden="true" />
                      <span className={css.recommendedRepoDesc}>{t(item.descKey)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <section className={css.repositorySection}>
              <header className={css.resultsHeader}>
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
                <p className={css.subscriptionEmpty}>
                  <IconBranchOutlineRegular size={16} aria-hidden="true" />
                  {t('noSubscriptions')}
                </p>
              ) : (
                <ul className={css.subscriptionList}>
                  {subscribedRows?.map(({ item, remove }) => (
                    <li key={item.repository}>
                      <button
                        type="button"
                        className={css.subscriptionMain}
                        aria-current={activeRepoKey === repoCacheKey(item.repository, item.ref) || undefined}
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
            </section>
          </div>
        )}
      </div>
    </div>
  )
}

function InstallCard<T>({
  item,
  name,
  summary,
  path,
  installs,
  disabled,
  onInstall,
  t,
}: {
  item: T
  name: string
  summary: string
  path?: string
  installs?: string
  disabled: boolean
  onInstall: (item: T) => void
  t: SkillSurfaceProps['t']
}) {
  const labelId = useId()
  const handleInstall = useCallback(() => { onInstall(item) }, [item, onInstall])
  return (
    <li className={css.skillRow}>
      <div className={css.skillRowHead}>
        <span className={css.skillRowIcon} aria-hidden="true">
          <IconSkillOutlineRegular size={20} />
        </span>
        <div className={css.skillRowMain} id={labelId}>
          <h3 className={css.skillName} title={name}>{name}</h3>
          <span className={css.skillRowDesc} title={summary}>{summary}</span>
          {path || installs ? (
            <span className={css.skillMetaInline}>
              {path
                ? <IconFolderOpenOutlineRegular size={13} aria-hidden="true" />
                : <IconDownloadOutlineRegular size={13} aria-hidden="true" />}
              <span>{path ?? installs}</span>
            </span>
          ) : null}
        </div>
        <div className={css.skillRowEnd}>
          <Button
            variant="outline"
            size="sm"
            icon={<IconPlusOutlineRegular size={14} aria-hidden="true" />}
            aria-describedby={labelId}
            disabled={disabled}
            onClick={handleInstall}
          >
            {t('install')}
          </Button>
        </div>
      </div>
    </li>
  )
}
