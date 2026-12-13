# 合并前逐项确认的行为

按本地检出的实际行为做基线。表中路径相对仓库根目录；版本示例仅说明为什么同名功能不能直接替换。保护对象包括自动合并和没有路径交集的消费者。

## 预设与宿主优先验收

| 检查入口 | 必须保留或核实的结果 |
| --- | --- |
| `packages/boot/app-boot/src/{chain,profile-context,redteam-chain}.ts` | 启动选择与会话选择分开。核对显式上下文、环境、profile 标记和默认值的优先级；非法值报错。已有声明不重复注册，缺失时仅在相应启动组合补一次。 |
| `packages/bundle/web-app/presets/`、`packages/util/official-bundles/src/bundles.ts`、`packages/preset/agent-preset-registry/src/` | 只核对宿主 ID、可见性、顺序及依赖关系。保留单一 redteam 入口，不恢复旧独立入口。检查新增预设与既有排序号是否碰撞；例如 rc.1 新增 Chat 后 Cordis 和本地 redteam 都用 5。保留本地顺序，把新项放在无冲突位置。 |
| 注册表 `select`、`session.ts`、`packages/client/ui-agent-preset/src/client/seat-store.ts` | 新建、导入未记录、首轮完成、运行中请求切换、空闲切换、重启与派生分别检查。已开始的轮次不改写；保留本地等待空闲再切换、记录事件、刷新工具和恢复最近选择。不能把上游首轮后永久锁定直接套给本地 UI 或 Host。 |
| `packages/interaction/permission-presets/`、`packages/bundle/web-app/tests/preset-permission-independence.spec.ts` | 两个不同权限的会话互不影响，切预设不写权限、沙箱或审批事件。工作区记忆不保存仅当前会话生效的 auto。使用无载荷测试或宿主状态断言；先核对测试依赖，禁止打开、转储或回放受限资源。 |
| `apps/cli/package.json`、`apps/desktop/scripts/{package-target.ts,electron-builder-config.mjs,smoke-runtime.ts}` | 核对开发、打包和重启后的宿主依赖声明、资源归属和入口一致。打包和插件内部兼容性需单独授权的验证；看见注册项不能证明资源已随包交付。 |

## 接入新功能时保留本地界面与逻辑

| 入口 | 决策和验收 |
| --- | --- |
| `packages/core/`、`packages/session/`、`packages/api/session-controller/` | 同时追踪 Agent 创建、Session 数据与生命周期、投影、冷热读取、派生和 SDK。保留根会话并发、后台任务、显式标题、工作区文件基线。官方撤回包退役不代表本地 `packages/client/ui-rewind` 应删除；验证最近可撤范围、确认、可选文件恢复、来源归档与失败时数据状态。 |
| `packages/client/ui-{chat,conversation,next-prompt,user-questions}` | 保留阶段进度、最终回复分离、工具回执、输入历史、空草稿 Tab、技能引用。提问折叠保持挂载但移出焦点；测试迟到答案、队列编辑、附件与输入法。上游新消息操作只注册一次。 |
| `ui-session-panel`、`ui-jobs`、`ui-subagent`、`ui-agent-team`、`packages/experimental/client-ui-forge` | 活动注册与展示拆开，保留本地概览、空分区隐藏、侧栏打开、收放和窄屏行为。保留分支与提交弹窗、缺 CLI 指引和大差异按文件读取，核对 Host 与 Remote 同步。 |
| `ui-workspace`、`ui-settings-archive` | 对照完整集合、过滤、忙会话、部分失败和确认。上游遇忙整批拒绝与本地跳过忙项不能互换，不并列两个同名入口。 |
| `ui-settings*`、`ui-plugin-manager`、`packages/llm/` | 保留全窗口搜索、提供商双栏、行内编辑、品牌图标、清除、推理档位、服务层级、搜索和生图。区分动态 MCP 与 profile 编辑、插件只读清单与管理页、registry/Git 与独立 Release。验证凭据撤销、保存失败回显和请求实际序列化。 |
| `ui-theme`、`ui-primitives`、`ui-layout`、`ui-dockkit` | 用同一数据和窗口对照本地基线。保留 token 值、品牌、字号、材质、密度、圆角、间距和布局。检查新 React 提供方、样式挂载、插槽包装与 portal 的实际命中；共享组件迁移后不能只比 CSS。浅深色、宽窄屏、键盘焦点、减少动画及加载/失败/空态均按受影响区域验收。 |
| 桌面更新、构建图与自定义扩展 | 保留渠道标识和历史日期排序、升级过渡、断点下载与安装前确认；新增渠道先核验实际源。核对 AFP、Better Sidebar、视觉策展和订阅适配器的声明、产物顺序与可用接口。应用版本不等于独立插件版本，不因历史记录恢复已退役包。 |

为每项记录本地证据、目标变化、最终选择、可观察断言及恢复方式。需要改变现有体验、权限或持久化含义时先指出具体差异并取得决定。
