---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-16-text-block-phase

English | [中文](2026-12-16-text-block-phase.zh.md)

## Summary

Adds optional delivery phase metadata (`commentary` or `final_answer`) to persisted text blocks and block-start stream chunks.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-text-block-phase
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-13-autoflow-commentary-source"
    after: "b0f16cfccaa736b3744d4043e8c570fdba2128b397de6e6e72afe2ba9a7e0454"
    decision: same-version
  - root: "event:assistant/attempt"
    previous: "2026-09-16-session-format-v4"
    after: "fd455d043df10cb7c4f49a24c96b8cd348926d03448b16afc55ee7d9ce204af2"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-09-16-session-format-v4"
    after: "75940fd926667356c0b47cb4c6f1c9ea4b2e192e60fba0d76c1f57dcb81ccd1b"
    decision: same-version
  - root: "event:compaction/summary"
    previous: "2026-09-16-session-format-v4"
    after: "eb69b73c4faa99dda22952ce0ee8bca64108c92506b1176af28656b343da4e30"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-13-autoflow-commentary-source"
    after: "199516e050521a314cecd3d73cf2084789adf793888f86b6fef6aac89dd22d89"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-13-autoflow-commentary-source"
    after: "63be1d26dcdd77e67e369a65730d2619010c3fc54694316cb66d069070ebb621"
    decision: same-version
  - root: "event:system/message"
    previous: "2026-10-21-system-section-admissions"
    after: "096bea3adb8e59ab628fdbb2c3efa60d0df0b324b0c1a0c3b47607ac04581da9"
    decision: same-version
  - root: "event:team/message/queued"
    previous: "2026-09-16-session-format-v4"
    after: "1e88b42df1e2970c8314835a5744d543cb1641bf9d9ffe6e12e9d499a5e1e49a"
    decision: same-version
  - root: "event:tool/ptc-dispatch"
    previous: "2026-10-05-ptc-operation-metadata"
    after: "a9cefc5dffc9cf22556ae59f417d876da3c2aef42f615c2967d1cdad95446da7"
    decision: same-version
  - root: "event:tool/result"
    previous: "2026-09-16-session-format-v4"
    after: "f4ecc10d64e585bc9b8e99173ac45c6df76957d3221505e9b7d1ee3f4d48ec34"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-13-autoflow-commentary-source"
    after: "5e0068fe6d89a3c0dd7cba340db5e1581df90cc03299907fdfbf10a5c7cfc8e2"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Same-version V4 optional property addition. Historical records omit `phase` and readers fall back to existing step and tool-call heuristics. Older readers ignore unknown optional `phase` properties while still reading `type` and `text`.

<a id="verification"></a>
## Verification

Verified with vitest across packages/llm/llm, packages/llm/llm-pi-ai, packages/context/commentary-guidance, and packages/client/ui-chat.

<a id="dev-note"></a>
## Dev Note

None.
