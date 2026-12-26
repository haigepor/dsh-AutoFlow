---
description: "A Session overview with a compact task-progress capsule, expandable task and environment details, and one header visibility control."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-session-panel

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-session-panel` shows a compact overview capsule with the current task progress and status reminders. Expand the capsule to read the task plan, plugin sections, and working folder together. The overview is expanded by default, docks beside the conversation when its container is wide enough, and hides automatically in narrower containers. One header button shows or hides the overview, and one control inside the expanded panel returns it to the capsule.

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

The `@deepseek-ai/dsh-web-app` bundle loads this package by default. Its first Session header utility shows or hides the overview and retains the current expansion state. The icon button includes status indicators in its accessible name and explains the action in a tooltip after 500ms of hover or immediately on keyboard focus.

<a id="docking"></a>
### Capsule and docking

The overview starts expanded. Click the Session title or press Escape inside the panel to collapse it to a 34px capsule. The capsule shows the completed fraction and current step while work remains, or the Session title otherwise. Attention indicators take precedence over running counts.

A Conversation container at least 920px wide can dock the expanded overview. Its width is `clamp(264px, 24cqi, 304px)`, capped by the available width. The Conversation body reserves the rail width plus 20px once for the conversation and composer; the expanded panel does not ask the transcript for a second gutter. The single-line heading uses the Session title, then the working folder name, then the localized overview name. Hover or focus it for the title and full path.

Each section has a 28px disclosure button. Environment starts collapsed. Other sections start open. The tab remembers each Session's choices in `sessionStorage`. Hover or focus a heading with the keyboard to replace its icon with a disclosure arrow. Touch screens show the arrows continuously. Empty sections disappear with their headings. Inner controls use `--panel-corner` (8px).

The overview groups the title and plan, activity, and project details in one scrolling column with 8px gaps. In the saved section order, project details start at Change requests or Environment. Empty groups disappear. When only Environment remains, it shares the title panel. Visible groups slide in from the top down and out in reverse order. Reduced motion skips the animation.

All Session bodies share one hidden preference and one expansion preference. The hidden preference persists in `localStorage` under `dsh:conversation-task-rail-hidden`, where boolean `true` and the former numeric `1` both mean hidden, and the default is visible. The expansion preference persists under `dsh.sessionPanel.expanded`, where `true` expands the overview in every Session and `false` shows every Session's capsule; an array written by the earlier per-Session form counts as expanded while it holds at least one non-empty Session id. Expanding, collapsing, resizing, or reloading therefore applies to every Session, and switching Sessions keeps the same overview presentation and conversation width.

In a narrower container, the overview hides without taking any conversation width. Escape pressed inside the overview collapses it; Escape elsewhere on the page, a pointer press anywhere, a modal, text composition, or a handler that already consumed the key leaves it expanded. Escape returns focus to the header button. The shared expansion answers at every width and in every Session, so widening the container docks the overview again.

The overview belongs to the Conversation body, so it remains available across conversation Views. The header button is unavailable while no mounted Conversation body shows the Session. If hiding the overview removes the focused control, focus returns to the header button. A subagent Session shows neither the overview nor the header button, since its navigation belongs to the subagent lineage header and catalog.

<a id="section-order"></a>
### Section order

Environment always shows last and cannot be dragged. Other sections follow their registered `order` until the reader arranges them. Dragging a section title shows a landing line before or after another section; either half of Environment lands before it. The drag handle appears beside the summary on hover or keyboard focus. A section cannot be dragged when no other movable section is visible. Focus a movable heading or handle and press Alt+Up or Alt+Down to move it by one visible position.

The order is one preference for every Session, persisted in the browser's `localStorage` under `dsh.sessionPanel.sectionOrder` as a JSON array of the ids of every live section, including the ones with nothing to show. It belongs to the page's origin: another browser, another profile, or a Web server on another host or port starts from the registered order, and nothing sends the order to the Host. A section registered after the reader arranged the others follows the section it follows in the registered order.

<a id="contribute-a-section"></a>
### Contribute a section

A section is one `conversation.session.panel.section` list registration: `id` addresses it, `order` sorts movable sections until the reader [arranges them](#section-order), and the required `label` provides its localized title. Its component receives `presentation` (`docked`) and a no-op `dismissOverlay()`. Rendering nothing hides the title too. Register trailing title content in the keyed `conversation.session.panel.section.actions` slot under the same `id`; the drag handle replaces it on hover. A section without a label is reported to the console and omitted. The built-in Environment section uses `order: 1000` and stays last regardless of saved order.

Plugins share a title by registering rows in a section owner's row slot. The built-in Environment section (`id: 'environment'`, `order: 1000`) declares `conversation.session.panel.environment.row`, whose rows receive the same owner props as a section. Its `environment` entry (`order: -10`) is the first row: a cube icon and the title of the Workspace that lists the Session. A Workspace that carries the automatic first-use title reads as the default workspace name in the reader's language. The row's tooltip, shown after 500ms of hover, reads **Workspace environment** and that title. While `useWorkspaceAccess(workspaceId, 'workspace/rename')` answers true, the row ends with an **Edit workspace** button, which opens that Workspace's Edit workspace dialog through `ctx.uiWorkspace.editProject`. The button is always shown; on a device with a hovering pointer, the other rows show their More button only on hover or keyboard focus. The entry registers only while the `uiWorkspace` service is available, and renders nothing while no Workspace lists the Session.

The `project` entry (`order: 0`) shows the Session's main folder in one row: the directory the Session was created in, so a Session whose working directory moved to a worktree names the folder it started from. While the Session list holds no directory for the Session, the row names the current directory from the `workingDirectory` projection, then the directory of the Workspace that lists the Session. The row shows the folder name followed by its parent folder in tertiary ink, which clips with an ellipsis; its tooltip, shown after 500ms of hover, reads **Main folder** and gives the full path. Both abbreviate the Host home to `~`. Right-clicking the row or pressing its More button, named **Main folder actions**, opens the shared `directory` context menu for that folder. When the saved environment of the Workspace that lists the Session holds other folders, the row shows their count, as **+2** in the badge an activity title uses for its count, in place of the parent folder and is one button: pressing it lists those folders as rows on a tree line under it, and pressing it again hides them. The tree line runs down under the main folder's icon beside those rows and turns to the last row. Each row reads like the one-folder row, with **Folder** in its tooltip and the `directory` context menu of its own folder. A folder the Host reported unavailable, that is missing or not a folder, shows a warning triangle and an **Unavailable** badge in the attention tone in place of its parent folder, before the count on the main folder row, and its tooltip reads **Main folder unavailable** or **Folder unavailable**. While one of the other folders is unavailable, the count's badge takes the attention tone and the button's accessible name says how many are unavailable. Until the reader presses the row, the list is open exactly while one of the other folders is unavailable, so an answer from the Host opens it and a folder that returns closes it; from the first press the reader's choice holds until the row mounts anew, and nothing is remembered across mounts. The Host watches no folder: a reader who may call `workspace/checkResources` asks about the shown folders through `ctx.workspaces.checkResources` when the rows mount, when their list changes, and when the window regains focus. The entry reads the environments and the unavailable folders from `ctx.workspaces.environments` and `ctx.workspaces.unavailableDirectories` through its own injected hooks, and shows the main folder alone, unmarked, in a composition without that service. The forge bundle adds its checkout and local changes rows at orders 20 and 30. A plugin that owns a shared section declares its own row slot the same way.

The `conversation.session.panel.indicators` Component Factory renders the `conversation.session.panel.indicator` list for both the header button and capsule. Contributions receive `panelShown`; the capsule also passes `summary: true`. In the header, contributions share a 6×6px mark area and include visually hidden status text in the button name. In summary mode, render compact visible status text on a root `span` marked `data-panel-summary="running"` or `data-panel-summary="attention"`. The capsule prioritizes attention; otherwise it shows only the first running summary, and empty content stays hidden. Return `null` when there is no status to report or the expanded panel already provides the same information.

Header marks overlap in ascending `order`. Subagents (`10`) and Background jobs (`20`) report running work. The forge attention indicator (`100`) uses the warning color while a change request needs attention, including when the panel is expanded.

<a id="session-island"></a>
### Session activities and the Session island

`ctx.sessionPanelActivities.register(activity)` contributes an activity section and returns a disposer for `ctx.effect`. A duplicate id fails registration. A section and an activity with the same id render once. The derived island snapshot counts ongoing work; the header uses the compact indicator slot. An item has one of these states:

| Status | The activity |
|---|---|
| `running` | Is at work now |
| `attention` | Needs human attention or input |
| `waiting` | Waits for a trigger, dependency, or schedule |
| `done` | Ended normally or ran to completion |
| `failed` | Ended in a failure |
| `canceled` | Was canceled or stopped on request |
| `inactive` | Is idle or not started: it neither runs nor waits |

Rows share one look without sharing a component. A section's component, or an Environment row entry, writes its row's markup and marks the parts, and the panel's stylesheet lays them out, so icon, text, and trailing areas line up across packages while each package owns what its row contains.

| Mark | Part |
|---|---|
| `data-session-panel-row` | The row: one 28px line. A row with an action or a menu highlights as a whole on hover and while one of its menus is open. |
| `data-row-part="body"` | The icon and the text. A `<button>` body is the row's action, and its press area covers the whole row; the trailing part and the menu stay separate controls above it. Give the button an `aria-label` that starts with its visible text when that text does not describe the action. |
| `data-row-part="icon"` | A 16px decorative glyph inside the body, in the row ink; mark it `aria-hidden`. |
| `data-row-part="content"` | One line of text inside the body, clipped with an ellipsis. |
| `data-row-part="lines"` | Inside the body of a two-line row, the wrapper of the content and the detail. |
| `data-row-part="detail"` | A second line under the content, in smaller tertiary type clipped with an ellipsis, such as the consequence of a status or a command to run. The row grows to two lines: the icon stays beside the first, and the trailing part and the menu center on the row. |
| `data-row-part="trailing"` | A value or control after the body. |
| `data-row-part="menu"` | Row actions, such as a More button, in a 16px column whose center sits 14px from the row's end. A plain `button` there gets a 24px target and a tertiary glyph that darkens on hover without a fill, so it needs no tooltip of its own. They show on row hover, on focus inside the row, and while one has its menu open, and always without hover. |

Leave out a part the row does not have: a `<button>` body or a menu part is what makes the row highlight. A menu part that renders nothing, such as a shared menu button whose target has no menu entries, counts as absent: it takes no room and the row does not highlight for it. Each rule for a part has the specificity of one class, so a row's own class adjusts it.

A section whose list can grow long folds it. It shows the first five rows of the list, or of each group the list has, and then a fold control as the last row, which shows the rest or folds them again. A list folds only when that holds back two rows or more, since the control takes a row itself, and it orders its rows so that the ones it holds back are the least current. The plugin offers the control as the `conversation.session.panel.fold` Component Factory: `renderFactorySlot('conversation.session.panel.fold', { expanded, label, name, onToggle })` renders a row marked `data-session-panel-row="fold"` whose body is the button, in the 12px tertiary type of the section counts, with a 14px chevron in the icon column that points down while rows are held back and up once they all show. `label` is the visible text for the current state, such as “Show 14 more” or “Show less”, and `name` is the accessible name, which starts with `label` and names what the list holds. The section keeps the fold state and decides which rows show; a store declared on its registration keeps the choice while the panel is hidden.

A row whose single line clips its name or leaves out its owner, state, or measures shows them in a hover card. The plugin offers the card's content as the `conversation.session.panel.details` Component Factory: wrap the row in a `HoverCard` (`side="start" gap={16} surface="theme"` so it opens 8px left of the panel using the app's light or dark theme surface) and pass `renderFactorySlot('conversation.session.panel.details', { title, status, lines, facts })` as its `content`. Every prop is optional data, rendered in that order. `title` is the row's full name, which wraps; leave it out when the name can run long, such as a command, and the row's own view shows it in full. `status` carries an optional `StateDot` `state`, its `label`, and an optional `time`. `lines` are secondary description lines such as the owner, each stopping after six lines. `facts` are usage measures on one line, at most one of each `kind`: `tokens` after a database icon and `duration` (shown only for stopped activities) after a clock, each with its `label`. The details use the app's theme label tokens so they match light and dark modes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The overview occupies `conversation.body.rail`. Its child `conversation.body.overlay` places the task plan before the section list. A shared indicator Factory owns status contributions so the header and capsule can render them without declaring the same slot twice. The plugin owns hidden state, each Session's expansion state, and CSS probe observations; components receive those sources through their injected hooks.

A container query changes a hidden probe from 0px to 1px at the docking breakpoint. `ResizeObserver` reports only that decision. Each panel reads its own probe, while the header reads whether any occurrence of its Session can dock. Detachment disconnects the observer and removes its reports; late reports cannot recreate a detached probe.

Only an explicit capsule activation expands the overview, across Sessions. Each probe's width determines whether the overview can dock or stays hidden, and attachment, detachment, and resize never change the expansion, so switching Sessions keeps every Session's own state. The collapse control and an Escape inside the overview collapse it. The Conversation body owns rail reservation for both the transcript and composer.

The panel projects custom section slot registrations (`entriesOfSlot`, so a higher-priority registration with the same `id` replaces a shipped section) together with registered `sessionPanelActivities` into `{ id, label, kind }` entries and puts them in the reader's stored order, recomputed only when the ledger version, registered activities, locale revision, or that order changes. Custom slot sections render through `renderSlot(..., { only: id })` and hide via CSS when empty (even if an empty [list item root](../../../docs/subsystems/slots.md#list-item-roots) remains; Environment also hides when none of its rows renders content). Activity sections omit themselves while empty and render through `ActivitySection`.

The `sessionPanelActivities` service keeps registered activities and, for each Session held by a mounted toggle or panel, the list last read from each activity's snapshot with fallback timestamps stamped on first observation. Holds are counted per Session, so several mounted views of one Session share one `observe` call and subscription per activity, and an activity that registers or leaves while a Session is held subscribes or unsubscribes itself only. The island's snapshot is derived from those lists when it is read and keeps its identity until a part's title or count changes, so a status change that leaves a count as it was repaints nothing.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Dictionaries, the `sessionPanelActivities` service, the toggle, the panel, the Environment section, and its environment and main folder rows |
| [`src/client/slots.ts`](src/client/slots.ts) | Slot declarations and component props |
| [`src/client/visibility.ts`](src/client/visibility.ts) | Presentation, the shared hidden and expansion state, the dock probes, and each Session's room to dock |
| [`src/client/sections.ts`](src/client/sections.ts) | Section roster and persisted reader order, with Environment held last |
| [`src/client/SessionPanel.tsx`](src/client/SessionPanel.tsx) | The panel, its dock probe, its section titles with their drag reordering, and Escape handling |
| [`src/client/ActivitySection.tsx`](src/client/ActivitySection.tsx) | Unified live activity list renderer, weighted auto-collapse selection, automatic timers, stop confirmation, and hover, drawer, and row-end control wiring |
| [`src/client/ActivitySection.module.css`](src/client/ActivitySection.module.css) | Activity row layout, stop pill visibility, the row-end control column, fold toggle alignment, and expanded content spacing |
| [`src/client/ActivityStatusIcon.tsx`](src/client/ActivityStatusIcon.tsx) | Seven-state activity status glyph component (`running`, `attention`, `waiting`, `done`, `failed`, `canceled`, `inactive`) |
| [`src/client/ActivityStatusIcon.module.css`](src/client/ActivityStatusIcon.module.css) | Semantic status icon colors |
| [`src/client/SessionPanelToggle.tsx`](src/client/SessionPanelToggle.tsx) | The header visibility control and its indicators |
| [`src/client/glow.ts`](src/client/glow.ts) | The border glow's rounded-rectangle track, resize remapping, and Web Animation controller |
| [`src/client/activities.ts`](src/client/activities.ts) | The `sessionPanelActivities` service, structural deduplication, fallback timestamps, and per-Session item cache |
| [`src/client/island.ts`](src/client/island.ts) | Derived Session island snapshot in section order with identity-stable ongoing counts |
| [`src/client/SessionPanel.module.css`](src/client/SessionPanel.module.css) | Capsule and panel geometry, the docking probe, and marked row rules |
| [`src/client/ProjectRow.tsx`](src/client/ProjectRow.tsx) | The main folder row |
| [`src/client/ProjectEnvironmentRow.tsx`](src/client/ProjectEnvironmentRow.tsx) | The environment row: the Workspace's name and its Edit workspace button |
| [`src/client/PanelFold.tsx`](src/client/PanelFold.tsx) | The fold control of a folded custom list, offered as a Component Factory |
| [`src/client/PanelDetails.tsx`](src/client/PanelDetails.tsx) | The details in a row's hover card, offered as a Component Factory |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Web Client Slots](../../../docs/subsystems/slots.md) — list, keyed, and owner-prop semantics the sections rely on.
- [`dsh-client-ui-chat`](../ui-chat/README.md#scroll-ownership) — transcript scrolling and composer ownership.
- [`dsh-client-ui-conversation`](../ui-conversation/README.md) — Session header utilities, body rail, and shared layout reservation.
- [`dsh-client-ui-primitives`](../ui-primitives/README.md#component-catalog) — `Button`, `Tooltip`, the icons, and the modal and composition guards.
- [`dsh-client-ui-workspace`](../ui-workspace/README.md#workspace-folders) — the Edit workspace dialog that the environment row's button opens.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package renders facts the Client already holds for a human and touches no prompt, message, schema, stream, or tool result.

#### KV Cache effect

None; the package never assembles or sends provider requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define current package constraints, not a task backlog.

- **Narrow containers hide the overview** — below the 920px docking breakpoint, the overview is hidden and the header toggle is unavailable.
- **No execution environment row** — the Client has no per-Session fact for the local machine, an SSH host, or the sandbox mode, so the Environment section names only the working folder.
- **A Workspace's other folders are read-only here** — the Environment section lists them behind the main folder row with the directory menu; adding, removing, and reordering them happens in the Workspace's Edit workspace dialog.
- **Folder availability is asked, not watched** — the **Unavailable** tag reflects the Host's latest answer, taken when the rows mount, their list changes, or the window regains focus.
- **Sections cannot be hidden** — every live section shows; the reader can reorder sections but not hide one.
- **Reordering needs a mouse** — dragging uses the browser's drag and drop, which a touch does not start, and the panel offers no keyboard way to reorder.
- **The section order stays in one browser** — it is stored in `localStorage`, so it does not follow the reader to another browser or device.
- **Visibility stays in one browser** — neither the hidden preference nor the expanded Session ids follow the reader to another browser or device.
- **Expanded overviews share one state** — every mounted overview reads the shared expansion state.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
