---
kind: upgrade-guide
description: "Handle pending uploads and confirmed image deletion."
---

# Visual Curator completion and image removal

English | [中文](guide.zh.md)

## Change

S/A pipelines report `completed` only when their configured image target passes processing and upload succeeds. Processing that has passed without an upload reports `awaiting-upload`; incomplete historical crops remain retryable and no longer qualify for completed-item skipping. The current upload integration remains disabled.

Image storage now offers explicit selected-file deletion and full image clearing. Both require a fresh inventory, an impact review and a second confirmation. History records remain; deleted image previews, exports and source-dependent processing become unavailable. These operations apply only to the configured image directory.

## Migration

1. Update the Visual Curator Host and Client together. API consumers must handle `awaiting-upload` in pipeline status and item stage.
2. Review the configured image directory and total storage limit in Image storage. Saved limit changes apply to the active media service; original-file import limits remain separate.
3. Retry incomplete work from its existing pipeline. Accepted outputs and saved originals are reused. Tasks awaiting upload remain eligible until a confirmed upload completes them.
4. Before downgrading, restore the previous pipeline manifests as well as the previous plugin: older readers cannot parse the new awaiting-upload state. Keep new image files and run records when restoring these manifests.
