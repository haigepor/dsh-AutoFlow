# AutoFlow upstream integration record

English | [中文](autoflow-upstream-integration.zh.md)

`main-new` includes [dsh-v0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1). The [manifest](autoflow-local-change-manifest.json) lists the merge and recovery refs. See the [maintenance map](cookbook/maintaining-autoflow-fork.md) for the custom implementations to protect.

## `dsh-v0.4.0-rc.1` on main-new (2026-12-28)

From alpha.2, the official branch added 53 commits. Of 831 upstream paths, 171 also changed in local commits. The upstream merge resolved 29 path conflicts. The second merge brought in the outstanding startup, conversation and next-prompt changes from the alpha.2 worktree. It kept the rc.1 composer layout, sidebar selectors and workspace styles.

Desktop reuses a verified runtime when its inputs match. If replacement and rollback both fail, the error identifies the directory containing the previous runtime. To revert the upgrade, restore the pre-upgrade profile alongside the code at the manifest’s rollback ref.

## `dsh-v0.4.0-alpha.2` on the integration branch (2026-12-27)

The first parent of the integration merge is the frozen `main-new` snapshot. Its second parent is [alpha.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.2). From rc.1, the two sides added 433 and 1,249 commits respectively. Excluding the two restricted plugin trees and disabling rename detection, 1,026 paths changed on both sides. Git reported 424 conflicts by path.

AutoFlow keeps its navigation, conversation layout, right sidebar, task editor and notification settings. The candidate adds auxiliary model choices, computer use and workspace environments. It retains preset switching independently of permissions and carries the local Session fields into format 4. Test upgrades on copies. Restore the matching data backup with the older build for rollback.

The bundled plugins declare the candidate runtime version. The isolated Web and Desktop comparisons exclude restricted plugins. A separate Host check loads only the preset registration with no child plugins. It confirms one Red team mode entry, selection and return to Standard without an access change. It does not attest to plugin execution or installer delivery.

Upgrade checks use copies of the profile manifests and selected preferences. When an incompatible override has a compatible bundled replacement, the plugin page identifies both versions. Otherwise it reports the package as inactive and preserves its selection. Computer use requires opt-in. Single-record deletion checks storage support and confirms removal before clearing list entries. Ordinary forks and rewinds keep distinct lineage.

## `dsh-v0.3.0-rc.1` on main-new (2026-12-14)

Merge `8afbcb4394` joins the local AFP and sync workflow changes at `a8c0044cc3` with [upstream rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.1) (`bb6cdc3826`), 1,502 commits after `841f76d3c5`. It retains the single-card layout and five-row job list from `e35dafe9bf`. The conversation reserves the layout width rather than the scaled width during animation.

The Host separates startup chain selection from Session presets and keeps the existing preset order, with Chat sixth. The initial composer choice and later header switches are separate. Switches wait for the active turn to finish and preserve permissions. Session data, storage and projections are separate services; title source, workspace changes and sidebar inheritance remain available. Desktop retains the selected update channel and GitHub updates. Profiles include the Desktop Host; recovery omits the sidebar and its updater.

Web and Windows Desktop checks used isolated profiles. Bundle queries need explicit arguments to keep the AFP entry visible. Settings search keeps one focusable result when a setting and its page have the same name. Before publishing, verify Desktop upgrades and have an authorized maintainer confirm restricted plugin compatibility.

## `dsh-v0.2.3-alpha.3` integration (2026-12-03)

The target is fixed at [dsh-v0.2.3-alpha.3](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3), compared with the previously integrated `dsh-v0.2.2-rc.3`. The official increment contains 3511 commits and 11106 paths; 902 paths overlap the 3978 pre-upgrade custom paths, with rename detection disabled. The destination is `main-new`, including its saved uncommitted work and the final 76-path Visual Curator increment captured after other writers stopped. Initial source and mirror references have separate rollback branches listed in the [manifest](autoflow-local-change-manifest.json); raw patches and untracked files are preserved outside Git. The writeback recovery references under `refs/backup/alpha3-writeback-20261204T032522Z/` retain the original head, pre-writeback candidate and latest local snapshot independently of the temporary integration branch.

| Area | Integration decision |
| --- | --- |
| Runtime and packages | Adopt the official tool registry, incremental system-prompt sections, branded identifiers, Session observations and new package layout; migrate local callers rather than restoring removed APIs. Node follows the official `^24.22.3 || >=26.13.1` requirement. |
| Sessions and collaboration | Adopt Session inspection, read/unread metadata, query-owned list projections, prompt and model interfaces; retain explicit-title priority, local archive/delete controls, background-task visibility and root-aware subagent capacity. Worker reuse preserves every admitted system section while replacing previous-task messages and images. |
| Models | Adopt provider-row readiness, saved credential masks, field-specific refused-save feedback, retry controls and fixed image-byte targets. Retain the model-first two-column provider setup, focused model dialogs, native search, image generation and local reasoning controls. |
| Settings and appearance | Use the shared settings-section factory while retaining full-window settings, local palettes, materials, spacing, icons and 14/11/13px font defaults. Conversation-width controls use the new behavior within local gutters. Font-size shortcuts add Alt/Option to avoid colliding with whole-window zoom. |
| Plugins and MCP | Adopt asynchronous plugin inventories, current profile APIs and MCP OAuth; retain read-only Settings inventory and the separate editable Plugins page. Dynamic MCP management and profile editing retain distinct owning services. |
| Git and workspace | Adopt review, local changes, worktree naming/base selection and recent/search behavior; retain composer Git actions, title regeneration, browser row dismissal and complete batch archive. |
| Desktop | Adopt parent-owned private Host authentication and the new Electron runtime. Retain manually confirmed installation, resumable downloads, startup animation, window zoom, saved update channels and GitHub/Pages publication. |
| Custom plugins | Migrate Visual Curator tools and cold observations, Codex image budgets, Style Prompt and Boot Animation to the alpha.3 APIs. Their source declares alpha.3 compatibility; independent plugin version numbers and remote releases do not change. |
| Persistence | Keep all committed Session generations and finalized acknowledgements. Generated persistence verification reports 71 roots matching 38 history records. |

Shared styles use the current semantic tokens without changing the local palette or sidebar glyphs. Empty queue and goal contribution anchors reserve no composer space; populated contributions remain visible. Field explanations stay anchored while a model dialog scrolls, including narrow windows. Git dialogs select an opaque Modal surface without overriding nested menu materials.

DeepSeek title requests serialize the reasoning effort selected before dispatch. Credential revocation cancels native search as well as generation and file operations; a failing credential-error callback preserves the original request error.

Visual Curator retains the latest sourcing workbench, streamed execution details, history, deduplication, image storage and direct cropping. Local-image sourcing uses the existing native picker; cross-page history removal follows the Host's configured batch limit and retains unfinished selections after a partial failure. Crop review preserves explicit inspection failures and confirmed seam defects. Review-only retries retain the saved output and generation receipt; expansion prompts describe only supplied references. Historical completed reconstruction assets resume from their saved pixels without new inference; current batches retain the [resize-only processing policy](upgrade-guide/v0.2.2-rc.3/visual-curator-local-masks-no-super-resolution/guide.md). Three retired test files and 39 orphan fixtures are removed with the user's approval; active sourcing, crop, history and storage tests use the current interfaces.

Generated API, slot, configuration, dependency, tool and persistence references belong to the merged source. Verification logs distinguish integration regressions from failures reproduced at the saved pre-upgrade checkpoint. Native batch execution, model settings, desktop updates, source builds and isolated browser acceptance are recorded separately; an integration does not publish or install a desktop package. Writeback uses a fast-forward after checking the captured original files for further edits; recovery snapshots are not reapplied over the integrated source.

## `dsh-v0.2.2-rc.3` integration (2026-11-16)

The target is [dsh-v0.2.2-rc.3](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3), including the cumulative rc.2 changes. The previous official baseline is `dsh-v0.2.2-rc.1`; later master commits are excluded. With rename detection disabled, the official delta contains 1574 commits and 4846 paths, with 480 paths overlapping 3621 local customization paths. The 219 initial conflicts are merged by block, and automatically merged call relationships are reviewed separately.

Both existing main performance commits for startup and plugin enumeration are retained. Integration uses the isolated `codex/integrate-dsh-022rc3-20261116` worktree, with `codex/backup-main-before-dsh-022rc3-20261116` and `codex/backup-mirror-before-dsh-022rc3-20261116` as rollback points. The `deepseek-harness` mirror resolves exactly to the target tag. Private profiles and logs remain outside Git; real Sessions and credentials are unchanged.

| Area | Integration decision |
| --- | --- |
| Desktop updates | Adopt stable/development selection, independently persisted settings and the rc.3 Windows update fix; retain GitHub/Pages sources, resumable downloads, progress access, release notes and manual installation confirmation. Switching cancels the old download and retires prepared installers; a failed save keeps a usable installer. |
| Update publication | GitHub development and stable tracks have separate feed and policy files. Signing and test-artifact isolation remain independent of channel selection. Available public packages depend on publication records; source integration does not publish installers. |
| Collaboration and tools | Adopt named and nested subagents, shared team members and tasks, terminal takeover and parallel read-only tools. Retain process-local Agent ownership; historical parent Session IDs do not establish current-process ownership. |
| Workspaces and chat | Adopt Worktree review, additional navigation, file search, automatic history loading, context inspection, diffs, retries and paste improvements; retain local palettes, layouts, disclosure animation, skill references, input history and complete bulk archive. |
| Models and search | Adopt native Gemini, masked credentials, configurable retries and DeepSeek Search API; retain the local model editor layout, native search and reasoning controls. Shared response mapping belongs to the LLM package, removing the reverse dependency on the external search package. |
| Plugins and MCP | Separate official registry/Git update eligibility from independent Release status; retain plugin activation after active work settles. The official dynamic MCP fleet and local profile editor use `mcpManager` and `mcpSettings`, respectively. Fiber handles resolve through their actual instance when reading connection status. See the [upgrade guide](upgrade-guide/v0.2.2-rc.3/autoflow-plugin-management/guide.md). |
| Custom plugins | Migrate Visual Curator, Style Prompt and Better Sidebar menu positioning to the new API; four independent plugins declare rc.2/rc.3 compatibility. Retain planning, review, assets, account and publication functions; independent versions do not advance with source integration. |
| Session import | Include the experimental DeepSeek Session import package and selection entry, retaining optional activation and leaving user history untouched. |
| Fonts | Retain defaults of 14px text, 11px code and 13px terminal, with their existing ranges, and add independent reset actions. Source integration does not rewrite the installed application's saved 14/16/20 values. |

The Session writer remains V4; 69 persistence roots match 27 history records. Finalized acknowledgements and historical generations are preserved. API, Client slots, configuration, persistence and source-document inventories are regenerated from the merged result. Retaining local image-inspection rules alongside new official guidance exceeds the previous root-instruction budget, so its single-file ceiling becomes 2140 without removing rules or weakening functional gates.

Verification belongs to the integration commit and its external run report. Source builds, behavior regressions and isolated Web checks are recorded separately; local success does not establish installer publication, an updated user installation or passing remote CI.

## `dsh-v0.2.2-rc.1` integration (2026-11-05)

The official target is [dsh-v0.2.2-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.1). The comparison starts at the previously integrated `dsh-v0.2.2-alpha.2`, rather than the release note's cumulative rc.5 range. Features already present in alpha.2, including additional locales, quoted input, attachment upload and provider controls, are retained rather than counted as new work.

The initial branch heads and pending local changes were captured before rc.1 integration. Their adopted snapshot and later corrections are reachable from `main`; the temporary `codex/` backup branches are retired without changing the current source tree. Original files, the index and private platform configuration retain their separate backups. Existing user profiles and running services are excluded from verification.

| Area | Integration decision |
| --- | --- |
| Navigation and appearance | Add the official narrow-screen drawer, touch and keyboard behavior while retaining local palettes, materials, spacing, sidebar motion and full-window Settings. Settings section icons render through the official extension slot inside the retained page. |
| Menus and files | Adopt shared context menus and file actions. Preserve title regeneration, sidebar dismissal, complete Workspace bulk archive, skill references and image loading feedback. Bulk confirmations work independently of search, tree and flat views. |
| Tasks and models | Integrate Host-wide scheduled-task management, request-header context, Gemini reasoning signatures and image-limit handling. Retain local native search and reasoning controls. |
| Optional development tools | Integrate upstream change-request, worktree and file-tree improvements through their declared optional composition. |
| Plugin activation | Publish actual Loader status and source-independent restart state, including the Better Sidebar updater. Wait for active agents, queued input, jobs and admitted writes before automatic activation. Desktop installer updates retain manual confirmation. |
| Independent plugins | Visual Curator bundles its native picker and command helper for older hosts. Codex Subscription, Style Prompt and Boot Animation declare support for both alpha.2 and rc.1; AFP retains its unchanged version. |
| Local extension compatibility | Complete local dictionaries and registrations for all eight shipped languages. Creation-time preset selection uses the owned initialization phase; title regeneration and sidebar cleanup stay on the Session management surface in shared pages. |

Generated API, slot, configuration, dependency and persistence references are rebuilt from the combined source. Release verification belongs to the delivery commit and its Actions runs; previous alpha.2 or rc.5 results do not establish rc.1 acceptance.

## `dsh-v0.2.1-rc.5` reasoning backport (2026-11-02)

The official rc.5 release branches from rc.4 and adds the reasoning-display fix in [#7484](https://github.com/deepseek-ai/deepseek-harness/pull/7484). AutoFlow applies that functional change to its existing alpha.2 baseline. The official mirror and package versions remain at `dsh-v0.2.2-alpha.2`; the rc.5 release-version changes are excluded. `codex/backup-before-rc5-20261102` retains the preceding AutoFlow main.

Reasoning rows, expanded bodies, and running process summaries omit a leading signature block, including incomplete streaming prefixes. Ordinary Markdown and the original model output remain intact. Body extensions receive display-ready `text` and unchanged `rawText`; translation and untranslated views use `text`. See the [extension upgrade guide](upgrade-guide/v0.2.2-alpha.2/reasoning-body-props/guide.md).

The adaptation retains local theme tokens, layout, collapse animation, text selection and quotes, and custom-plugin configuration. The Client slot catalog is regenerated from the adapted declarations. The owning reasoning tests and assembled Web scenario cover plain and signed output; actual results belong to the delivery commit.

## `dsh-v0.2.2-alpha.2` integration (2026-10-30)

The official target is `dsh-v0.2.2-alpha.2`, integrated through an rc.4 checkpoint. The saved local tree is `backup/local-before-alpha2-20261030`; `backup/main-before-alpha2-20261030` and `backup/mirror-before-alpha2-20261030` retain the original branch heads. An isolated `codex/integrate-alpha2-20261030` checkout owns implementation and validation. The local snapshot includes pending edits; private profile files are backed up outside Git.

| Area | Integration decision |
| --- | --- |
| Appearance and navigation | Retain local light/dark token values, compact navigation, brand artwork, hover text, materials, spacing, full-page Settings and search. Add functional styles for new official controls and fence pointer-only hover rules. |
| Conversation and workspace | Adopt official text gestures, quotes, file dragging, queue permissions and model-row ordering; retain skill mentions, long-text cards, animated collapse, input history and bulk archive. Archive actions follow the new workspace permission. |
| Settings and accounts | Keep the direct Settings launcher and two-column model editor. Adopt Web account access, remote-access restrictions, provider diagnostics and official model capabilities without removing local native-search and reasoning controls. |
| Plugins and desktop | Keep AFP, Better Sidebar, Visual Curator, Style Prompt, Codex Subscription and independent updater support. Move default bundle declarations to the official-bundles owner; Codex Subscription remains opt-in. Preserve local desktop packaging alongside the new artifact preparation. |
| Updates | Keep independent GitHub release installation as `updateBundleRelease(name)` alongside the official registry `updateBundle(name, version, options)`. Both retain installation diagnostics and explicit restart handling. See the [upgrade guide](upgrade-guide/v0.2.2-alpha.2/autoflow-release-updates/guide.md). |
| Persistence | Convert only the two local acknowledgement snapshots to canonical node tables, preserving their root fingerprints. Preserve accepted official records, Session generations and the writer version. Regenerate catalogs from the combined source tree. |

Native model search is admitted independently of external search credentials and logs its sanitized auxiliary request before dispatch. Its focused regression passes. Persistence verification reports 67 roots matching 21 records. Final build, UI and CI evidence belongs to the integration commit and the exact published main revision; a previous revision's green run is not evidence for this integration.

The bundled [Better Sidebar](../custom-plugins/workspace/dsh-better-sidebar/README.md) follows its independent upstream v0.28.2. Its source record owns local directory, build and UI adaptations; its companion is built together with the sidebar while retaining the application's theme tokens and existing settings presentation.

The additional local snapshot `backup/latest-local-before-main-20261030` preserves Better Sidebar 0.28.2 and the concurrent custom-plugin work. `backup/alpha2-before-latest-local-20261030` retains the alpha.2 candidate before applying that delta. Side Chat now records choices through `agent.model.select()` and installs switch notices during Agent setup; Visual Curator observes accepted search messages through `resolveAgent()` and the Agent Session. CI invokes each custom workspace package's own test script on Ubuntu and Windows. Compiler output accidentally emitted beside 14 source modules is retained in the backup and excluded from the integration; the 56 JavaScript, declaration, and source-map files are regenerated only through the normal artifact build.

## `dsh-v0.2.1-rc.3` integration (2026-10-26)

This comparison pins `dsh-v0.2.1-rc.2` and official `dsh-v0.2.1-rc.3`: 6 commits, 646 changed paths, 1796 pre-upgrade custom paths, and 82 overlaps without rename folding. The local official mirror points exactly to the target tag; the integration branch is `main`, with rollback branches `milestone/pre-upstream-v0.2.1-rc.3` and `milestone/pre-upstream-mirror-v0.2.1-rc.3`. After validation, commits are delivered and pushed through `main`, the official mirror, and comparison tags; no product release is created and everyday profiles and credentials remain unchanged.

| Area | Integration decision |
| --- | --- |
| Navigation entries | Adopt More menus for the left sidebar, conversation views, and right sidebar, plugin browsing and creation, and navigation analytics; retain existing entries, brand slots, sidebar highlighting, 18px icons, and compact spacing. |
| Conversation views | Adopt dynamic entries, narrow-width overflow, current-entry semantics, and tooltip positioning; retain view-row collapse, mounted state, 36px label gaps, and the existing content selection. Collapsing closes the portalled menu. |
| Drafts and presets | New Session reuses a blank in the same workspace and preset to restore unsent drafts; adopt keep, replace, and append policies and preset analytics. Retain input history, references, and the dedicated fresh-session preparation entry for example prompts. |
| Model catalog | The API-key route shares the account route's official listing, cache, timeouts, and capability checks; explicitly customized catalogs and proxy URLs retain their existing policy, together with local reasoning-effort configuration. |
| Settings and plugins | More menus open the plugin list; retain full-window settings, return navigation, the two-column model page, independent plugin updates, and restart feedback. AFP, Better Sidebar, and Visual Curator remain in the aggregate build. |
| Generated files and appearance | Regenerate the Client slot catalog, check source aliases and the lockfile, and confirm affected bilingual pairs; retain existing theme-token values, colors, default fonts, materials, corners, and layouts. |

All 12 complete-build steps pass, including Host/Client compilation, both aggregate type checks, custom plugins, and Web. The user-selected browser verifies More menus, draft recovery, full-window settings, light/dark hover cards, narrow-width overflow, and keyboard focus; a fresh page on the stable build reports no console errors. The merge message records actual repository Web e2e and static-check results. Real DeepSeek network calls and cross-platform replay are outside the local evidence.

The requested hover-card typography fix uses primary and secondary theme label colors while retaining card geometry. Three gate failures reproduced before the upgrade are also fixed: file-list capture accommodates the current repository, and segmented tabs use an optional DOM index; scan scope and rejection rules remain unchanged.

## `dsh-v0.2.1-rc.2` integration (2026-10-23)

The official range starts at `dsh-v0.2.0-rc.2`: 1925 upstream commits, 9058 changed paths, 1516 pre-upgrade custom paths, and 430 overlaps without rename folding. The mirror `deepseek-harness` is synchronized and pushed to the verified target tag. Integration is delivered through `main` under the user's authorization. The portable rollback ref is `milestone/pre-upstream-v0.2.1-rc.2`; `milestone/upstream-v0.2.1-rc.2` retains the integration checkpoint. Temporary `codex/` integration and backup branches are removed after verified delivery; no product release is created.

### Integration decisions

| Area | Adopted upstream behavior | Retained local implementation |
| --- | --- | --- |
| Settings and theme | Account navigation, role-specific fonts and sizes, zoom shortcuts, settings actions, and bottom-panel slots. | Full-window settings and return navigation; Appearance owns all font controls; existing palette, materials, corners, motion defaults, and responsive layout remain. Configuration-file access uses the existing bottom action slot. |
| Models | Credential reveal, native environment/OAuth authentication, batched credential reads, and current provider catalogs. | Provider rail, independent configuration scrolling, compact forms, catalog table, ordering, reasoning controls, reset safeguards, and drafts across refresh. Account catalogs are read-only. |
| Conversation and workspace | ChatFlow, domain-owned UserText, keyed notices, question state handling, and current provider execution. | Skill and plugin references, suggestion drafts, input history, queue and goal editors, title retry telemetry, workspace actions, and compact question presentation. |
| Plugins | Installed/Discover catalogs, availability and installation targets, compatibility checks, and direct row navigation. | Two-column cards, rich details, compact back button, configuration dialogs, independent GitHub updates, AFP, and Better Sidebar. Missing packages retain source information and permitted removal. |
| Desktop and custom plugins | Current runtime, signing safeguards, environment handling, and Host Connection admission. | Local distribution endpoints and test packaging; existing sidebar visuals. Better Sidebar replaces removed Host services and preserves subdirectory workspaces. |
| Persistence and generated references | Official declarations and regenerated catalogs, lockfile, and notices. | Only the local title-attempt event needs a fork acknowledgement. Official acknowledgements and committed Session generations remain unchanged. |

### Verification and remaining limits

Host and Client library builds, Web and custom-plugin builds, both aggregate TypeScript checks, lint, and all 43 documentation checks pass. Focused checks cover settings, models, conversation, plugin updates, title execution, desktop packaging, and sidebar admission/worktrees; the final sidebar selection passes 162 tests with four existing skips. Settings browser checks pass for navigation and role-font persistence. An isolated profile checks light/dark Appearance, model layout, narrow-window overflow, plugin columns, compact return controls, and return navigation without altering the user's profile. The final cold browser session reports no console errors. Exact command evidence belongs to the integration commit description.

The five former style-policy failures reproduce against pre-upgrade `main`. The AutoFlow checks now protect exact retained focus treatments, decorations, model-menu material bindings, and a reviewed per-selector radius inventory. Other controls remain subject to the shared rules and their rejection cases. Input and tip scrollbar elevation follows component material rather than assuming local colors equal official palette rungs. No CSS, layout, or color values are replaced.

Three selected keyless headless replays fail on native Windows: `text-turn`, `tool-call-turn`, and its retained V3 input. Recorded cwd text differs from the JSON-escaped Windows path, and the recorded Bash tool is unavailable on this platform. The snapshot lane owns macOS/Linux evidence; no recorded Session generation or normalizer is rewritten. Real provider calls, signed installers, and macOS/Linux runtime validation remain outside this machine's evidence.

Cordis configuration validation resolves index-declared symbolic-link stubs on Windows while rejecting cyclic or out-of-repository targets; an ordinary YAML scalar is never followed. Vendor rescope preserves explicitly declared preset IDs and inspect-event keys while continuing to rename module imports and YAML plugin names, including references in the same file. Neither the ACP fixture nor recorded Session generations are rewritten.

### Delivery review

The follow-up review repairs two stale build-graph expectations and the Settings action-slot expectation. The artifact graph explicitly builds AFP and Better Sidebar after Client, and Web waits for both; the action-slot test exercises the registered document action without restoring a settings dialog. The complete `pnpm run build` passes all 11 steps, including native preparation, both aggregate checks, custom bundles, and Web. The focused build/source-check suite passes 106 tests with one existing skip; the Host, profile, metadata, settings, and theme selection passes 208 with one existing skip. Two icon-containment cases now use a directory junction on Windows, preserving rejection of foreign package resources without requiring file-symlink privileges; POSIX retains the file-symlink cases.

Remote organization keeps `main` for the custom product and `deepseek-harness` for the verified official tag. The mirror tracks `origin/deepseek-harness` instead of the moving `upstream/master`. Existing rollback and integration tags remain unchanged after branch cleanup. The concurrent README/onboarding update is preserved in `main`; unrelated documentation branches and the pre-existing untracked OpenSpec change are excluded from cleanup. An unattached temporary checkout is retained because the app cannot verify its ownership.

The [AutoFlow main CI](../.github/workflows/autoflow-ci.yml) runs on `main` pushes and manual dispatches from `main`, using hosted Ubuntu and Windows runners with read-only repository permissions. Ubuntu checks static rules and documentation, builds the complete fork, checks hygiene/lint/duplication, runs local UI and compatibility regressions, and replays basic text/tool cases including retained-format input. Windows checks the full build, configuration portability, and settings/theme regressions. Concurrency is bounded; failures remain blocking. This focused fork workflow does not replace the official exhaustive coverage/platform matrix. Inherited PR/master and real-API opt-in workflows remain unchanged; pushing the mirror or tags does not start this main workflow. Remote completion must be checked separately from push success.

CI maintenance extracts shared title settlement, Workspace target selection, profile YAML parsing, model ordering/input rendering, and preview chart geometry to remove seven duplicate blocks without changing behavior or appearance. Frozen Session fixtures and published tags remain intact. The integration milestone continues to identify the earlier integration checkpoint; subsequent CI maintenance belongs to later `main` commits.

`DSH_CLI_HELP_CONCURRENCY` independently bounds help-process startup; main CI sets it to two while retaining the existing per-process timeout. Real Git/pnpm fallback tests use a dedicated 30-second budget and still await installation before cleanup. The Windows media fixture uses an outside-cwd directory junction without requiring file-link privileges; POSIX keeps its file symlink. Light and dark preview SVG output is byte-identical after chart extraction.

## `dsh-v0.2.0-rc.2` comparison and integration (2026-10-08)

This update fetched the official release tag, using `dsh-v0.2.0-rc.1` as the previous upstream baseline; the range contains 187 commits. Counting paths without rename folding gives 1025 upstream files, 773 AutoFlow files changed from the old upstream, and 130 overlapping paths. These include versions, generated files, and documentation, rather than independent feature counts. Official `master` has advanced beyond the target; commits after the tag are outside this integration.

Initially `main` and `deepseek-harness` pointed to the same custom commit, so the mirror was not a valid upstream baseline. Separate backups, `codex/backup-main-before-rc2-20261008` and `codex/backup-mirror-before-rc2-20261008`, precede resetting the local mirror to the verified release tag and checking commit and tree equality. Review uses `codex/integrate-dsh-rc2`; the organized main and mirror are pushed to the fork, with a pre-upgrade backup tag retained and no new release version, profile changes, or commit the existing untracked `dsh-better-sidebar` directory.

### Execution and data flow

`dsh` selects a profile, `app-boot` composes bundles and overlays, and Cordis mounts services. Web requests pass through `api-gateway` and controllers to session, model, and interaction services; clients render through remotes and slots. Integrating a feature requires reviewing services, interfaces, clients, and logs together; copying TSX alone cannot complete the upgrade.

`llm-pi-ai` discovers models, shared selection and default-model services resolve routes, and persisted settings seed new sessions; existing sessions retain their logged routes. The interaction service registers questions, controllers publish them, QuestionComposer collects replies, and the service settles waiting separately from final answers; session logs and both SDKs retain replayable results. Terminal controllers stream output and client panel teardown releases subscriptions. Desktop command managers and CLI shims enter the same profile launch path, with platform-specific signals and login-shell environments.

### Functional and visual decisions

| Area | Upstream update | AutoFlow integration |
| --- | --- | --- |
| User questions | Recommended preselection, timed waiting, pause/resume, final answers after waiting, and read-only replies. | Integrate the state machine, controllers, persisted events, and both SDKs; retain compact cards, 16px controls, separate descriptions, and collapse animation. Focus moves to the toggle before hiding content. |
| Model selection | Fuzzy search, clear action, keyboard highlighting, sticky provider headings, and shared ordering. | Retain compact popups, the 320px model list, typography, and local copy; reuse MenuGroup and derive its new sticky fill from existing theme tokens without changing their values. |
| Model catalog | pi-ai 0.87.1 includes `deepseek-flash` and `deepseek-v4-pro`. | Integrate the catalog and repair two tests depending on the removed built-in `deepseek-v4-flash`. Saved routes are not rewritten; users can select a replacement when a catalog entry disappears. |
| Presets and settings | Preset selection no longer needs the developer switch; shortcuts, font range, and setting content change. | Integrate behavior and the 10–22 font range; retain full-window settings, search groups, two-pane models, provider reset, preset skeletons, and delayed-save feedback. |
| Terminal and plans | Terminal stream errors, subscription disposal, plan review, and navigation improvements. | Integrate lifecycle behavior and retain the right panel and current navigation layout. |
| Desktop commands | Windows/macOS command installation and repair, CLI runtime, login-shell environments, and Windows console signals. | Integrate implementations and tests; retain welcome windows, menu materials, and settings layout. Record the C++ compiler requirement separately. |
| Plugins and animation | Installation safety notices, upgrade guidance, and whale-tail animation performance. | Integrate notices and required new styles; retain plugin list/detail spacing and layout. Update the whale mask implementation with the same visual intent. |
| Persistence and generated artifacts | `user-question/reply` acknowledgement and format catalog updates. | Regenerate catalogs and reanchor the unfinalized local title acknowledgement after the upstream question acknowledgement. Retain committed historical format and session generations. |

Pure visual CSS retains the pre-upgrade main baseline. Exceptions are styles required for new question states, reply views, sticky groups, search interaction, safety notices, and the whale performance implementation. Upstream's old settings dialog, sidebar, and model-detail layout are not restored. Mixed files are adapted by hunk rather than assigned wholesale to either branch.

### Verification and known limits

The complete build and subsequent client typecheck passed. Focused pi-ai adapter, catalog, and streaming-argument checks passed 89 tests; local session-title checks passed 22. The interaction, terminal, right-sidebar, plan, and desktop-focused run passed 1077 tests, followed by separate verification after fixing catalog-rename assertions.

The final UI unit run passed 395 assertions; a self-referencing upstream Web bundle row prevented two Settings suites from importing. The test scaffold now resolves a bundle's own manifest, with a linked-package regression and 34 related tests passing. Settings navigation, two-pane models, selection menus, questions, and plans passed 24 browser assertions; question and plan Session teardown comparisons still encounter the Windows skill-catalog difference below, so the complete run is not reported as passing. Light/dark screenshots from an isolated profile confirm full-window Settings and two-pane models without changing user profiles.

Documentation synchronization passed 42 of 43 gates; the only failure is the pre-existing untracked `dsh-better-sidebar/README.md` missing its bilingual pair. Outgoing documentation pairs passed a separate check. Repository lint passed excluding that pre-existing untracked directory; its files were not deleted or rewritten to clear gates. Outgoing UTF-8, trailing-newline, and Git whitespace checks passed. Skill frontmatter, invocation metadata, and the helper's contaminated-mirror/invalid-ancestor rejection paths passed; discovery in a fresh Codex session remains unverified.

A detached pre-upgrade main worktree reproduced five theme static assertion failures and four plugin browser unit failures: the former still expect upstream materials/radii, while the latter expect older dependency and slot lists. This update does not replace custom visuals or skip tests to remove those failures; they remain test-maintenance work.

Three new upstream session snapshots fail on Windows because of the Windows ACL skill catalog and process-exit instructions. Their supported lane is macOS/Linux; Windows output does not replace the portable recordings. Windows Electron signal tests fail during compiler preparation because the Visual C++ toolchain was not found. Real model APIs, signed installers, and macOS runtime behavior were not verified locally.

Use the repository skill [autoflow-upstream-sync](../.agents/skills/autoflow-upstream-sync/SKILL.md) for the next update, specifying the old upstream tag, new target, and current main. Its read-only helper rejects a mirror containing custom code. Existing tags remain; `milestone/pre-upstream-v0.2.0-rc.2` is the rollback reference; the two temporary backup branches are removed after organizing, subject to reviewing any later changes.

## Snapshot and branches

| Item | Pinned value | Purpose |
| --- | --- | --- |
| Snapshot date | 2026-09-28 | The inventory applies to this checkout at this date. |
| Custom branch `main` | Tag `milestone/upstream-v0.1.7-rc.2` | AutoFlow changes and the previous official integration. |
| Previous custom version | Tag `milestone/settings-ui-20260928` | Pins the Settings, Models, sidebar, and menu visual baseline. |
| Current integration version | Tag `milestone/upstream-v0.2.0-rc.1` | Pins the official `dsh-v0.2.0-rc.1` integration. |
| Official branch `deepseek-harness` | Second parent of `milestone/upstream-v0.1.7-rc.2` | The exact official source integrated by that tag. |
| Official remote | `upstream` → `deepseek-ai/deepseek-harness` | Read official changes before integrating them. |
| Custom remote | `origin` → `haigepor/dsh-AutoFlow` | Holds `main` and the official mirror branch. |

The two branches are the comparison anchors. The second parent of the `milestone/upstream-v0.1.7-rc.2` merge commit pins the previous official baseline; `milestone/settings-ui-20260928` pins the custom visual baseline; `milestone/upstream-v0.2.0-rc.1` pins this official integration. Advance `deepseek-harness` to the official commit first; select and integrate changes into `main` only after reviewing the resulting diff. Retain these tags so the next reviewer can distinguish official updates from local styling.

## Official update check

On 2026-09-28, a direct read of `refs/heads/master` on the official `upstream` remote matched local `upstream/master`, `deepseek-harness`, and the second parent of `milestone/upstream-v0.1.7-rc.2`. There were no new commits on official `master` relative to the mirror branch. The matching commit was dated 2026-09-27 22:30:17 (+08:00) and merged [PR #5282](https://github.com/deepseek-ai/deepseek-harness/pull/5282). This check did not advance either branch or integrate code into `main`. Read the remote again before the next integration.

## `dsh-v0.2.0-rc.1` integration decisions

On 2026-09-29, the official mirror branch `deepseek-harness` advanced from its preceding baseline to the official `dsh-v0.2.0-rc.1` release tag, also present on `master`, before merging into `main`. The official range contains 106 commits. The table names the areas that intersect local UI work; other official features and fixes remain in the merge.

| Area | Official change | Decision |
| --- | --- | --- |
| Conversation and plugins | Process animation and spacing, retry summaries, plugin installation guidance, and the Session Log upload preference. | Integrate behavior and required controls; retain the local sidebar, plugin-card spacing, and Settings page layout. |
| Desktop overlays | Windows caption and macOS top clearance, including modal and menu placement in fullscreen. | Adopt the new overlay tokens and mask placement; retain the local menu material and full-window Settings page rather than restoring the older official dialog. |
| Theme colors | New tokens for document selection, switch thumbs, tooltip keys, and activity text shimmer. | Keep the local warm-white and charcoal palettes with a violet accent. Selection uses the violet link color at 36% opacity in light mode and 34% in dark mode; the dark switch thumb uses warm gray. |
| Models and onboarding | The first-run notice becomes a preview notice and repeats after an older version was accepted. | Integrate the updated copy and behavior; retain the provider rail, independently scrolling detail pane, and model table. |

“Retain local” applies to existing layout, colors, and materials. CSS, copy, configuration, and callers required for new official features are included. Future integrations still compare individual visual changes under the rules below.

## What this snapshot contains

| Area | Current custom work | Decision for the next integration |
| --- | --- | --- |
| Committed AutoFlow baseline | The Atelier light/dark palette, translucent menus and cards, desktop welcome styling, real-API E2E CI policy, and removal of Dependabot branch creation are present between the pinned official commit and `main`. | Keep intentional product and CI behavior; compare upstream component changes with the custom theme before choosing styles. |
| Theme and shared menu material | Working-tree edits span `ui-theme`, `ui-primitives`, model/input menus, job and schedule popovers, and several feature-owned CSS modules. | Review each visual change in light and dark themes. Merge feature-required CSS with its feature, then align colors, opacity, blur, borders, and focus states with the accepted theme. |
| Sidebar and workspace | Working-tree edits cover sidebar expansion, active and hover highlights, workspace rows, the main region, and conversation spacing. | Check layout geometry and interaction together, including collapsed navigation, narrow windows, and window drag regions. |
| Full-window Settings | This release replaces the modal route with a Settings page and navigation through `ui-layout`, `ui-settings`, and `ui-settings-general`. | Carry the navigation feature as a unit with its layout state, slots, docs, and tests; adapt it to any upstream navigation changes before reviewing its styling. |
| Models Settings | This release introduces the provider rail, a wide independently scrolling detail panel, model-table presentation and sorting, shared pickers, compact fields, and optional help panels. | Treat the editor and selection behavior as a feature; adapt official changes while retaining the local layout and focused checks. |
| Plugins and other settings | Working-tree edits cover plugin settings presentation and plugin-manager card spacing. | Keep registered settings content and toggle behavior; compare local card styling against upstream. |
| Documentation and checks | The path manifest records package README pairs, translation sidecars, style documentation, snapshots, and tests changed with the work above. | Update documentation and focused verification with the final chosen behavior, not with an intermediate screenshot or an unresolved implementation. |

The manifest records paths and Git status rather than trying to infer intent from filenames. Review the actual diff for each path before classifying a hunk; a component file can contain both functional and visual changes.

## Local style baseline

| Area | Local visual intent to retain | Principal files |
| --- | --- | --- |
| Theme and notices | Warm white and charcoal theme tokens; theme-specific menu opacity, outlines, restrained shadows, and reduced-transparency fallbacks; matching text and accent colors in notices. | `ui-theme`, `ui-primitives` |
| Menus and popovers | The shared menu, model picker, command, job, schedule, account, and input-trigger menus use coordinated frosted material while keeping their own placement and interaction. | `ui-primitives`, feature-owned menu CSS |
| Main sidebar and workspace | Top spacing, no right divider, compact navigation rows, hover and active highlights, centered collapsed icons, and separate sidebar and main-region colors in both themes. | `ui-sidebar`, `ui-workspace`, `ui-layout`, `ui-conversation` |
| Settings page | Full-window left navigation and right content; return and collapse controls, navigation highlight, content width and scrolling, and narrow-window layout. | `ui-settings-general`, `ui-settings`, `ui-layout` |
| Models Settings | A stable provider rail and independently scrolling details; tabular model catalog, row numbers and drag handles, compact two-column fields, optional help, refined checkboxes, and an illustrated heading. | `ui-settings-models` |
| Plugins | Vertical spacing between Plugin Manager cards and the heading, group, tab, and card spacing on the Plugins Settings page. | `ui-plugin-manager`, `ui-settings-plugins` |

This table identifies the local visual intent; the [path manifest](autoflow-local-change-manifest.json) lists exact files. Earlier graphical Appearance proposal material is superseded by the delivered Appearance settings page.

## Local UI work after `milestone/upstream-v0.2.0-rc.1` (2026-09-29)

The following post-tag changes are local AutoFlow work and are not part of the historical [path manifest](autoflow-local-change-manifest.json). Preserve them in reviewable commits or a tag before the next official integration; use that Git state, rather than this description, to recover exact file contents.

| Area | Local behavior and visual intent | Files to compare |
| --- | --- | --- |
| Plugin list | Official and Installed cards become two columns when their own group is at least 800px wide, with a 10px visible gap; narrower groups and loading placeholders follow the same responsive layout. | [Plugin Manager styles](../packages/client/ui-plugin-manager/src/client/PluginManagerPage.module.css) |
| Plugin details | Bundle, row, and official-plugin pages place the artwork above a larger title, description, badges, and existing actions. Bundle components use a section rule and open rows; descriptions use body text, and existing IDs, package name, module name, and version move to an Information section. A narrow detail page places actions below the title. | [Plugin Manager page](../packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx), [styles](../packages/client/ui-plugin-manager/src/client/PluginManagerPage.module.css), [locale copy](../packages/client/ui-plugin-manager/src/client/locales.ts) |
| Return control | The back control keeps the sidebar navigation hover, radius, focus ring, and theme colors while fitting its text, truncating long package names, and using the Settings page's 16px left-chevron SVG. It returns to the same list or parent package as before. | [Plugin Manager page](../packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx), [styles](../packages/client/ui-plugin-manager/src/client/PluginManagerPage.module.css) |
| Settings collapse control | The panel glyph matches the home sidebar: 16px while expanded or in a Windows titlebar, 18px on the ordinary collapsed rail. The Settings navigation and collapse behavior are unchanged. | [Settings page](../packages/client/ui-settings-general/src/client/SettingsPage.tsx) |
| Appearance settings | A dedicated section persists official and project palette sets, system/light/dark mode, interface font, corner scale, menu speed, and conversation size. | [Theme settings](../packages/client/ui-theme/src/client/ThemeSettingsPage.tsx), [theme package](../packages/client/ui-theme/README.md) |
| Sidebar and ungrouped sessions | Sidebar session rows use a 4px vertical gap. Ungrouped-session actions archive or remove only visible idle sessions, including when the group is folded. | [Workspace browser](../packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx), [sidebar styles](../packages/client/ui-sidebar/src/client/SidebarRoot.module.css) |

The plugin actions, enable switches, uninstall action, row configuration slots, and Settings navigation retain their existing behavior. The package [Plugin Manager](../packages/client/ui-plugin-manager/README.md) and [Settings](../packages/client/ui-settings-general/README.md) READMEs and their Chinese pairs document the current presentation. During an official merge, review these TSX and CSS hunks separately: integrate new behavior and its required styles, but ask the user before replacing this local layout or icon treatment. Static TypeScript, lint, localization, translation-pairing, UTF-8, and diff checks passed for these edits; browser appearance and interaction were not verified in this snapshot.

## Integration decisions

1. **Functional additions:** keep the AutoFlow capability by default, including its state, persistence, locale copy, accessibility, and tests. If upstream changes the same API or flow, adapt the feature to the new official implementation rather than overwriting either side wholesale.
2. **Visual changes:** retain this local style baseline by default. Compare official and AutoFlow results in both themes. Before replacing local colors, spacing, geometry, motion, or layout with upstream styling, identify the affected components, differences, and consequences, and obtain explicit user approval. Without approval, do not overwrite the local styling.
3. **Feature-associated styles:** merge new styles required by an upstream feature and align them with the local theme. If that adaptation would replace existing styling, obtain approval under the previous rule first. Adding styles needed only by the new feature does not replace the old visual treatment.
4. **Mixed files:** review by hunk. Functional logic can adapt to upstream changes, but local visuals in the same TSX/CSS file still require approval before replacement. Do not apply a whole-file or branch-wide “ours” or “theirs” resolution.
5. **Generated and support files:** regenerate or update the affected snapshots, translation records, lockfile, and docs after the chosen code is in place. Do not treat an old snapshot as product behavior authority.

For each area, record the old and new official commit, affected paths, chosen behavior, visual decision, focused checks, and unresolved conflicts in the next integration entry. A visual decision needs a screenshot or a reproducible browser state for both themes; an interaction decision needs the related state transition and failure path.

## Next official update

1. Start from this record's latest upstream integration target and current `main`; `milestone/upstream-v0.2.0-rc.1` only locates history. Save later custom work before integrating; the path manifest locates changes but does not recover file contents.
2. Advance `deepseek-harness` to the new official commit and write down the previous and new official IDs. Keep the official branch free of AutoFlow edits.
3. Compare that official range by subsystem, then compare the same files against `main`, the [path manifest](autoflow-local-change-manifest.json), the local style baseline, and the post-tag UI work above. Start with stateful features and public interfaces, then present any proposed visual replacement for user approval.
4. Integrate functional additions into `main` with their consumers and docs. Add styles required by those features; keep existing local styling unless the user has approved its specific replacement.
5. Run focused type, build, interaction, bilingual-doc, and browser checks for the changed areas. Record failures as unresolved; do not label a slice integrated while a known regression remains.
6. Update this record and the manifest after the integration, and create a Chinese version tag entry for a major release.

## Appearance follow-up

The dedicated Appearance section owns the light/dark/system control, palette set, interface font, corner scale, menu animation speed, and conversation font size. The earlier [Appearance page proposal](autoflow-appearance-proposal.md) remains historical design material. Density, sidebar style, layout, content width, and direction remain future design candidates.

## Limitations

The independent [OpenSpec design](../openspec/changes/afp-visual-review-feedback-motion/design.md) records AFP feedback and disclosure motion; current behavior lives in [AFP verification](../custom-plugins/workspace/dsh-plugin-afp/README.md) and [Chat scroll ownership](../packages/client/ui-chat/README.md#scroll-ownership). During upstream integration, retain preparation status, separate preview and pixel-decision counts, duplicate-resume rejection and toolview slots. Check that reasoning does not immediately fix its outer height and compaction does not immediately remove its body, then verify opening, closing, quick reversal and reduced motion. Preserve the unregistered AFP capsule and the six DSH Skills’ checklist-first rule without goals for ordinary tasks. [Tool presentation](../packages/client/ui-tool/README.md) and [Goal UI](../packages/client/ui-goal/README.md) own task icons and the goal header; retain the declaration, rendering and queue/goal registrations of `conversation.input.context` together. Verify queue-above-goal ordering, the shared header’s 10px composer overlap, empty-slot collapse, bidirectional queue motion, quick reversal and independent scrolling. Slot wrappers using `display: contents` remain in the DOM, so a sibling selector crossing that wrapper cannot determine the composer join.

The manifest keeps the paths and Git statuses before `milestone/settings-ui-20260928` for locating those changes; `milestone/settings-ui-20260928` and `milestone/upstream-v0.2.0-rc.1` store the complete code at each release. The official update finding applies only to the check date and the `master` branch, not to later states or other branches and tags.
