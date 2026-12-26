---
description: "会话概览：紧凑任务进度胶囊、可展开的任务与环境详情，以及统一的标题栏显示开关。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-session-panel

[English](README.md) | 中文

## 概述

`dsh-client-ui-session-panel` 用紧凑的概览胶囊显示当前任务进度与状态提醒。展开胶囊后，可以一起查看任务计划、插件分栏与工作目录。概览默认展开，容器足够宽时停靠在对话旁，较窄时自动隐藏。标题栏的一个按钮控制概览显示或隐藏，展开面板内的一个控件把它收回胶囊。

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

`@deepseek-ai/dsh-web-app` 套件默认加载本包。它的会话标题栏第一个工具按钮控制概览显示或隐藏，并保留当前展开状态。图标按钮的无障碍名称包含状态角标，提示在悬停 500ms 后或键盘聚焦时立即说明操作。

<a id="docking"></a>
### 胶囊与停靠

概览默认展开。点击会话标题或在面板内按 Esc 可收起为 34px 胶囊。计划未完成时，胶囊显示已完成比例与当前步骤，否则显示会话标题。需要处理的提醒优先于运行数量。

Conversation 容器宽度达到 920px 时，展开的概览以 `clamp(264px, 24cqi, 304px)` 停靠。对话正文和输入框统一预留面板宽度加 20px 间距。单行标题优先显示会话标题，缺失时依次使用工作目录名和本地化的概览名称。悬停或聚焦可查看标题和完整路径。

每个分区的标题都是 28px 高的折叠按钮。「环境」默认折叠，其余分区默认展开。当前标签页通过 `sessionStorage` 分别记住各会话的选择。鼠标悬停或键盘聚焦标题时，图标会切换为折叠箭头。触屏设备始终显示箭头。空分区连同标题一起隐藏。内部控件统一使用 `--panel-corner`（8px）。

会话标题与计划、运行活动、项目状态共用一个滚动区域，面板之间相隔 8px。按已保存的分区顺序，从「变更请求」或「环境」开始显示项目状态。空面板自动隐藏。只剩「环境」时，它与会话标题合并显示。展开时，可见面板从上到下依次滑入，收起时顺序相反。开启减少动态效果后会跳过动画。

所有会话正文共用一份隐藏偏好和一份展开偏好。隐藏偏好保存在 `localStorage` 的 `dsh:conversation-task-rail-hidden` 中，布尔值 `true` 与旧数值 `1` 都表示隐藏，默认显示。展开偏好保存在 `dsh.sessionPanel.expanded` 中：`true` 在全部会话展开概览，`false` 让全部会话显示胶囊；早期按会话保存的数组只要含至少一个非空会话 id 就视为展开。因此展开、收起、改变容器宽度或刷新都会作用于所有会话，切换会话时概览呈现与对话宽度保持不变。

容器较窄时，概览自动隐藏，不占用对话宽度。在概览内按 Esc 会收起它；在页面其他位置按 Esc、任何指针按下、模态框、输入法组字或其他程序已处理该键时，它保持展开。Esc 会把焦点移回标题栏按钮。共享的展开状态适用于所有宽度和所有会话：容器变宽时概览重新停靠。

概览属于 Conversation 主体，因此切换对话视图后仍然可用。没有已挂载的 Conversation 主体显示该会话时，标题栏按钮不可用。隐藏概览移除当前聚焦控件时，焦点回到标题栏按钮。子智能体会话既不显示概览也不显示标题栏按钮，其导航由子智能体血缘标题栏与目录承担。

<a id="section-order"></a>
### 分栏顺序

「环境」始终排在最后且不能拖动。用户调整之前，其余分栏按注册的 `order` 排列。拖动分栏标题时，其他分栏前后会显示落点线；指针位于「环境」的任一半区域时，都落在它之前。悬停或键盘聚焦时，拖动柄显示在摘要旁。没有其他可移动分栏显示时，分栏不能拖动。聚焦可移动的标题或拖动柄后，按 Alt+↑ 或 Alt+↓ 可将分区移动一个可见位置。

顺序是所有会话共用的一个偏好，保存在浏览器的 `localStorage` 中，键为 `dsh.sessionPanel.sectionOrder`，值是全部有效分栏（包括当前没有内容的分栏）的 id 组成的 JSON 数组。它属于页面所在的源：换一个浏览器、换一个浏览器配置，或访问另一个主机或端口上的 Web 服务，都从注册顺序开始；顺序不会发送到 Host。用户调整之后才注册的分栏，排在按注册顺序位于它前面的那个分栏之后。

<a id="contribute-a-section"></a>
### 贡献分栏

一个分栏是 `conversation.session.panel.section` 列表中的一次注册：`id` 用于寻址，`order` 决定用户[调整顺序](#section-order)之前的可移动分栏排序，必填的 `label` 提供本地化标题。分栏组件收到 `presentation`（`docked`）与无效果的 `dismissOverlay()`。没有渲染内容时，标题也会隐藏。标题尾部内容注册到同 `id` 的 keyed slot `conversation.session.panel.section.actions`；悬停时拖动图标取代它。没有 label 的分栏会报告到控制台并被省略。内置「环境」分栏使用 `order: 1000`，无论已保存顺序如何都固定末尾。

多个插件共用一个标题时，把行注册到分栏拥有者的行 slot 中。内置「环境」分栏（`id: 'environment'`，`order: 1000`）声明 `conversation.session.panel.environment.row`，其中的行与分栏收到相同的 owner props。其 `environment` 条目（`order: -10`）是第一行：一个立方体图标，加上列出本会话的工作区的标题。带有首次使用时自动标题的工作区，按读者的语言显示为默认工作区的名称。悬停 500ms 后出现的提示写明**工作区环境**和这个标题。`useWorkspaceAccess(workspaceId, 'workspace/rename')` 回答 true 时，行末是**编辑工作区**按钮，经 `ctx.uiWorkspace.editProject` 打开该工作区的编辑工作区对话框。这个按钮始终显示；在有悬停指针的设备上，其他行的「更多」按钮只在悬停或键盘聚焦时显示。只有 `uiWorkspace` 服务可用时才注册这个条目；没有工作区列出本会话时，它不渲染任何内容。

`project` 条目（`order: 0`）用一行显示会话的主目录：会话创建时所在的目录，因此工作目录移到 worktree 的会话显示的是它开始时所在的目录。会话列表中没有该会话的目录时，该行依次取 `workingDirectory` 投影记录的当前目录、列出本会话的工作区目录。该行先显示目录名，再以三级文字色显示父目录，放不下时以省略号截断；悬停 500ms 后出现的提示写明**主目录**并给出完整路径。两处都把宿主家目录缩写为 `~`。右键该行或点其名为**主目录操作**的「更多」按钮，会打开针对该目录的共享 `directory` 上下文菜单。列出本会话的工作区的已保存环境里还有其余目录时，该行在父目录的位置显示它们的数量（如 **+2**，用的是活动分栏标题旁数量的 badge），整行是一个按钮：点一下把这些目录列为它下方挂在树状连线上的行，再点一下收起。连线从主目录图标下方沿这些行向下延伸，在最后一行拐向该行。这些行的写法和单目录行相同，提示里写**目录**，并带各自目录的 `directory` 上下文菜单。Host 报告不可用的目录（不存在，或者不是文件夹）显示警告三角，并在父目录的位置显示提醒色的**不可用** badge，主目录行上它在数量之前；它的提示写**主目录不可用**或**目录不可用**。其余目录里有不可用的时，数量的 badge 换成提醒色，按钮的无障碍名称写明有几个不可用。在读者点这一行之前，列表只在其余目录里有不可用的时展开，所以 Host 的答案会把它打开，目录回来后又把它收起；从第一次点击起以读者的选择为准，直到该行重新挂载，跨挂载不记忆。Host 不监视目录：可以调用 `workspace/checkResources` 的读者在这些行挂载、目录列表变化、窗口重新获得焦点时，通过 `ctx.workspaces.checkResources` 询问所显示的目录。条目经自己注入的 hook 从 `ctx.workspaces.environments` 和 `ctx.workspaces.unavailableDirectories` 读取环境和不可用的目录；组合里没有这项服务时只显示主目录，不带标签。forge 套件在 order 20 与 30 处添加检出行与本地变更行。拥有共享分栏的插件用同样方式声明自己的行 slot。

Component Factory `conversation.session.panel.indicators` 为标题栏按钮和胶囊渲染 `conversation.session.panel.indicator` 列表。各贡献收到 `panelShown`，胶囊还传入 `summary: true`。在标题栏，各贡献共用 6×6px 角标区域，并用视觉隐藏的状态文字组成按钮名称。摘要模式下，用标有 `data-panel-summary="running"` 或 `data-panel-summary="attention"` 的根 `span` 渲染紧凑可见状态文字。胶囊优先显示提醒，否则仅显示第一条运行摘要，空内容保持隐藏。没有状态需要报告，或展开面板已经提供相同信息时，返回 `null`。

标题栏角标按 `order` 升序叠放。「子智能体」（`10`）与「后台任务」（`20`）报告运行中的工作。forge 提醒角标（`100`）在变更请求需要处理时使用警告色，面板展开时也保留。

<a id="session-island"></a>

<a id="session-activities-and-the-session-island"></a>
### 会话活动与会话岛

`ctx.sessionPanelActivities.register(activity)` 注册一个活动分栏，返回供 `ctx.effect` 使用的释放函数。注册时不允许重复 id。普通分栏和活动分栏的 id 相同时只显示一个。会话岛快照统计进行中的工作，标题栏保留紧凑角标。条目状态如下：

| 状态 | 活动 |
|---|---|
| `running` | 正在运行 |
| `attention` | 需要人工关注或处理 |
| `waiting` | 正在等待触发条件、依赖或计划 |
| `done` | 已正常完成或执行完毕 |
| `failed` | 以失败结束 |
| `canceled` | 已取消或应要求停止 |
| `inactive` | 空闲或尚未开始：既不在运行，也不在等待 |

各行共享同一外观，但不共享组件。分栏的组件或「环境」分栏的行条目自己写行的标记并标出各个部分，由面板的样式表统一排版，因此不同包的图标、文字与尾部区域对齐，而行里放什么由各包自己决定。

| 标记 | 部分 |
|---|---|
| `data-session-panel-row` | 行：占 28px 一行。带操作或菜单的行在悬停时以及其菜单打开期间整行高亮。 |
| `data-row-part="body"` | 图标与文字。用 `<button>` 作为 body 时，它就是这一行的操作，点击区域覆盖整行；尾部区域与菜单仍是位于其上的独立控件。可见文字不足以说明操作时，给按钮一个以可见文字开头的 `aria-label`。 |
| `data-row-part="icon"` | body 内的 16px 装饰图标，沿用行文字颜色；需标记 `aria-hidden`。 |
| `data-row-part="content"` | body 内的单行文字，溢出时以省略号截断。 |
| `data-row-part="lines"` | 两行的行里，body 内包住 content 与 detail 的容器。 |
| `data-row-part="detail"` | content 下方的第二行，使用较小的三级文字并以省略号截断，例如某个状态的后果或要运行的命令。行变为两行：图标留在第一行旁，尾部区域与菜单在整行上居中。 |
| `data-row-part="trailing"` | body 之后的数值或控件。 |
| `data-row-part="menu"` | 行操作（例如「更多」按钮），位于 16px 宽的一列，中心距行末端 14px。其中的普通 `button` 有 24px 点击区和三级文字色图标，悬停时图标变深、没有底色，因此不需要自己的 tooltip。鼠标悬停在行上、焦点在行内或其菜单打开时显示，没有悬停能力的设备上始终显示。 |

行没有的部分就不要写：有 `<button>` body 或菜单部分的行才会高亮。没有渲染任何内容的菜单部分（例如目标没有菜单项时的共享菜单按钮）视同不存在：不占位置，行也不会因它高亮。每条针对某个部分的规则只有一个类的优先级，因此行自己的类可以调整它。

列表可能很长的分栏会把它收起：只显示列表（或列表里每个分组）的前五行，然后以收起控件作为最后一行，用来显示其余的行或再次收起。只有这样做能收起两行及以上时才收起，因为控件自己也占一行；列表按顺序排列，使被收起的是最不需要看的行。插件把这个控件作为 Component Factory `conversation.session.panel.fold` 提供：`renderFactorySlot('conversation.session.panel.fold', { expanded, label, name, onToggle })` 渲染一个标记为 `data-session-panel-row="fold"` 的行，body 就是按钮，使用分栏计数的 12px 三级文字，图标列里是 14px 的箭头，还有行被收起时朝下，全部显示后朝上。`label` 是当前状态的可见文字，例如「显示其余 14 个」或「收起」；`name` 是无障碍名称，以 `label` 开头并说明列表里是什么。收起状态由分栏保存，显示哪些行也由分栏决定；在注册上声明 store 可以让这个选择在面板隐藏期间保留。

单行显示会截断名称，或放不下负责人、状态、度量的行，把这些内容放进悬停卡片。插件把卡片内容作为 Component Factory `conversation.session.panel.details` 提供：用 `HoverCard`（传入 `side="start" gap={16} surface="theme"`，使其以应用的浅色或深色主题底面打开在面板左侧 8px 处）包住行，并把 `renderFactorySlot('conversation.session.panel.details', { title, status, lines, facts })` 作为它的 `content`。所有属性都是可选的数据，按该顺序渲染。`title` 是行的完整名称，可以换行；名称可能很长（例如命令）而行自己的视图会完整显示它时，不要传。`status` 包含可选的 `StateDot` `state`、状态文字 `label` 与可选时间 `time`。`lines` 是负责人等次要描述行，每行最多显示六行。`facts` 是排在一行里的用量度量，每种 `kind` 最多一个：`tokens` 前面是数据库图标，`duration`（仅在已结束活动中显示）前面是时钟图标，各带自己的 `label`。卡片内容使用应用的主题文字 token，随浅色和深色主题切换。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内幕——点击展开</summary>

概览占据 `conversation.body.rail`，其子 slot `conversation.body.overlay` 把任务计划放在分栏列表之前。共享角标 Factory 拥有状态贡献，使标题栏和胶囊可以渲染它们而不会重复声明同一 slot。插件持有隐藏状态、每个会话的展开状态与 CSS 探针观察；组件通过注入的 hooks 接收这些数据源。

容器查询在停靠断点处把隐藏探针从 0px 改为 1px，`ResizeObserver` 只报告这项判断。每个面板读取自己的探针，标题栏读取该会话任一实例是否可以停靠。卸载会断开观察器并移除报告，迟到的报告无法重新创建已卸载的探针。

只有主动激活胶囊才会展开概览，并作用于所有会话。各探针的宽度决定展开的概览是停靠还是隐藏；挂载、卸载与宽度变化都不改变展开选择，因此切换会话后共享状态与任务栏预留都保持不变。收起控件与概览内的 Esc 会收起概览。Conversation 主体统一负责正文与输入框的任务栏预留。

面板将自定义分栏插槽的实时注册（`entriesOfSlot`，因此同 `id` 且优先级更高的注册会替换已发布的分栏）与已注册的 `sessionPanelActivities` 活动合并投影为 `{ id, label, kind }` 条目，并按用户保存的顺序排列，只在台账版本、已注册活动、语言版本或该顺序变化时重新计算。自定义分栏用 `renderSlot(..., { only: id })` 渲染，正文为空时由 CSS 隐藏（即使还留有空的 [list 行根](../../../docs/subsystems/slots.zh.md#list-item-roots)；「环境」分栏的所有行都未渲染内容时同样隐藏）。活动分栏为空时直接省略，非空时由 `ActivitySection` 统一渲染。

`sessionPanelActivities` 服务保存已注册的活动，并为每个由已挂载开关或面板保持的 Session 保存从各活动快照最近一次读出的列表，并在首次观察时补齐回退时间戳。保持按 Session 计数，因此同一 Session 的多个已挂载视图对每项活动只共用一次 `observe` 调用与订阅；某项活动在 Session 被保持期间注册或离开时，只订阅或取消订阅它自己。会话岛的快照在读取时由这些列表推导，在某个部分的标题或数量变化之前保持同一引用，因此不改变数量的状态变化不会引起重绘。

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 字典、`sessionPanelActivities` 服务、开关、面板、「环境」分栏及其环境行与主目录行 |
| [`src/client/slots.ts`](src/client/slots.ts) | Slot 声明与组件 props |
| [`src/client/visibility.ts`](src/client/visibility.ts) | 呈现方式、共享隐藏与展开状态、停靠探针与每个会话的停靠空间 |
| [`src/client/sections.ts`](src/client/sections.ts) | 分栏名单与持久化的用户顺序，「环境」固定末尾 |
| [`src/client/SessionPanel.tsx`](src/client/SessionPanel.tsx) | 面板、停靠探针、分栏标题及其拖动排序，以及 Esc 处理 |
| [`src/client/ActivitySection.tsx`](src/client/ActivitySection.tsx) | 统一实时活动列表渲染、按权重自动折叠选择、自动计时、停止确认，以及悬停、抽屉与行尾控件接线 |
| [`src/client/ActivitySection.module.css`](src/client/ActivitySection.module.css) | 活动行排版、停止胶囊显隐、行尾控件列、折叠切换对齐与展开内容间距 |
| [`src/client/ActivityStatusIcon.tsx`](src/client/ActivityStatusIcon.tsx) | 七态活动状态图标组件（`running`、`attention`、`waiting`、`done`、`failed`、`canceled`、`inactive`） |
| [`src/client/ActivityStatusIcon.module.css`](src/client/ActivityStatusIcon.module.css) | 语义状态图标颜色 |
| [`src/client/SessionPanelToggle.tsx`](src/client/SessionPanelToggle.tsx) | 标题栏显示控件与角标 |
| [`src/client/glow.ts`](src/client/glow.ts) | 边框光晕的圆角矩形轨迹、缩放重映射与 Web Animation 控制器 |
| [`src/client/activities.ts`](src/client/activities.ts) | `sessionPanelActivities` 服务、结构去重、回退时间戳与按会话条目缓存 |
| [`src/client/island.ts`](src/client/island.ts) | 按分栏顺序推导的会话岛快照与引用稳定的进行中计数 |
| [`src/client/SessionPanel.module.css`](src/client/SessionPanel.module.css) | 胶囊与面板几何、停靠探针及带标记的行规则 |
| [`src/client/ProjectRow.tsx`](src/client/ProjectRow.tsx) | 主目录行 |
| [`src/client/ProjectEnvironmentRow.tsx`](src/client/ProjectEnvironmentRow.tsx) | 环境行：工作区名称和编辑工作区按钮 |
| [`src/client/PanelFold.tsx`](src/client/PanelFold.tsx) | 被收起自定义列表的收起控件，以 Component Factory 提供 |
| [`src/client/PanelDetails.tsx`](src/client/PanelDetails.tsx) | 行的悬停卡片里的详情，以 Component Factory 提供 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Web Client Slots](../../../docs/subsystems/slots.zh.md)——分栏依赖的 list、keyed 与 owner props 语义。
- [`dsh-client-ui-chat`](../ui-chat/README.zh.md#scroll-ownership)——正文滚动与输入框的归属。
- [`dsh-client-ui-conversation`](../ui-conversation/README.zh.md)——会话标题栏工具区、主体任务栏与共享布局预留。
- [`dsh-client-ui-primitives`](../ui-primitives/README.zh.md#component-catalog)——`Button`、`Tooltip`、图标，以及模态层与输入法组合的判断。
- [`dsh-client-ui-workspace`](../ui-workspace/README.zh.md#workspace-folders)——环境行的按钮打开的编辑工作区对话框。

-----

<a id="model-experience"></a>
## 模型体验

无。本包为用户展示客户端已有的信息，不涉及任何 prompt、消息、schema、流或工具结果。

#### KV 缓存影响

无；本包从不组装或发送模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

以下限制定义的是当前包的约束，而非任务待办清单。

- **窄容器隐藏概览**——低于 920px 停靠断点时，概览隐藏，标题栏按钮不可用。
- **没有运行环境行**——客户端没有区分本机、SSH 主机或沙箱模式的会话级信息，因此「环境」分栏只显示工作目录。
- **工作区的其余目录在这里只读**——「环境」分栏把它们列在主目录行之后，并带目录菜单；添加、移除和调整顺序在该工作区的编辑工作区对话框里进行。
- **目录是否可用靠询问，不靠监视**——**不可用**标签反映 Host 最近一次的答案，在这些行挂载、目录列表变化或窗口重新获得焦点时取得。
- **不能隐藏分栏**——所有有内容的分栏都会显示；用户可以调整分栏顺序，但不能隐藏某个分栏。
- **调整顺序需要鼠标**——拖动使用浏览器的拖放，触摸不会触发拖放，面板也不提供用键盘调整顺序的方式。
- **分栏顺序只保存在一个浏览器里**——它存放在 `localStorage` 中，不会随用户到另一个浏览器或设备。
- **显示偏好只保存在一个浏览器里**——隐藏偏好与已展开的会话 id 都不会随用户到另一个浏览器或设备。
- **展开概览共享同一状态**——每个挂载的概览都读取共享的展开状态。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作语境——点击展开</summary>

无。

</details>
