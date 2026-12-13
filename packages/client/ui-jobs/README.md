---
description: "Background jobs in the Session panel: five visible rows, expandable output and two-press stop controls."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-jobs

English | [中文](README.zh.md)

## Summary

The Background jobs section shows the first five jobs in the Session. Expand the list to see the rest. Live jobs and settled jobs with retained output offer expandable output panels; collapsing a panel stops its output stream.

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

Load the plugin through the web-app manifest. It registers the [Session panel](../ui-session-panel/README.md#contribute-a-section) section `background-jobs` at order 300, after Subagents, titled “Background jobs”. While jobs run and the panel does not show, a blue dot on the panel toggle (`conversation.session.panel.indicator`) says so and names their number for assistive technology; it keeps the Session's roster stream open while the toggle is mounted. In summary mode (`summary: true`), the same indicator shows a visible count of running and stopping jobs instead of the dot. The section heading shows the live count. The entire section disappears when the visible roster is empty.

Running and stopping jobs come first, newest start first. Settled jobs follow, newest finish first. When the list has more than five rows, the last control shows how many more jobs are available. The Session keeps your choice to show or fold the remaining rows when you hide and reopen the panel. Folding a row out of view stops its output stream. A nonzero exit or a stopped job shows a warning dot; a failed job shows an error dot.

Pressing an observable row expands its output panel, and pressing it again collapses it; one row expands at a time. Live elapsed times advance once per second while any job is live, and settled relative times refresh periodically.

### One row per job

The `job.list` stream `ctx.jobs` mirrors is the single roster: each `JobView` row carries lifecycle, duration, the live `progress` line or the terminal `detail`, and its retained byte count — a live job, or a settled one with retained output, is what makes a row expandable. There is no second roster to join.

Running job rows also carry a two-press stop control, hidden at rest on hover-capable pointers and shown on row hover, whose tooltip reads “Stop” without the command: the first press arms it into a text-only “Stop” button (disarming on pointer leave or blur on desktop, or after four seconds on touch), the confirming press calls `ctx.jobs.kill`, and the row converges through the roster stream (`running`, then `killed` in the settled list, whose detail carries `cancelled by the user`). A rejected kill shows “Could not stop” for four seconds. The kill claims nothing in the model's notice ledger, so the owning agent still receives the standard completion notice — the model is told the user stopped its task rather than left to infer it ([reference](../../jobs/tool-jobs/README.md)).

### The expanded panel

Expanding an observable row opens that job's output observation stream from `ctx.jobs` (installed by `dsh-api-job-controller`) into an embedded terminal panel. The panel copies the command (not the output), wraps commands and output lines in full, scrolls its output inside a fixed height instead of folding, and draws no run-state dot of its own — the row above carries the state. Retention gaps and stream interruptions render as notices above the panel.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The custom section takes precedence over the same-named activity. It owns the five-row limit and preserves the expanded state in the Session store. One [`sessionPanelActivities`](../ui-session-panel/README.md#session-island) activity (`id: 'background-jobs'`, `order: 300`) supplies the Session panel with each job's status, label, `time`, settled `weight: 0`, stop callback, expand action, and hover metadata, while keyed slots supply the island icon (`conversation.session.panel.activity.icon`), monospace hover command preview (`conversation.session.panel.activity.item.details`), and lazy output drawer (`conversation.session.panel.activity.item.content`). All data arrives through `ctx.jobs` — the components hold no transport state. The roster stream follows active `sessionPanelActivities` holds, and `JobOutputPanel` opens its per-job output observation stream only while that row stays expanded.

| File | Role |
|---|---|
| [`src/client/JobsSection.tsx`](src/client/JobsSection.tsx) | Job rows, ordering, output and stop controls |
| [`src/client/JobActivityViews.tsx`](src/client/JobActivityViews.tsx) | Activity projection (`jobActivities`), monospace hover command preview (`JobHoverCommand`), and lazy terminal output drawer (`JobOutputPanel`) |
| [`src/client/index.ts`](src/client/index.ts) | `sessionPanelActivities` registration, keyed activity slot registrations, and dictionaries |
| [`src/client/locales.ts`](src/client/locales.ts) | The `job` namespace copy (zh source of truth) |

Job rows, the stop control, and its confirming pill share the overview's single inner corner ([nested geometry rules](../../../docs/ui-radius.md#nested-hover)), so every surface inside the panel rounds alike.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-api-job-controller`](../../api/job-controller/README.md) — the `job.list` and `job.follow` streams, the `job.kill` Remote, and the `ctx.jobs` service behind the rows, the panel, and the stop control.
- [`dsh-jobs`](../../jobs/jobs/README.md) — the registry contract that owns the ring and projection semantics.
- [`dsh-client-ui-session-panel`](../ui-session-panel/README.md) — the Session panel that orders, titles, and scrolls this section.
- [`dsh-client-ui-primitives`](../ui-primitives/README.md) — the `TerminalBlock` surface the panel configures.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package renders host-observed state and live output for a human and touches no prompt, message, schema, stream, or tool result. The model's own view of the same work stays with [`dsh-tool-jobs`](../../jobs/tool-jobs/README.md).

#### KV Cache effect

None; the package never assembles or sends provider requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define current package constraints, not a task backlog.

- **Channel labels are not rendered** — stdout and stderr chunks concatenate into one stream; per-channel tinting is a presentation follow-up.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
