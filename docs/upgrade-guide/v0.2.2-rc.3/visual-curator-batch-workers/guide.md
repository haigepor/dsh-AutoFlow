---
kind: upgrade-guide
description: "Visual Curator batch-worker limits accept 1–10 with a default of 10; saved values above 10 require configuration changes."
---

# Visual Curator batch-worker limits

English | [中文](guide.zh.md)

## Change

Visual Curator's `limits.maxBatchSubagents` accepts integers from 1 to 10 and defaults to 10. Earlier configuration accepted 1–32 and defaulted to 6. Saved values from 11 to 32 now fail configuration validation. An explicit value of 6 stays 6. Accepted batches retain their frozen limits, including running batches at 6; changing profile settings does not change them.

The effective concurrency also respects the native global limit: the stricter limit wins. [Worker reuse and task isolation](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.md) preserve original images, receipts and native conversation history. This change requires no Session-format or SDK migration.

## Migration

1. Open the Visual Curator plugin configuration in your profile settings or `cordis.yml`. If `limits.maxBatchSubagents` is 11–32, replace it with your chosen integer from 1 to 10. Keep an explicit 6 to retain that limit; omit the key to use 10 for new batches.

   ```yaml
   limits:
     maxBatchSubagents: 10
   ```

2. Reload the Host when current work is idle, then create a new batch. Confirm the native task board reports the chosen batch limit and the lower effective limit when the global limit is stricter. Existing accepted batches keep their saved values.
3. Retain existing task records, originals and generation receipts. Do not rewrite Session logs or restart a running batch to apply the new default.
