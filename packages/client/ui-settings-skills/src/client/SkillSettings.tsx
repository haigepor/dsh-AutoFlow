/** Skill management stays in the same settings content column as MCP services. */
import { useCallback, useMemo, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  Button,
  FieldHelp,
  IconFolderOpenOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconSkillOutlineRegular,
  Input,
  IconPaperclipOutlineRegular,
  IconCloseOutlineRegular,
  Modal,
  SegmentedTabs,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  ManagedDirectory,
  ManagedSkill,
  ManagedSkillId,
  SkillBackup,
  SkillDirectoryId,
} from '@deepseek-ai/dsh-skill-manager/types'
import type { SkillMarketTabProps, SkillSettingsProps, SkillSurfaceProps } from './contract.ts'
import type { SkillFilter, SkillTab } from './store.ts'
import css from './SkillSettings.module.css'
import { SkillDetailsDialog } from './SkillDetailsDialog.tsx'
import { SkillCreateDialog } from './SkillCreateDialog.tsx'
import { SkillChoice as Choice } from './SkillChoice.tsx'
import { SkillSkeleton } from './SkillSkeleton.tsx'
import { SkillDiscover } from './SkillDiscover.tsx'
import { SkillSourcesDialog } from './SkillSourcesDialog.tsx'

type Confirm = { kind: 'trash'; row: ManagedSkill } | { kind: 'restore' | 'permanent'; backup: SkillBackup }

/** Compose inventory, exact-copy details, imports, public discovery and recoverable history.
 *
 * @param props - registered resources, locale, state and management callbacks.
 *
 * @returns the current skills settings view.

 */
export function SkillSettings(props: SkillSettingsProps) {
  return <SkillSettingsView {...props} embedded={false} />
}

/** Embedded marketplace tab variant that omits duplicate settings page header chrome.
 *
 * @param props - registered resources, locale, state and management callbacks.
 * @returns the skills view adapted for the Marketplace tab.
 */
export function SkillMarketTab(props: SkillMarketTabProps) {
  return <SkillSettingsView {...props} embedded />
}

function SkillSettingsView(props: SkillSurfaceProps & { readonly embedded: boolean }) {
  const { t, useResource, useStore, actions, embedded } = props
  const busy = useStore(state => state.busy)
  const tab = useStore(state => (embedded ? state.embeddedTab : state.settingsTab))
  const workspace = useStore(state => state.workspace)
  const query = useStore(state => state.listQuery)
  const filter = useStore(state => state.listFilter)
  const categoryFilter = useStore(state => state.categoryFilter)
  const scope = tab === 'global' ? '' : workspace
  const [createOpen, setCreateOpen] = useState(false)
  const [previewSkill, setPreviewSkill] = useState<ManagedSkill | null>(null)
  const previewButtons = useRef(new Map<ManagedSkillId, HTMLButtonElement>())
  const returnFocusId = useRef<ManagedSkillId | null>(null)
  useLayoutEffect(() => {
    if (previewSkill !== null || returnFocusId.current === null) return
    const button = previewButtons.current.get(returnFocusId.current)
    returnFocusId.current = null
    button?.focus({ preventScroll: true })
  }, [previewSkill])
  const [sources, setSources] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [dragged, setDragged] = useState<ManagedSkillId | null>(null)
  const id = useId()
  const inventory = useResource<'skill-inventory'>(
    `dsh-resource://skill-inventory/list?workspace=${encodeURIComponent(scope)}`,
  )
  const detailId = previewSkill?.id
  const detail = useResource<'skill-detail'>(
    detailId ? `dsh-resource://skill-detail/${detailId}?workspace=${encodeURIComponent(scope)}` : '',
  )
  const backups = useResource<'skill-backups'>(tab === 'trash' ? 'dsh-resource://skill-backups/list' : '')
  const snapshot = inventory.value
  const writable = snapshot?.directories.filter(root => root.writable) ?? []
  const rows =
    snapshot?.skills.filter((row) => {
      const root = snapshot.directories.find(item => item.id === row.directoryId)
      const project = root?.source.startsWith('project-') === true
      if ((tab === 'project') !== project) return false
      if (categoryFilter && row.category !== categoryFilter) return false
      if (!`${row.name} ${row.description} ${row.path}`.toLowerCase().includes(query.trim().toLowerCase())) return false
      return (
        filter === 'all' ||
        (filter === 'invalid'
          ? !row.valid
          : filter === 'shadowed'
            ? row.valid && row.enabled && !row.effective
            : filter === 'enabled'
              ? row.enabled
              : !row.enabled)
      )
    }) ?? []
  const back = useCallback(() => {
    setCreateOpen(false)
    setPreviewSkill(null)
  }, [])
  const openSources = useCallback(() => { setSources(true) }, [])
  const openImport = useCallback(() => { setImportOpen(true) }, [])
  const openCreate = useCallback(() => { setCreateOpen(true) }, [])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => { actions.setListQuery(event.target.value) }, [actions])
  const changeFilter = useCallback((value: string) => { actions.setListFilter(value as SkillFilter) }, [actions])
  const selectTab = useCallback((next: SkillTab): void => {
    actions.setTab(embedded, next)
    back()
    if (next === 'project' && !workspace) actions.setWorkspace(snapshot?.workspaces[0] ?? '')
  }, [actions, embedded, back, workspace, snapshot])
  const { refresh } = props
  const handleRefresh = useCallback(() => {
    actions.invalidateDiscoverCache()
    refresh()
  }, [actions, refresh])
  async function confirmAction(): Promise<void> {
    if (confirm === null) return
    const success =
      confirm.kind === 'trash'
        ? await props.trash(confirm.row.id, scope)
        : await props.restore(confirm.backup.id, confirm.kind === 'permanent', scope)
    if (success) {
      setConfirm(null)
      back()
    }
  }
  if (previewSkill !== null) {
    return (
      <section className={css.section} data-skill-settings data-settings-subpage="true" data-embedded={embedded ? 'true' : undefined}>
        <SkillDetailsDialog
          {...props}
          inline
          skill={previewSkill}
          detail={detail.value?.skill.id === previewSkill.id ? detail.value : undefined}
          failed={detail.status === 'failed'}
          workspace={scope}
          onClose={() => {
            returnFocusId.current = previewSkill.id
            setPreviewSkill(null)
          }}
          onTrash={(row) => {
            setConfirm({ kind: 'trash', row })
          }}
        />
        {confirm !== null ? (
          <Modal
            open
            title={t(
              confirm.kind === 'trash'
                ? 'removeTitle'
                : confirm.kind === 'restore'
                  ? 'restoreTitle'
                  : 'permanentTitle',
            )}
            description={t(
              confirm.kind === 'trash'
                ? 'removeDetail'
                : confirm.kind === 'restore'
                  ? 'restoreDetail'
                  : 'permanentDetail',
            )}
            closeLabel={t('cancel')}
            onClose={() => {
              if (!busy) setConfirm(null)
            }}
            closeOnBackdropClick={!busy}
            footer={
              <>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setConfirm(null)
                  }}
                >
                  {t('cancel')}
                </Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => {
                    void confirmAction()
                  }}
                >
                  {t(
                    confirm.kind === 'trash'
                      ? 'remove'
                      : confirm.kind === 'restore'
                        ? 'restore'
                        : 'permanent',
                  )}
                </Button>
              </>
            }
          />
        ) : null}
      </section>
    )
  }
  return (
    <section className={css.section} data-skill-settings data-embedded={embedded ? 'true' : undefined}>
      {embedded ? (
        <div className={css.marketBar} data-skill-market-bar>
          <div className={css.marketBarLead}>
            <div className={css.tabsWrap}>
              <SegmentedTabs<SkillTab>
                value={tab}
                onChange={selectTab}
                label={t('tabs')}
                variant="segmented"
                size="sm"
                items={[
                  { value: 'global', label: t('global'), id: `${id}-global`, panelId: `${id}-panel` },
                  { value: 'project', label: t('project'), id: `${id}-project`, panelId: `${id}-panel` },
                  { value: 'discover', label: t('discover'), id: `${id}-discover`, panelId: `${id}-panel` },
                  { value: 'trash', label: t('trash'), id: `${id}-trash`, panelId: `${id}-panel` },
                ]}
              />
            </div>
            <FieldHelp title={t('introTitle')} text={t('introHelp')} label={t('help')} closeLabel={t('close')} />
          </div>
          <div className={css.headerActions}>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              icon={<IconRefreshOutlineRegular />}
              aria-label={t('refresh')}
              onClick={handleRefresh}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={busy || snapshot === undefined}
              onClick={openSources}
            >
              {t('sources')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || writable.length === 0}
              onClick={openImport}
            >
              {t('import')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              icon={<IconPlusOutlineRegular />}
              onClick={openCreate}
            >
              {t('create')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <header className={css.header} data-settings-page-header>
            <h1>{t('title')}</h1>
            <div className={css.headerActions}>
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  icon={<IconRefreshOutlineRegular />}
                  aria-label={t('refresh')}
                  onClick={handleRefresh}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || snapshot === undefined}
                  onClick={openSources}
                >
                  {t('sources')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || writable.length === 0}
                  onClick={openImport}
                >
                  {t('import')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  icon={<IconPlusOutlineRegular />}
                  onClick={openCreate}
                >
                  {t('create')}
                </Button>
              </>
            </div>
          </header>
          <div className={css.introduction}>
            <div>
              <div className={css.introTitle}>
                <h2>{t('introTitle')}</h2>
                <FieldHelp title={t('introTitle')} text={t('introHelp')} label={t('help')} closeLabel={t('close')} />
              </div>
              <p className={css.intro}>{t('intro')}</p>
            </div>
          </div>
        </>
      )}
      {inventory.status === 'failed' || detail.status === 'failed' ? (
        <div className={css.notice} role="alert">
          {t('loadFailed')}
          <Button size="sm" onClick={handleRefresh}>
            {t('retry')}
          </Button>
        </div>
      ) : null}
      {snapshot?.complete === false ? (
        <p className={css.notice} role="status">
          {t('incomplete')}
        </p>
      ) : null}
      <>
        {!embedded ? (
          <div className={css.tabsWrap}>
            <SegmentedTabs<SkillTab>
              value={tab}
              onChange={selectTab}
              label={t('tabs')}
              variant="segmented"
              size="sm"
              items={[
                { value: 'global', label: t('global'), id: `${id}-global`, panelId: `${id}-panel` },
                { value: 'project', label: t('project'), id: `${id}-project`, panelId: `${id}-panel` },
                { value: 'discover', label: t('discover'), id: `${id}-discover`, panelId: `${id}-panel` },
                { value: 'trash', label: t('trash'), id: `${id}-trash`, panelId: `${id}-panel` },
              ]}
            />
          </div>
        ) : null}
        {tab === 'trash' ? (
          <Choice
            label={t('workspace')}
            value={workspace}
            items={[
              { id: '', label: t('global') },
              ...(snapshot?.workspaces ?? []).map(path => ({ id: path, label: path })),
            ]}
            onChange={actions.setWorkspace}
          />
        ) : null}
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className={css.section}>
          {tab === 'global' || tab === 'project' ? (
            <>
              <div className={css.toolbar}>
                <Input
                  value={query}
                  onChange={changeQuery}
                  placeholder={t('search')}
                  aria-label={t('search')}
                />
                <Choice
                  label={t('filter')}
                  showLabel
                  value={filter}
                  items={(['all', 'enabled', 'disabled', 'shadowed', 'invalid'] as const).map(value => ({
                    id: value,
                    label: t(value),
                  }))}
                  onChange={changeFilter}
                />
                <Choice
                  label={t('category')}
                  showLabel
                  value={categoryFilter}
                  items={[
                    { id: '', label: t('all') },
                    ...(snapshot?.categories ?? []).map(category => ({ id: category, label: category })),
                  ]}
                  onChange={actions.setCategoryFilter}
                />
                {categoryFilter ? (
                  <>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        void props.setCategoryEnabled(categoryFilter, true, scope)
                      }}
                    >
                      {t('categoryEnable')}
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        void props.setCategoryEnabled(categoryFilter, false, scope)
                      }}
                    >
                      {t('categoryDisable')}
                    </Button>
                  </>
                ) : null}
                {tab === 'project' ? (
                  <Choice
                    label={t('workspace')}
                    value={workspace}
                    items={(snapshot?.workspaces ?? []).map(path => ({ id: path, label: path }))}
                    onChange={actions.setWorkspace}
                  />
                ) : null}
              </div>
              {snapshot === undefined && inventory.status !== 'failed' ? <SkillSkeleton label={t('loading')} /> : null}
              {snapshot !== undefined && rows.length === 0 ? (
                <div className={css.empty}>
                  <h2>{t(query || filter !== 'all' ? 'noMatches' : 'empty')}</h2>
                  <p>{t(query || filter !== 'all' ? 'noMatchesDetail' : 'emptyDetail')}</p>
                </div>
              ) : null}
              {(() => {
                type SourceLabelKey = 'personalSource' | 'sharedSource' | 'bundledSource' | 'project' | 'externalSource'
                const labelKeyOf = (source: string): SourceLabelKey =>
                  source === 'user-dsh'
                    ? 'personalSource'
                    : source === 'user-agents'
                      ? 'sharedSource'
                      : source === 'bundled'
                        ? 'bundledSource'
                        : source.startsWith('project-')
                          ? 'project'
                          : 'externalSource'
                const activeDirs = (snapshot?.directories ?? []).filter(root => rows.some(row => row.directoryId === root.id))
                const groups: {
                  key: string
                  labelKey: SourceLabelKey
                  sourceName: string
                  roots: typeof activeDirs
                  items: typeof rows
                }[] = []
                for (const root of activeDirs) {
                  const labelKey = labelKeyOf(root.source)
                  const rootRows = rows.filter(row => row.directoryId === root.id)
                  const existing = root.source === 'bundled' ? groups.find(group => group.key === 'bundled') : undefined
                  if (existing !== undefined) {
                    existing.roots.push(root)
                    existing.items.push(...rootRows)
                  } else {
                    groups.push({
                      key: root.source === 'bundled' ? 'bundled' : root.id,
                      labelKey,
                      sourceName: root.source,
                      roots: [root],
                      items: [...rootRows],
                    })
                  }
                }
                return groups.map(group => (
                  <div className={css.source} data-skill-source={group.sourceName} key={group.key}>
                    <div className={css.sourceHeader}>
                      <div className={css.sourceHeading}>
                        <details className={css.sourceInfo}>
                          <summary>
                            <IconFolderOpenOutlineRegular size={16} />
                            <h2>{t(group.labelKey)}</h2>
                            <span className={css.sourceCount}>{group.items.length}</span>
                          </summary>
                          {group.roots.map(root => (
                            <p className={css.path} key={root.id}>{root.path}</p>
                          ))}
                        </details>
                      </div>
                      <div className={css.sourceControl}>
                        <span>{t('sourceToggle')}</span>
                        <Switch
                          checked={group.roots.every(root => root.enabled)}
                          saving={busy}
                          label={t('toggle', { name: group.sourceName })}
                          onChange={(enabled) => {
                            for (const root of group.roots) void props.setEnabled(root.id, enabled, scope)
                          }}
                        />
                      </div>
                    </div>
                    <ul className={css.skillList}>
                      {group.items.map(row => (
                        <li
                          className={`${css.skillRow} ${css.skillRowLink}`}
                          data-skill-card
                          data-skill-disabled={!row.enabled ? 'true' : undefined}
                          key={row.id}
                          draggable={!busy}
                          onDragStart={() => {
                            setDragged(row.id)
                          }}
                          onDragEnd={() => {
                            setDragged(null)
                          }}
                          onDragOver={(event) => {
                            if (dragged !== null) event.preventDefault()
                          }}
                          onDrop={(event) => {
                            event.preventDefault()
                            if (dragged !== null && dragged !== row.id)
                              void props.arrange(dragged, row.category, row.order - 0.5, scope)
                            setDragged(null)
                          }}
                        >
                          <div className={css.skillRowHead}>
                            <span className={css.skillRowIcon} aria-hidden="true">
                              <IconSkillOutlineRegular size={20} />
                            </span>
                            <div className={css.skillRowMain}>
                              <div className={css.skillTitleRow}>
                                <button
                                  ref={(button) => {
                                    if (button === null) previewButtons.current.delete(row.id)
                                    else previewButtons.current.set(row.id, button)
                                  }}
                                  className={`${css.skillName} ${css.skillOpen}`}
                                  type="button"
                                  disabled={busy}
                                  aria-label={t('open', { name: row.name })}
                                  onClick={() => {
                                    setPreviewSkill(row)
                                  }}
                                >
                                  {row.name}
                                </button>
                                {row.category ? <Tag className={css.skillTag} tone="neutral">{row.category}</Tag> : null}
                                {!row.writable ? <Tag className={css.skillTag} tone="neutral">{t('readOnly')}</Tag> : null}
                                {!row.valid || (row.enabled && !row.effective) ? (
                                  <Tag className={css.skillTag} tone={!row.valid ? 'danger' : 'neutral'}>
                                    {t(!row.valid ? 'invalid' : 'shadowed')}
                                  </Tag>
                                ) : null}
                              </div>
                              <span className={css.skillRowDesc}>{row.description || row.path}</span>
                            </div>
                            <div className={css.skillRowEnd}>
                              <Switch
                                checked={row.enabled}
                                saving={busy}
                                disabled={!row.valid}
                                label={t('toggle', { name: row.name })}
                                onChange={(enabled) => {
                                  void props.setEnabled(row.id, enabled, scope)
                                }}
                              />
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              })()}
            </>
          ) : tab === 'discover' ? (
            snapshot === undefined ? (
              inventory.status === 'failed' ? null : (
                <SkillSkeleton label={t('loading')} />
              )
            ) : (
              <SkillDiscover
                {...props}
                directories={writable}
                workspace={scope}
                workspaces={snapshot.workspaces}
                onWorkspaceChange={actions.setWorkspace}
              />
            )
          ) : (
            <>
              {backups.value === undefined && backups.status !== 'failed' ? (
                <SkillSkeleton label={t('loading')} />
              ) : null}
              {backups.status === 'failed' ? <p role="alert">{t('loadFailed')}</p> : null}
              {backups.value?.length === 0 ? (
                <div className={css.empty}>
                  <h2>{t('backupEmpty')}</h2>
                </div>
              ) : null}
              {backups.value?.map(backup => (
                <div className={css.row} key={backup.id}>
                  <div className={css.rowMain}>
                    <div className={css.rowTitle}>
                      <span className={css.skillName}>{backup.name}</span>
                      <Tag>{t(backup.kind === 'trash' ? 'backupTrash' : 'backupUpdate')}</Tag>
                    </div>
                    <span className={css.path}>{backup.target}</span>
                    <span className={css.path}>{new Date(backup.time).toLocaleString()}</span>
                  </div>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirm({ kind: 'restore', backup })
                    }}
                  >
                    {t('restore')}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirm({ kind: 'permanent', backup })
                    }}
                  >
                    {t('permanent')}
                  </Button>
                </div>
              ))}
            </>
          )}
        </div>
      </>
      {createOpen ? (
        <SkillCreateDialog
          {...props}
          onClose={() => {
            setCreateOpen(false)
          }}
        />
      ) : null}
      {sources ? (
        <SkillSourcesDialog
          {...props}
          directories={snapshot?.directories ?? []}
          onClose={() => {
            setSources(false)
          }}
        />
      ) : null}
      {importOpen ? (
        <SkillImport
          {...props}
          directories={writable}
          limits={snapshot?.limits}
          workspace={scope}
          onClose={() => {
            setImportOpen(false)
          }}
        />
      ) : null}
      {confirm !== null ? (
        <Modal
          open
          title={t(
            confirm.kind === 'trash' ? 'removeTitle' : confirm.kind === 'restore' ? 'restoreTitle' : 'permanentTitle',
          )}
          description={t(
            confirm.kind === 'trash'
              ? 'removeDetail'
              : confirm.kind === 'restore'
                ? 'restoreDetail'
                : 'permanentDetail',
          )}
          closeLabel={t('cancel')}
          onClose={() => {
            if (!busy) setConfirm(null)
          }}
          closeOnBackdropClick={!busy}
          footer={
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setConfirm(null)
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  void confirmAction()
                }}
              >
                {t(confirm.kind === 'trash' ? 'remove' : confirm.kind)}
              </Button>
            </>
          }
        />
      ) : null}
    </section>
  )
}

function Destination({
  directories,
  value,
  onChange,
  t,
}: {
  directories: ManagedDirectory[]
  value: SkillDirectoryId | undefined
  onChange: (id: SkillDirectoryId) => void
  t: SkillSettingsProps['t']
}) {
  return (
    <label className={css.field}>
      {t('destination')}
      <Choice
        label={t('destination')}
        value={value ?? ''}
        items={directories.map(root => ({ id: root.id, label: root.path }))}
        onChange={(id) => {
          onChange(brandString<SkillDirectoryId>(id))
        }}
      />
    </label>
  )
}
function SkillImport(
  props: SkillSurfaceProps & {
    directories: ManagedDirectory[]
    limits: { maxBytes: number; maxFiles: number } | undefined
    workspace: string
    onClose: () => void
  },
) {
  const { t } = props
  const [destination, setDestination] = useState(props.directories[0]?.id)
  const [files, setFiles] = useState<File[]>([])
  const [overwrite, setOverwrite] = useState(false)
  const folder = useRef<HTMLInputElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const chooseFiles = useCallback(() => { filePicker.current?.click() }, [])
  const chooseFolder = useCallback(() => { folder.current?.click() }, [])
  const fileRows = useMemo(() => files.map((file, index) => ({
    file,
    remove: () => { setFiles(files.filter((_, position) => position !== index)) },
  })), [files])
  const formId = useId()
  const busy = props.useStore(state => state.busy)
  const close = (): void => {
    if (!busy) props.onClose()
  }
  return (
    <Modal
      open
      title={t('import')}
      description={t('importHelp')}
      closeLabel={t('cancel')}
      onClose={close}
      closeOnBackdropClick={!busy}
      className={css.compactDialog ?? ''}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            form={formId}
            type="submit"
            variant="primary"
            disabled={busy || files.length === 0 || destination === undefined}
          >
            {t('import')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={css.editor}
        onSubmit={(event) => {
          event.preventDefault()
          if (destination === undefined || props.limits === undefined) return
          if (
            files.length > props.limits.maxFiles ||
            files.reduce((total, file) => total + file.size, 0) > props.limits.maxBytes
          ) {
            props.actions.announce('error.too-large', false)
            return
          }
          void Promise.all(
            files.map(async file => ({
              path: file.webkitRelativePath || file.name,
              base64: bytesBase64(new Uint8Array(await file.arrayBuffer())),
            })),
          )
            .then(upload => props.importFiles(destination, upload, overwrite, props.workspace))
            .then((ok) => {
              if (ok) props.onClose()
            })
            .catch(() => {
              props.actions.announce('failed', false)
            })
        }}
      >
        <Destination directories={props.directories} value={destination} onChange={setDestination} t={t} />
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          disabled={busy}
          aria-label={t('files')}
          onChange={(event) => {
            setFiles(Array.from(event.target.files ?? []))
          }}
        />
        <input
          ref={folder}
          type="file"
          multiple
          hidden
          disabled={busy}
          aria-label={t('folder')}
          {...{ webkitdirectory: '' }}
          onChange={(event) => {
            setFiles(Array.from(event.target.files ?? []))
          }}
        />
        <div className={css.uploadZone}>
          <IconPaperclipOutlineRegular size={28} />
          <h3>{t('chooseSkillFiles')}</h3>
          <p>{t('uploadTypes')}</p>
          <div className={css.headerActions}>
            <Button
              variant="outline"
              disabled={busy}
              onClick={chooseFiles}
            >
              {t('chooseFiles')}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={chooseFolder}
            >
              {t('folder')}
            </Button>
          </div>
        </div>
        {files.length ? (
          <div className={css.selection}>
            <p>
              {t('fileSummary', {
                count: files.length,
                size: Math.ceil(files.reduce((total, file) => total + file.size, 0) / 1024),
              })}
            </p>
            <ul className={css.fileList}>
              {fileRows.map(({ file, remove }) => (
                <li key={file.webkitRelativePath || file.name}>
                  <span>{file.webkitRelativePath || file.name}</span>
                  <Button
                    size="sm"
                    disabled={busy}
                    aria-label={t('removeFile', { name: file.name })}
                    onClick={remove}
                    icon={<IconCloseOutlineRegular size={14} />}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <label className={css.checkbox}>
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(event) => {
              setOverwrite(event.target.checked)
            }}
          />
          {t('overwrite')}
        </label>
      </form>
    </Modal>
  )
}
function bytesBase64(bytes: Uint8Array): string {
  let value = ''
  for (let index = 0; index < bytes.length; index += 8192)
    value += String.fromCharCode(...bytes.subarray(index, index + 8192))
  return btoa(value)
}
