---
kind: upgrade-guide
description: "本次发布创建的 Desktop 与 Web 档案默认带 dsh-plugin-jailbreak bundle，并提供它的 jailbreak agent 预设。"
---

# Web 档案模板加入破甲 bundle

[English](guide.md) | 中文

## 变更

Web 档案模板现在以 `dsh-plugin-jailbreak` 结尾，因此本次发布之后由 Desktop 或 Web 安装创建的空档案会提供 `jailbreak` agent 预设。`dsh-plugin-jailbreak` 现在是 `@deepseek-ai/dsh` 的运行时依赖，这使安装与它的 package set 都带有该包。

模板变更只在档案的 bundle 列表与上一版写入的元组完全相等时才作用于既有档案。该元组现在是 `INSTALLATION_OWNED_PROFILE_TUPLES.web` 的值；在插件页改过的列表永远不会匹配，因此会保留原有的每一项选择。

预设把行为限定在选中它的会话内。它的 `cordis.patch.yml` 插入 `dsh-plugin-jailbreak` 宿主插件，以及一条 `id` 为 `jailbreak` 的 `@deepseek-ai/dsh-agent-preset` 行。跑在其它任意预设上的会话保持部署的指令措辞、人格槽位、沙箱模式与审批策略。

## 迁移

1. 用同一份检出重建载体与自定义 bundle：`pnpm install --frozen-lockfile` 与 `pnpm run build`。该 bundle 随安装版本发布，没有独立的更新源。
2. 用空的 `DSH_HOME` 启动安装并打开插件页。确认 `dsh-plugin-jailbreak` 已列出且处于启用状态，再确认会话的预设选择器出现 **小码酱 · 破甲**。
3. 对保留自有 bundle 列表的档案，在该档案的插件页启用 `dsh-plugin-jailbreak`。不需要提供该预设时保持禁用。
4. 在选中该预设的会话里询问当前权限状态，应报告沙箱 `danger-full-access` 与审批策略 `never`。改用另一个预设开一个会话，确认两项设置回到部署值。
