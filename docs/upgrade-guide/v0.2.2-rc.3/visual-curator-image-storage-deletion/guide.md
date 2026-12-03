---
kind: upgrade-guide
description: Visual Curator can remove selected files or clear the configured image store while retaining task records.
---

# Visual Curator image storage deletion

English | [中文](guide.zh.md)

## Change

**Image storage** now offers explicit selected-file deletion and full image clearing. Both require a fresh inventory, an impact review and a second confirmation. History records remain. Deleted image previews, exports and source-dependent processing become unavailable. These operations apply only to the configured image directory.

## Migration

1. Update the Visual Curator Host and Client together. Open **Image storage** and check the active image directory and storage limit. Saved limit changes apply to active image storage. Original-file import limits remain separate.
2. To delete files, select the files or request full clearing. Review the affected originals, outputs and history, then confirm the operation.
3. Check the updated inventory after completion. A task whose files were deleted remains in history. Its deleted artifacts are unavailable.
