# apps/web 浏览器 e2e

[English](README.md) | 中文

这些测试在进程内启动真实的 web 组合，并用真实浏览器通过真实 HTTP 驱动它。Chromium 运行整个 lane；[模型与推理强度选择场景](declared-reasoning.e2e.ts) 还在 WebKit 中运行，以覆盖原生鼠标焦点行为。[会话回放恢复](session-replay-reload.e2e.ts)还在 WebKit 中运行，共用 `fresh-round-trip` 的录制和预期输出，不改写这些文件。该用例覆盖输出中刷新、完成后刷新和重新打开 Session。该 lane 的运行机制——模式、fixture（测试前置数据）、golden，以及与 `dsh web` 之间刻意保留的组合差异——记录在 [`scaffold.ts`](scaffold.ts) 中。

安装工作区依赖后，在仓库根目录安装浏览器及其系统依赖：

```sh
pnpm --filter @deepseek-ai/dsh-web-frontend exec playwright install --with-deps chromium webkit
```

在 Linux 上，`--with-deps` 会通过系统包管理器安装依赖。持久化 CI VM 必须通过镜像维护提供这些依赖，CI 只安装浏览器程序，遵循[故障切换手册](../../../.agents/notes/implemented/process/2026-07-26-ci-failover-runbook.zh.md)的要求。

普通场景以没有已登记 Workspace 或 Session、但持久化标记记录默认 Workspace 已被删除的状态启动，使显式文件夹选择场景自行决定 cwd。`launchWebScaffold({ firstUse: true })` 保留初始化资格，供启动场景使用。

当天消息的 golden 使用共享的 `WEB_FIXTURE_TIME`：预置会话将它传为 `createdAt`，并通过 `pinBrowserClock` 固定浏览器日期；提交实时消息的场景还使用 `pinHostClock`，在清理后恢复。固定后的时钟随真实耗时前进，保留原生定时器，因此跨午夜不会改变场景的日期标签。

在为 ARIA 快照渲染 Forge 评审评论前，使用固定的 fixture 日期，并调用 `await page.clock.setFixedTime(fixedTime)` 固定浏览器时钟。将同一个毫秒级 Unix 时间戳以 `{ fixedTime }` 传给 `captureStableAria`。如果捕获区域内有可见的评审评论，但没有按上述方式固定时钟，该 helper 会拒绝捕获快照，确保回放和刷新时的相对时间标签保持一致。

每个场景都要求整个客户端组合全部激活。产品启动只对必需名单外的未激活 entry 告警，但 `watchConsole` 绊线、[真实 Host 冒烟](smoke-real.e2e.ts)与[组装 jsdom 启动](assembled-boot.client.ts)把 `web boot: warning` 视为失败。没有任何场景选项放宽这一点：产品组合中出现未激活插件就是需要修复的缺陷。

[组装 jsdom 启动](assembled-boot.client.ts) 用本进程的 React 运行构建好的客户端 bundle：其模拟的外壳预置只登记产品外壳预置的模块（Cordis、Zod、`client-store`），helper 会在 `ui-react` row 的位置挂载客户端测试运行时的测试提供者 row（[`react-test-provider.ts`](../../../packages/test-support/client-runtime/src/assembly/react-test-provider.ts)），因此 `@testing-library/react` 与应用共用同一个 React。浏览器场景不加改动地启动产品组合，因而运行在 `ui-react` 提供的 React 上。

## 完成状态观察

[网页搜索回放](web-search-round.e2e.ts)使用「标准」工作详情，检查刷新页面前后的检索对象是否一致。「详细」模式会直接展开运行中的工具。完成后重新展开过程，应看到检索摘要和原来的搜索调用。为了跨平台比较会话，测试中标准预设的模型技能目录不包含 Windows 专有的 ACL 诊断技能。

依赖状态的用例使用 Workspace、接纳、附件和模型流屏障，区分可见中间状态与已完成操作。模型选择器的持久化断言等待默认设置保存完成，不以菜单关闭作为完成信号。详情关闭等待框架过渡结束；归档验证为 seed Session 设置显式标题，并跨重载跟踪该身份。[CI 测试可靠性工作流](../../../.agents/skills/dsh-ci-test-reliability/SKILL.md#synchronize-on-state)负责这些同步规则。

引用补全分别观察各个来源，并在明确悬停候选行后捕获快照。设置页几何检查测量完整标题行下方的内容，排除脱离正常文档流的元素，并保留模型页的说明标题与间距。

[空闲提交交接](idle-submission-handoff.e2e.ts)对 Host 帧和浏览器中的消息归位的等待使用 scaffold 的 30 秒 Turn 完成预算。Vitest 负责 scaffold 清理，使 replay 消耗检查错误不会覆盖场景中失败的断言。

插件管理器和 HMR 生命周期场景中的开关为 Host 的 profile 写入与 store 随后的 inventory 读取预留 `PLUGIN_TOGGLE_SETTLE_MS`（10 秒），这两步完成后才会重新发布 `aria-checked`；链路的实测值记录在该常量的 JSDoc 中。

显式滚动使用 `support.ts` 的 `scrollIntoView`：旧元素脱离 DOM 时重新解析 locator，并在同一个浏览器任务中检查连接状态、执行原生滚动。各场景保留滚动后的可见性与几何断言。

问答输入框的缩放断言等待 CSS 滚动时间线更新，使溢出、裁剪遮罩与展开按钮的可见性一致。

[侧栏窗格关闭后的快照](shortcuts-panels.e2e.ts)在捕获前将指针移出控件，并等待悬停提示关闭。键盘焦点保持在窗格上。

[同源窗口终端用例](sidebar-terminal.e2e.ts)等待 UI 触发的 Host 关闭操作完成后，再检查进程终止。它还检查第一个窗口的进程、保存的绑定以及重载后的布局。

全屏终端用例等待 `terminalController.watch()` 报告同一终端 ID 的列数增加，再将控制器发布的行列数与该终端中 `stty size` 的输出进行比较。

## 新建会话耗时测量

按需运行的[新建诊断](session-create.perf.e2e.ts)使用安装 AFP 的构建后 Host 组合，在 1 个和 24 个项目目录下生成当前格式日志；每种规模分别测量 6 次新建 Agent 和 6 次复用内存中的空白会话。将 `DSH_SESSION_CREATE_PROFILE_OUTPUT` 设为 JSON 输出的绝对路径；`DSH_SESSION_CREATE_PROFILE_PRESET` 可选择 `standard`（默认）或 `afp-curator`。先运行 `pnpm run build:artifacts`，再执行：

```sh
pnpm exec vitest run --config vitest.web.config.ts apps/web/tests/session-create.perf.e2e.ts --maxWorkers=1 --execArgv=--expose-gc
```

Host 计时终点为 Agent 初始化和 Workspace 关联完成。设置 `DSH_SESSION_CREATE_PROFILE_BROWSER=1` 后，还会测量 6 次原生“新建会话”点击和 6 次空白会话复用，并验证选中的对话能够在输入框接受草稿。浏览器 `uiReadyMs` 从原生 pointerdown 计时，到选中对话、输入框可编辑后的下一帧结束；`totalMs` 还包含自动化等待和草稿输入。报告保留原始墙钟时间、CPU 样本和包含子调用的服务耗时；浏览器 RPC 耗时与这些阶段重叠。显式 GC 前后的堆快照保留生成的测试数据和 Agent；峰值 RSS 覆盖 Host 样本结束前包含启动过程的测试进程，不包含浏览器阶段。新建计时不包含 profile 启动、测试数据构造、模型调用和外网请求；诊断不设置 CI 耗时阈值，未指定输出路径时跳过。

设置 `DSH_SESSION_CREATE_PROFILE_INVENTORY=1` 可在每次 Workspace 关联期间启动真实插件与组合包清单刷新；该负载对每种操作运行三次浏览器测量，并在样本之间等待刷新完成。`DSH_SESSION_CREATE_PROFILE_CPU=1` 将浏览器负载期间的 Host CPU 采样写到 JSON 报告旁的 `.cpuprofile` 文件。

## 这些是 Host 面的测试

它们在根 `tsconfig.host.json` 中做类型检查，而不在 Client aggregate 中，因为它们直接读取 Host 服务：`ctx.connection`、Host 侧 `SessionStore` 与 `ctx.sessionProjectionCache`。运行时驱动浏览器并不使一个文件成为 Client 程序的一部分——两个 face 在相同的键上以不同服务合并 Cordis `Context`，因此单个程序无法同时看见两者。把这些文件挪进 Client aggregate 会让每一处 Host 服务访问都无法编译。

两个程序通过文件名 glob 而不是逐文件清单来划分 `apps/web/tests/`：`tsconfig.host.json` 包含 `apps/web/tests/**/*.ts` 与 `apps/web/tests/**/*.tsx` 并排除 `apps/web/tests/**/*.client.*`，而 `apps/web/tsconfig.json` 只包含 `tests/**/*.client.*`。普通的 Host 面浏览器场景会自动归入 `tsconfig.host.json`，无需编辑 tsconfig；Client 面的测试与 harness 使用 `*.client.*` 后缀以归入 `apps/web/tsconfig.json`。

## 不要在此 import `@deepseek-ai/dsh-client-*`

import 一个 Client 包——无论值还是类型——都会把它的 TypeScript 工程及其引用的工程拉进 Host 构建图。生成的 Remote 声明在包编译之前就绪，但这并不使 Host 与 Client 的 Cordis `Context` 声明兼容。保留这些测试的 Host face 归属，只使用下文明确的 built-client harness 例外。

当某个场景需要 Client 持有的常量或纯函数时，改为在此处镜像一份，并紧挨着一条注释掉的 import 点明源模块。这样漂移会表现为选择器未命中或镜像值陈旧——是响亮的失败，绝不会是静默通过。`scaffold.ts` 按此规则镜像 welcome-notice 的 namespace、确认字段、版本和被断言的中文文案。

built-client harness 是例外。`assembled-boot.client.ts` import `AppWebEntry`、boot manifest（元数据清单）类型、`RemoteMock` 与 Client test runtime 的测试版 React 提供者；`assembled-remote.client.ts` import Client test runtime 的默认响应与 `RemoteMock`。这些包是显式的工程引用，用于通过测试持有的 carrier 启动真实 shell。chat 场景仍在 `support.ts` 中镜像 `conversationContextKey`，而不 import 其 Client owner。

没有任何机制强制这条规则；靠 review 守住它。
