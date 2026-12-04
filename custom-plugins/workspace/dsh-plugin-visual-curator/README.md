---
description: "Find and review local or authorized Unsplash images with editable sourcing Skills, then create and export independently reviewed wallpapers in a DSH profile."
kind: "package-bundle"
---

# dsh-plugin-visual-curator

English | [中文](README.zh.md)

This source targets AutoFlow based on DSH `0.2.3-alpha.3`.

## Summary

Use **Visual curator** for image sourcing and **Wallpaper composer** for wallpaper production, or open the workbench directly. **Find images** reviews local files or Unsplash Web NAPI candidates against a saved style and fixed admission rules. **Direct crop** creates wallpapers from approved originals. The workbench keeps originals, plans, outputs and review evidence together. Export approved clean PNGs or return approved server outputs through the server connection.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Enable the profile layer

In Plugin Manager, enable **Visual Curator** in the profile where you want to use it. Profiles with the installation-owned bundle can enable that copy. If the application installation does not include it, import a reviewed package artifact into the intended profile. The [release guide](release/README.md) covers the independent package and its Host and Client assets.

Disabling Visual Curator withdraws its registrations and stops active work. Saved records stay in the profile. A profile permits one Host writer at a time.

The workbench opens in **Find images**. Use the sidebar to open **Style Skills**, **Direct crop**, **Clothing policy**, or **Settings**.

### Choose an agent

After enabling the plugin, select **Visual curator** (`vc-curator`) to find and review local or online images, or **Wallpaper composer** (`vc-wallpaper`) to prepare wallpaper batches, control production and review previews. Adding `@visual-curator` to a conversation selects Visual curator before submission unless either Visual Curator preset is already selected. The three optional workbench entries control where the workbench appears; the presets are available independently of those switches.

Start with a clear style or composition request and configure source accounts, vision models and image generation in the workbench Settings. Online sourcing starts, continuation and stops execute directly. Local imports, unclear-style acceptance, handoff to cropping, wallpaper starts, batch controls and preview reviews prepare plans; applying a plan asks for approval before execution. Keep native file selection and final export in the workbench.

### Find and review images

1. In **Settings**, choose a vision model that accepts images. Public Unsplash search needs no official API Access Key. To search with an account, connect it in the gallery settings and select it as the default. Local review works with a configured vision model.
2. In **Style Skills**, choose the starter Skill **温暖人文生活** (warm human life) or save your own. Edit search phrases and visual criteria such as subject, composition, lighting, color and exclusions. Add positive sample images and counterexamples and ask the configured vision model to draft criteria. Review the draft and save it before using it. Each run keeps the Skill revision it used.
3. In **Find images**, select the Skill and choose local files or search Unsplash. Open a candidate to inspect its style judgment and the evidence for each admission rule. Unsplash results display the original photo page link and photographer attribution. Local files begin at original review.
4. Select passing candidates and choose **Create crop batch**. Unsplash search previews provide an initial screen. On handoff, the Host fetches the original from an Unsplash-issued download location, then reviews its actual pixels. The batch opens in **Direct crop** after every selected original passes. Inspect the updated candidate reviews if the originals prevent the batch from opening.

Each online candidate has a **Find similar** button, including candidates that are still being reviewed or did not pass. Each click starts an independent task with the source task's saved Skill and search target. You can start tasks from different images in parallel within the configured task limit. The results still require admission review and share the Skill's duplicate history.

Task cards show their status and one line of current model reasoning, response or operation status. **Execution details** streams available reasoning and replies through the native chat components while a request runs, alongside recorded searches, downloads, sample loading, requests and parsed results. Failed or cancelled requests retain available partial output. Reading records sends no model request; missing historical reasoning cannot be recovered.

Deleting a task asks whether to retain its images for later deduplication; the checkbox starts checked. **Image history** shows a timeline of active and deleted task records with their current deduplication membership. Removing selected images from deduplication keeps their historical records.

### Apply the admission rules

**Clothing policy** lists the fixed requirements for visible people to whom the women’s clothing rules apply. The vision model records evidence for each rule and explains when a rule clearly does not apply.

| Rule | Required evidence |
| --- | --- |
| R1 | Clothing covers the shoulders. |
| R2 | The hem reaches the knee or lower. Visible exposure above the knee blocks the image. |
| R3 | Clothing covers the midriff. |
| R4 | Revealing clothing blocks the image, including lingerie, swimwear and sheer clothing that exposes areas the rules require covered. |

A visible violation blocks the candidate. Evidence obscured by framing, occlusion, lighting or resolution leaves the candidate held for review. You can accept an unclear style judgment only after every clothing rule passes. For a batch created through **Find images**, export also requires a clothing-policy pass on the exact final image, including any changes made during crop or generation.

<a id="wallpaper-workflow"></a>
### Import originals and make wallpapers

1. Open **Direct crop → Import images**. Select local images or folders, use **Choose from favorites** for authorized Unsplash originals, or use **Server images** for pending files from a configured OperateImage server. The [server API reference](docs/direct-crop-server-api.md) covers authentication, original verification, and delivery receipts.
2. Review the selection, batch name and image generation provider, account or key, and model before confirming the import. **Settings** provides the visual model, image generation and gallery account controls. The batch saves its selected routes so that interrupted work can resume with the same choices.
3. Open the batch canvas to inspect source evidence, placement, rendering and review. A supported crop uses the source pixels. If the frozen workflow allows background expansion or subject repair, the batch keeps the generated image and reviews the actual delivered pixels. Review evidence must support subject protection and image quality before the result is approved.
4. Export approved clean PNGs from the batch. Server batches submit their approved outputs against the matching server originals. Inspect the saved receipt when delivery is uncertain.

The Direct crop history retains saved originals, output files, plans, request receipts and task records. Use the batch controls to pause, resume or continue eligible work. Removing a batch list entry keeps its underlying files and records. Historical wallpaper runs from other entry points are available for inspection only.

Direct crop history also identifies saved preview and test batches. **Crop and expansion preview** saves a safe crop or a generated preview. Its saved result and any independent preview review stay separate from production approval and delivery.

### Configure models and sources

Select an image-capable route from the registered models in **Settings**. Connect the gallery account there before selecting existing gallery favorites in Direct crop. The **Image generation source** tab manages Codex subscription accounts and official OpenAI key profiles. Key values stay in the profile credential store. A batch can override the saved generation selection when you confirm the import.

For profiles maintained through `cordis.yml`, the [configuration parser](src/host/config.ts) defines the accepted `sourcing`, `vision`, `imageSources`, `serverQueue`, `wallpaper` and `limits` fields. See the [batch worker guide](../../../docs/upgrade-guide/v0.2.2-rc.3/visual-curator-batch-workers/guide.md) for native concurrency and the [call-limit guide](../../../docs/upgrade-guide/v0.2.2-rc.3/visual-curator-native-call-limits/guide.md) for request accounting.

### Manage image storage

**Image storage** shows the active image directory, usage, storage allowance and reclaimable space. Review the inventory before confirming cleanup. Committed originals, derivatives and batch history protect referenced files during cleanup. Explicit deletion of selected files or clearing the image store requires reviewing its impact and confirming again. Task records survive these operations, but previews, exports and processing that need the deleted files become unavailable.

Use **Image storage** to move files to an empty local directory. Keep both drives connected while the Host copies the files, verifies their digests and switches the active directory. Task metadata and the writer lock stay in the profile. See the [storage directory upgrade guide](../../../docs/upgrade-guide/v0.2.2-rc.3/visual-curator-storage-directory/guide.md) for resuming a transfer and checking the result.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals</summary>

The [profile patch](cordis.patch.yml) mounts the Host provider. [Image sourcing](src/host/sourcing.ts) saves the selected Skill and candidate evidence, then hands passing originals to [Direct crop](src/host/direct-crop.ts). The [wallpaper workflow](src/host/wallpaper-workflow.ts) saves planning and review evidence and controls which outputs can be delivered. The [runtime](src/host/runtime.ts) keeps durable runs and request receipts separate from the active jobs that execute them.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Direct-crop upgrade guide](../../../docs/upgrade-guide/v0.2.2-rc.3/visual-curator-direct-crop-only/guide.md) for existing profiles, history and automation.
- [Custom bundle architecture](../../architecture.md) for how the application loads independent bundles.
- [Storage domains](../../../packages/storage/storage-domain/README.md) for durable records and commit behavior.

-----

<a id="model-experience"></a>
## Model Experience

The two presets mount `dsh-plugin-visual-curator/agent` with sourcing or wallpaper tools, shared status and local-file reads, and approval-backed plan application. They include Skill discovery, image reading, jobs and task tracking. The configured vision model drafts sourcing criteria from samples and reviews candidate pixels for style and clothing. For wallpaper work, the Direct crop batch opens its native conversation and shows delegated planning and review, including saved requests and model results. Reading saved history leaves the batch idle.

The former `dsh-plugin-visual-curator/tools` and `dsh-plugin-visual-curator/skill` entry points accept existing profile rows as inert compatibility plugins. They register no Agent tools or skills.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The workbench requires original images that the selected import route can access. The following constraints apply to import, execution and inspection.

- The Host automatically solves supported Anubis challenges and uses the current website client version. Authentication failures, access denials and rate limits stop the request. The **Direct crop** gallery import requires authorized access to the original image.
- Image generation needs a configured provider and model. Unknown provider outcomes remain in task history for inspection. Uncertain server uploads require receipt reconciliation before any resend.
- Sourcing execution text is bounded by `limits.sourcingExecutionMaxTextChars`; the viewer marks truncated records. An application crash can lose text received after the last saved request checkpoint. Recovered unfinished requests are marked interrupted.
- Historical wallpaper runs from earlier search, training and scheduled image workflows require access to their original profile, session and saved files.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
