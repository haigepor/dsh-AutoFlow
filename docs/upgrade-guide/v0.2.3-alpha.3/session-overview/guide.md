---
kind: upgrade-guide
description: "The Session panel and task rail share an overview whose header button controls visibility and whose expansion persists for each Session."
---

# Session overview visibility

English | [中文](guide.zh.md)

## Change

The separate task rail and floating Session panel become one Session overview. Its header button shows or hides the overview. The overview is expanded by default and docks beside the conversation when it has room; a narrow conversation hides it automatically. The panel's collapse icon returns it to a progress capsule, and activating that capsule expands it again. Environment details start folded below tasks and the other sections.

The overview retains the task rail's `localStorage` key, `dsh:conversation-task-rail-hidden`: stored `true` and `1` both hide it. The Session panel's former `dsh.sessionPanel.pinned` docking preference has no effect. The hidden and expanded preferences are shared by every Session and persist across reloads; expansion is stored under `dsh.sessionPanel.expanded` as a boolean, and an array written by the earlier per-Session form counts as expanded while it holds at least one non-empty Session id. The overview stays expanded while the reader switches Sessions or the container crosses the docking width, so the conversation width does not change between Sessions. Saved section order remains in `dsh.sessionPanel.sectionOrder`, with Environment held last.

## Migration

1. Use the Session header's overview button to select whether the overview is visible. Users who previously hid only the task rail also start with the combined overview hidden.
2. Open Environment to inspect the working folder in the expanded overview. In a narrow container, the overview hides automatically; widen the container to show it again.
3. Reload and confirm that the visibility and expansion choices remain shared by every Session. No Session data or profile configuration requires editing.
