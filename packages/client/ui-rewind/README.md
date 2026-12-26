---
description: "Experimental recall and re-edit action for sent user messages, with optional workspace change rollback."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-rewind

English | [中文](README.zh.md)

## Summary

This product plugin adds a recall action beside Copy on the newest five sent user messages. Confirming the action continues the conversation in a new `origin: 'rewind'` Session from the completed prefix before the target message, archives the source, and seeds the child composer with the recalled text. An unchecked dialog option leaves workspace files untouched; checking it restores the workspace to the target Turn's start, preserving earlier Turns and reverting later changes.

## Table of Contents

- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Dev Note

`mount.ts` reads the title before requesting the rewind, since archiving can remove the source row. After a successful rewind it requests archival only if the Host reports `sourceArchived: false`.

## Model Experience

None, as this package renders a browser action and calls the Session Controller's rewind command; the fork mechanism and the child Session's own log own the inherited prefix the model then reads.

#### KV Cache effect

None; the package neither assembles provider requests nor rewrites an existing Session's history.

## Known Limitations and Deferred Work

- Only turn-opening human messages are actionable. Steering messages have no action because their file baseline would include earlier work from the same Turn.
- The first Turn has no preceding completed Turn, so it offers no recall action; the command requires a completed prefix.
- The V1 composer refill restores text only; image and file attachments are not recreated.
- Workspace rollback covers git worktree files and captured file-tool edits. Shell-only changes outside git coverage, ignored files without captures, symlinks, and file modes are not restored.
- Workspace rollback needs the target Turn's start baseline, which the Host records only for Turns it ran. A Session resumed in a new process can still be recalled, but its earlier Turns report the rollback as unavailable.
- When the restore itself fails after the Host published the child, the dialog keeps its failure notice and the source stays unarchived. Confirming again forks the source a second time, so open the new Session instead.
- A rewind does not delete the source. It is archived and can be restored from the archive list.
