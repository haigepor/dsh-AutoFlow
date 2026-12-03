---
kind: upgrade-guide
description: "AutoFlow extension sources require the alpha.3 runtime APIs, and MCP reconnect configuration moves to a dedicated entry point."
---

# AutoFlow extension APIs

English | [中文](guide.zh.md)

## Change

AutoFlow's custom bundle sources target DSH `0.2.3-alpha.3` and Node `^24.22.3 || >=26.13.1`. Reusing artifacts built against the preceding carrier can leave plugin routes or Agent tools unavailable. Independent plugin version numbers do not select a compatible carrier by themselves.

MCP reconnect configuration is exported from `@deepseek-ai/dsh-mcp-client/reconnect-policy`, rather than the plugin root. `ReconnectConfig` and `ResolvedReconnectPolicy` remain available as root type exports. The resolver's defaults, accepted fields and refusal behavior stay unchanged.

The Codex adapter uses the runtime's fixed per-image byte targets. `requestImageBudgetCount` defaults to 20 and does not vary with the number of images in a request; the [plugin configuration](../../../../custom-plugins/workspace/dsh-plugin-codex-subscription/README.md#configuration) owns its byte-limit rules.

## Migration

1. Rebuild the carrier and custom bundles from the same checkout with `pnpm install --frozen-lockfile` and `pnpm run build`. Use the matching Node version. Previously published bundle artifacts remain separate releases.
2. Change value imports of `resolveReconnectPolicy` to `@deepseek-ai/dsh-mcp-client/reconnect-policy`. Same-package tests use `src/reconnect-policy.ts`.
3. Update custom tools to the captured registry API, inject both `connection` and `connection.authentication` before calling `connection.admit()` for live Peer admission, and release cold `observeSession()` observations. Read subagent capacity as `running` and `limit`. The [integration record](../../../autoflow-upstream-integration.md) identifies the owning modules and retained AutoFlow behavior.
4. If a profile customizes Codex image budgets, review `requestImageBudgetCount` with its total byte budget. Start an isolated profile and confirm provider editing, MCP connections and batch-worker reuse before replacing a working installation.
