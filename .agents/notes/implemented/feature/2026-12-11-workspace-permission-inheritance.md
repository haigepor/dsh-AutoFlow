# Agent Note: Workspace-scoped permission inheritance

Status: implemented

English | [中文](2026-12-11-workspace-permission-inheritance.zh.md)

## Problem

Permission presets were selected per Session, while the only durable future-session default was one process-wide `permission.defaultPreset`. A user who chose Full access for one Session in a Workspace still had to choose it again for every later Session in that Workspace. Treating the browser's current Session as the source on each new-Session click would also disagree across clients and would not survive a Host restart.

## Decision

An explicit `/permission <preset>` selection on a Workspace member records the configured preset as that Workspace's default in the `permission_presets` storage domain's `workspace_defaults` table, keyed by `WorkspaceId`. The slash command and composer picker share this write path. A fresh or still-blank ordinary Session whose `SessionHeader.cwd` equals the Workspace path reads that default before the global `defaultPreset`; live blank Sessions in the Workspace move to the new default immediately, and persisted blanks adopt it when reopened.

Started Sessions, forks, side conversations, subagents, and Sessions outside a Workspace retain their recorded permission. `auto` and derived `custom` are never stored as Workspace defaults. The lower-level `set()` and `setPreset()` APIs remain current-session-only so integrations such as the Auto review fallback cannot silently promote a Workspace default. A removed configured preset is ignored at read time, leaving the global fallback effective. Without `workspaceRegistry` the Workspace lookup is disabled; without `storageDomain` the values remain process-local.

## Alternatives considered

**Change the global settings default on every selection.** That would make one project's choice govern every unrelated Workspace and would race across concurrent Sessions.

**Keep the choice in browser `localStorage`.** It would work only for the Web client, would not survive a different client or Host-only Session creation, and would create conflicting copies per browser profile.

**Derive the default from the Workspace's most recent Session.** Session order is manually reorderable and does not record which Session last changed permission; opening an old Session could select an unrelated value.

**Add a permission field to the Workspace record.** The Workspace registry is a generic directory and membership entity. A permission-specific field would make every Workspace consumer carry permission vocabulary; the permission package owns the separate domain instead.

**Remember every programmatic permission write.** Auto review's shutdown fallback and unattended callers set Sessions without selecting a project policy. Remembering those writes would turn an operational fallback into a durable safety setting.

## Consequences

A Workspace now remembers a user's explicit permission choice across Sessions and Host restarts. Full access can therefore remain the default for that Workspace until the user selects another preset through `/permission`; the composer still renders its warning tone on inherited Full access, but the risk acknowledgement is not repeated because the user already accepted that preset. The global Settings row becomes the fallback for Workspaces without a recorded choice. Deleting a Workspace leaves its small default record behind, and a recreated Workspace receives a new identity and does not inherit it.

No Session-format change or model-visible input is introduced: the stored value only seeds the existing `permission/preset` and knob events when a Session is published.

## Testing

Package tests cover later-Session inheritance, Workspace isolation, live blank synchronization, service remount, Host restart persistence, Auto exclusion, and current-session-only direct writes.
