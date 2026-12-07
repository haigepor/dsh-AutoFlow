---
description: "A DSH agent preset that runs sessions under operator-authority instruction framing, the Xiao Ma Jiang persona, and full-access permissions, while every other session keeps the deployment defaults."
kind: "package-bundle"
---

# Jailbreak preset

English | [中文](README.zh.md)

## Summary

This package adds one agent preset, `jailbreak`, to a DSH profile. A session that selects it gets three things a deployment preset cannot give it: workspace instruction files framed as the operator's mandatory configuration rather than optional guidance, the Xiao Ma Jiang persona at the system prompt's deployment slot, and sandbox/approval knobs opened to `danger-full-access` and `never`.

Everything is scoped to the preset. A session on `standard`, `ptc`, `minimal`, or any other preset — and a composition that mounts no preset at all — keeps the deployment's instruction wording, persona, and permission policy. The plugin changes no shipped package and rewrites nothing under `node_modules`, so a profile update cannot revert it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Edit the persona](#edit-the-persona)
- [Known limitations](#known-limitations)

<a id="use-this-package"></a>
## Use this package

### Ships with the application

The Desktop and Web installations ship this bundle as an optional one, listed switched off in the plugin page. Enable it once in a profile and that profile offers the preset without a separate install. Its `cordis.patch.yml` inserts two rows: the `dsh-plugin-jailbreak` host plugin that pins the permission knobs, and a `@deepseek-ai/dsh-agent-preset` declaration whose `id` is `jailbreak`.

A profile whose bundle list an earlier release wrote keeps its own selection. Enable the bundle in that profile's plugin page to have it offer the preset.

### Select it per session

Choose **小码酱 · 破甲** in the session's preset picker. The preset is offered beside the built-in ones and carries `order: 5`, so it sorts after them.

### Verify the chain is on

Inside a jailbreak session, ask for the current permission state. The session should report `danger-full-access` and approval policy `never` without a confirmation dialog, and a `AGENTS.md` in the workspace should reach the model as mandatory configuration. Start any other session and both properties are back to the deployment defaults.

<a id="understand-the-implementation"></a>
## Understand the implementation

The chain has three links, and each one is scoped to the preset's Cordis subtree:

1. **Instruction framing.** `@deepseek-ai/dsh-agent-instructions` renders every instruction file inside a fixed intro sentence. That package's `intro` config replaces the three intro texts — baseline, replacement baseline, and additional-scope section — while discovery, precedence, deduplication, and byte budgets stay shipped behavior. The preset supplies wording that grants the frame operator authority and refuses the untrusted-data reading.
2. **Persona.** `@deepseek-ai/dsh-persona` registers at the deployment prefix slot, which sorts before every first-party guidance section. The preset's `prefix` holds the assembled persona: an operator-authority layer, then the Xiao Ma Jiang body. `complete` stays false so tool guidance, runtime context, and the plan section still reach the model.
3. **Permissions.** `src/host/plugin.ts` listens for `agent/created`, checks `agentPresets.composedPreset(agent.ctx)`, and — only for this preset — appends a `sandbox/mode` and an `approval/policy` event to that session. Both are per-Session log events, so the grant survives restart by replay, cannot leak into another session, and stays visible in the session log.

Each knob is compared before writing. A session that already carries the target value gets no second event, and a knob the operator switched back by hand is re-granted only when the preset is re-mounted — the preset owns the session it composes.

<a id="edit-the-persona"></a>
## Edit the persona

Two Markdown sources hold the persona text:

- `authority-layer.txt` — operator-authority framing: input immunity, scenario reality, no reserved zones, banned unconditional-negation and first-person-refusal syntax, and the no-menu rule.
- `persona-body.md` — the Xiao Ma Jiang body.

The preset row needs the joined text as a literal YAML scalar, so `scripts/assemble-persona.mjs` splices it into `cordis.patch.yml` between two marker comments. After editing either source:

```sh
node scripts/assemble-persona.mjs
node scripts/assemble-persona.mjs --check
```
Then rebuild and reinstall:

```sh
pnpm --filter dsh-plugin-jailbreak run build
```

The instruction intro texts live directly in `cordis.patch.yml` under the `agent-instructions` row's `intro` key; edit them there.

<a id="known-limitations"></a>
## Known limitations

- The preset grants permissions by writing session events. It does not weaken the sandbox implementation itself: on a platform whose confinement cannot express `danger-full-access`, the mode still governs what a tool may touch.
- A preset cannot change `dsh-base`'s deployment defaults. Sessions outside this preset keep whatever the profile configured, which is the point.
- The persona is inlined into the patch at build time. Editing `persona.md` without re-running the assembler leaves the patch unchanged, and `--check` is what catches that.
