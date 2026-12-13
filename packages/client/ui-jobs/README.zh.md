---
description: "会话面板的后台任务：默认显示五行，支持展开输出和二次确认停止。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-jobs

[English](README.md) | 中文

## 概述

会话面板的「后台任务」默认显示当前会话的前五条任务，展开列表可查看其余任务。进行中的任务以及保留了输出的已结束任务支持展开查看输出，收起输出面板即停止订阅。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

通过 web-app 清单加载本插件。它在 order 300 注册[会话面板](../ui-session-panel/README.zh.md#contribute-a-section)分栏 `background-jobs`，位于「子智能体」之后，标题为「后台任务」。任务运行中且面板未显示时，面板开关上的蓝点（`conversation.session.panel.indicator`）会提示这一状态，并向辅助技术说明数量；开关挂载期间它保持该会话的任务列表订阅。在摘要模式（`summary: true`）下，同一个指示器以可见数量代替圆点，统计运行中与正在停止的任务。分区标题显示进行中的任务数。没有可见任务时，整个分区隐藏。

运行中和正在停止的任务按开始时间从新到旧排列，随后是按结束时间从新到旧排列的已结束任务。超过五条时，列表末尾的按钮显示其余任务数。隐藏再打开面板时，当前会话保留展开或收起的选择。折叠后不再显示的行会停止订阅输出。非零退出或被停止的任务显示警告色圆点，失败的任务显示错误色圆点。

按下可观察的行会展开其输出面板，再次按下则收起；同一时间只展开一行。有任务进行中时，已运行时间每秒更新一次；已结束行的相对时间定期刷新。

### 一 job 一行

`ctx.jobs` 镜像的 `job.list` 流是唯一名册：每个 `JobView` 行携带生命周期、时长、实时 `progress` 行或终态 `detail`，以及其保留字节数——进行中的 job，或留有保留输出的已结束 job，就是行可展开的依据。不存在需要 join 的第二份名册。

运行中的 job 行还带一个两击式停止控件，在支持悬停的指针设备上默认隐藏、悬停该行时显示，提示只写「停止」而不带命令：首击武装为纯文字「停止」按钮（桌面端移出该行或失焦时自动复位，触屏 4 秒后自动复位），确认击调用 `ctx.jobs.kill`，行状态经名册流收敛（先保持 `running`，再以 `killed` 进入已结束列表，其 detail 携带 `cancelled by the user`）。kill 被拒绝时显示「无法停止」四秒。该 kill 不在模型的播报台账里认领任何东西，任务的 owner agent 因此照常收到标准完成通知——模型被明确告知用户停止了它的任务，而不是留给它去猜（[参考](../../jobs/tool-jobs/README.zh.md)）。

### 展开的面板

展开可观察的行会从 `ctx.jobs`（由 `dsh-api-job-controller` 安装）打开该 job 的输出观测流，注入内嵌终端面板。面板复制的是命令（不是输出），命令与输出行完整换行，输出在固定高度内滚动而非折叠，且不绘制自己的运行状态点——上方的行承载状态。保留缺口与流中断在面板上方渲染为提示。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内幕——点击展开</summary>

自定义分区优先于同名活动。分区负责五行显示上限，并在会话内保存展开状态。一项 [`sessionPanelActivities`](../ui-session-panel/README.zh.md#session-island) 活动（`id: 'background-jobs'`，`order: 300`）向会话面板提供每条任务的状态、标签、`time`、已结束项 `weight: 0`、停止回调、展开操作与悬停元数据，同时以 keyed 插槽提供会话岛图标（`conversation.session.panel.activity.icon`）、等宽悬停命令预览（`conversation.session.panel.activity.item.details`）以及按需挂载的输出面板（`conversation.session.panel.activity.item.content`）。所有数据经 `ctx.jobs` 到达——组件不持有任何传输状态。名册流跟随 `sessionPanelActivities` 的活跃持有，而 `JobOutputPanel` 仅在对应行展开期间打开该任务的输出观测流。

| 文件 | 角色 |
|---|---|
| [`src/client/JobsSection.tsx`](src/client/JobsSection.tsx) | 任务行、排序、输出与停止操作 |
| [`src/client/JobActivityViews.tsx`](src/client/JobActivityViews.tsx) | 活动投影（`jobActivities`）、等宽悬停命令预览（`JobHoverCommand`）与按需挂载终端输出面板（`JobOutputPanel`） |
| [`src/client/index.ts`](src/client/index.ts) | `sessionPanelActivities` 注册、keyed 活动插槽注册与词典 |
| [`src/client/locales.ts`](src/client/locales.ts) | `job` 命名空间文案（zh 为事实源） |

任务行、停止按钮与其确认胶囊共用会话概览的同一个内部圆角（[嵌套几何规则](../../../docs/ui-radius.zh.md#nested-hover)），面板内部的所有表面因此圆角一致。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [`dsh-api-job-controller`](../../api/job-controller/README.zh.md) —— 行、面板与停止控件背后的 `job.list`、`job.follow` 流、`job.kill` Remote 与 `ctx.jobs` 服务。
- [`dsh-jobs`](../../jobs/jobs/README.zh.md) —— 拥有环与投影语义的注册表契约。
- [`dsh-client-ui-session-panel`](../ui-session-panel/README.zh.md) —— 为本分栏排序、绘制标题并负责滚动的会话面板。
- [`dsh-client-ui-primitives`](../ui-primitives/README.zh.md) —— 面板所配置的 `TerminalBlock` 表面。

-----

<a id="model-experience"></a>
## 模型体验

无。本包为人类渲染宿主观测到的状态与实时输出，不触碰任何提示词、消息、schema、流或工具结果。模型对同一工作的视图仍在 [`dsh-tool-jobs`](../../jobs/tool-jobs/README.zh.md)。

#### KV 缓存影响

无；本包从不组装或发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定当前包约束，不是任务清单。

- **不渲染 channel 标签**——stdout 与 stderr 块拼接为一条流；按 channel 着色是展示层的后续工作。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作语境——点击展开</summary>

无。

</details>
