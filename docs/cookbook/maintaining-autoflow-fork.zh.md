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

从 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 核实官方标签。分别记录选定的开发分支（如 `main-new`）、远端跟踪分支和 `deepseek-harness` 镜像。`main` 和镜像不一定对应当前产品。

对照官方远端验证指定发布标签，解析到提交，不带入默认分支后续提交。同步镜像、发布标签和合回开发分支分别按授权执行。

以冻结的开发分支头与目标提交的唯一共同祖先为基线，与上次集成的官方父提交交叉核对。镜像更旧时，另记它与基线的距离。遇到多个基线或镜像分叉时先查明原因。

1. 分开记录暂存、未暂存及未跟踪的工作。保存恢复引用，在仓库外核验 Git bundle。另行备份用户数据根、桌面用户目录和开发档案，限制访问范围。单靠 Git 无法恢复这些数据。
2. 从同一基线分别比较两端。路径查询、历史检查、安装与运行均排除 `dsh-plugin-jailbreak` 和 `dsh-plugin-redteam-chain` 整棵目录，只核对宿主公开注册与状态，关闭重命名检测。
3. 冻结对照版本，创建独立集成分支，保留原开发检出。按行为解决冲突，也要复核影响同一注册、消费方或布局的自动合并结果。
4. 解决冲突前保留恢复引用。开发分支有新提交时，先核对新增改动，获准后再回写。

以下为 rc.1 到 alpha.2 的只读示例。本地没有相应标签时，替换为已核验的提交 ID。JSON 输出保存在仓库外。

```sh
git branch -vv
git worktree list
git rev-parse HEAD main-new deepseek-harness
git merge-base --all main-new dsh-v0.4.0-alpha.2
node .agents/skills/autoflow-upstream-sync/scripts/compare.mjs --local main-new --mirror deepseek-harness --old dsh-v0.3.0-rc.1 --target dsh-v0.4.0-alpha.2 --history
```

<a id="2-review-the-customization-map"></a>

## 2. 审查定制地图

对每个受影响模块，同时比较实现、语言字典、测试、预期输出和 README。下表列出需要保留的行为；如果官方实现已经满足要求，应保留官方改进，逐项合并定制，而不是整文件保留旧版本。

| 所属模块与文档 | 需要保留的行为 | 审查位置 |
|---|---|---|
| [设置外壳](../../packages/client/ui-settings-general/README.zh.md)、[设置服务](../../packages/client/ui-settings/README.zh.md) | 居中设置弹窗保留分组导航、跨分区搜索和底部配置文件操作。矮窗口可滚动到最后一项；关闭后焦点回到入口。 | `SettingsPage`、`SettingsNavIcon`、`search.ts`、各注册消费者、焦点恢复、未加载模块和资源释放。 |
| [主题](../../packages/client/ui-theme/README.zh.md) | 统一页面尺寸；模式、配色、字体、圆角和动画选项；旧字体设置仍可读取。 | `ThemeSettingsPage`、`PalettePreview`、主题所属变量、语言键、已保存偏好的兼容性。 |
| [侧栏](../../packages/client/ui-sidebar/README.zh.md)、[布局](../../packages/client/ui-layout/README.zh.md)、[官方品牌](../../packages/client/ui-brand-official/README.zh.md) | 紧凑且对齐的图标、单一品牌标识贡献、一致的折叠时间，以及 Windows 标题栏行为。 | 品牌插槽、布局列宽、折叠文字、右侧栏过渡和工作区缩进。 |
| [模型](../../packages/client/ui-settings-models/README.zh.md) | 与实际布局一致的首次骨架屏、刷新保留草稿、紧凑模型控件、稳定的标签与删除覆盖、提供商折叠栏和设置页固定操作区。 | `ModelsSection`、`ProviderEditor`、`ModelsSkeleton`、折叠焦点、窄屏和两种主题。 |
| [模型清除](../../packages/client/ui-settings-models/README.zh.md) | DeepSeek 只清除符合条件的用户覆盖并保留入口；保护共享、只读和环境凭证。 | `provider-reset.ts`、修订号冲突、已完成阶段的重试，以及删除凭证前重新核对归属。 |
| [Agent 预设](../../packages/client/ui-agent-preset/README.zh.md) | 四张匹配的加载卡片、刷新保留内容、重试、响应式鲸鱼插画、确认写入后的默认切换和紧凑说明弹窗。 | `AgentPresetSection`、`section-store`、`PresetIllustration`、弹窗焦点、减少动画和四张实际引用的 WebP 素材。 |
| [插件清单](../../packages/client/ui-settings-plugin-inventory/README.zh.md)、[插件设置](../../packages/client/ui-settings-plugins/README.zh.md) | 会话预设默认展开，全局列表默认折叠。搜索时两组都展开。保留紧凑卡片、本地化描述和详情展开状态。 | `InventoryDisclosure`、模块描述精确匹配、未知插件回退、单标签栏隐藏，以及详情中保留实例身份。 |
| [AFP](../../custom-plugins/workspace/dsh-plugin-afp/README.zh.md)、[发布规范](../../custom-plugins/release-governance/README.zh.md) | `pnpm install` 后内置 AFP；插件版本独立于应用；正式发布仅携带已验证资产。 | root workspace、CLI/Web/Desktop 依赖、AFP 发布配置及 `.github/workflows/release-afp.yml`；保留第三方来源记录。 |
| [组合包加载](../../packages/boot/app-boot/README.zh.md)、[更新管理器](../../packages/boot/plugin-manager/README.zh.md)、[插件页](../../packages/client/ui-plugin-manager/README.zh.md) | 区分运行副本与供修复的管理副本，核对 `engines.dsh` 和 `skippedBundles`，保留功能配置和显式开启的自动安装选项。 | `bundle-update-source`、profile/runtime/resource 同源选择、featureConfig 迁移、GitHub 校验与事务恢复、RPC 类型及 Client 字典/状态/控件。 |
| [会话](../../packages/client/ui-conversation/README.zh.md) | 建议只填充草稿，不自动发送；输入历史有容量与作用域限制，并遵守输入法、光标和菜单按键优先级。 | 欢迎页插槽、输入历史解析、草稿恢复、工作区不可用状态和键盘路由。 |
| [提问](../../packages/client/ui-user-questions/README.zh.md)、[基础组件](../../packages/client/ui-primitives/README.zh.md) | 紧凑提问区域和可复用的鼠标、焦点高亮，不改变其他调用者的默认行为。 | 折叠焦点、答案保留、`GlideHighlight.bridgeGaps`、监听器与动画帧释放。 |

更多入口由 `ui-entry-customization` 贡献浏览与创建操作；左侧导航、会话视图和右侧指南保留各自的注册与释放。会话视图的新增菜单位于可折叠标签栏中，折叠时关闭 portal 浮层并保留正文与输入状态；窄屏的隐藏视图仍可从菜单打开。

AFP 是独立的自定义插件，其源码、描述和 profile 选择仍由该插件管理；解决插件清单冲突时，不新增针对 AFP 的全局样式覆盖。

按角色配置字体归属外观页，通用设置不重复展示；核对待完成写入的回传及旧偏好回退。ChatFlow 和 UserText 负责会话渲染；功能包注册自己的节点，不恢复旧节点列表，也不向基础组件添加领域解析。Better Sidebar 使用 Host Connection 请求检查，替代已移除的 webRuntime 服务。账号模型目录保持只读，不把环境/OAuth 认证替换成仅 API 密钥表单。

alpha.3 集成使用 `main-new` 作为工作分支。设置分区工厂、查询服务拥有的 Session 摘要、已捕获的工具注册表与已接纳的系统提示词分段，需要连同自定义消费方一起审查。Codex 图片缩放使用固定字节预算除数；Visual Curator 冷会话读取拥有并释放 Session 观察。已提交输入历史与 conversation facet 的回溯 API 均须保留。

产品依赖检查包含自定义 workspace 组合包及其更新器目录。保留 tsconfig 生成区域之外的手工源码别名；带相邻类型声明的 JavaScript 按实际 JavaScript 源文件追踪。将自定义组合包与发布 profile 一起检查，不把安装输出当作源码证据。

Web 构建等待 AFP、Better Sidebar、视觉策展、Codex 订阅、启动动画、下一句提示和优化提示词。检查 `scripts/build.ts` 的构建依赖和最终装配的客户端，不能只看各包的构建结果。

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

先核对 CLI 生产依赖、Web App 补丁清单和桌面打包声明，再数卡片。更新器可能并入主卡，可选包可以隐藏，模式也可能只有输入框入口。只读清单按作用域、条目 ID 和启用状态逐项比较。不能从检出目录推断用户档案内实际装了哪些插件。

<a id="4-validate-the-merged-application"></a>

## 4. 验证合并后的应用

在不含受限包和预设载荷的隔离副本中执行有关检查，对照版本使用相同排除规则。不要将验收专用改动带回集成分支。依赖受限输入的检查要标明证据缺口，不能修改断言使其通过。浏览器验证前先构建客户端。

用新档案检查默认值，再用原档案的独立副本验证升级。保留组合包选择、迁移标记和有关偏好，排除凭据与受限载荷。按两端各自的安装路径，对照已选包、实际装配层、跳过的版本和界面显示。重启后检查电脑操作等显式设置。记录副本实际覆盖的数据和功能。

```sh
pnpm run build
pnpm exec vitest run packages/client/ui-agent-preset packages/client/ui-settings-models packages/client/ui-settings-plugin-inventory packages/client/ui-settings-general packages/client/ui-settings packages/client/ui-conversation
pnpm exec vitest run --config vitest.web.config.ts apps/web/tests/agent-preset-authoring.e2e.ts apps/web/tests/agent-preset-selection.e2e.ts apps/web/tests/models-page-layout.e2e.ts apps/web/tests/plugin-inventory-polish.e2e.ts apps/web/tests/settings-navigation.e2e.ts apps/web/tests/settings-chrome.e2e.ts
pnpm run doc-sync
pnpm run lint
git diff --no-renames --check
```

AFP 更新相关合并还运行 app-boot、plugin-manager、package-manifest 和 ui-plugin-manager 的所属测试，以及 `apps/web/tests/plugin-updates.e2e.ts`。重新生成 Cordis/config 目录，保持 Host/Client 编译分面及依赖完整。使用[更新验收流程](../../custom-plugins/release-governance/README.zh.md#update-acceptance)测试真实远程字节与重启后的资源，不把 mock 控件测试当作远程安装证据；官方基础 bundle 仍保持安装优先。同时保留 CLI Web 托管进程、启动器重启能力、桌面主 frame IPC 与原生确认，以及全局重启弹窗，并运行各模块的重启测试。以新的 Host 进程标识和相同 Web 来源验证恢复，服务或页面刷新本身不能作为重启证据。

Web 使用 `pnpm dsh web --patch apps/web/tests/pin-browse-picker.overlay.yml`，桌面端使用 `pnpm run start:desktop`。分配独立端口与数据目录，核对 `.dsh-build/client-build-environment.json`。使用相同工作区、语言、窗口、主题与账号状态逐页对照。Windows 桌面端启动后，再验证原生组件能否通过完整性检查。

验证首次加载、失败重试和已有内容刷新；延迟写入时的预设选择；共享或只读凭证下的提供商清除；折叠后的焦点；窄屏、浅深主题和减少动画。检查实际加载插件是否符合本机 profile，以及卸载市场 bundle 后旧市场入口是否消失。

对照已记录基线中的具体失败源码和预期，区分已有失败与回归。记录命令、失败位置和所属模块。不放宽样式断言、不跳过失败测试，也不因部分测试通过而声称全部通过；发布前修复合并引入的回归。

<a id="5-update-the-maintenance-record"></a>

## 5. 更新维护记录

定制所属模块发生迁移、官方替代某项功能或需求被取消时，更新对照地图。只有替代方案保留要求的行为并通过所属测试，才能删除对应条目。

在集成记录和清单中注明双方父提交、实测结果、剩余失败和恢复引用。区分独立候选、已合回开发分支、已推送与已安装版本。本机截图与日志留在 Git 外。

<a id="further-exploration"></a>

## 进一步阅读

- [开发与构建流程](../development.zh.md)
- [测试归属与 profile](../testing.zh.md)
- [双语文档记录](../i18n/README.zh.md)
- [Web Client 注册与渲染](../subsystems/web-client.zh.md)

<a id="dev-note"></a>

## 开发备注

本指南只负责 AutoFlow 定制审查，不授权实际合并官方代码、不修改 profile 凭证，也不替代持久化格式迁移要求。
