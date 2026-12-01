---
kind: upgrade-guide
description: "Visual Curator stops the current image search when native child creation times out instead of asking the coordinator to repeat dispatch."
---

# Visual Curator child startup failures

English | [中文](guide.zh.md)

## Change

Visual Curator records native search-child creation timeouts as `NATIVE_CHILD_STARTUP_TIMEOUT`, replacing the previous `INVALID_ARGS` retry instruction. The current image's search execution fails and stops its coordinator and dependent workers; searches for other images remain independent. Saved results remain available. The startup deadline stays at 60 seconds.

S/A pipeline progress reads only the current search conversation rather than rebuilding every historical launch view on each poll.

## Migration

Consumers of task failure codes must recognize `NATIVE_CHILD_STARTUP_TIMEOUT` as a local startup failure, not an argument error to retry automatically. Inspect Desktop health, then explicitly retry the affected image. Stop existing work before restarting Desktop to load the updated plugin. Existing task history needs no migration, and this update does not restart failed tasks automatically.
