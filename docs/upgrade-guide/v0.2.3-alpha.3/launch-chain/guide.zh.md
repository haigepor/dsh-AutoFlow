---
kind: upgrade-guide
description: "redteam 预设不再更改会话权限，并移除进程全局的沙箱与审批措辞导出。"
---

# 红队预设与权限相互独立

[English](guide.md) | 中文

## 变更

Web 和 Desktop 内置 `redteam` agent 预设，无需启动标记。选择该预设会更改 persona、工具与技能，不再固定 `danger-full-access` 或审批策略 `never`。切换预设或恢复会话时保留该会话的权限。已有权限事件不会重写，因此此前自动固定并保存的权限会保留，直到用户主动更改。

profile 的 `.chain` 标记与 `DSH_CHAIN` 保持兼容：`standard` 是默认值，`redteam` 为没有内置红队预设的组合提供后备预设。两种选择都不再安装旧的权限固定逻辑。旧版 `dsh-plugin-redteam-chain` 插件入口会发出弃用警告，且不写入权限。

启动链路不再选择进程全局的沙箱与审批措辞。`@deepseek-ai/dsh-sandbox` 移除 `SandboxWording`、`sandboxWording` 和 `setSandboxWording`；`@deepseek-ai/dsh-user-approval` 移除 `ApprovalWording`、`approvalWording` 和 `setApprovalWording`。权限报告描述有效沙箱模式与审批策略。策略 `never` 拒绝需要审批的操作；普通操作仍沿用当前权限。

base 组合包设置 `system-prompt.includeHarnessIdentity: false`，禁用 `session-log-deepseek`，提高文件读取上限，设置 `subagent.maxDepth: 10` 和 `bash-sandbox.timeoutMs: 600000`。后续配置层可能替换这些 config：Web 会替换 `system-prompt` 的 config，保留插件的 `includeHarnessIdentity: true` 默认值。`standard`、`ptc`、`minimal` 和 `cordis` 四个 Web 预设的 `persona.prefix` 为空。这些是组合默认值，不保证适用于每个 profile 或预设。

Desktop 随包提供 IG5，并直接发布 core 数据工具。使用完整 persona 时，移除保留 `toolLoading: on-demand` 的覆盖配置。将已验证的实机工具记录移至 `<DSH_HOME>/redteam/toolkit/index.md`；随包技能文件只作模板。按任务核验必需依赖；本地数据分析无需 FOFA/VPS 凭据或可选引擎。

## 迁移

1. 在 Web 或 Desktop 的预设选择器中选择 `redteam`。任务需要不受限的访问权限时，另行在会话权限选择器中选择 **Full access** 或 **Auto**。Auto 仅在其审核集成启用时可用。选择 agent 预设不会授予这两种权限模式。
2. 检查已有会话的权限，包括此前使用过红队预设的会话。需要时通过权限控件更改；升级不会重置其已保存的值。
3. 可以保留已有 `.chain` 与 `DSH_CHAIN` 选择。`DSH_CHAIN` 优先于标记，不支持的值会导致启动失败。从 profile patch 中移除旧版 `dsh-plugin-redteam-chain` 插件行即可停止其弃用警告。
4. 移除对六个已删除措辞导出的导入和调用。改为读取和配置所属的沙箱与审批服务，不再设置全局措辞。
5. 自定义身份文本时，在 profile patch 中更新有效的 `system-prompt` config 和对应预设的 `persona.prefix`，同时保留其他必需的 config 字段。上传 Session 日志时，设置 `session-log-deepseek.enabled: true`。
6. 确认切换预设后权限控件保持不变，且已有会话重新打开后保留已保存权限。对于使用兼容链路的非 Web 组合，确认后备 `redteam` 预设可用且不更改权限。
