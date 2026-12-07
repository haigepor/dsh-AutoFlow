---
kind: upgrade-guide
description: "The Session panel and task rail share an overview whose header button controls visibility and whose expansion persists for each Session."
---

# Session overview visibility

English | [中文](guide.zh.md)

## Change

The separate task rail and floating Session panel become one Session overview. Its header button shows or hides the overview. A visible overview starts as a progress capsule; activating the capsule expands it, and the panel's collapse icon returns it to the capsule. Environment details start folded below tasks and the other sections.

The overview retains the task rail's `localStorage` key, `dsh:conversation-task-rail-hidden`: stored `true` and `1` both hide it. The Session panel's former `dsh.sessionPanel.pinned` docking preference has no effect. The hidden preference is shared by every Session, while expansion is kept for each Session and persists across reloads under `dsh.sessionPanel.expanded` as a JSON array of expanded Session ids; a value of another type, including the boolean an earlier version wrote, counts as no expansion. A Session stays expanded while the reader switches away or the container crosses the docking width. Escape pressed inside a narrow overlay collapses it; a press elsewhere on the page leaves it open. Saved section order remains in `dsh.sessionPanel.sectionOrder`, with Environment held last.

## Migration

1. Use the Session header's overview button to select whether the overview is visible. Users who previously hid only the task rail also start with the combined overview hidden.
2. Activate the progress capsule to expand the overview. Open Environment to inspect the working folder. In a narrow container, expansion opens an overlay; Escape returns it to the capsule.
3. Reload and confirm that the visibility choice remains and every Session returns expanded or as a capsule, as it was last left. No Session data or profile configuration requires editing.
