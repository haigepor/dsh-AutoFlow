---
kind: upgrade-guide
description: "TeamService 的默认值现为实时引用，新会话默认值与已有会话的开关分别设置。"
---

# 新 Session 的 Team 模式

[English](guide.md) | 中文

## 变更

在 AutoFlow 中，模型与推理等级菜单只改变当前会话树的模式。新根会话使用独立设置 `agent-team.defaultEnabled`，修改该设置不影响已有会话。

`TeamService.Config(raw)` 返回的已解析配置中，`defaultEnabled` 现在是实时引用。`ctx.plugin(TeamService, config)` 和 `new TeamService(ctx, config)` 仍接受原始配置，其中 `defaultEnabled?: boolean` 保持不变。

## 迁移

1. 在**设置 → 通用设置**中设置**新会话默认开启团队模式**。
2. 切换已有根会话的团队模式，再新建根会话。新会话应采用通用设置中的默认值。
3. 若使用 `ConstructorParameters<typeof TeamService>[1]` 表示原始输入类型，请改用 `@deepseek-ai/dsh-agent-team` 导出的 `Config`。
4. 对于 `const resolved = TeamService.Config(raw)`，让 TypeScript 推断类型，或使用 `ReturnType<typeof TeamService.Config>`。调用 `resolved.defaultEnabled.get()` 读取当前布尔值。
