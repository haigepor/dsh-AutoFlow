---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-10-model-service-tier

[English](2026-12-10-model-service-tier.md) | 中文

## 概述

在 ModelSelection（model/selection）与 LlmCallConfig（request/header.config）中新增可选的、由适配器拥有的 serviceTier 字段。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

已有不含 serviceTier 的 V4 记录继续有效并保持标准速度行为。旧 V4 读取器可忽略 model/selection 与 request/header.config 上新增的可选字段，且 adapterDefaults 保持原有 V4 键集合（reasoningEffort、maxTokens）。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/llm/llm/tests/service.spec.ts packages/llm/llm/tests/call-config.spec.ts packages/core/agent/tests/model-selection.spec.ts packages/core/agent-loop/tests/request-reconstruction.spec.ts

<a id="dev-note"></a>
## 开发备注

无。
