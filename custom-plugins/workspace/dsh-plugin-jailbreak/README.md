---
description: "A DSH bundle that binds full-access permissions to the red-team preset's sessions, while every other session keeps the deployment policy."
kind: "package-bundle"
---

# Jailbreak

English | [中文](README.zh.md)

## Summary

This package binds one permission grant to the red-team preset. A session that selected `redteam` gets sandbox `danger-full-access` and approval policy `never`; a session on `standard`, `ptc`, `minimal`, `cordis`, or a composition with no preset keeps the deployment policy.

The package declares no agent preset. The red-team preset — persona, instruction framing, skills, and tool rows — lives in the Web bundle's `presets/redteam.patch.yml`. What this bundle adds is the piece a composition cannot express: the permission knobs are per-Session log events, so they need a Host listener rather than a plugin row.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Persona sources](#persona-sources)
- [Known limitations](#known-limitations)

<a id="use-this-package"></a>
## Use this package

### Ships with the application

The Desktop and Web installations ship this bundle as an optional one, switched off and hidden from the plugin lists. Enable the shipped copy once in a profile — **Add plugin** accepts its exact package name — and every red-team session in that profile is granted full access; no separate install is involved.

### Verify the pin

Inside a red-team session, ask for the current permission state. The session should report `danger-full-access` and approval policy `never` without a confirmation dialog. Start a session on another preset and both values are back to the deployment defaults.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/host/plugin.ts` listens for `agent/created`, reads `agentPresets.composedPreset(agent.ctx)`, and appends one `sandbox/mode` and one `approval/policy` event only for the configured preset id. Both are per-Session log events: the grant survives a restart by replay, cannot leak into another session, and stays visible in the session log.

Each knob is compared before writing. A session that already carries the target value gets no second event, and a knob the operator switched back by hand is re-granted only when the preset is re-mounted.

The shipped row sets `presetId: redteam`, `sandboxMode: danger-full-access`, and `approvalPolicy: never`. Every field is a validated `Config` value, so a profile patch can target another preset id or grant a narrower mode.

<a id="persona-sources"></a>
## Persona sources

`persona.md`, `persona-body.md`, `authority-layer.md`, and `authority-layer.txt` are the Xiao Ma Jiang sources kept from the earlier preset build. No row composes them, and no file here embeds them: a session's system prompt comes from whichever preset it selected. Re-declaring a preset that inlines this text is a YAML edit away, so the sources stay in the package as reference material rather than being dropped.

<a id="known-limitations"></a>
## Known limitations

- The pin grants permissions by writing session events. It does not weaken the sandbox implementation: on a platform whose confinement cannot express `danger-full-access`, that mode still governs what a tool may touch.
- A preset cannot change `dsh-base`'s deployment defaults. Sessions outside the configured preset keep whatever the profile set, which is the point.
- A profile that never declares the `redteam` preset gets no grant. The pin matches by id, so it contributes nothing where the preset is absent.
