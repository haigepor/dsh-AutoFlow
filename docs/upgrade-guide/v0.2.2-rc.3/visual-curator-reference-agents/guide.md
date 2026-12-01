---
kind: upgrade-guide
description: New native Visual Curator reference analyses require the profile's native batch-agent services.
---

# Native reference-analysis agents

English | [中文](guide.zh.md)

## Change

New reference analyses using a native vision route run in one main Session with delegated observation and organization tasks. Custom Profiles that supplied only the native LLM service must also provide the native agent, subagent, Session Controller, Session persistence, workspace and attachment services used by direct crop. Missing services reject admission with `capability-unavailable`; the plugin does not silently change transports. Previously accepted analyses retain their saved execution mode, observations, source quotas and counters; model-call admission follows the [native call-limit policy](../visual-curator-native-call-limits/guide.md).

## Migration

1. Update the Host and Visual Curator together. The standard Web composition supplies the native batch services; custom compositions must supply the same services required by direct crop.
2. Keep the existing `vision.provider`, `vision.model` and credential references. Start a new reference analysis after the Profile has initialized. `limits.maxAnalysisImagesPerTask` controls images per observation task; its default is 2. Native child capacity is bounded by `limits.maxConcurrentRequests` and `limits.maxBatchSubagents`.
3. Open **Analysis process** and confirm that the main conversation and child tasks are available. After observation and organization complete, confirm the dataset's sample and rule counts. Saved historical analyses remain available in their original record view.
