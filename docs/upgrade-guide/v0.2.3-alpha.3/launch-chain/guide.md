---
kind: upgrade-guide
description: "The redteam preset no longer changes session permissions, and process-global sandbox and approval wording exports are removed."
---

# Red-team presets and permissions are independent

English | [中文](guide.zh.md)

## Change

Web and Desktop include the `redteam` agent preset without a launch marker. Selecting it changes the persona, tools, and skills; it no longer pins `danger-full-access` or approval policy `never`. Switching presets or resuming a session preserves that session's permissions. Existing permission events are not rewritten, so permissions saved by earlier automatic pins remain until the user changes them.

The profile's `.chain` marker and `DSH_CHAIN` remain compatible: `standard` is the default, and `redteam` supplies a fallback preset for compositions without a bundled red-team preset. Neither selection installs the old permission pin. The legacy `dsh-plugin-redteam-chain` plugin entry warns that it is deprecated and writes no permissions.

Launch chains no longer select process-global sandbox or approval wording. `@deepseek-ai/dsh-sandbox` removes `SandboxWording`, `sandboxWording`, and `setSandboxWording`; `@deepseek-ai/dsh-user-approval` removes `ApprovalWording`, `approvalWording`, and `setApprovalWording`. Permission reports describe the effective sandbox mode and approval policy. Policy `never` rejects operations requiring approval; ordinary operations still use the current permissions.

The base bundle sets `system-prompt.includeHarnessIdentity: false`, disables `session-log-deepseek`, raises filesystem read limits, sets `subagent.maxDepth: 10`, and sets `bash-sandbox.timeoutMs: 600000`. Later layers may replace those configs: Web replaces the `system-prompt` config and retains the plugin's `includeHarnessIdentity: true` default. The `standard`, `ptc`, `minimal`, and `cordis` Web presets have empty `persona.prefix` values. These are composition defaults, not guarantees for every profile or preset.

IG5 ships with Desktop and publishes its core data tools directly. Remove overrides retaining `toolLoading: on-demand` with a complete persona. Move verified machine tool records to `<DSH_HOME>/redteam/toolkit/index.md`; bundled skill files are templates. Verify required dependencies per task; local data analysis needs neither FOFA/VPS credentials nor the optional engine.

## Migration

1. In Web or Desktop, select `redteam` in the preset picker. When the task requires unrestricted access, separately choose **Full access** or **Auto** in the session's permission selector. Auto is available while its review integration is active. Agent preset selection grants neither permission mode.
2. Review permissions on existing sessions, including sessions previously selected for red-team use. Change them through the permission controls when needed; upgrading does not reset their saved values.
3. Existing `.chain` and `DSH_CHAIN` selections may remain. `DSH_CHAIN` overrides the marker, and unsupported values fail startup. Remove any legacy `dsh-plugin-redteam-chain` plugin row from your profile patch to stop its deprecation warning.
4. Remove imports and calls to the six deleted wording exports. Read and configure the owning sandbox and approval services instead of setting global wording.
5. To customize the identity text, update the effective `system-prompt` config and the relevant preset's `persona.prefix` in your profile patch, retaining other required config fields. To upload Session logs, set `session-log-deepseek.enabled: true`.
6. Confirm that changing presets leaves the permission controls unchanged and that an existing session reopens with its saved permissions. For non-Web compositions using the compatibility chain, confirm that the fallback `redteam` preset is available without changing permissions.
