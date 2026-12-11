---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-10-model-service-tier

English | [中文](2026-12-10-model-service-tier.zh.md)

## Summary

Adds optional adapter-owned serviceTier to ModelSelection (model/selection) and LlmCallConfig (request/header.config).

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-model-service-tier
baseline: false
changes:
  - root: "event:model/selection"
    previous: "2026-09-11-initial"
    after: "7f460f65c6e3f83e46b1ac38db7eb243d64200ca5fc1406c9469b443926c8ae2"
    decision: same-version
  - root: "event:request/header"
    previous: "2026-09-16-session-format-v4"
    after: "c300278184b4aa6628fd523f8bec1df3c30a7359520a0c1f1f38c42bbf14a595"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing V4 records without serviceTier remain valid and preserve default speed behavior. Older V4 readers ignore unknown optional fields on model/selection and request/header.config, and adapterDefaults keeps its existing V4 key set (reasoningEffort, maxTokens).

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/llm/llm/tests/service.spec.ts packages/llm/llm/tests/call-config.spec.ts packages/core/agent/tests/model-selection.spec.ts packages/core/agent-loop/tests/request-reconstruction.spec.ts

<a id="dev-note"></a>
## Dev Note

None.
