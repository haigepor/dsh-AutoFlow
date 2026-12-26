---
description: "Web GUI 的模型选择：/model 弹窗与 composer 模型位共用一份按提供方分组的会话级目录；供模型路由的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-model-selection

[English](README.md) | 中文

桌面端和 Web 交互遵循[产品采集策略](../product-analytics/README.zh.md)。

## 概述

Web GUI 允许用户通过 `/model` 弹窗或 composer 模型控件切换既有会话使用的模型与推理（reasoning）强度。两个界面呈现同一组按提供方分组的选择；所选模型决定可用的推理强度名称与默认值。本地可继续子代理也提供两个控件，不改变父代理或用户默认值。完整选择从下一次请求开始生效；运行中的步骤保留其启动时的模型与推理强度。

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

DeepSeek 账号和 API Key 路由显示为独立提供方分组，各自展示相同的已配置模型目录。

所选路由不在目录中时，按钮显示“请选择模型”并隐藏思考强度。目录为空时，菜单通过状态区域提示用户。

与 `ui-conversation` 和命令包一起挂载本插件。输入栏打开的菜单同时显示提供商筛选、可搜索的模型列表和当前模型设置。窄屏下列表位于设置上方。`/model` 命令在独立弹窗中打开同一目录。

桌面浏览器打开菜单时聚焦搜索框。移动端优先聚焦模型行，避免弹出软键盘。上下键移动高亮，搜索框中按 Enter 选定，Escape 关闭菜单。鼠标点击在松开时生效，选定后菜单保持打开，方便继续调整。

### 模型与推理强度

搜索覆盖所有提供商，匹配模型名称、ID、描述及提供商名称或 ID。星标按提供商与模型 ID 组合保存在当前浏览器。有可用的收藏时优先打开收藏列表，否则显示当前或首个可用提供商。

当前模型决定可选的思考强度与速度档位。仅当目录声明速度档位时显示速度选择器，调整其中一项会保留另一项。

两个入口均优先展示 DeepSeek 账号和 DeepSeek API，其余提供商保持目录顺序。`/model` 按提供商分组。通过任一入口切换模型时，如果新模型提供相同 ID 的思考强度档位，就保留已选档位；否则使用新模型的默认设置。 对于 DeepSeek 账号和 DeepSeek API，仅在模型默认关闭思考时提供 `off` 档位。

开启[智能体团队协作](../ui-agent-team/README.zh.md#use-this-package)后，模型按钮在推理等级标签前显示双智能体图标，已保存的模型不在目录中时则显示在“请选择模型”旁。图标与标签使用发送按钮的颜色。模型名过长时优先截断模型名，保留较短的推理等级标签。推理等级名称过长时也会截断，确保图标完整可见、发送按钮仍可点击。若模型支持推理等级，仍可在菜单中调整。关闭团队协作后移除图标与强调色。

控件无法排在同一行时，按钮收起文字。若已开启团队协作且双智能体图标可用，按钮显示该图标，否则显示模型图标。悬停提示和无障碍名称保留完整的模型名称和推理等级标签，开启协作时还会显示 Team。空间足够后，按钮恢复显示文字。

### 模型名称扩展

`conversation.input.model.label` 是会话作用域的内联 `single` slot，覆盖 composer 触发按钮（`placement: 'trigger'`）、根菜单中的当前值（`'menu'`）和各模型选项（`'option'`）。owner props 提供 `provider: { id, name }`、准确的目录 `model`、`placement` 和 `selected`。提供方名称是本地化显示名称；按 `provider.id` 匹配渠道，按提供方与模型 ID 的组合识别模型。slot 不接收连接 URL 或凭据。

扩展必须渲染非交互的内联内容，例如带颜色的名称或徽标。选择器负责点击、搜索、焦点、禁用状态、勾选标记、推理强度和触发按钮的无障碍文字。没有扩展（包括插件卸载后）时显示目录名称；模型带有目录角标 `model.badge` 时，触发按钮在名称前显示一个按角标语调着色的 `Tag`，菜单仍放在名称后，文字按当前语言解析。较长的目录名称会在可用宽度内省略，角标保持可见。扩展会同时替换两者，并从 owner props 收到角标。触发按钮和根菜单当前值仅在所选模型存在于显示目录中时调用 slot，否则保留内置占位文字。刷新期间保留的目录条目仍调用 slot。输入框的模型菜单通过 CSS 锚点跟随触发按钮及标签大小变化，并按布局视口排版。双指缩放时菜单随页面一起缩放，可以超出视觉视口，包括键盘打开时。`/model` 命令行使用命令弹窗独立的渲染 API。

以 type-only 方式导入本包的 `/client` 声明，再通过 `ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({ name: 'conversation.input.model.label' }, ModelLabel))` 注册。`ModelLabel` 的 props 从 `PropsRuntime<'conversation.input.model.label'>` 派生；用提供方 ID 选择 CSS Module 类，并保留 `model.name` 作为文字。注册随声明和贡献插件的生命周期清理。不替换组件时，样式也可以在三个显示位置通过名称外层的 `data-provider-id` 和 `data-model-id` 属性定位。

### 团队图标扩展

`conversation.input.model.teamIcon` 是会话作用域的内联 `single` slot，用于团队协作开启时在推理等级标签前、以及触发按钮收起时显示图标。owner props 提供以 CSS 像素计的 `size`。模型按钮负责可见性、颜色和位置。贡献只渲染不可交互、使用当前前景色的图标。[智能体团队协作 UI](../ui-agent-team/README.zh.md#use-this-package) 提供双智能体图标。没有贡献时，展开的按钮省略图标，收起的按钮显示模型图标。

### 不可路由的会话

目录可用性不会阻止使用已保存选择发送消息；请求执行负责报告凭据缺失或模型不可用。刷新及刷新失败期间保留上次显示的选择和分组。Host 重置时清空这些显示。退登后选择器隐藏账号提供方，同时保留已保存的提供方／模型 ID 和推理强度。再次登录且该模型可用时恢复目录名称。既有会话日志保持不变。

### 选择失败

当会话被其他写句柄占用时，模型选择失败提示用户退出其他正在运行的 DSH 后重试。

会话插槽 `conversation.input.model.icon`、`.manage` 和 `.permission` 提供图标、设置入口与权限控件。`conversation.input.model.options` 在思考强度下方追加控件。入口可调用 `openPane({ key, title })` 打开 `conversation.input.model.pane` 中对应的详情页，并将 `data-model-menu-pane` 设为同一个键。Escape 返回入口并恢复焦点，Tab 关闭详情页。扩展接收 `locked`、`reportFailure(message)` 和 `dismiss()`，自行处理设置与确认逻辑。

-----

<a id="understand-the-implementation"></a>
## 理解实现

菜单采用共享 `MenuSurface` 材质，包括用于背景模糊的 macOS 底层；自定义内容遵循[菜单规则](../../../docs/web-styling.zh.md#component-rules)。composer 菜单通过 body portal 使用 fixed 定位及 CSS Anchor Positioning，要求浏览器支持 `anchor-name`、`position-anchor` 和 `anchor()`。触发按钮和菜单共享唯一的锚点名称。CSS 优先将菜单放在按钮上方，右边缘对齐、间距为 8px，并将菜单限制在布局视口的 12px 内边距及桌面窗口边框间距内。桌面页面缩放导致 sticky 输入区重新布局时，面板仍保持与触发器的间距。定位不通过 JavaScript 读取按钮矩形或追踪视口变化。双指缩放时菜单随页面一起缩放，可以超出视觉视口，包括键盘打开时。模型名称超出面板宽度时以省略号截断，角标保持可见。模型与推理等级列表在面板高度限制内纵向滚动。

<details>
<summary>实现细节——点击展开</summary>

输入栏和 `/model` 共用[提供商排序](src/client/provider-order.ts)和[文本搜索](../../util/text-search/README.zh.md)。命令通过 [popupSelect API](../ui-commands/README.zh.md#use-this-package) 提供分组。菜单为完整目录建立索引，支持跨提供商搜索。

插件设置通过 `ctx.modelDirectories.catalogState` 订阅可用模型和活跃任务。设置页调用 `pickerGroups()` 获取与 composer 一致的提供方顺序、标签和模型推理能力，其中包括 composer 为对话隐藏的等级。模型页调用 `readCatalog()` 复用同一结果，或等待正在进行的读取。任务声明发生变化时，目录会刷新，所有会话的模型选择保持不变。即使有新请求取代原请求，`refreshCatalog()` 也会等到最新一次读取发布结果或错误后才完成。

两个入口共用一份由 `ModelDirectoryResolver`（`ctx.modelDirectories`）持有的会话级目录：`/model` popupSelect 贡献项（经 `ctx.commandUi` 注册）与 composer 的具名 `conversation.input.model` 位都经 `models.catalog` 加载会话的可用目录、通过同一个 `ModelDirectory` 实例提交，因此任一入口所做的切换正是另一个入口接下来显示的。目录加载与选择共享一个代次计数器，旧响应不会覆盖新结果。目录把最近一次提交的选择发布为 `pending`，直到它完成或被连接重置作废；连接重置丢弃所有常驻投影，并在显示前重新拉取 Host 恢复的选择。目录按会话惰性解析，随会话作用域一并 dispose（资源释放）；普通 Session 调用 `session.selectModel`，本地可继续子代理携带子 Session id 调用 `subagents.selectModelByUser`，并读取子代理自身的 `modelSelection` 投影。每份常驻目录都会直接在转发的 `llm/adapters-updated`、`llm/models-updated`、`settings/document-updated` 与凭据更新事件上重拉。

两个入口都订阅 Session control 流上的 `modelSelection` 更新。冷态子代理的选择通过短暂恢复的子级 Agent 记录，因此每个已打开的 Client 都能收到，无需再次请求投影。释放或重连会使待完成的选择失效。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当仅了解模型界面还不够时，请阅读以下页面。这些页面从浏览器界面逐步深入到命令弹窗外壳与选择约定。

- [ui-commands](../ui-commands/README.zh.md)——`/model` 贡献项注册进的 popupSelect 外壳。
- [ui-conversation](../ui-conversation/README.zh.md)——声明 composer 的 `conversation.input.model` 位。
- [dsh-agent-default-model](../../core/agent-default-model/README.zh.md)——为从未选择的会话提供默认模型的默认模型服务。
- [客户端包映射](../README.zh.md)——相邻的浏览器 UI 包。

-----

<a id="model-experience"></a>
## 模型体验

两个入口提交的模型选择会间接影响模型：Host 会在下一次提示词组装边界为完整的 `ModelSelection` 创建快照，并负责使其对模型生效；运行中的步骤则保留已组装的选择。

#### KV Cache 影响

切换路由可能减少提供方侧后续请求的缓存复用，或使其失效；提示词前缀本身不受影响。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了当前模型选择界面。它们是当前包约束，不是通用模型路由器对比或任务积压。

- **选择需要既有会话**——普通 Session 和本地可继续子代理支持选择；一次性、未知模式和外部子代理保持只读。子代理选择要求拥有可恢复的本地子 Session 的访问权。
- **目录名仅供呈现**——选择与持久化使用提供方／模型／推理强度 id；目录查询或确切模型元数据查询失败的提供方以不可选失败行列出，重新加载前保持原样。
- **不能任意输入思考强度**——菜单仅提供当前模型声明的档位。
- **角标只出现在 composer 模型位**——`/model` 弹窗各行、触发按钮的无障碍名称及其提示仍只显示目录名称。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
