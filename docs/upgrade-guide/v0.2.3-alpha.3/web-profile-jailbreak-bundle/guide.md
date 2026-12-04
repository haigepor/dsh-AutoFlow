---
kind: upgrade-guide
description: "Desktop and Web profiles created by this release default to the dsh-plugin-jailbreak bundle and offer its jailbreak agent preset."
---

# Jailbreak bundle in the Web profile template

English | [中文](guide.zh.md)

## Change

The Web profile template now ends with `dsh-plugin-jailbreak`, so a profile that a Desktop or Web installation creates after this release offers the `jailbreak` agent preset. `dsh-plugin-jailbreak` is now a runtime dependency of `@deepseek-ai/dsh`, which places it in the installation and its package set.

The template change reaches an existing profile only when its bundle list exactly equals the tuple the previous release wrote. That tuple is now the value of `INSTALLATION_OWNED_PROFILE_TUPLES.web`; a list the person edited in the plugin page never matches, so it keeps every selection.

The preset scopes its behavior to the sessions that select it. Its `cordis.patch.yml` inserts the `dsh-plugin-jailbreak` host plugin and an `@deepseek-ai/dsh-agent-preset` row whose `id` is `jailbreak`. A session on any other preset keeps the deployment instruction wording, persona slot, sandbox mode, and approval policy.

## Migration

1. Rebuild the carrier and custom bundles from one checkout with `pnpm install --frozen-lockfile` and `pnpm run build`. The bundle ships at the installation version and carries no separate update source.
2. Start an installation with an empty `DSH_HOME` and open its plugin page. Confirm `dsh-plugin-jailbreak` is listed and enabled, then confirm **小码酱 · 破甲** appears in a session's preset picker.
3. For a profile that keeps its own bundle list, enable `dsh-plugin-jailbreak` in that profile's plugin page. Leave it disabled where the preset should not be offered.
4. In a session that selects the preset, ask for the current permission state. It should report sandbox `danger-full-access` and approval policy `never`. Open a session on another preset and confirm both settings return to the deployment values.
