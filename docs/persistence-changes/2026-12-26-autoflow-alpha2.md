---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-26-autoflow-alpha2

English | [中文](2026-12-26-autoflow-alpha2.zh.md)

## Summary

Merge AutoFlow’s text phases, commentary attribution and title attempt metadata with the V4 event types in DeepSeek Harness 0.4.0-alpha.2.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The optional `phase` on text and stream blocks leaves earlier records valid. The added `commentary-guidance` choices identify the source of messages; neither the role nor the content changes. Title request messages carry the same optional phases and source information. An attempt can now report `configured` when the title slot specifies the reasoning effort. That field records how the request was made; no reader uses it to dispatch an operation. Earlier values remain valid. The reader retains the existing branches for compaction summaries and the upstream screenshot coordinates and response identifiers. These changes need no conversion of stored V4 events. A reader that lacks a required event type must still reject that session.

<a id="verification"></a>
## Verification

Compared the current persistence inventory with the AutoFlow rc.1 and upstream alpha.2 inventories. Ran the Session admission, JSONL restart and migration, SQLite migration and persistence, projection compatibility, title, commentary and compaction tests, including the V3 to V4 migration.

<a id="dev-note"></a>
## Dev Note

None.
