---
kind: upgrade-guide
description: "AutoFlow 扩展源码要求 alpha.3 运行时 API，MCP 重连配置改用独立入口。"
---

# AutoFlow 扩展 API

[English](guide.md) | 中文

## 变更

AutoFlow 的自定义组合包源码面向 DSH `0.2.3-alpha.3` 和 Node `^24.22.3 || >=26.13.1`。复用基于上一宿主构建的产物，可能使插件路由或 Agent 工具不可用。独立插件版本号本身不决定宿主兼容性。

MCP 重连配置从 `@deepseek-ai/dsh-mcp-client/reconnect-policy` 导出，不再从插件根入口导出。`ReconnectConfig` 和 `ResolvedReconnectPolicy` 仍可作为根入口类型导入。解析器的默认值、接受字段和拒绝行为不变。

Codex 适配器使用运行时固定的单图字节目标。`requestImageBudgetCount` 默认为 20，不随单次请求中的图片数量变化；字节限制规则由[插件配置](../../../../custom-plugins/workspace/dsh-plugin-codex-subscription/README.zh.md#configuration)说明。

## 迁移

1. 使用匹配的 Node 版本，在同一检出中通过 `pnpm install --frozen-lockfile` 和 `pnpm run build` 重新构建宿主及自定义组合包。此前已发布的组合包产物仍属于各自的独立发布。
2. 将 `resolveReconnectPolicy` 的值导入改为 `@deepseek-ai/dsh-mcp-client/reconnect-policy`。同包测试使用 `src/reconnect-policy.ts`。
3. 自定义工具迁移到按步骤捕获的注册表 API，注入 `connection` 与 `connection.authentication` 后，通过 `connection.admit()` 获取存活 Peer 的准入结果，并释放冷会话的 `observeSession()` 观察。子智能体并发状态改读 `running` 和 `limit`。[集成记录](../../../autoflow-upstream-integration.zh.md)列出负责模块及保留的 AutoFlow 行为。
4. 若 profile 自定义了 Codex 图片预算，结合总字节预算检查 `requestImageBudgetCount`。先在隔离 profile 中确认提供商编辑、MCP 连接及批次工作线程复用，再替换正在使用的安装。
