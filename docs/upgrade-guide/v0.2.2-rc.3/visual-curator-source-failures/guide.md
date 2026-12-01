---
kind: upgrade-guide
description: "Visual Curator ends failed source workers and reports source access failures or zero-result technical failures instead of completing an empty S/A pipeline."
---

# Visual Curator source failures

English | [中文](guide.zh.md)

## Change

Source-operation failures end the assigned native child's turn after recording the original error. A search stops on source authentication, access-check, access-denied or rate-limit failures rather than advancing through more directions. Existing results remain saved.

A search that receives no candidates and encounters query transport failures now fails with `SOURCE_SEARCH_FAILED`. An S/A pipeline also marks a zero-match `partial-failure` search as failed instead of skipping crop and marking the image complete. Successful empty source responses still end as `source-exhausted`; partial searches with qualified images retain their existing crop behavior.

Managed search hides native waiting tools through its final summary, and closure guidance uses the active protocol's finish tool.

## Migration

Consumers must recognize `SOURCE_SEARCH_FAILED` as a failed search requiring inspection and explicit retry, not a completed zero-match result. On Unsplash HTTP 403, verify website and account access before retrying. These changes do not restore denied upstream access or restart saved failures. No Session-format migration is required.
