---
kind: upgrade-guide
description: "The built-in DeepSeek API route now starts disabled and serves no models until enabled."
---

# DeepSeek API route starts disabled

English | [中文](guide.zh.md)

## Change

The built-in DeepSeek API route (`deepseek-official`, mounted by `@deepseek-ai/dsh-llm-deepseek-api-key`) now starts disabled. While disabled it advertises no models, so the composer offers none from this route and model calls are refused. The Models page still lists the provider and exposes an Enable action.

The route is controlled by the `enabled` key in the `llm-deepseek` settings section. It defaults to `true` for a standalone mount, while the shipped base bundle sets `enabled: false`; upgrade users therefore see the route disabled until they enable it. DeepSeek Account (`deepseek-account`) and third-party providers are unaffected.

## Migration

1. Open **Settings → Models → Providers** and find the **DeepSeek API** card.
2. Select **Enable** if you use this route. The card changes to its configured or missing-credential state, and its models rejoin the model directory.
3. Alternatively, set the key in your profile configuration and reload:

   ```yaml
   - id: llm-deepseek
     config:
       enabled: true
   ```

4. Confirm that the route's models appear in **Settings → Models → 模型目录** and in the composer's model picker.
5. To stop serving the route again, select **Disable** on the provider card or set `enabled: false`.
