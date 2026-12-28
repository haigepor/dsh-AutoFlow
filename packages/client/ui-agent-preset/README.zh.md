---
description: "在 Web 中选择 Agent preset 和新任务默认值，查看各模式的说明与声明的配置。创建与修改引导至创造模式。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-agent-preset

[English](README.md) | 中文

## 概述

在设置页中，本分区使用共用的 26px 主标题、36px 行高、600 字重与 24px 标题间距。主标题不展示装饰图标或介绍文字，设置项的说明和操作仍保留。外壳提供左右相等的留白与 24px 顶部间距。

在 Web 中选择 Agent preset 和新任务默认值，查看各模式的说明与声明的配置。创建与修改引导至创造模式。

模式说明正文使用 13px 字号，辅助文案为 12px，示例标题为 15px。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

设置页以无边框双列紧凑列表显示内置与自定义预设分组（左侧为 48×48 固定配方 `AgentAvatar`，右侧显示名称、等宽 `id`、轻量「默认」/状态标签与两行描述；宽度在 620px 及以下时收起为单列）；没有 preset 的分组不显示，但自定义分组保留创造入口。描述最多显示两行，溢出时悬停显示全文。点击任意预设进入页内详情视图（`PresetDetailView`），统一收纳 64×64 头像、完整描述、切换默认（「设为新任务默认」）、`cordis` 的「进入创造模式对话」、失败预设诊断、模式帮助标签页（「模式说明」、「如何使用」）以及使用共享 `CodeBlock` 的只读高亮 YAML 查看器（带行号、换行切换与一键复制），不再使用独立模态框。按 Escape 或点击面包屑返回列表并恢复焦点；离开设置页会清空查看器，迟到的读取结果不会重新打开它。本页不编辑任何内容：创造入口启动创造模式任务，以 bundle 形式创建或覆盖 preset，仅当 `cordis` preset 在列表中且存在会话流程时提供。

模式菜单默认显示可用的标准模式、PTC 模式和红队模式。点击**更多模式**可展开其余选项。关闭菜单后列表自动收起，按钮仍显示当前模式。

关闭通用设置中的代码工作工具后，新会话选择器和设置页列表提供标准、创造、聊天模式和自定义预设；开启后还提供 PTC 和极简模式。两种状态下均保留默认值选择和创造入口。选择健康定义作为默认值也会同步当前新任务页面的空白会话。创造入口先关闭设置页，再打开使用 `cordis` preset 的对话；从其他面板进入设置页时也能进入该对话。

在详情页点击「设为新任务默认」后，列表和详情视图同步显示「切换中…」。设置写入成功后即更新默认状态，无需等待列表刷新。随后核对列表，再同步操作开始时捕获的空白会话；较早的读取不能覆盖已确认的写入。选择操作在这些步骤结束前保持忙碌，失败时显示错误，不把未确认的写入标记为已保存。

首次读取列表时显示四条紧凑骨架行，复用双列网格并保留真实页面标题，通过 `aria-busy` 和状态文案提示加载。刷新时保留现有条目，读取失败显示诊断和重试操作。读取结束立即退出骨架屏，减少动画偏好下关闭明暗脉动。

已知内置预设在 `PresetDetailView` 内通过带滑动指示线的下划线页签（`SegmentedTabs variant="underline"`）提供只读模式说明与使用示例，并将详情页阅读宽度限制在 880px 内；其中模式说明采用通栏导语框与细线分隔的双列章节（宽度 620px 及以下收起为单列），使用示例采用无外框嵌套的单层提示词气泡并支持逐项复制。打开时仅渲染当前标签页的 Markdown，其余页签首次访问时渲染并保留节点与滚动位置。查看帮助或 YAML 不会改变新任务默认值。指南文案与示例归本包所有。

启用 AFP bundle 后，AFP 策展助手会出现在内置分组和两个对话模式菜单中，配有手持相机造型的固定 Humation 头像、模式说明与使用示例。用户提供名称的覆盖预设仍使用自有文案并归入自定义分组。

列表和详情视图均使用 `@humation/assets-humation-1`（经由 `AgentAvatar` 渲染）的固定角色配方、`rounded-square` 圆角底框与统一主题色板，使 Agent 预设在视觉上明显区别于随机种子的子代理头像。列表项无边框、无选中背景框、无单选框，悬停高光与表面配色跟随当前主题 token。

在桌面端，模式选择器中的直接选择切换到另一个内置 preset 时，可选的[产品埋点](../product-analytics/README.zh.md)服务会收到 `agent_preset_switch`：未绑定 Session 的选择在暂存给下一个 Session 时计入，已绑定 Session 的选择在 Host 应用后计入。事件携带按 preset id 映射的来源与目标类别（`cordis` 记为 `creator`；`ptc`、`minimal`、`standard` 保持原 id；其他 id 记为 `other`），以及选择时已知的代码工作工具设置。选择自定义目标、被拒绝的选择、Host 最终落在其他 preset 的选择、默认值修改及其空白 Session 同步均不报告；来源模式或代码工作工具设置未知时做出的选择同样不报告。不采集自定义 preset 的 id 和名称。

会话标题旁的预设名称可点击切换当前 Session。选择会等待当前轮结束，再改变后续请求使用的工具和提示词，保留对话历史及新任务默认值。等待期间显示「切换中…」；拒绝时保留已记录的预设，并通过 Toast 说明原因。窄会话区域也保留此菜单。

并列预设的说明从标题下方相同距离开始。较短说明将剩余空间留在下方，卡片页尾保持对齐，不将说明单独垂直居中。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

`agentPresets/list` 提供列表并标记当前默认值，`agentPresets/read` 为查看器提供一条声明的 YAML；默认值的修改写入 `agent-preset-registry` settings 命名空间。在「设置 → Agent 预设」中选择「顶部显示」或「对话框显示」，即可移动已开始会话的切换入口。位置保存在当前客户端，不会改变默认预设。切换器使用会话记录的预设标识。连接重置和设置更新会刷新列表。插件集成可在发送前等待 `uiAgentPresets.select(sessionId, preset)`；会话已离开主区时会拒绝操作，不把选择暂存给另一个对话。 读取列表失败时，`agentPresets/label` 仍可为已记录的 preset 提供本地化名称。

`CreatePluginMenuItem` 使用共享的预设列表 store，向 `plugins.add.actions` 贡献菜单项。选择时先调用页面传入的 `onDismiss()`，再调用与设置页 `creatorDraft` 相同的 `startCreatorDraft` 回调。该回调通过 `AgentPresetSeatController` 暂存 `cordis`（主区空白 Session 列出其他 preset 时不暂存，因为导航会打开另一个空白 Session，原空白 Session 保持不变），再通过显式保留草稿并传入 `agentPreset: 'cordis'` 的 `uiWorkspace.startSession` 调用打开任务，由 Host 以创造模式组合被复用的空白 Session 或新 Session；没有目标工作区时，暂存选择在 Session 绑定可用时应用。暂存选择应用后即清除。代码工作工具开启或关闭时均使用同一个选择器和选择 store，`AgentPresetSeat` 通过共享的 `Toast` 组件显示拒绝原因。

`AgentPresetSeatController.select()` 与 `apply()` 返回本次尝试的结果：Host 提交暂存 preset 时为 `applied`；没有当前 Session 时为 `staged`；忙碌、没有暂存选择、Session 的 preset 已固定或已使用该 preset，或 Host 最终落在其他 preset 时为 `unchanged`；Host 拒绝时为携带原始原因的 `refused`。已开始的 Session 不接收暂存选择，因为它指的是下一个新 Session 的 preset；在 preset 仍可更换的已开始 Session 上做的选择直接交给 Host。选择器注入的 `select` 根据该结果报告 `agent_preset_switch`，并且只返回拒绝原因。

</details>

<a id="further-exploration"></a>
## 延伸阅读

- [Scope](../../core/scope/README.zh.md) — 注册隔离。
- [Agent](../../core/agent/README.zh.md) — 会话运行时。
- [Cordis](../../../docs/cordis-primer.zh.md) — 插件配置与生命周期。

<a id="model-experience"></a>
## 模型体验

通过选定的 preset 间接影响模型，其插件拥有模型可见能力。

#### KV Cache effect

会话内切换会改变下一次请求使用的工具和提示词；新任务默认值影响之后创建的 Session。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- Web 不创建也不编辑 preset：配置查看器是只读的；通过创造模式安装的 bundle 声明新 preset，或按行 id 覆盖内置 preset，覆盖会替换整个子插件列表。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
