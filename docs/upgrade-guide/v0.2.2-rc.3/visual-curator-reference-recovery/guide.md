---
kind: upgrade-guide
description: "Recover deleted reference images and retain the underlying task failure."
---

# Visual Curator reference recovery

English | [中文](guide.zh.md)

## Change

Saved server-reference imports are verified before reuse. Missing original, normalized or preview files are reimported from the approved source or its cached bytes. Restoration retains the historical image identity only when the recovered files match its saved digests; different upstream pixels do not silently replace that identity. Confirmed saved-image deletion marks affected import receipts unavailable without deleting their historical records.

Pipeline failures now retain the child Run's code, stage, retryability and safe diagnostic instead of replacing them with a generic conflict. Server-reference import results add an optional `failure` object; `status` and `code` remain available.

## Migration

Update Host and Client together. Retry the existing failed pipeline after updating: it verifies reference files even when the collection already has a reference and creates a new analysis attempt after a failed or cancelled analysis. Prior failed Runs and references remain available as history. Existing import receipts without `available` are verified normally; no manual database reset is required. Reimport requires the original source or cached bytes and sufficient configured image storage. Deleted crop outputs are not recreated by this reference-import repair.
