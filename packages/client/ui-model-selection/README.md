---
description: "Model selection for the Web GUI: the /model popup and the composer model seat over one per-session provider-grouped directory; for users and maintainers of model routing."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-model-selection

English | [中文](README.zh.md)

Desktop and Web interactions follow the [product analytics policy](../product-analytics/README.md).

## Summary

The Web GUI lets users switch the model and reasoning effort for an existing session through either the `/model` popup or the composer's model control. Both surfaces present the same provider-grouped choices, and the selected model determines the available effort names and default. Local continuable subagents offer both controls without changing the parent or user default. A complete selection applies to the next request; a running step keeps the model and effort it started with.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

DeepSeek account and API-key routes appear as separate provider groups, each exposing the same configured model catalog.

When the selected route is absent, the trigger shows “Select model” and hides its effort. The picker announces an empty catalog in a status region.

Mount this plugin alongside `ui-conversation` and the commands package. The composer opens a single dialog with provider filters, a searchable list and settings for the current model. Narrow screens stack the list above the settings. The `/model` command opens the same directory in a separate popup.

On desktop, focus starts in search. On mobile, the picker focuses a model when available to avoid raising the keyboard. Up and Down move the highlight, Enter in search chooses it, and Escape closes the dialog. A click selects on release. The dialog stays open for further changes.

### Model and effort

Search spans all providers and matches model names, IDs, descriptions and provider names or IDs. The star saves the provider and model ID pair in local browser storage. The picker opens on favorites if any are still listed, otherwise on the current or first available provider.

The current model determines the available reasoning efforts and speed tiers. The speed selector appears only when the catalog advertises tiers. Changing either option preserves the other.

Both entries list DeepSeek Account and DeepSeek API first, then other providers in catalog order. `/model` groups choices by provider. When you switch models in either picker, the new model keeps your saved reasoning effort if it offers the same level ID. Otherwise it uses its own default. For DeepSeek Account and DeepSeek API, the menu offers `off` only when it is the model’s default effort.

With [agent teamwork](../ui-agent-team/README.md#use-this-package) enabled, the model button shows the Agents icon before the effort caption or beside “Select model” when the saved model is absent from the catalog. The icon and caption use the send button's color. A long model name truncates before a short effort caption. A long effort name also truncates so the icon stays visible and the send button remains accessible. The menu still lets you change the effort when the model supports it. Turning teamwork off removes the icon and accent color.

When the controls cannot fit on one line, the button replaces the text with the Agents icon if teamwork is enabled and the icon is available. Otherwise it uses the Models icon. The tooltip and accessible name retain the full model name and effort caption, plus Team when enabled. The text returns when space permits.

### Model label extensions

`conversation.input.model.label` is a session-scoped, inline `single` slot for the composer trigger (`placement: 'trigger'`), the root menu's current value (`'menu'`), and each model option (`'option'`). Its owner props provide `provider: { id, name }`, the exact catalog `model`, `placement`, and `selected`. Provider names are localized display names; match channels by `provider.id`, and identify a model by the provider/model ID pair. Connection URLs and credentials are not passed to the slot.

Contributions must render non-interactive inline content, such as a colored name or badge. The selector owns clicks, search, focus, disabled states, check marks, reasoning effort, and trigger accessibility text. An absent contribution, including after plugin disposal, displays the catalog name with its optional `model.badge` before the name in the trigger and after it in menus: a `Tag` in the badge's tone whose text is resolved for the active locale. Long catalog names ellipsize within the available width while the badge remains visible. A contribution replaces both and receives the badge in its owner props. The trigger and root-menu value use the slot only when the selected model is present in the displayed catalog; otherwise they keep the built-in placeholder. During refresh, retained catalog entries continue to use the slot. The composer menu uses CSS anchors to follow its trigger and label size changes within the layout viewport. Pinch zoom scales the menu with the page; it may extend beyond the visual viewport, including while the keyboard is open. `/model` command rows use the command popup's separate rendering API.

Import this package's `/client` declarations type-only, then register through `ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({ name: 'conversation.input.model.label' }, ModelLabel))`. Derive `ModelLabel` props from `PropsRuntime<'conversation.input.model.label'>`; use provider IDs to choose CSS Module classes and retain `model.name` as the text. Registration follows the declaration and contributing plugin lifetimes. Without a component replacement, styles can target the enclosing label's `data-provider-id` and `data-model-id` attributes in all three placements.

### Team icon extension

`conversation.input.model.teamIcon` is a session-scoped, inline `single` slot for the icon shown before the effort caption and as the compact trigger while teamwork is enabled. Its owner props provide `size` in CSS pixels. The model seat owns visibility, color, and placement. Contributions must render a non-interactive icon in the current color. The [agent teamwork UI](../ui-agent-team/README.md#use-this-package) contributes the Agents icon. Without a contribution, the expanded button omits the icon and the compact button shows the Models icon.

### Unroutable sessions

Catalog availability does not block sending with a saved selection; request execution reports missing credentials or unavailable models. Refreshes and refresh failures retain the last displayed selection and groups. A Host reset clears that display. Sign-out hides the account provider from the picker while preserving the saved provider/model ID and reasoning effort. Signing in restores the catalog name when that model is available again. Existing session logs remain unchanged.

### Selection failures

When another writer owns the Session, model-selection failures tell the user to quit other running DSH instances and retry.

The session slots `conversation.input.model.icon`, `.manage` and `.permission` supply artwork, a settings shortcut and the permission control. `conversation.input.model.options` adds controls below the efforts. Entries can call `openPane({ key, title })` for a keyed `conversation.input.model.pane` and set `data-model-menu-pane` to that key. Escape returns focus to this control. Tab closes the detail pane. Contributions receive `locked`, `reportFailure(message)` and `dismiss()` and own their settings and confirmation logic.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

Menus use the shared `MenuSurface` material, including the macOS backing for background blur; custom content follows the [menu rules](../../../docs/web-styling.md#component-rules). The composer menu uses a fixed body portal and CSS Anchor Positioning, which requires browser support for `anchor-name`, `position-anchor`, and `anchor()`. The trigger and menu share a unique anchor name. CSS prefers the position above the trigger with right edges aligned and an 8px gap, and keeps the menu within the layout viewport's 12px insets and desktop frame clearance. The trigger gap is preserved when desktop page zoom reflows the sticky composer. No JavaScript reads the trigger rectangle or tracks viewport changes for this placement. Pinch zoom scales the menu with the page; it may extend beyond the visual viewport, including while the keyboard is open. Model names ellipsize within the panel width while badges stay visible. Model and reasoning-effort lists scroll vertically within the panel height limit.

<details>
<summary>Implementation internals — click to expand</summary>

The composer and `/model` share [provider ordering](src/client/provider-order.ts) and [text search](../../util/text-search/README.md). The command supplies groups through the [popupSelect API](../ui-commands/README.md#use-this-package). The picker indexes the full catalog so a query can reach other providers.

Plugin settings observe `ctx.modelDirectories.catalogState` for available models and active tasks. They call `pickerGroups()` for the same provider order, labels and reasoning capabilities as the composer, including levels that the composer hides for conversations. The Models page calls `readCatalog()` to reuse the same result or join a pending read. A change to task declarations refreshes this catalog without selecting a model for any Session. `refreshCatalog()` resolves when the latest read publishes its result or error, even if a newer read replaces the original request.

Two entries over ONE per-session directory owned by `ModelDirectoryResolver` (`ctx.modelDirectories`): the `/model` popupSelect contribution (registered through `ctx.commandUi`) and the composer's named `conversation.input.model` seat both load the session's available directory through `models.catalog` and submit through the same `ModelDirectory` instance, so a switch made in either entry is what the other shows next. Directory loads and selections share a generation counter so an older response never overwrites a newer one. The directory publishes the latest submitted selection as `pending` until it settles or a connection reset invalidates it; a connection reset drops every resident projection and repulls the Host-restored selection before display. Directories are per-session, resolved lazily, and disposed with the session scope; ordinary Sessions call `session.selectModel`, while local continuable subagents call `subagents.selectModelByUser` with the child Session id and read the child’s own `modelSelection` projection. Every resident directory refetches directly on forwarded `llm/adapters-updated`, `llm/models-updated`, `settings/document-updated`, and credential update events.

Both entries subscribe to `modelSelection` updates on the Session control stream. A cold child's choice is recorded through a briefly restored child Agent, so every open Client receives it without another projection request. Disposal or reconnection invalidates pending selections.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the model surface is not enough. They move from the browser surfaces to the command popup shell and the selection contract.

- [ui-commands](../ui-commands/README.md) — the popupSelect shell the `/model` contribution registers into.
- [ui-conversation](../ui-conversation/README.md) — declares the composer's `conversation.input.model` seat.
- [dsh-agent-default-model](../../core/agent-default-model/README.md) — the default-model service for sessions that never choose.
- [Client package map](../README.md) — adjacent browser UI packages.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the model choice both entries submit: the Host snapshots the complete `ModelSelection` at the next prompt-assembly boundary and owns the model-visible effect, while a running step keeps its assembled selection.

#### KV Cache effect

Switching the route can reduce or invalidate provider-side cache reuse for subsequent requests; the prompt prefix itself is untouched.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define the current model surface. They are current package constraints, not a general model-router comparison or a task backlog.

- **Selection requires an existing conversation** — ordinary Sessions and local continuable children support it; one-shot, unknown-mode, and external subagents remain read-only. A child choice requires access to a resumable local child Session.
- **Directory names are presentation-only** — selection and persistence use provider/model/effort ids; a provider whose catalog or exact-model metadata lookup fails lists as an unselectable failure row until reload.
- **No arbitrary effort input** — the picker offers only the levels advertised for the current model.
- **Badges label the composer seat only** — `/model` popup rows, the trigger's accessible name, and its tooltip keep the plain catalog name.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
