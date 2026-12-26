---
description: "Settings shell, ownerless copy, and durable product-onboarding namespace for the dsh web client: the General section, trigger chrome, and onboarding ledger projection."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-general

English | [中文](README.zh.md)

## Summary

Use this package to give the dsh web client a full-window Settings page, connection-recovery control, feature-contributed navigation, and sequential first-run onboarding. Users can open it from the sidebar and retry a failed connection immediately. Feature packages supply their own settings rows, sections, and onboarding steps; this package supplies their shared presentation and the Coding Tools switch without adding onboarding copy.

Windows Settings uses the same navigation spacing as Web below the caption strip already reserved by AppFrame; macOS retains its native caption clearance.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

The Settings page occupies the application window without changing the browser URL. Its 280px navigation collapses to a 56px icon rail using the home sidebar’s 500ms slide, 150ms frozen-content fade, and 350ms rail entrance. Expanded labels remount using the home sidebar timing: a 500ms fade and 6px entrance; the hover highlight glides between navigation items as in the session list, while the selected item stays highlighted. Preferences, Models and agents, and Plugins and apps group the registered pages with subtle count badges. Search below Back finds feature-owned settings across pages, names their owning page, and scrolls to and focuses a selected result; Enter opens the first match and Escape clears the query. General rows contribute searchable labels through their existing slot metadata; other features contribute entries through ui-settings. Unindexed third-party pages remain searchable by their navigation labels. All sections share a centered content column capped at 960px, a 24px top inset, and equal horizontal gutters: 32px above 1100px, 24px from 841px through 1100px, and 16px at 840px or below. Page titles use 26px text, weight 500, 36px line height, and an actual 24px gap to the first content block without decorative icons or introductions. The first block adds no top margin; the theme reset action stays beside the title on narrow screens. Both scrollbar gutters are reserved symmetrically; AFP inner padding is removed within Settings. Page changes slide and fade left over 250ms after a 175ms exit; reduced motion disables both effects. At 840px or below, navigation becomes a horizontal touch-scrollable list above content. Where present, shell actions align to the content column. Nested sections opt into the same animation with `data-settings-subpage` and `data-leaving`; reduced motion also disables these transitions.

Below 840px, the full-window Settings page places navigation above its content. Section buttons scroll horizontally without wrapping; search results instead form a bounded vertical list. Collapsing navigation hides the section strip while keeping Back available. Content retains the local responsive insets.

<a id="use-this-package"></a>
## Use this package

In **Settings → General → Step title language**, choose the language the AI uses for new step titles. The default is English. Changing it leaves existing titles, replies and the UI language unchanged.

On Windows, open **Task notifications** from the tray. Normal completions update the unread badge and play the selected sound. If you enable background job notifications, their results appear in the inbox without increasing the taskbar badge. When the app is in the background, requests for input and failures also show a card. Click it to open the task without approving anything. Dismissing it leaves the task unread. **Settings → General → Notifications** controls desktop alerts, details, sounds, sources and the taskbar badge. New installations use a number; existing devices retain their saved preferences.

The expanded sidebar fallback Settings trigger shares the compact navigation row style below the sidebar shell's divider; its 36px collapsed rail control retains the icon-only layout.

Users reach the shell through the sidebar's bottom Settings control; feature plugins contribute their pages and onboarding steps through the slot ledgers this shell projects. In both the expanded sidebar and collapsed rail, the control exposes the localized Settings label as its accessible name. A pale-yellow **Disconnected** action beside Settings indicates browser offline suspension; its permanent retry glyph marks the retry action, which the Chinese outage copy also names (连接异常，刷新重试). Every recovery attempt shows the shared ongoing loader beside **Reconnecting** with one to three dots advancing every 500ms, and an attempt stays visible for at least 800ms so brief retries do not flicker. Selecting either yellow state starts an immediate retry; press feedback stays within the warning palette. Recovery changes the region to pale-green **Connected** for two seconds from the moment the green pill becomes visible. The pill fades in on appearance, fades out over 150ms on removal, and sizes to its current label. Initial startup and uninterrupted healthy operation remain silent. The shell opens the keyed `main` Settings page, projects its navigation from `settings.section`, and mounts exactly one onboarding step at a time.

Windows, Linux and macOS desktop windows at every width, and wider browser windows, use the [frame’s shared overlay inset](../ui-layout/README.md#window-chrome-seat) and keep at least 24px of viewport margin. The mask leaves the Windows and Linux captions unpainted; the full-viewport layer still blocks background clicks.

When the page reconnects to a Host running another release, a **Service version changed** dialog draws two lines: **Service** from the Host's previous release (gray) to its current release, joined by a thin solid green arrow because the Host already switched, and **Page** from the release this page booted from to the Host's release (gray), joined by an equally thin dashed gray arrow because only a reload completes it. A line shows versions when its two versions differ and commits otherwise. The page applies no plugin update from that release. **Reload to load the new version** loads it; **Not now**, the close control, a mask click, and Escape keep the page at its own release and stop asking about that Host release. When the Host returns to the page's release, the dialog closes and live updates resume.

When the section navigation exceeds the panel's available height, the list scrolls independently of the settings content and keeps the Settings title fixed; in browsers below 840px the strip scrolls along its own axis the same way.

In Desktop, the account-row update control shows availability, progress, verification, readiness, and persistent retry feedback. It shares the connection indicator’s 28px height, 8px corners, 14px icon slot, 4px icon gap, and 12px medium text with an 18px line height; update-state border, fill, and text colors remain independently defined. Retry text and its dot use the same brand blue as other update labels; numeric download progress has no ellipsis and uses tabular digits with space for three digits and the percent sign to keep its width stable. The preload carries semantic phase, version, progress, and classified failures; the component resolves every visible and accessible string from the active `settings` locale, including after an in-application language change. Selecting the download percentage opens the shell’s download-status dialog; closing it leaves the download running. Selecting an available update starts downloading; installation requires a separate shell-owned confirmation. A collapsed sidebar shows the same status as a brand-blue dot on its top expand button, including failures. Connection feedback takes priority except during shell-reported installation, when the expected backend disconnect must not hide update status. Failure restores connection feedback. Both controls share one carrier subscription; browser code cannot choose packages or authorize installation. [Desktop updates](../../../apps/desktop/README.md) owns the release workflow. Checking, verifying, and preparing-to-restart tooltips show only the supplied version; without a version, they retain the state label. Desktop update tooltips preserve the complete version and prerelease suffix without adding v or V; their error summaries match the shell update dialogs, including guidance to exit fullscreen and retry after a fullscreen-transition timeout.

Settings visibility and section selection live in the shell owner store. The shell supplies the effective Settings binding to the contributed launcher for menu keycaps and `aria-keyshortcuts`; the fallback button uses the same binding for hover and keyboard-focus hints and `aria-keyshortcuts`. The Settings command (`Mod+,` on Desktop and `Mod+Alt+,` on Web by default) opens the page and returns to the previous main page when pressed again; the sidebar control opens the same page. The command is blocked while a modal is in front. Held-key repeats do nothing. Entering Settings retains the previous main page and side-column preferences; leaving restores them, or selects Conversation if that page has since unloaded. Initial focus lands on the selected section, or on Back when no sections are available. Tab and directional navigation retain their visible focus indicators. `Escape` closes only temporary menus or dialogs within Settings and does not leave the page. The Back control restores focus to the entry control when it remains mounted.

<a id="the-general-section"></a>
### The General section

The current release version appears at the bottom of General Settings in Web and Desktop, using the build’s `DSH_CLIENT_VERSION` metadata and the active language; partial builds without version metadata omit the row. In Desktop, while Nightly is locked, clicking **Current version** five times opens a warning confirmation dialog (with initial focus on **Cancel**) that unlocks the **Nightly** option and switches immediately to `nightly`.

The Coding Tools switch controls the shared `ui-settings.enabled` preference described by [ui-settings](../ui-settings/README.md#use-this-package). It is available in both Web and desktop, follows accepted changes immediately, and disables duplicate input while a write settles. A failed write displays localized retry guidance. On Desktop, a change made with this switch reports `code_work_view_toggle` with the new value through the optional [product analytics](../product-analytics/README.md) service, timestamped at the click. Only a write that changes a known value and leaves the preference at the requested value reports; requesting the current value, an unknown previous value, a failed write, and preference updates made elsewhere report nothing.

The General page renders the `settings.general.group` list as flat rows matching Appearance: 16px vertical padding, no horizontal inset, tertiary descriptions, and subtle separators between populated rows and groups. Group labels remain level-two headings for assistive navigation without visible header strips. Described selectors move below their labels and align to the trailing edge when the General content width is 520px or less. Group registrations supply a unique `id`, localized `label` (a string or locale-following function), and ascending `order`. Empty group outlets and empty child item outlets hide their groups without preventing later contributions; conditional rows leave no empty separators. Each feature owns its row copy, controls, and settings writes.

For a group component that directly renders its child item outlet, the page draws one divider between two adjacent item registrations and removes the bottom border of each registration’s final DOM root. A `null` registration adds no divider. Plugins own the layout and separators inside a registration, including multiple Fragment roots; use element roots for automatic dividers, not plain text or portal-only output.

Register into an existing group’s item slot to choose its location:

| Group ID | Order | Item slot |
|---|---|---|
| `general` | 10 | `settings.general.item` |
| `display` | 20 | `settings.general.group.display.item` |
| `interaction` | 30 | `settings.general.group.interaction.item` |
| `notifications` | 40 | `settings.general.group.notifications.item` |
| `data` | 50 | `settings.general.group.data.item` |
| `updates` | 60 | `settings.general.group.updates.item` |

The default Preferences group retains language, appearance, fonts, and additive `settings.general.item` contributions. Chat experience contains Default session permission, the three work-details preferences (Work details, When to collapse work details, and Replies after collapse), Personalized recommendations, Show coding view, and performance/usage, in that order; Interaction contains busy-session sending, link opening, and shortcuts. Data management contains Session log preferences. Notifications stays hidden until a plugin supplies rows. Item `id` and `order` apply within the chosen slot; no `groupId` option is needed.

A custom group declaration-merges its exact item key into `SlotMap`, registers its own component, and declares that item slot at runtime in `children`. The component renders the child outlet through `PropsRenderSlots`; the page supplies the accessible group label and inter-group separator. Given `ctx` in your plugin’s `apply`, a namespace-bound `t`, and your module-level `AcmeRow` component, register:

```tsx ignore-check
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SettingsGeneralItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'settings.general.group.acme.item': {
      kind: 'list'; scope: 'root'; owner: SettingsGeneralItemOwnerProps
    }
  }
}

type AcmeItemSlot = 'settings.general.group.acme.item'

function AcmeGroup({ renderSlot }:
  PropsRuntime<'settings.general.group'> & PropsRenderSlots<AcmeItemSlot>) {
  return renderSlot('settings.general.group.acme.item', {})
}

ctx.slots.inject('settings.general.group', () => ctx.slots.register({
  name: 'settings.general.group', id: 'acme', order: 45,
  label: () => t('settings.groupTitle'),
  children: { 'settings.general.group.acme.item': { kind: 'list', scope: 'root' } },
}, AcmeGroup))

ctx.slots.inject('settings.general.group.acme.item', () => ctx.slots.register({
  name: 'settings.general.group.acme.item', id: 'acme-preference', order: 0,
}, AcmeRow))
```

`ctx.slots.inject` waits for each declaration, removes its contributions when that declaration collapses, and restores them after redeclaration. Unloading a group removes its child declaration and rows together; unloading a contributing plugin removes its own registrations.

### Opening the configuration file

On a loopback browser, the shell renders **Open configuration file** only when the Host confirms that a provider-owned local document can be prepared. The action opens that document in the native text editor (bypassing the browser file association on macOS). Remote browsers never register this native-open action, including on configured public deployments; their preferences persist through the Host settings service.
### Onboarding steps

The onboarding ledger projects in ascending order and mounts exactly one step at a time. Registrants own durable completion, capability readiness, copy, mutations, and their visible wrapper, so independently registered flows cannot stack and the shell does not become a second configuration fact source. Visible steps own their dialog chrome and app-root `inert` lifecycle.

An absent main Session does not start automatic onboarding while Settings is open. Archiving the selected Session therefore keeps the management page visible; explicitly requested onboarding remains available.

### Opening Settings from another plugin

Other Client plugins read the optional `settingsNavigation` service through `ctx.get` and call `open({ section })` to open the dialog on a `settings.section` id; an unknown id opens the default section. The service exists with the settings shell, so it is absent when the current Peer lacks access.

Access: the settings shell, `settingsNavigation`, and the `settings.open` shortcut are registered only while the current Peer may call `settings/describe`. The owner always has access.

-----

Desktop also contributes an **Update channel** row to General when the preload exposes the channel API, always offering **Stable** (`stable`) and **Development** (`develop`), plus **Nightly** (`nightly`) when `unlocked` is `true`. Public channel changes preserve valid unlock eligibility; only the separate warning confirmation grants it. Selecting the current healthy channel leaves downloads and prepared updates intact without a save or notification. Selecting another channel calls Electron directly and temporarily displays that choice with a spinner. The reply settles the selection against actual shell state; failure rolls it back. A shell-owned toast reports success or a short save failure, including after Settings closes. Startup settings errors use a ten-second toast with a details action; dismissing it does not clear the error. Persistent updater suspensions remain in the update indicator; a failed save does not create one. Ordinary browsers omit this row. File ownership and restart rules are documented in [local desktop settings](../../../apps/desktop/README.md#local-desktop-settings).

<a id="understand-the-implementation"></a>
## Understand the implementation

The shell declares settings.launcher for an account-owned sidebar menu and retains the Settings button as its fallback. The launcher receives settingsOpen, whose false-to-true edge marks one Settings entry, so a registrant acts once per entry instead of on every re-render inside one open. Returning from the page restores focus to the launcher when it remains mounted. The launcher may pass a section ID to `openSettings`; omission opens the default section.

<details>
<summary>Implementation internals — click to expand</summary>

The shell owns the chrome and the projections; it contributes the Coding Tools and Current version rows, while feature registrants own their additional content and copy.

### Ledger projections

Section navigation projects active slot entries. A higher-priority replacement of an existing section retains one navigation item; removing it restores the original entry.

The navigation is a projection of the `settings.section` ledger; nav labels may be locale-following thunks, resolved through `resolveSlotLabel` and re-rendered on the section ledger bump or the locale revision (an optional `ctx.get('locale')` read; no hard locale dependency). Each row renders its matching `settings.section.icon` contribution; without one, known built-in sections use their own glyph and other ids use the settings gear. The onboarding ledger projects in ascending order; the active registrant receives its id, `complete()`, and an `openSection(id)` callback, and completing or skipping transfers ownership to the next entry.

The General page projects the winning `settings.general.group` entries in registration `order`, resolving their labels on group-ledger or locale changes. Group components own their child outlets; the page does not classify item IDs or import feature controls.

### Connection recovery

The shell is an explicit recovery consumer, so it injects Connection directly rather than adding lifecycle controls to `ctx.remote`. Its private hooks compartment binds `ctx.connection.state`, while the component receives only the selected state and an injected callback for `ctx.connection.reconnect()`. `ConnectionIndicator` owns the inline presentation and receives all visible and accessible copy from the `settings` locale namespace; the shell owns the 800ms minimum-visible hold for the connecting state and the two-second recovered-state timer, which starts when the recovered pill becomes visible after the hold.

### Host release changes

The `shell.overlay` entry `host-release-change` binds `ctx.modules.entries.releaseChange` in its hooks compartment and receives two callbacks: one calls `ctx.modules.entries.dismissRelease()`, the other reloads the page. Release identities are Host data and render verbatim; [Client Modules](../modules/README.md#host-release-changes) owns which release counts as current.

### Document availability

On a loopback page, the Client loads the provider's `hasDocument` capability through `settings/describe` and renders **Open configuration file** only when the Host confirms that a provider-owned local document can be prepared. The action calls the pathless, browser-authenticated `settings/openSettingsDocument` Remote; the Host resolves the provider path again, materializes an absent document, and hands it to a native text editor (`open -t` on macOS, bypassing a browser file association; the desktop file association on Linux and Windows; Windows association after `wslpath -w` translation on WSL). Open failures keep the action available and render a localized error. Reopening the dialog or reconnecting refreshes availability after a transient read failure or Host topology change. Non-loopback pages withhold this native action through the Client policy.
### Host half

The Host half declares `welcomeNoticeVersion` as a volatile field of the `ui-settings-general` entry Config. The welcome step contributed by ui-settings-models reads and writes its `welcomeNoticeVersion` through the existing public settings boundary; the shell itself remains policy-free.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the settings surface family and the composition model.

- [ui-settings](../ui-settings/README.md) — the domain base whose slot types and scope service this shell builds on.
- [ui-sidebar](../ui-sidebar/README.md) — the sidebar shell hosting the `sidebar.settings` seat.
- [ui-settings-models](../ui-settings-models/README.md) — the feature package contributing the DeepSeek onboarding step.
- [settings](../../settings/README.md) — the durable user-settings seam and its file provider.
- [Web Client Slots](../../../docs/subsystems/slots.md) — the composition model behind the ledgers.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side UI plugin layer that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define what the shell itself provides versus what features must supply; they are current package constraints.

- **Mobile software keyboards require device validation** — browser regression tests cover layout and focus, but native Safari keyboard panning and installed-PWA behavior remain unverified.
- **Additional General rows require their feature plugins** — the shell supplies Coding Tools and Current version; feature plugins supply the remaining preferences.
- **The Windows caption badge keeps a side-opening bubble** — `DesktopUpdateBadge` occupies `sidebar.toggle.badge` in the caption and requests `side="right"`, so the Desktop-owned menu text can cover its bubble while the sidebar is collapsed on Windows; the sidebar toggle and New Session bubbles open below the caption instead (#4688).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
