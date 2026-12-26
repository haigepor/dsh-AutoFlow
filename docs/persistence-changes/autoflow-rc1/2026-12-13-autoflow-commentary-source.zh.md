---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-13-autoflow-commentary-source

[English](2026-12-13-autoflow-commentary-source.md) | 中文

## 概述

在用户消息、开发者消息、收件箱插入项和标题请求日志中保留 AutoFlow 的 commentary-guidance 消息来源。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

合并后的 V4 来源联合类型保留上游全部 147 种分支和 AutoFlow 原有的 7 种 commentary-guidance 形式，无需转换历史事件。来源标记不引入新角色、内容块或工具。没有该插件的读取方仍按既有角色与正文处理消息，保留来源，不执行提示逻辑。标题请求仅用于记录，不触发重试。AutoFlow 仅统计来源与分段均匹配的快照，导入的其他消息不会推进该计数。

<a id="verification"></a>
## 验证

以下 Vitest 测试文件通过：packages/context/commentary-guidance/tests/cadence.spec.ts, packages/context/commentary-guidance/tests/prompt.spec.ts, packages/session/session-title-llm/tests/llm.spec.ts。

<a id="dev-note"></a>
## 开发备注

无。
