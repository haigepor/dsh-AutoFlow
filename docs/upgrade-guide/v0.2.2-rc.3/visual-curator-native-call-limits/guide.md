---
kind: upgrade-guide
description: Native Visual Curator direct crop continues counting model calls without enforcing the configured model-call ceiling.
---

# Native direct-crop call limits

English | [中文](guide.zh.md)

## Change

Native direct crop counts model requests without stopping at `limits.maxVisionCalls`. This admission policy also applies when eligible saved native direct crops resume with their existing counters and frozen image requirements. Compatible-provider requests retain their configured model-call ceilings. Download and concurrency limits still apply. Existing records require no conversion.

## Migration

1. Update the Host and Visual Curator together, then restart the profile when its current work is paused or finished. Keep `vision.provider`, `vision.model` and credential references. Keep `limits.maxVisionCalls` for compatible-provider requests.
2. Review `limits.maxDownloadBytes`, `limits.maxConcurrentRequests` and `limits.maxBatchSubagents` for new direct batches. These limits still apply even when the native model-call ceiling is disabled.
3. Start a native direct-crop batch or resume an eligible saved batch from its owning session. Confirm that the native task board reports `budget.limit: null` and that physical-call counters increase as work runs. Completed partial runs remain readable. Start a new direct batch for additional work. See the [plugin reference](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.md#wallpaper-workflow).
