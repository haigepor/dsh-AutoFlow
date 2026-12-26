---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-26-autoflow-alpha2

[English](2026-12-26-autoflow-alpha2.md) | 中文

## 概述

将 AutoFlow 的文本阶段、进度说明来源和标题请求尝试信息接入 DeepSeek Harness 0.4.0-alpha.2 的 V4 事件类型。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-26-autoflow-alpha2
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "73c5824007962257c52ebe45bb0b62dd99c7fb524fa9757dbb806e4ec26e5a9e"
    decision: same-version
  - root: "event:assistant/attempt"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "30aa2e5124c07282fee41aaf19892fea8807e03ede7e7439e340522ff18a6b8c"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "7df259c53a40917eae55f75cf1d252d9d08ebbd7c992a32b280b4b098e92e987"
    decision: same-version
  - root: "event:compaction/summary"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "5f07e2ee9d9a8c41f63cb08e99308beb0196027c6b40f90ecd611ff5e086b22b"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "27973b1072f776acbe10ac9ced9bbec1be1b1453c0d73fedd612a05e42da87a2"
    decision: same-version
  - root: "event:session/title-llm-attempt"
    previous: "2026-10-08-session-title-attempts"
    after: "8fe2c7f885abdd5ae3fdcfdbdb4c0f505e868884ffb89e1791a49f0fb03f1882"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "b42e9035a3d92e59813bf584ce3e60c13c58a3ea09570f86fece4c26fa39d657"
    decision: same-version
  - root: "event:system/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "dfa3e9f8c7bdc48399318e5701af99f3f1b773d21d9427bcecf014dbe9ddaa99"
    decision: same-version
  - root: "event:team/message/queued"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "16b41553a0447550b8719b1116c6a405be9020f41a2b97f49dec9ba57175b74a"
    decision: same-version
  - root: "event:tool/ptc-dispatch"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "72a3d4e734133674cf8b7bf6b91d935636e18026ae8197a7f455f8f88674eb7a"
    decision: same-version
  - root: "event:tool/result"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "387ec95ce2696184025c7370bc5f45654b19dfaca6ff1c10a6ed1343680ba847"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "33e662a36a86aa6cee31ba0a44e99a235f85692d7325010b4c62cef844d52208"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

文本块和流式块中的 `phase` 可省略，历史记录仍然有效。新增的 `commentary-guidance` 来源只说明消息来自何处，不改变角色或正文。标题请求中的消息也可以记录这些阶段和来源。标题槽位指定推理强度时，尝试记录可以用 `configured` 标明选择方式。读取方不根据此字段派发操作，原有取值仍然有效。读取方保留已有的压缩摘要分支和上游的截图坐标、响应标识。这些变化无需转换已存储的 V4 事件。读取方如果不认识必需的事件类型，仍须拒绝该会话。

<a id="verification"></a>
## 验证

分别对照了 AutoFlow rc.1 和上游 alpha.2 的持久化类型清单。已运行会话事件接纳、JSONL 重启与迁移、SQLite 迁移与持久化、投影兼容、标题、进度说明、压缩与 V3 到 V4 迁移测试。

<a id="dev-note"></a>
## 开发备注

无。
