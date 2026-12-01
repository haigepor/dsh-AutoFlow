---
kind: upgrade-guide
description: Visual Curator removes learned super-resolution and offers an opt-in local object-mask backend.
---

# Visual Curator local masks and output resizing

English | [中文](guide.zh.md)

## Change

Visual Curator removes learned background reconstruction, subject enhancement, ESPCN weights, its worker and ONNX runtime dependency. Active workflows have no enhancement node. Target-size adaptation uses ordinary resampling, followed by the configured independent quality review. Resampling does not recover detail or turn a blurry result into a pass.

Saved enhancement settings, output identities and review receipts remain readable. Frozen task configuration and source files are not rewritten. Existing `wallpaper.clarity` and `wallpaper.backgroundResolution` settings do not enable inference in the updated executor.

An optional `wallpaper.processing.sourceSegmentation.version: mediapipe-interactive-v1` backend uses MediaPipe 1.2.3 CPU masks in an owned headless Chrome process. Native agents select prompts and independently audit mask coverage. Uncertain masks retain evidence and stop image production; the executor does not silently fall back to coordinate guessing. This backend is disabled by default.

New direct-crop tasks freeze `resolutionPolicy: resize-only-v1` and perform one complete quality review on delivered pixels; existing localized dispute checks and source-edge seam checks remain. The optional mask backend currently supports still-life scenes only; people, animals, vehicles and uncertain masks stop before generation.

Version `mediapipe-interactive-v2` is an explicit opt-in for new tasks. It freezes visible-part ownership, source relationships and local mask correction limits; v1 tasks keep their own protocol. Current admissions also freeze separate `processing.nativeAgentControls` for coordination (low/4096/0) and operations (low/1024/0), independently of evidence sampling. Existing bindings without these fields retain inheritance. Native reasoning selection remains visible and user-editable; output-token and temperature overrides end with the batch.

## Migration

1. Rebuild before restarting Desktop with `pnpm run dev:desktop`; `start:desktop` skips rebuilding.
2. Remove obsolete enhancement keys from editable profile preferences when maintaining them. Preserve frozen task records and every historical output; no data migration is required.
3. For local masks, configure the segmentation version and install Chrome, select `browserChannel: msedge`, or set `executablePath`. Include the pinned model and WASM assets. Pixel, confidence and timeout limits freeze with the task.
4. Confirm that the active workflow has no enhancement node, final dimensions are correct, and quality failures remain failures. Compare mask identity, visible-part coverage and complete workflow timing before enabling local masks for broader use.

New direct-crop admissions use four-sided fixed-safe protection with a one-output-pixel coordinate tolerance and an explicit bounded final-review policy (inherited native reasoning/output controls, 180 seconds and 60 seconds of output silence; no reasoning-character or context restriction). These fields are frozen for new tasks; existing runs are not upgraded. Claim-only output controls and their inherited per-worker baselines are now recorded in the native projection and restored across assignment changes. Current plugin readers are required for the new worker-controls attribution. MediaPipe v3 remains opt-in; it keeps semantic part IDs separate from replaceable point evidence, shows original-color contour/point diagnostics and blocks unexplained cross-entity mask conflicts before generation. V1/v2 history is unchanged.
