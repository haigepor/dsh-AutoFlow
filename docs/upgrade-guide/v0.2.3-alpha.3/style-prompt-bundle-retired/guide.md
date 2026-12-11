---
kind: upgrade-guide
description: "The dsh-plugin-style-prompt bundle is removed from the installation and retired from shipped profiles."
---

# Style Prompt bundle retired

English | [中文](guide.zh.md)

## Change

`dsh-plugin-style-prompt` is removed from the installation, Desktop packaging, and the shipped `web` and Desktop default profile bundles.

`dsh-plugin-style-prompt` is added to `RETIRED_BUNDLES`, and the previous `web` bundle list stays in `INSTALLATION_OWNED_PROFILE_TUPLES.web`. When an existing profile loads, `app-boot` removes `dsh-plugin-style-prompt` from `dsh.profile.bundles` and rewrites `package.json` while keeping other manifest fields and user patches intact.

## Migration

1. Start Web or Desktop normally. Existing profiles drop `dsh-plugin-style-prompt` from `dsh.profile.bundles` automatically on first load without failing startup.
2. If your profile `cordis.patch.yml`, home patch, or `--patch` overlay targets `style-prompt` entries, remove those entries to avoid unmatched-patch warnings.
3. Confirm that the remaining custom bundles load and that `dsh-plugin-style-prompt` no longer appears in the plugin list or `dsh.profile.bundles`.
