# 合并官方更新时维护 AutoFlow 改动

[English](maintaining-autoflow-fork.md) | 中文

## 概要

本指南用于在解决合并冲突前，对照 AutoFlow 定制与官方更新。先记录准确的提交，再按所属模块审查行为、重新生成派生目录，最后验证完整应用。各功能的具体约定仍以所属软件包 README 为准；本指南负责更新步骤和对照地图。

## 目录

- [1. 记录比较版本](#1-record-the-comparison-revisions)
- [2. 审查定制地图](#2-review-the-customization-map)
- [3. 按行为解决改动](#3-resolve-changes-by-behavior)
- [4. 验证合并后的应用](#4-validate-the-merged-application)
- [5. 更新维护记录](#5-update-the-maintenance-record)
- [进一步阅读](#further-exploration)
- [开发备注](#dev-note)

<a id="1-record-the-comparison-revisions"></a>

## 1. 记录比较版本

官方仓库是 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)，在本指南基线时的默认分支为 `master`。AutoFlow 发布 `main`，`origin/deepseek-harness` 保存官方镜像。每次更新时重新核对远程地址和分支名称；镜像可能落后于官方仓库。

本地镜像的跟踪分支保持为 `origin/deepseek-harness`；从 `upstream` 读取官方变化，仅推进到明确核验的目标。发布集成结果时同步同一官方目标标签，让新克隆的 fork 可以解析文档中的比较引用。

每次更新的比较起点是定制提交系列开始前的 AutoFlow 提交，以及先前已核实的官方镜像提交。将准确标识记录在本次更新的提交或拉取请求描述中，历史引用归属于这些记录；本指南链接持续维护的分支，不在仓库文档中嵌入提交标识。

1. 从干净检出开始，记录当前 AutoFlow 提交、旧官方提交、拟合并的新官方提交，以及它们的共同祖先。单独备份本机 profile 文件，Git 无法恢复这些文件。
2. 拉取已经核实的远程引用。分别审查新旧官方提交之间的变化，以及共同祖先到当前 `main` 的 AutoFlow 改动。
3. 从已记录的 AutoFlow 提交创建更新分支，在该分支合并官方更新并解决冲突，保留正在使用的 `main`。
4. 解决冲突前保存检查点。验证失败时返回检查点，不改写已经发布的历史。

本次检出使用过的只读检查命令：

```sh
git remote -v
git rev-parse HEAD origin/main origin/deepseek-harness
git merge-base HEAD origin/deepseek-harness
git diff --name-status origin/deepseek-harness...HEAD
git log --oneline origin/deepseek-harness..HEAD
```

<a id="2-review-the-customization-map"></a>

## 2. 审查定制地图

对每个受影响模块，同时比较实现、语言字典、测试、预期输出和 README。下表列出需要保留的行为；如果官方实现已经满足要求，应保留官方改进，逐项合并定制，而不是整文件保留旧版本。

| 所属模块与文档 | 需要保留的行为 | 审查位置 |
|---|---|---|
| [设置外壳](../../packages/client/ui-settings-general/README.zh.md)、[设置服务](../../packages/client/ui-settings/README.zh.md) | 设置独立页面、分组导航、折叠图标栏、本地化搜索和返回导航；配置文件入口使用底部设置操作插槽，不恢复弹窗标题区。 | `SettingsPage`、`SettingsNavIcon`、`search.ts`、各注册消费者、焦点恢复、未加载模块和资源释放。 |
| [主题](../../packages/client/ui-theme/README.zh.md) | 统一页面尺寸；模式、配色、字体、圆角和动画选项；旧字体设置仍可读取。 | `ThemeSettingsPage`、`PalettePreview`、主题所属变量、语言键、已保存偏好的兼容性。 |
| [侧栏](../../packages/client/ui-sidebar/README.zh.md)、[布局](../../packages/client/ui-layout/README.zh.md)、[官方品牌](../../packages/client/ui-brand-official/README.zh.md) | 紧凑且对齐的图标、单一品牌标识贡献、一致的折叠时间，以及 Windows 标题栏行为。 | 品牌插槽、布局列宽、折叠文字、右侧栏过渡和工作区缩进。 |
| [模型](../../packages/client/ui-settings-models/README.zh.md) | 与实际布局一致的首次骨架屏、刷新保留草稿、紧凑模型控件、稳定的标签与删除覆盖、提供商折叠栏和设置页固定操作区。 | `ModelsSection`、`ProviderEditor`、`ModelsSkeleton`、折叠焦点、窄屏和两种主题。 |
| [模型清除](../../packages/client/ui-settings-models/README.zh.md) | DeepSeek 只清除符合条件的用户覆盖并保留入口；保护共享、只读和环境凭证。 | `provider-reset.ts`、修订号冲突、已完成阶段的重试，以及删除凭证前重新核对归属。 |
| [Agent 预设](../../packages/client/ui-agent-preset/README.zh.md) | 四张匹配的加载卡片、刷新保留内容、重试、响应式鲸鱼插画、确认写入后的默认切换和紧凑说明弹窗。 | `AgentPresetSection`、`section-store`、`PresetIllustration`、弹窗焦点、减少动画和四张实际引用的 WebP 素材。 |
| [插件清单](../../packages/client/ui-settings-plugin-inventory/README.zh.md)、[插件设置](../../packages/client/ui-settings-plugins/README.zh.md) | 两种作用域默认折叠；紧凑且居中的卡片标题、详情动画、一致图标、本地化描述和隐藏冗余实例标签。 | `InventoryDisclosure`、模块描述精确匹配、未知插件回退、单标签栏隐藏，以及详情中保留实例身份。 |
| [AFP](../../custom-plugins/workspace/dsh-plugin-afp/README.zh.md)、[发布规范](../../custom-plugins/release-governance/README.zh.md) | `pnpm install` 后内置 AFP；插件版本独立于应用；正式发布仅携带已验证资产。 | root workspace、CLI/Web/Desktop 依赖、AFP 发布配置及 `.github/workflows/release-afp.yml`；保留第三方来源记录。 |
| [组合包加载](../../packages/boot/app-boot/README.zh.md)、[更新管理器](../../packages/boot/plugin-manager/README.zh.md)、[插件页](../../packages/client/ui-plugin-manager/README.zh.md) | 默认检查、明确开启自动安装、重启生效；保留启用状态及功能配置。 | `bundle-update-source`、profile/runtime/resource 同源选择、featureConfig 迁移、GitHub 校验与事务恢复、RPC 类型及 Client 字典/状态/控件。 |
| [会话](../../packages/client/ui-conversation/README.zh.md) | 建议只填充草稿，不自动发送；输入历史有容量与作用域限制，并遵守输入法、光标和菜单按键优先级。 | 欢迎页插槽、输入历史解析、草稿恢复、工作区不可用状态和键盘路由。 |
| [提问](../../packages/client/ui-user-questions/README.zh.md)、[基础组件](../../packages/client/ui-primitives/README.zh.md) | 紧凑提问区域和可复用的鼠标、焦点高亮，不改变其他调用者的默认行为。 | 折叠焦点、答案保留、`GlideHighlight.bridgeGaps`、监听器与动画帧释放。 |

更多入口由 `ui-entry-customization` 贡献浏览与创建操作；左侧导航、会话视图和右侧指南保留各自的注册与释放。会话视图的新增菜单位于可折叠标签栏中，折叠时关闭 portal 浮层并保留正文与输入状态；窄屏的隐藏视图仍可从菜单打开。

AFP 是独立的自定义插件，其源码、描述和 profile 选择仍由该插件管理；解决插件清单冲突时，不新增针对 AFP 的全局样式覆盖。

按角色配置字体归属外观页，通用设置不重复展示；核对待完成写入的回传及旧偏好回退。ChatFlow 和 UserText 负责会话渲染；功能包注册自己的节点，不恢复旧节点列表，也不向基础组件添加领域解析。Better Sidebar 使用 Host Connection 请求检查，替代已移除的 webRuntime 服务。账号模型目录保持只读，不把环境/OAuth 认证替换成仅 API 密钥表单。

alpha.3 集成使用 `main-new` 作为工作分支。设置分区工厂、查询服务拥有的 Session 摘要、已捕获的工具注册表与已接纳的系统提示词分段，需要连同自定义消费方一起审查。Codex 图片缩放使用固定字节预算除数；Visual Curator 冷会话读取拥有并释放 Session 观察。已提交输入历史与 conversation facet 的回溯 API 均须保留。

产品依赖检查包含自定义 workspace 组合包及其更新器目录。保留 tsconfig 生成区域之外的手工源码别名；带相邻类型声明的 JavaScript 按实际 JavaScript 源文件追踪。将自定义组合包与发布 profile 一起检查，不把安装输出当作源码证据。

产物构建在 Client bundle 完成后编译 AFP 和 Better Sidebar，Web 等待两者完成。构建图测试及命令须覆盖这一本地依赖顺序；各包分别构建成功不能证明聚合构建图已经验证。

保持 [AutoFlow main CI](../../.github/workflows/autoflow-ci.yml) 使用托管 runner，保留完整 fork 构建、本地样式断言及 Linux 无密钥回放；不能为满足检查器而把受保护视觉恢复为官方默认值。官方迁移组件时，审阅本地精确选择器/声明清单。Windows 配置检查只跟随 Git 声明的链接文本，拒绝越界和循环目标。报告远程验证前，核对已推送提交的工作流结果。

rc.3 同步时，MCP profile 编辑使用独立的 `/settings` 插件入口；官方动态服务使用默认入口。插件清单分别维护 registry/Git 更新资格与独立 Release 进度。菜单定位使用新 anchorPoint/CSS anchor 接口；字体默认值由 `FONT_SIZE_SPECS` 唯一管理，各角色可独立恢复默认。

<a id="3-resolve-changes-by-behavior"></a>

## 3. 按行为解决改动

从 rc.1 起，按服务迁移调用方：在宿主使用 `dsh-session-store` 创建会话和读写插件记录，模型目录通过 `modelController.catalog()` 获取，用 `workspace-root/change` 记录工作区切换。不要让浏览器侧聊组件导入宿主存储实现。新建或恢复桌面 profile 时核对桌面 Host 及用户禁用的插件。分开验证初始预设选择和轮次间切换，检查侧栏收放时会话面板与正文留白是否同步。

保留后台任务自定义分区，优先于同名活动。核对默认显示五条任务、重新打开面板后保持折叠选择，以及按缩放前宽度预留正文空间。一起运行 `background-job-list.e2e.ts` 和 `session-panel-layout.e2e.ts`。

聊天分组内部行距为 8px，普通处理行为 4px，回复与相邻行间距为 10px。新版 `--dsh-chat-flow-gap` 不继承，分组须使用独立的 `--dsh-chat-group-gap`。

先审查源代码，再处理生成结果。优先核对 API 签名和注册生命周期，再基于已经验证的行为调整外观。

1. 官方修改插槽、注入服务、存储状态或公共类型时，同步更新所有消费者。将 `settingsSearch`、欢迎页贡献、品牌贡献及其生成插槽声明一起检查。
2. 明确处理异步状态：旧读取不能覆盖已确认的预设选择；已有内容刷新不能退回空骨架屏；后续阶段失败时不能重放已经完成的清除阶段。
3. 草稿或答案需要保留时，折叠内容保持挂载。关闭区域仍需不可交互；快速反向切换和减少动画偏好仍需正常工作。
4. 使用所属生成器重新生成 `slot-catalog.ts` 等声明。不手工解决生成目录的冲突，也不把 Client 服务加入仅面向 Host 的目录投影。
5. 只保留实际引用的插画素材。构建输出、源码映射、截图、图片生成草稿和克隆的研究仓库不进入源码提交。
6. 同时协调中英文文案并重新记录配对摘要。先审查实际页面，再更新浏览器预期，不能仅因为测试失败就刷新快照。

第三方 bundle 安装在各设备的 DSH Home 中。本次审查使用的 Web profile 已移除 `dshmarket` 和 `@michengai/dsh-codex-ui`，并保留 AFP；拉取或合并 Git 改动不会替另一台设备安装或卸载这些 bundle。调整设备的安装清单前，备份 profile 清单、覆盖配置和锁文件；凭证与认证启动地址不得提交。

<a id="4-validate-the-merged-application"></a>

## 4. 验证合并后的应用

先运行覆盖合并改动的最小测试集，仅在共享接口变动或失败原因不明时扩大检查。执行更新的维护者负责合并后验证；下列命令不表示未来合并已经通过。

```sh
pnpm exec vitest run packages/client/ui-agent-preset packages/client/ui-settings-models packages/client/ui-settings-plugin-inventory packages/client/ui-settings-general packages/client/ui-settings packages/client/ui-conversation
pnpm exec vitest run --config vitest.web.config.ts apps/web/tests/agent-preset-authoring.e2e.ts apps/web/tests/agent-preset-selection.e2e.ts apps/web/tests/models-page-layout.e2e.ts apps/web/tests/plugin-inventory-polish.e2e.ts apps/web/tests/settings-navigation.e2e.ts apps/web/tests/settings-chrome.e2e.ts
pnpm run build
pnpm run test:docs
pnpm run doc-sync
pnpm run lint
git diff --check
```

AFP 更新相关合并还运行 app-boot、plugin-manager、package-manifest 和 ui-plugin-manager 的所属测试，以及 `apps/web/tests/plugin-updates.e2e.ts`。重新生成 Cordis/config 目录，保持 Host/Client 编译分面及依赖完整。使用[更新验收流程](../../custom-plugins/release-governance/README.zh.md#update-acceptance)测试真实远程字节与重启后的资源，不把 mock 控件测试当作远程安装证据；官方基础 bundle 仍保持安装优先。同时保留 CLI Web 托管进程、启动器重启能力、桌面主 frame IPC 与原生确认，以及全局重启弹窗，并运行各模块的重启测试。以新的 Host 进程标识和相同 Web 来源验证恢复，服务或页面刷新本身不能作为重启证据。

浏览器测试脚手架提供无密钥 profile 和页内目录选择器。手动启动 Web 时，通过 `dsh web` 使用 `apps/web/tests/pin-browse-picker.overlay.yml`，保留独立基准服务及其端口。判断视觉结果前先构建，并对照 `.dsh-build/client-build-environment.json` 与源码提交。

验证首次加载、失败重试和已有内容刷新；延迟写入时的预设选择；共享或只读凭证下的提供商清除；折叠后的焦点；窄屏、浅深主题和减少动画。检查实际加载插件是否符合本机 profile，以及卸载市场 bundle 后旧市场入口是否消失。

对照已记录基线中的具体失败源码和预期，区分已有失败与回归。记录命令、失败位置和所属模块。不放宽样式断言、不跳过失败测试，也不因部分测试通过而声称全部通过；发布前修复合并引入的回归。

<a id="5-update-the-maintenance-record"></a>

## 5. 更新维护记录

定制所属模块发生迁移、官方替代某项功能或需求被取消时，更新对照地图。只有替代方案保留要求的行为并通过所属测试，才能删除对应条目。

每次更新在提交或拉取请求描述中记录旧官方提交、新官方提交、合并前 AutoFlow 提交、最终提交范围、解决的冲突、删除的定制、实际执行的检查和剩余失败。本机截图和日志保存在 Git 外；提交文件只链接可移植的文档。

<a id="further-exploration"></a>

## 进一步阅读

- [开发与构建流程](../development.zh.md)
- [测试归属与 profile](../testing.zh.md)
- [双语文档记录](../i18n/README.zh.md)
- [Web Client 注册与渲染](../subsystems/web-client.zh.md)

<a id="dev-note"></a>

## 开发备注

本指南只负责 AutoFlow 定制审查，不授权实际合并官方代码、不修改 profile 凭证，也不替代持久化格式迁移要求。
