---
name: autoflow-upstream-sync
description: >-
  Compare an official DeepSeek Harness release with the current AutoFlow fork, audit commit and feature differences, or integrate a verified release when authorized. Preserve the fork's host presets, workflows, theme, and layouts. Use for release comparisons, mirror checks, and fork upgrades, not ordinary UI or dependency work.
---

# AutoFlow 官方更新集成

以用户选定的本地分支为产品基线。**比较只交付差异与决定**；同步镜像、集成、提交、推送、发布、安装各按授权执行。更新本技能不改变应用版本或已集成记录。

## 1. 固定范围

- 读根目录和相关路径的 AGENTS.md、[架构](../../../docs/architecture.md)、[同步记录](../../../docs/autoflow-upstream-integration.zh.md)、[维护对照地图](../../../docs/cookbook/maintaining-autoflow-fork.zh.md)及[历史清单](../../../docs/autoflow-local-change-manifest.json)。以当前源码、Git 和行为为准，特别核实已退役的包、旧测试名和历史分支。
- **排除** `custom-plugins/workspace/dsh-plugin-jailbreak/` 和 `custom-plugins/workspace/dsh-plugin-redteam-chain/` 整棵目录。仅确认存在；不枚举、打开、检索、分析或输出其内部文件、提示词与资源。历史版本、补丁、生成物、测试和日志同样适用。宿主仅核对注册、状态与公开接口，不展开载荷。手动查询限定到允许的源码路径，关掉重命名检测；不要对全库输出补丁、展开配置或运行会读取受限资产的检查。
- 在仓库根核对 `git branch -vv`、`git worktree list`、`git rev-parse HEAD`，区分开发分支（例如 `main-new`）、`main`、远端跟踪分支和镜像 `deepseek-harness`。未指定时用当前开发检出，不机械使用 main。分别报告根包、桌面源码和最新构建清单；清单不证明已发布或已安装。
- 官方真源为 `https://github.com/deepseek-ai/deepseek-harness.git`，不是自有 origin。核对发布页、`git ls-remote` 的标签和剥离后的提交。只比较指定标签，不追加 master。缺对象时可用 `git fetch --no-tags --no-write-fetch-head --no-recurse-submodules upstream refs/tags/<tag>` 取对象；先确认 upstream 地址，再核对本地解析结果。
- 用 `git merge-base --all <local> <target>` 核实旧基线，交叉检查历史集成的官方父提交。发布说明起点、最近标签和上次迁入的零散修复均不能替代共同祖先。多基线或镜像混入定制时先查清分叉，不为通过脚本移动引用。

## 2. 给出可追溯的比较

比较使用 Git 与 Node.js；集成还需要项目指定的 pnpm 和平台工具。下例复查 rc.1 → alpha.2。下次替换四个引用；本地没有官方标签时用已核验的完整提交。大输出保存到 Git 外，用 UTF-8 解析。

```powershell
node .agents/skills/autoflow-upstream-sync/scripts/compare.mjs --local main-new --mirror deepseek-harness --old dsh-v0.3.0-rc.1 --target dsh-v0.4.0-alpha.2 --history
```

脚本只读。`mirrorState` 分别报告已到目标、仍在旧基线、落后旧基线。最后一种须由祖先关系证明，`mirrorBehindBaseline` 只计旧基线比镜像多的提交。不要把旧基线冒充镜像传入。仅 `mirrorAtTarget` 为真代表本地引用对齐，远端仍需独立核验。工作区状态对应实际检出 `workingHead`，与选定提交的净差分开。路径已剔除两个受限目录，提交数保留完整拓扑。逐提交任务使用 `--history`：合并提交相对第一父，包含继承变更，空路径记录也保留。

1. 记录双向独有提交、非合并提交、发布阶段和撤销。以两端最终树判断存续，不按提交数换算功能数。把每个提交关联到所属功能、路径及对侧改动；明确合并、测试、发布和文档的归属。
2. 关闭重命名检测，分别统计双方净差、交集、同终态和不同终态。后者不是冲突数。检查删除/修改、包迁移、同名不同实现以及不同路径的注册和消费。需要文本预判时仅对允许的共同文件使用三方只读比较，标明未覆盖重命名、合并驱动与运行语义。
3. 按发布说明逐项标记：旧基线已有、本地独有、同名不同义、上游新增、替代或撤销。给出代码证据、本地保留行为、应接入的增量、拒绝或延后理由、验收及回退点。**先读[宿主和界面保护表](references/protected-surfaces.md)**，自动合并文件也要检查。
4. 交付前重读分支头与未提交清单。发生变化时补齐增量并标明报告使用的提交。比较到此结束；不写入集成成功记录。

## 3. 获得集成授权后

- 固定开发分支和旧镜像的恢复引用，核验仓库外的 Git 备份。另存未提交、暂存和未跟踪内容；用户数据按实际位置备份数据根、桌面用户目录和开发档案，限制访问权限，不展开内容。检查复制结果；仍有写入时不得回写。禁止全量暂存、清理或硬重置。只在授权范围内更新未检出的镜像，要求提交等于目标且树一致。远端非快进须有改写授权，先备份已观察的旧提交，使用精确 `--force-with-lease=<branch>:<old-oid>`，远端移动即停止。
- 从冻结的本地头建隔离的 `codex/` 集成分支，按保护表分层审查 `git -c merge.renames=false -c diff.renames=false merge --no-commit --no-ff <target>`。合并前确认上游不触及受限目录；工作树用稀疏检出排除受限目录；工作区扫描、安装、构建、测试和启动仅在物理隔离副本中进行。涉及受限资源的步骤交由获授权的维护者处理。禁止用整文件 ours/theirs 代替逐块适配。保留本地默认值；新选项按需接入，不擅自改变权限、数据外发或启用状态。
- 安装前按[插件清单与双端验收](references/protected-surfaces.md#plugin-inventory)核对版本约束、各层入口和隔离清单。`engines.dsh` 不满足时宿主会跳过插件。只改获授权的清单，不用全局豁免或关闭版本校验。
- 新档案验证默认行为后，用[原档案副本](references/protected-surfaces.md#upgrade-profile)复验升级。按 Web 与桌面各自的安装位置记录选中、实际采用、跳过和管理页展示的版本。复验一次重启；无法获得兼容包时，保留原选择并记录恢复条件。
- 先迁移源码和所有消费者，再生成 slots、Remote、Host API、配置、持久化目录与锁文件。按[类型审查](../../../docs/cookbook/reviewing-persistence-type-changes.md)维护单一有序历史，已定版确认及 Session 代际不覆盖。只更新允许改动的末端记录；中英文文档仅重记已核实的配对。
- 按 [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) 选聚焦检查。覆盖实际 Host/Client 构建、相关静态门禁、所属测试、无密钥回放、受影响 SDK 和桌面路径。先确认隔离环境不会加载受限插件；不具备条件时明确列出未验证项，不把宿主静态比对当作运行通过。手动 Web 验证使用仓库要求的 picker overlay，并核对目标标签是否迁移了入口。
- 对照冻结本地头在同条件复现失败，区分已有问题、集成回归和环境阻塞。已知回归未解决不得落到开发分支。不得放宽样式门禁、删断言或直接刷新快照。
- 独立分支验证后更新同步记录、责任地图和清单，写明候选分支、基线和仍待验证的范围。只有开发分支确实包含目标时才能标成已合入。保存两端提交、决定、测试证据及恢复点。精确暂存，检查差异和编码。经授权提交后，再核对开发分支、工作区和镜像未漂移，按授权快进；不能用旧快照覆盖新增工作。集成、推送、发布、设备升级分别报告。

[评估场景](evals/evals.json)
