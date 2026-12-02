---
kind: upgrade-guide
description: "New Visual Curator agent batches require contact-sheet review and reject a zero candidate limit."
---

# Visual Curator absolute style checks

English | [中文](guide.zh.md)

## Change

New `agent-batch` searches freeze `searchQuality` version `8`, `contactSheetProtocol: style-gate-v2` and V4 search skills. Only candidates with an effective `fit` verdict in contact-sheet review can be selected. Zero results are valid. Technical failures or exhausted review budgets stop selection without filling the target from base scores. Historical v7 Runs retain their frozen policy.

Setting `limits.searchContactSheetMaxCandidates: 0` previously disabled contact-sheet review. New `agent-batch` launches reject this value with `CuratorError` code `invalid-input` at stage `search-start`. The configuration parser still accepts zero for historical tasks; it cannot disable review for a new batch.

## Migration

1. In the Visual Curator provider configuration in your profile overlay or `cordis.yml`, remove an explicit `limits.searchContactSheetMaxCandidates: 0` to use the default of `20`, or set an integer from `1` to `24`.

   ```yaml
   limits:
     searchContactSheetMaxCandidates: 20
   ```

2. Reload the Host when current work is idle, then start a new `agent-batch` search. Confirm admission succeeds and selected results contain only effective `fit` verdicts. A completed search with zero matches does not imply a technical failure.
3. Retain existing task records and Session logs. Continuing an accepted task uses its saved policy; start a new task to apply version `8`.
