---
description: "Choose Agent presets and the new-task default in Web, read what each mode does and what it declares. Authoring is guided to Creator mode."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-agent-preset

English | [中文](README.zh.md)

## Summary

In Settings, this section uses the shared 26px page title, 36px line height, weight 600, and 24px title spacing. Page titles omit decorative icons and introductions; setting-level help and actions remain available. The shell supplies equal horizontal insets and a 24px top inset.

Choose Agent presets and the new-task default in Web, read what each mode does and what it declares. Authoring is guided to Creator mode.

Mode help uses 13px body text and 12px supporting copy, with 15px example headings.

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

Presets that declare requiresCodingTools are filtered by the coding-view setting, and disabling that setting reconciles the new-task default to Standard. Other presets remain selectable. The local skeleton, pending-save feedback, and current-session selection remain independent of the persisted new-task default. Plugin creation opens its Creator Session through the registered action.

Settings shows built-in and custom preset groups in a borderless two-column compact list (48×48 fixed-recipe `AgentAvatar` on the left; name, monospace `id`, subtle `Default` / status tag, and two-line description on the right, collapsing to one column at or below 620px); groups without presets are omitted, except the custom group, which keeps its Creator entry. Descriptions clamp to two lines with a hover tooltip on overflow. Selecting any preset opens an in-page detail view (`PresetDetailView`) consolidating the 64×64 avatar hero, unclipped description, default selection (`Set as new task default`), `Enter creator mode` (on `cordis`), broken-preset diagnostics, mode help tabs (`Mode details`, `How to use`), and a read-only syntax-highlighted YAML viewer (`CodeBlock` with line numbers, wrap toggle, and clipboard copy); no separate modal dialog is used. Escape or the breadcrumb returns to the list and restores focus; leaving Settings clears the viewer, and late reads do not reopen it. The page edits nothing: the Creator entry starts a Creator-mode task that authors or overrides a preset as a bundle, offered while the `cordis` preset is on the roster and a conversation flow exists.

The mode picker opens with Standard, PTC and Red team when available. **More modes** reveals the remaining options. Closing the menu folds the list again; the trigger still names the selected mode.

With Coding Tools off in General Settings, the new-session picker and Settings roster offer Standard, Creator, Chat mode and custom presets; turning them on also offers PTC and Minimal. Default selection and the Creator entry remain available in both states. Choosing a healthy default also synchronizes the blank session on the current new-task surface. The Creator entry closes Settings before opening a `cordis` conversation, including when Settings was opened from another panel.

Selecting a preset in its detail view immediately shows “Switching…” in both views. Once the settings write succeeds, its default state updates without waiting for the roster refresh. The roster is then verified before synchronizing the captured blank session; earlier reads cannot overwrite the confirmed write. Selection stays busy until these steps settle, and failures remain visible without labeling an unconfirmed write as saved.

The preset name beside a conversation title opens a menu for that Session. A selection waits for the current turn to finish, then changes the tools and prompt for later requests while retaining the conversation history and new-task default. Pending selections show “Switching…”, and refusals retain the recorded preset with a Toast. The menu stays available in narrow conversation panes.

The initial roster read shows four compact skeleton rows in the same two-column grid, while retaining the real page title and announcing loading with `aria-busy` and a status message. Refreshes retain existing items; failed reads expose the diagnostic and a retry action. Placeholders disappear as soon as the read settles, and reduced-motion preferences disable their pulse.

Known shipped presets offer mode details and usage examples inside `PresetDetailView` via underline `SegmentedTabs` (`variant="underline"`) with a sliding indicator, capped at an 880px reading column. Mode details pair a full-width intro callout with two-column explanation rows separated by hairlines (collapsing to one column at or below 620px), and usage examples show single-layer prompt blocks with per-example copy buttons above expected outcomes. Only the active tab's Markdown renders on open; other tabs render on first visit and retain their DOM nodes and scroll positions. Viewing help or YAML does not change the new-task default. Guide copy and examples belong to this package.

When the AFP bundle is enabled, AFP curator joins the built-in group and both conversation pickers, with a distinct camera-equipped Humation recipe avatar and its own mode details and usage examples. Named user overrides retain their own copy and custom grouping.

Both the list and detail view use fixed curated Humation SVG character recipes (`@humation/assets-humation-1` rendered via `AgentAvatar`) with a `rounded-square` plate and theme-coherent palettes so Agent presets stay visually distinct from random-seed subagent avatars. Rows are borderless, omit selection boxes and radio buttons, and use hover highlighting with active theme tokens.

On Desktop, the optional [product analytics](../product-analytics/README.md) service receives `agent_preset_switch` when a direct mode-picker choice moves to a different built-in preset: an unbound choice counts once it is staged for the next Session, and a choice for the bound Session counts once the Host applies it. The event carries the source and target categories mapped from the preset id (`cordis` is `creator`; `ptc`, `minimal`, and `standard` keep their ids; any other id is `other`) and the Coding Tools setting known at the choice. Custom targets, refused choices, choices the Host settles on another preset, default changes and their blank-Session synchronization report nothing, and neither does a choice made while the source mode or Coding Tools setting is unknown. Custom preset ids and names are not collected.

Parallel preset descriptions start at the same distance below their headings. Shorter descriptions leave spare space below, keeping the card footers aligned without vertically centering the descriptions.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`agentPresets/list` supplies the roster and marks the current default, and `agentPresets/read` one declaration's YAML for the viewer; default changes write the `agent-preset-registry` settings namespace. In Settings → Agent presets, choose Header or Composer to move the switcher for started conversations. The choice stays on this client and does not change the default preset. The switcher uses the recorded preset identity. Connection resets and settings updates refresh the roster. Plugin integrations can await `uiAgentPresets.select(sessionId, preset)` before submission; a Session that is no longer current is refused rather than staging a choice for another conversation. If the roster read fails, `agentPresets/label` still supplies the recorded preset’s localized name.

`CreatePluginMenuItem` contributes to `plugins.add.actions` using the shared roster store. Its selection calls the owner's `onDismiss()` before the same `startCreatorDraft` callback exposed to Settings as `creatorDraft`. That callback stages `cordis` through `AgentPresetSeatController`, except when the main blank Session lists a different preset (navigation then opens another blank and leaves that one unchanged), and opens the task through `uiWorkspace.startSession` with explicit draft preservation and `agentPreset: 'cordis'`, so the Host composes the reused blank or new Session under Creator; without a target Workspace, the staged choice applies when a Session binding becomes available. The choice is consumed once applied. Both Coding Tools states use the same picker and selection store, and `AgentPresetSeat` renders refusals through the shared `Toast` component.

`AgentPresetSeatController.select()` and `apply()` return the attempt's outcome: `applied` when the Host commits the staged preset, `staged` while no Session is current, `unchanged` when busy, without a stage, for a Session whose preset is fixed or already matches, or when the Host settles on another preset, and `refused` with the bare Host reason. A started Session never takes the stage, which names the next new Session's preset; a pick made on one whose preset can still change goes to the Host directly. The chip's injected `select` reports `agent_preset_switch` from that outcome and returns only the refusal reason.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Scope](../../core/scope/README.md) — Registration isolation.
- [Agent](../../core/agent/README.md) — Session runtime.
- [Cordis](../../../docs/cordis-primer.md) — Plugin configuration and lifecycle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the selected preset, whose plugins own model-visible capabilities.

#### KV Cache effect

Session selections change the next request's tools and prompt sections. New-task defaults affect later Sessions.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Web creates and edits no preset: the configuration viewer is read-only, and a bundle installed through Creator mode declares a new preset or overrides a shipped one by row id, replacing its complete child list.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
