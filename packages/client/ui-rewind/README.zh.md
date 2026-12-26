---
description: "已发送消息的实验性撤回并重新编辑操作，可选恢复本次消息产生的工作区文件改动。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-rewind

[English](README.md) | 中文

<a id="概述"></a>
## 概述

此产品插件在最近 5 条已发送用户消息的 Copy 旁显示撤回操作。确认后会在目标消息之前已完成的前缀处创建一个 `origin: 'rewind'` 的新 Session，归档来源 Session，并把被撤回消息的文本填入子 Session 的输入框。弹窗中的文件改动选项默认不勾选：不勾选时工作区完全不变；勾选时恢复到目标 Turn 开始前的工作区状态，保留更早 Turn 的改动并去掉之后的改动。

## 目录

- [开发备注](#dev-note)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

<a id="dev-note"></a>
## 开发备注

`mount.ts` 在发起撤回前读取标题，因为归档可能移除来源行。撤回成功后，只有 Host 返回 `sourceArchived: false` 时，客户端才另行请求归档。

<a id="model-experience"></a>
## 模型体验

无。此包只渲染浏览器操作并调用 Session Controller 的撤回命令；模型随后读取的继承前缀由 fork 机制和子 Session 自身的日志提供。

#### KV Cache 影响

无；此包既不组装 provider 请求，也不改写已有 Session 的历史。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 只有每个 Turn 的第一条人类用户消息显示操作。steering 消息不显示，因为其文件基线会包含同一 Turn 更早的工作。
- 第一条消息所在的 Turn 没有已完成的前序 Turn，因此不显示撤回操作；命令要求存在已完成前缀。
- V1 只回填文本，不重新创建图片/文件附件。
- 工作区恢复覆盖 git worktree 文件和文件工具捕获；git 覆盖之外的 shell-only 改动、未捕获的 ignored 文件、symlink 和文件 mode 不会恢复。
- 工作区恢复需要目标 Turn 的起点基线，而 Host 只为自身执行过的 Turn 记录该基线。在新进程中恢复的 Session 仍可撤回，但其更早的 Turn 会提示文件恢复不可用。
- 如果 Host 已发布子 Session 后恢复本身失败，弹窗保留失败提示，来源 Session 不会被归档。此时再次确认会从来源再 fork 一次，应直接打开新 Session。
- 撤回不会删除来源 Session；来源会进入归档列表，可从这里恢复。
