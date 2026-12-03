---
kind: upgrade-guide
description: Visual Curator retires search, training and scheduled image workflows and keeps Direct crop for new wallpaper batches.
---

# Visual Curator keeps Direct crop for new work

English | [中文](guide.zh.md)

## Change

Visual Curator previously started workspace searches, reference analysis and training, dataset workflows, and scheduled image pipelines. New wallpaper work now starts from **Direct crop**, using a local, Unsplash gallery or server original. Existing direct batches retain their saved inputs, outputs, plans and receipts. Historical non-direct wallpaper batches are read-only. The plugin keeps stored images and records in place. The old `dsh-plugin-visual-curator/tools` and `dsh-plugin-visual-curator/skill` plugin entry points still load existing profile rows as no-ops.

## Migration

1. Stop or finish search, training and scheduled image work before updating the Host and Client together. In Automation, disable or remove saved Visual Curator schedules. Use Direct crop for new batches and select the originals explicitly.
2. Update workflows or prompts that invoke former `visual_*` tools or skill instructions. Start production batches from the Direct crop page. Existing `cordis.yml` rows for the old `/tools` and `/skill` exports can stay in place to preserve profile configuration.
3. Keep the current profile and image directory. After restarting the application, open a saved direct batch and check its original and result. Check a historical non-direct wallpaper batch in read-only mode. No image reimport or Session log rewrite is required.
4. To check the new path, open **Direct crop → Import images**. Choose local or gallery originals, or select **Server images** for the configured server queue. Confirm a batch appears with the selected originals and its processing state. See the [plugin reference](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.md#wallpaper-workflow) for the available import and delivery actions.
