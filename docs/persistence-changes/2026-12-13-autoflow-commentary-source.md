---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-13-autoflow-commentary-source

English | [中文](2026-12-13-autoflow-commentary-source.zh.md)

## Summary

Restore the AutoFlow commentary-guidance source in user and developer messages, inbox inserts and the message union of the title request log.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-13-autoflow-commentary-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-25-latest-reminder-source"
    after: "57bd78e9038e2075d9404257b121397585f5bacef3be0d8914fee73b71da6d66"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "4e2c69c46e2824baa9681232100d69b4719aff968f3da58c2c5f00cbc4c321cb"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "f51c9dbcb9504ba7a9d6c91b14821ba35e5d9db0e0e4a48d38415319bc1d7908"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "39ddcc99a975c833637653a3f2e2e4509121e18eab2bb0b0953aa63e853796e4"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The merged V4 source union retains all 147 upstream alternatives and the seven existing AutoFlow commentary-guidance forms. Historical events need no conversion. The source identifies attribution, not a new role, content block or tool. Readers without the plugin still use the recorded role and content and can retain the source without running guidance. The title request is a log-only copy; it does not drive a retry. AutoFlow cadence counts only matching snapshot sections, so imported messages without this kind do not advance its counters.

<a id="verification"></a>
## Verification

Passed the following Vitest files: packages/context/commentary-guidance/tests/cadence.spec.ts, packages/context/commentary-guidance/tests/prompt.spec.ts, packages/session/session-title-llm/tests/llm.spec.ts.

<a id="dev-note"></a>
## Dev Note

None.
