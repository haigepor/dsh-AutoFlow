/**
 * Settings shell and ownerless-copy plugin, browser half: renders the
 * `sidebar.settings` occupant, settings modal, and onboarding stage;
 * registers everything on the Settings pages that
 * belongs to no single feature: the trigger/header chrome content,
 * local-document action, General section, `settings` dictionaries, and the
 * Host release change confirmation.
 * Feature-owned rows and sections stay with their features.
 * Export discipline: packages/client/AGENTS.md.
 */
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { createTaskController } from './task-controller.ts'
import { TaskCenter, TaskPreferences } from './TaskNotifications.tsx'
import { zh as taskZh, en as taskEn } from './task-copy.ts'
import { ModelSettingsLink } from './ModelSettingsLink.tsx'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the remoteAccess service merge (ctx.remoteAccess).
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
// Type-only: pulls the ctx.remote merge and its fixed Host facts.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
// Type-only: pulls the ctx.modules merge.
import type {} from '@deepseek-ai/dsh-client-modules/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
// Type-only: the settings slot declarations plus the ctx.configForms Context
// merge. Cross-plugin collaboration goes through the service, never a value
// import (client bundle purity gate).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {
  SettingsOnboardingStep, SettingsRootInjected, SettingsSectionRow, SettingsSearchRow,
} from './shell-contract.ts'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { compareGroupOrder } from './group-order.ts'
import { createSettingsShellStore } from './shell-store.ts'
import { SettingsRoot } from './SettingsRoot.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { DesktopUpdateBadge } from './DesktopUpdateIndicator.tsx'
import type { DesktopUpdateBridge } from '../types.ts'
import { DesktopChannelSource, type DesktopChannelSnapshot } from './desktop-channel-source.ts'
import { DesktopChannelRow, DesktopChannelToast } from './DesktopChannelRow.tsx'
import { CommentaryRow, type CommentaryRowInjected } from './CommentaryRow.tsx'
import { CommentaryDetailRow, TitleLanguageRow, type CommentaryDetailRowInjected, type TitleLanguageRowInjected } from './CommentaryDetailRow.tsx'
import { CommentaryPreference } from './commentary-preference.ts'
import { DesktopUpdateSource } from './desktop-update-source.ts'
import { CloseLabel, HeaderContent, TriggerContent } from './chrome.tsx'
import { GeneralSection, type GeneralSectionInjected } from './GeneralSection.tsx'
import { SettingsSectionView } from './SettingsSectionView.tsx'
import { GeneralGroup, DisplayGroup, InteractionGroup, NotificationsGroup, DataGroup, UpdatesGroup } from './GeneralGroup.tsx'
import { CurrentVersionRow, type CurrentVersionRowInjected } from './CurrentVersionRow.tsx'
import { TeamDefaultRow, type TeamDefaultRowInjected } from './TeamDefaultRow.tsx'
import { DeveloperToolsRow, type DeveloperToolsRowInjected } from './DeveloperToolsRow.tsx'
import { SettingsDocumentAction } from './SettingsDocumentAction.tsx'
import type { SettingsDocumentActionInjected } from './SettingsDocumentAction.tsx'
import { SettingsDocumentStore } from './settings-document-store.ts'
import { HostReleasePrompt, type HostReleasePromptInjected } from './HostReleasePrompt.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type SettingsKey } from './locales.ts'

export type {
  CloseLabelProps, HeaderContentProps, TriggerContentProps,
} from './chrome.tsx'
export type {
  GeneralSectionComponentProps,
} from './GeneralSection.tsx'
export type { SettingsDocumentActionInjected, SettingsDocumentActionProps } from './SettingsDocumentAction.tsx'
export type { SettingsDocumentState } from './settings-document-store.ts'
export { SettingsDocumentStore } from './settings-document-store.ts'
export type { SettingsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Shell chrome + shell-owned General section copy. */
    settings: SettingsKey
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cross-plugin navigation into the Settings dialog; present while the dialog's host has access. */
    settingsNavigation: {
      /**
       * Open the Settings dialog on a section. An unknown section opens the dialog on its default section.
       * @param target - Section to show.
       */
      open(target: SettingsTarget): void
    }
  }
}

/** A Settings section another plugin can open. */
export interface SettingsTarget {
  /** `settings.section` entry id, such as `browser`. */
  readonly section: string
}

/** Dictionary namespace owned by this plugin (shell chrome + General copy). */
const NS = 'settings'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * ui-settings' apply, whose activation order relative to this one is NOT
 * constrained; registrations depend on their slots through `slots.inject()`.
 */
export const inject = ['slots', 'locale', 'connection', 'remote', 'remote:settings', 'configForms', 'shortcuts', 'layout', 'settingsSearch', 'modules', 'remoteAccess']

/**
 * Register the `settings` dictionaries, the chrome content, and the General
 * section, each once its slot declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('settings.general.group.display.item', () => ctx.slots.register({
    name: 'settings.general.group.display.item', id: 'developer-tools', order: 15, locale: NS,
    inject: (): DeveloperToolsRowInjected => ({
      hooks: { developerTools: ctx.configForms.developerTools.enabled },
      setEnabled: async (enabled) => {
        const settings = ctx.configForms.get<{ enabled: boolean }>('ui-settings')
        const previous = settings.getSnapshot().value?.enabled
        const timestamp = Date.now()
        await ctx.configForms.developerTools.setEnabled(enabled)
        if (previous !== undefined && previous !== enabled && settings.getSnapshot().value?.enabled === enabled) {
          ctx.get('productAnalytics')?.track('code_work_view_toggle', { is_enabled: enabled }, timestamp)
        }
      },
    }),
  }, DeveloperToolsRow))
  ctx.effect(() => ctx.configForms.whileServed(['agent-team'], () => {
    const form = ctx.configForms.get<{ defaultEnabled: boolean }>('agent-team')
    return ctx.slots.inject('settings.general.group.interaction.item', function* () {
      yield ctx.settingsSearch.register({
        id: 'general.team-default', sectionId: 'general', label: () => ctx.locale.bind(NS)('teamDefault.title'),
      })
      yield ctx.slots.register({
        name: 'settings.general.group.interaction.item', id: 'team-default', order: 20, locale: NS,
        inject: (): TeamDefaultRowInjected => ({
          hooks: { teamDefault: form },
          setEnabled: enabled => form.set('defaultEnabled', enabled),
        }),
      }, TeamDefaultRow)
    })
  }))
  ctx.effect(() => ctx.configForms.whileServed(['commentary-guidance'], () => {
    const commentary = new CommentaryPreference(
      ctx.configForms.get<{ enabled: boolean; detail: string; titleLanguage: string }>('commentary-guidance'),
    )
    const language = ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item', id: 'step-title-language', order: 1, locale: NS,
      label: () => ctx.locale.bind(NS)('commentary.titleLanguage.title'),
      inject: (): TitleLanguageRowInjected => ({
        hooks: { titleLanguage: commentary.titleLanguage, titleLocales: ctx.locale },
        setTitleLanguage: value => commentary.setTitleLanguage(value),
      }),
    }, TitleLanguageRow))
    const display = ctx.slots.inject('settings.general.group.display.item', function* () {
      yield ctx.slots.register({
        name: 'settings.general.group.display.item', id: 'commentary', order: 16, locale: NS,
        inject: (): CommentaryRowInjected => ({
          hooks: { commentary: commentary.enabled },
          setEnabled: enabled => commentary.setEnabled(enabled),
        }),
      }, CommentaryRow)
      yield ctx.slots.register({
        name: 'settings.general.group.display.item', id: 'commentary-detail', order: 17, locale: NS,
        inject: (): CommentaryDetailRowInjected => ({
          hooks: { commentaryDetail: commentary.detail },
          setDetail: detail => commentary.setDetail(detail),
        }),
      }, CommentaryDetailRow)
    })
    return () => { display(); language() }
  }))
  // Version information follows the core preferences; Desktop binds hidden 5-click channel unlock.
  const inactiveChannel = createSnapshotStore<DesktopChannelSnapshot>({ failed: false })
  let channel: DesktopChannelSource | undefined
  ctx.slots.inject('settings.general.group.updates.item', () => ctx.slots.register({
    name: 'settings.general.group.updates.item',
    id: 'current-version',
    order: 101,
    locale: NS,
    inject: (): CurrentVersionRowInjected => {
      const desktopChannel = channel
      return {
        hooks: { channel: desktopChannel?.store ?? inactiveChannel },
        ...(desktopChannel === undefined ? {} : { unlock: () => desktopChannel.unlockNightly() }),
      }
    },
  }, CurrentVersionRow))
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-settings-general: dictionaries')
  const connection = ctx.get('connection') as ConnectionHandle
  const carrier = (globalThis as typeof globalThis & { dshDesktop?: { protocolVersion: number; updates?: DesktopUpdateBridge } }).dshDesktop
  const desktopUpdate = new DesktopUpdateSource(carrier?.protocolVersion === 1 ? carrier.updates : undefined)
  ctx.effect(() => () => { desktopUpdate.dispose() }, 'ui-settings-general: desktop update carrier')
  const channelBridge = carrier?.protocolVersion === 1 ? carrier.updates?.channels : undefined
  if (channelBridge !== undefined) {
    const desktopChannel = new DesktopChannelSource(channelBridge)
    channel = desktopChannel
    ctx.effect(() => () => { desktopChannel.dispose() }, 'ui-settings-general: desktop channel')
    ctx.slots.inject('settings.general.group.updates.item', () => ctx.slots.register({
      name: 'settings.general.group.updates.item', id: 'desktop-update-channel', order: 100, locale: NS,
      inject: () => ({ hooks: { channel: desktopChannel.store }, select: (value: 'nightly' | 'stable' | 'develop') => desktopChannel.select(value) }),
    }, DesktopChannelRow))
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'desktop-channel-toast', locale: NS,
      inject: () => ({ hooks: { channel: desktopChannel.store },
        dismiss: (sequence: number) => { desktopChannel.dismissNotice(sequence) }, openConfiguration: () => { desktopUpdate.open() } }),
    }, DesktopChannelToast))
  }

  ctx.slots.inject('sidebar.toggle.badge', () => ctx.slots.register({
    name: 'sidebar.toggle.badge', locale: NS,
    inject: () => ({ hooks: { desktopUpdate: desktopUpdate.store, connectionState: connection.state } }),
  }, DesktopUpdateBadge))

  // Copy freshness is framework-owned: components read the standard `t`
  // seat, and the nav label is a thunk the owner resolves per render — no
  // locale/change re-registration wiring.
  const t = ctx.locale.bind(NS)
  const locale = 'tasks.inbox'
  ctx.effect(() => ctx.locale.register(locale, { en: taskEn, zh: taskZh }), 'task notifications: dictionary')
  ctx.inject(['uiSession', 'uiSession:sessionStatus', 'sessions', 'uiWorkspace', 'layout', 'remote:sessionStatus', 'remote', 'remoteAccess', 'slots', 'locale'], (owner) => {
    if (!owner.remote.$host.isLoopback) return
    const controller = createTaskController(owner, owner.locale.bind(locale))
    const inject = () => controller
    owner.slots.inject('shell.overlay', () => owner.slots.register({
      name: 'shell.overlay', id: 'task-inbox', locale, inject,
    }, TaskCenter))
    if (controller.hooks.inbox.getSnapshot().native) {
      owner.slots.inject('settings.general.group.notifications.item', () => owner.slots.register({
        name: 'settings.general.group.notifications.item', id: 'task-notifications', locale, inject,
      }, TaskPreferences))
    }
  })
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'general', order: 10,
    label: () => t('general.group.general'),
    children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
  }, GeneralGroup))
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'display', order: 20,
    label: () => t('general.group.display'),
    children: { 'settings.general.group.display.item': { kind: 'list', scope: 'root' } },
  }, DisplayGroup))
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'interaction', order: 30,
    label: () => t('general.group.interaction'),
    children: { 'settings.general.group.interaction.item': { kind: 'list', scope: 'root' } },
  }, InteractionGroup))
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'notifications', order: 40,
    label: () => t('general.group.notifications'),
    children: { 'settings.general.group.notifications.item': { kind: 'list', scope: 'root' } },
  }, NotificationsGroup))
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'data', order: 50,
    label: () => t('general.group.data'),
    children: { 'settings.general.group.data.item': { kind: 'list', scope: 'root' } },
  }, DataGroup))
  ctx.slots.inject('settings.general.group', () => ctx.slots.register({
    name: 'settings.general.group', id: 'updates', order: 60,
    label: () => t('general.group.updates'),
    children: { 'settings.general.group.updates.item': { kind: 'list', scope: 'root' } },
  }, UpdatesGroup))
  // The shared ConfigForm mirror updates after document commits and reconnects.
  const documentController = ctx.remote.$host.isLoopback
    ? new SettingsDocumentStore(ctx, ctx.configForms.describe())
    : undefined
  const documentInjected = documentController === undefined
    ? undefined
    : (): SettingsDocumentActionInjected => ({
      controller: documentController,
      hooks: { snapshot: documentController.store },
    })
  ctx.effect(() => () => { documentController?.dispose() }, 'ui-settings-general: document action directory')
  const shellHandle = createSettingsShellStore()
  const shellInstance = shellHandle.create()
  const shellStore: typeof shellHandle = { ...shellHandle, create: () => shellInstance }
  const prepared = new Map<string, { entry: object; controller: AbortController }>()
  const releasePrepared = (): void => {
    for (const { controller } of prepared.values()) controller.abort()
    prepared.clear()
  }
  const preloadSection = (id: string): void => {
    if (!shellInstance.getSnapshot().open) return
    const entry = ctx.slots.entriesOfSlot('settings.section').find(entry => entry.options.id === id)
    if (entry === undefined || prepared.get(id)?.entry === entry) return
    prepared.get(id)?.controller.abort()
    const controller = new AbortController()
    prepared.set(id, { entry, controller })
    ctx.emit('settings/preload', id, controller.signal)
  }
  ctx.effect(() => {
    const unsubscribe = shellInstance.subscribe(() => {
      if (!shellInstance.getSnapshot().open) releasePrepared()
    })
    const offSections = ctx.slots.subscribe('settings.section', () => {
      const entries = ctx.slots.entriesOfSlot('settings.section')
      for (const [id, { entry, controller }] of prepared) {
        if (entries.some(current => current === entry)) continue
        controller.abort()
        prepared.delete(id)
      }
    })
    return () => { unsubscribe(); offSections(); releasePrepared() }
  }, 'ui-settings-general: dialog preparation lifetime')
  let observedPanel = ctx.layout.panelInfo.getSnapshot().activePanelId

  const openSettings = (id?: string): void => {
    observedPanel = ctx.layout.panelInfo.getSnapshot().activePanelId
    if (id === undefined) shellInstance.actions.open()
    else shellInstance.actions.openSection(id)
  }
  const closeSettings = (_restoreFocus: boolean): void => {
    if (!shellInstance.getSnapshot().open) return
    shellInstance.actions.close()
  }
  ctx.effect(() => ctx.layout.panelInfo.subscribe(() => {
    const nextPanel = ctx.layout.panelInfo.getSnapshot().activePanelId
    const changed = nextPanel !== observedPanel
    observedPanel = nextPanel
    if (changed && shellInstance.getSnapshot().open) shellInstance.actions.close()
  }), 'ui-settings-general: close modal on background panel switch')
  // The settings shell: this package occupies the sidebar-owned hole and
  // declares the settings slots. Ledger → nav-row projection as an observable
  // source (uSES contract: getSnapshot returns the cached rows until the
  // ledger version moves). Labels may be locale-following thunks, so the cache
  // key includes the locale revision and subscribers ride both sources.
  let rowsVersion = -1
  let rowsRevision = -1
  let rows: readonly SettingsSectionRow[] = []
  let onboardingVersion = -1
  let onboardingSteps: readonly SettingsOnboardingStep[] = []
  let searchVersion = -1
  let searchRevision = -1
  let searchContributions = ctx.settingsSearch.getSnapshot()
  let searchRows: readonly SettingsSearchRow[] = []
  const shellInjected = (): SettingsRootInjected => ({
    openSettings,
    preloadSection,
    closeSettings,
    openDesktopUpdate: () => { desktopUpdate.open() },
    reconnect: () => { connection.reconnect() },
    hooks: {
      shortcuts: ctx.shortcuts.catalog,
      desktopUpdate: desktopUpdate.store,
      connectionState: connection.state,
      searchEntries: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.general.item')
          const revision = ctx.locale.getSnapshot().revision
          const contributions = ctx.settingsSearch.getSnapshot()
          if (version !== searchVersion || revision !== searchRevision || contributions !== searchContributions) {
            searchVersion = version
            searchRevision = revision
            searchContributions = contributions
            searchRows = [
              ...ctx.slots.entries('settings.general.item').flatMap((entry) => {
                const label = resolveSlotLabel(entry.options.label)
                return label === undefined ? [] : [{ id: `general.${entry.options.id}`, sectionId: 'general', label }]
              }),
              ...contributions.map(entry => ({ ...entry, id: `catalog.${entry.id}`, label: entry.label() })),
            ]
          }
          return searchRows
        },
        subscribe: (listener) => {
          const disposers = [ctx.settingsSearch.subscribe(listener), ctx.slots.subscribe('settings.general.item', listener), ctx.locale.subscribe(listener)]
          return () => { for (const dispose of disposers) dispose() }
        },
      },
      sections: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.section')
          const revision = ctx.locale.getSnapshot().revision
          if (version !== rowsVersion || revision !== rowsRevision) {
            rowsVersion = version
            rowsRevision = revision
            rows = ctx.slots.entriesOfSlot('settings.section')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id (SlotCore rejects an entry without one) */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
                label: resolveSlotLabel(e.options.label) ?? '',
              }))
              .sort((a, b) => a.order - b.order)
          }
          return rows
        },
        subscribe: (listener) => {
          const offLedger = ctx.slots.subscribe('settings.section', listener)
          const offLocale = ctx.locale.subscribe(listener)
          return () => {
            offLedger()
            offLocale()
          }
        },
      },
      onboardingSteps: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.onboarding')
          if (version !== onboardingVersion) {
            onboardingVersion = version
            onboardingSteps = ctx.slots.entries('settings.onboarding')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
              }))
              .sort((a, b) => a.order - b.order)
          }
          return onboardingSteps
        },
        subscribe: listener => ctx.slots.subscribe('settings.onboarding', listener),
      },
    },
  })
  ctx.remoteAccess.whenAccess('settings/describe', () => ctx.slots.inject('conversation.input.model.manage', () =>
    ctx.slots.register({
      name: 'conversation.input.model.manage',
      inject: () => ({ openModels: () => { openSettings('models') } }),
    }, ModelSettingsLink)))
  ctx.remoteAccess.whenAccess('settings/describe', () => ctx.slots.inject('sidebar.settings', () => {
    const disposeCommand = ctx.shortcuts.register({
      id: 'settings.open' as ShortcutCommandId, label: () => t('shortcut.open'), aliases: ['settings', 'preferences'],
      defaults: {
        'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
        'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
        'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
        'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'Comma', modifiers: ['primary', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'], modals: ['settings'],
      resolve: ({ modal }) => {
        if (modal !== null && modal !== 'settings') return { status: 'blocked', reason: 'modal' }
        return { status: 'handled', run: () => {
          if (shellInstance.getSnapshot().open) closeSettings(true)
          else openSettings()
        } }
      },
    })

    const disposeNavigation = ctx.reflect.provide('settingsNavigation', {
      open: (target: SettingsTarget) => { openSettings(target.section) },
    })
    const disposeSlot = ctx.slots.register({
      name: 'sidebar.settings',
      locale: NS,
      store: shellStore,
      children: {
        'settings.launcher': { kind: 'single', scope: 'root' },
        'settings.notice': { kind: 'single', scope: 'root' },
        'settings.trigger': { kind: 'single', scope: 'root' },
        'settings.onboarding': { kind: 'list', scope: 'root' },
      },
      inject: shellInjected,
    }, SettingsRoot)
    return () => { disposeCommand(); void disposeNavigation(); disposeSlot() }
  }))
  ctx.remoteAccess.whenAccess('settings/describe', () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'settings-modal', locale: NS, store: shellStore, inject: shellInjected,
    children: {
      'settings.header': { kind: 'single', scope: 'root' },
      'settings.action': { kind: 'list', scope: 'root' },
      'settings.close': { kind: 'single', scope: 'root' },
      'settings.section.icon': { kind: 'list', scope: 'root', inline: true },
    },
  }, SettingsPage)))

  ctx.slots.inject('settings.trigger', () =>
    ctx.slots.register({ name: 'settings.trigger', locale: NS }, TriggerContent))
  ctx.slots.inject('settings.header', () =>
    ctx.slots.register({ name: 'settings.header', locale: NS }, HeaderContent))
  if (documentInjected !== undefined) {
    ctx.slots.inject('settings.action', () => ctx.slots.register({
      name: 'settings.action',
      id: 'open-document',
      order: 0,
      locale: NS,
      inject: documentInjected,
    }, SettingsDocumentAction))
  }
  ctx.slots.inject('settings.close', () =>
    ctx.slots.register({ name: 'settings.close', locale: NS }, CloseLabel))
  // Every surface that shows a settings page renders it through this Factory, which declares `settings.section`.
  ctx.slots.registerFactory({
    name: 'settings.section.view', scope: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' } },
  }, SettingsSectionView)
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'general',
    order: 0,
    label: () => t('general.nav'),
    locale: NS,
    children: { 'settings.general.group': { kind: 'list', scope: 'root' } },
    inject: (): GeneralSectionInjected => {
      const slots = ctx.slots
      const locale = ctx.locale
      let version = -1
      let revision = -1
      let groups: readonly { id: string; label: string }[] = []
      return { hooks: { groups: {
        getSnapshot: () => {
          const nextVersion = slots.getVersion('settings.general.group')
          const nextRevision = locale.getSnapshot().revision
          if (version !== nextVersion || revision !== nextRevision) {
            version = nextVersion
            revision = nextRevision
            groups = slots.entriesOfSlot('settings.general.group')
              .toSorted(compareGroupOrder)
              .map(entry => ({
                /* v8 ignore next -- list registrations require an id */
                id: entry.options.id ?? '',
                label: resolveSlotLabel(entry.options.label) ?? '',
              }))
          }
          return groups
        },
        subscribe: (listener) => {
          const offGroups = slots.subscribe('settings.general.group', listener)
          const offLocale = locale.subscribe(listener)
          return () => { offGroups(); offLocale() }
        },
      } } }
    },
  }, GeneralSection))
  // The page's module system applies no plugin update from another Host release; this dialog offers the reload.
  const releasePromptInjected = (): HostReleasePromptInjected => ({
    dismissRelease: () => { ctx.modules.entries.dismissRelease() },
    reloadPage: () => { globalThis.location.reload() },
    hooks: { releaseChange: ctx.modules.entries.releaseChange },
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'host-release-change', locale: NS, inject: releasePromptInjected,
  }, HostReleasePrompt))
}
