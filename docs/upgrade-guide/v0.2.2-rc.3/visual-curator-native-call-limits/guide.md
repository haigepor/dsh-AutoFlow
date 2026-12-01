---
kind: upgrade-guide
description: Native Visual Curator analysis, search and direct crop no longer enforce model-call count limits.
---

# Native image-workflow call limits

English | [中文](guide.zh.md)

## Change

Native Visual Curator analysis, search and direct crop count main, child and compaction requests without stopping at `limits.maxVisionCalls`. Native search also continues query planning beyond `limits.maxSearchPlanningRounds` and required independent reviews beyond `limits.maxSearchBoundaryReviews`. Existing source-page, candidate, download and concurrency quotas remain enforced. Matching rules, scoring and independent-review requirements remain in force.

Resuming a saved native analysis, search or direct crop uses this admission policy while retaining its counters and frozen image requirements. Compatible-provider requests retain their configured model-call ceilings. No stored records require conversion.

## Migration

1. Update the Host and Visual Curator together, then restart the Profile when its current work is paused or finished. Keep `vision.provider`, `vision.model` and credential references. Existing call-limit fields remain useful for workflows that enforce them.
2. Review `limits.maxSearchPages`, `limits.maxCandidates`, `limits.maxDownloadBytes`, `limits.maxConcurrentRequests` and `limits.maxBatchSubagents` before enabling scheduled native searches. A finite `maxVisionCalls` value does not impose a native model-call ceiling.
3. Start a native task, or open its owning Session before resuming paused or interrupted work. Confirm that the task board reports `budget.limit: null` while physical-call counters continue increasing. Completed partial Runs remain readable; start a new batch for additional work. See the [plugin reference](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.md) for dispatch and result-selection behavior.
