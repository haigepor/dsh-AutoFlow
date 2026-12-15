/**
 * The guide tab's body: a chain host, and the guide it falls back to.
 *
 * The chain is the replacement seam. A product with its own idea of what an
 * empty sidebar should say registers into `sidebar.right.tab.guide`, and its entry
 * takes the whole body; with no entry, or with every entry declining, the guide
 * below renders. The shipped guide is the owner's fallback rather than a chain
 * entry of its own, so there is always exactly one body and the shipped one
 * cannot be outvoted by accident.
 *
 * The guide lists pinned tools in registry order. With at most four tools,
 * it also shows their descriptions. More tools follows the list when available.
 */
import { useCallback, useState } from 'react'
import {
  IconBranchOutlineRegular, IconEllipsisOutlineRegular, IconFolderOpenOutlineRegular, IconGlobeOutlineRegular,
  IconLayersOutlineRegular, IconNewChatOutlineRegular, Menu, ShortcutKeys,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  ChainRenderOpts, HookContextOf, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SidebarRightGuideActionsOwnerProps } from '../../contract/slots.ts'
import type { SidebarRightGuideBox } from '../../tab-registry.ts'
import { CubeGlyph } from './GuideTitle.tsx'
import { GuideSearch, type SearchFiles } from './GuideSearch.tsx'
import { FIXED_GUIDE_KIND, guideEntryId } from './guide-pins.ts'
import css from './GuideBody.module.css'

/** What the guide body needs from its host beyond the framework shares. */
export interface GuideInjected {
  readonly searchFiles: SearchFiles
  /** The registry's guide entries in `order`; observable, so a type registering later appears. */
  readonly hooks: {
    readonly shortcuts: ObservableSnapshot<readonly ShortcutCatalogEntry[]>
    readonly guideEntries: ObservableSnapshot<readonly SidebarRightGuideBox[]>
    /** Unpinned `kind:id` card ids held in memory until plugin reload. */
    readonly entryPins: ObservableSnapshot<readonly string[]>
    /** Whether `sidebar.right.tab.guide.actions` has registrations. */
    readonly entryActions: ObservableSnapshot<boolean>
  }
  /**
   * Show or unpin one guide card; cards of kind `files` are ignored.
   * @param id - `kind:id` card id.
   * @param pinned - Whether the card shows on the guide.
   */
  readonly setPinned: (id: string, pinned: boolean) => void
}

/** The guide body's composed props: the tab it draws, its chain child, and the entries. */
export type GuideBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderSlots<'sidebar.right.tab.guide' | 'sidebar.right.tab.guide.entry' | 'sidebar.right.tab.guide.actions'>
  & InjectFace<GuideInjected> & PropsLocale<'sidebarRight'>

/** Entry count past which the guide drops the capsules' descriptions to stay light. */
const MAX_DESCRIBED_ENTRIES = 4

const toolIcons = new Map([
  ['files', IconFolderOpenOutlineRegular],
  ['git', IconBranchOutlineRegular],
  ['browser', IconGlobeOutlineRegular],
  ['subagent', IconLayersOutlineRegular],
  ['sidechat', IconNewChatOutlineRegular],
])

/** One entry capsule: the contributing type's glyph and title, and its description while the guide is short. */
function EntryBox({ entry, described, onPick, shortcut }: {
  shortcut: ShortcutCatalogEntry | undefined
  entry: SidebarRightGuideBox
  described: boolean
  onPick: (entry: SidebarRightGuideBox) => void
}): ReactNode {
  const toolIcon = toolIcons.get(entry.kind)
  const Icon = toolIcon ?? entry.icon ?? CubeGlyph
  const description = described ? entry.description?.() : undefined
  return (
    <button
      type="button"
      className={css.entry}
      data-sidebar-right-guide-entry={entry.kind}
      aria-keyshortcuts={shortcut?.aria}
      onClick={() => { onPick(entry) }}
    >
      <span className={css.entryIcon}>
        <Icon size={toolIcon ? 18 : description === undefined ? 22 : 26} className={Icon === CubeGlyph ? css.placeholderInk : undefined} />
      </span>
      <span className={css.entryText}>
        <span className={css.entryTitle}>{entry.title()}</span>
        {description !== undefined && <span className={css.entryDescription}>{description}</span>}
      </span>
      {shortcut !== undefined && shortcut.keys.length > 0 && <ShortcutKeys keys={shortcut.keys} className={css.shortcut} />}
    </button>
  )
}

type GuideMoreMenuProps =
  Omit<SidebarRightGuideActionsOwnerProps, 'onDismiss'>
  & Pick<GuideBodyProps, 'renderSlot'>
  & { readonly label: string }

/** The header menu lists the tools available to open or pin. */
function GuideMoreMenu({ label, entries, onOpen, onPinnedChange, renderSlot }: GuideMoreMenuProps): ReactNode {
  const [open, setOpen] = useState(false)
  const onDismiss = useCallback((): void => { setOpen(false) }, [])
  return (
    <Menu open={open} onClose={onDismiss} portal autoFocus minWidthFromAnchor align="end"
      className={css.moreAnchor} listClassName={css.moreMenu}
      anchor={(
        <button type="button" className={css.moreButton} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
          onClick={() => { setOpen(value => !value) }}>
          <IconEllipsisOutlineRegular size={18} aria-hidden="true" />
        </button>
      )}>
      {renderSlot('sidebar.right.tab.guide.actions', { entries, onOpen, onPinnedChange, onDismiss })}
    </Menu>
  )
}

/** The guide tab's body, replaceable through its chain child. */
export function GuideBody({
  sessionId, searchFiles, useTabInfo, useGuideEntries, renderSlot, renderSlotChain,
  useShortcuts, useEntryPins, useEntryActions, setPinned, t,
}: GuideBodyProps): ReactNode {
  const shortcuts = useShortcuts(entries => entries)
  const { tab } = useTabInfo()
  const entries = useGuideEntries(entries => entries)
  const unpinned = useEntryPins(ids => ids)
  const hasEntryActions = useEntryActions(registered => registered)
  // A new page replaces the guide; a page already in its pane is revealed, and the guide then closes itself.
  const open = useCallback((kind: string): void => {
    tab.actions.openTab(kind, { replaceTab: true })
    tab.actions.close()
  }, [tab.actions])
  const pickEntry = useCallback((selected: SidebarRightGuideBox) => { open(selected.kind) }, [open])
  const openEntry = useCallback((id: string) => {
    const entry = entries.find(candidate => guideEntryId(candidate) === id)
    if (entry !== undefined) open(entry.kind)
  }, [entries, open])
  const openFile = useCallback((address: string) => {
    tab.actions.openResource(address, { replaceTab: true })
    tab.actions.close()
  }, [tab.actions])
  const openUrl = useCallback((url: string) => {
    const browser = entries.find(entry => entry.kind === 'browser')
    if (browser?.openUrl) browser.openUrl(url, tab.actions)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }, [entries, tab.actions])
  const visibleEntries = entries.filter(entry => entry.kind === FIXED_GUIDE_KIND || !unpinned.includes(guideEntryId(entry)))
  const options = {
    hookContext: useTabInfo,
    fallback: (
      <div className={css.guide} data-sidebar-right-guide>
        <div className={css.launcher}>
          <GuideSearch sessionId={sessionId} searchFiles={searchFiles} t={t}
            onFile={openFile} onUrl={openUrl} />
          <div className={css.heading}>
            <h2>{t('tab.guide.open')}</h2>
            {hasEntryActions && (
              <GuideMoreMenu
                label={t('tab.guide.more')}
                entries={entries.filter(entry => entry.kind !== FIXED_GUIDE_KIND)
                  .map(entry => ({ id: guideEntryId(entry), label: entry.title(), pinned: !unpinned.includes(guideEntryId(entry)) }))}
                onOpen={openEntry}
                onPinnedChange={setPinned}
                renderSlot={renderSlot}
              />
            )}
          </div>
          <div className={css.grid}>
            {visibleEntries.map((entry) => {
              const described = visibleEntries.length <= MAX_DESCRIBED_ENTRIES
              const description = described ? entry.description?.() : undefined
              return <div key={JSON.stringify([entry.providerId, entry.id])} className={css.entryCell}>
                {renderSlot('sidebar.right.tab.guide.entry', {
                  entryId: entry.id, kind: entry.kind, title: entry.title(),
                  ...description === undefined ? {} : { description },
                }, {
                  entryKey: entry.providerId, hookContext: useTabInfo,
                  fallback: <EntryBox entry={entry} described={described}
                    shortcut={shortcuts.find(shortcut => shortcut.id === entry.commandId)}
                    onPick={pickEntry} />,
                })}
              </div>
            })}
          </div>
        </div>
      </div>
    ),
  } satisfies ChainRenderOpts & { hookContext: HookContextOf<'sidebar.right.tab.guide'> }
  return renderSlotChain('sidebar.right.tab.guide', {}, options)
}
