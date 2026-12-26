---
kind: upgrade-guide
description: "TeamService now exposes a live default, configured separately from the switch for an existing Session."
---

# Team mode for new Sessions

English | [中文](guide.zh.md)

## Change

In AutoFlow the model and reasoning menu changes only the current Session tree. The default for new root Sessions is now a separate setting, `agent-team.defaultEnabled`. Existing Sessions keep their mode when that default changes.

The configuration returned by `TeamService.Config(raw)` now holds a live `defaultEnabled` reference. Both `ctx.plugin(TeamService, config)` and `new TeamService(ctx, config)` still accept raw configuration with `defaultEnabled?: boolean`.

## Migration

1. In **Settings → General**, set **Start new sessions in team mode** to your preferred default.
2. Change the switch in an existing root Session and create a new one. The new Session follows the saved default.
3. For raw input, replace `ConstructorParameters<typeof TeamService>[1]` with `Config` from `@deepseek-ai/dsh-agent-team`.
4. For `const resolved = TeamService.Config(raw)`, let TypeScript infer the type or use `ReturnType<typeof TeamService.Config>`. Read the current boolean with `resolved.defaultEnabled.get()`.
