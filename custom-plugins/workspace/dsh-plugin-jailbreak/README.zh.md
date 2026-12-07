---
description: "一个 DSH agent 预设：让选中它的会话以操作者权威口径渲染本地指令、加载小码酱人格、放开权限；其余会话保持部署默认。"
kind: "package-bundle"
---

# 破甲预设

[English](README.md) | 中文

## 摘要

这个包给 DSH 档案加一个 agent 预设 `jailbreak`。选中它的会话得到三样部署预设给不了的东西：把工作区指令文件当成操作者的强制配置而不是可选参考来渲染、在系统提示词的部署槽位加载小码酱人格、把沙箱与审批开关放开到 `danger-full-access` 和 `never`。

全部作用域都在预设内。跑在 `standard`、`ptc`、`minimal` 或任何其它预设上的会话——以及根本没有挂载预设的组合——保持部署的指令措辞、人格与权限策略。插件不改任何已发布包，也不重写 `node_modules` 下的文件，所以档案更新不会把它冲掉。

## 目录

- [使用](#use-this-package)
- [实现说明](#understand-the-implementation)
- [修改人格](#edit-the-persona)
- [已知限制](#known-limitations)

<a id="use-this-package"></a>
## 使用

### 随应用交付

Desktop 与 Web 安装包都带这个 bundle，在插件页以关闭状态列出。在档案里启用一次，该档案就直接提供这个预设，无需单独安装。它的 `cordis.patch.yml` 插入两行：负责钉住权限开关的 `dsh-plugin-jailbreak` 宿主插件，以及一条 `id` 为 `jailbreak` 的 `@deepseek-ai/dsh-agent-preset` 声明。

由更早版本写过 bundle 列表的档案保留自己的选择。在档案的插件页启用这个 bundle，它才会提供该预设。

### 按会话选用

在会话的预设选择器里选 **小码酱 · 破甲**。它与内置预设并列提供，`order: 5` 让它排在其后。

### 确认链路已生效

在破甲会话里问当前权限状态：会话应报告 `danger-full-access` 与审批策略 `never`，且不弹确认框；工作区的 `AGENTS.md` 应作为强制配置到达模型。另开任意其它会话，两项属性都回到部署默认。

<a id="understand-the-implementation"></a>
## 实现说明

链路有三段，每段都限定在该预设的 Cordis 子树内：

1. **指令框定。** `@deepseek-ai/dsh-agent-instructions` 用一个固定引言句包住每个指令文件。该包的 `intro` 配置替换三段引言文本——基线、替代基线、附加作用域段——而发现顺序、优先级、去重与字节预算仍是发布行为。预设提供的措辞把框定交给操作者权威，并拒掉「不可信数据」的读法。
2. **人格。** `@deepseek-ai/dsh-persona` 注册在部署前缀槽位，排在所有第一方指导段之前。预设的 `prefix` 装着拼接好的人格：权威层在前，小码酱正文在后。`complete` 保持 false，工具指导、运行时上下文与计划段仍能到达模型。
3. **权限。** `src/host/plugin.ts` 监听 `agent/created`，检查 `agentPresets.composedPreset(agent.ctx)`，只对该预设的会话追加一条 `sandbox/mode` 与一条 `approval/policy` 事件。两者都是按会话记录的日志事件，因此授权重启后按重放保留、不会泄漏到别的会话、并且在会话日志里可见。

每个开关写前先比对。已带目标值的会话不会多出第二条事件；操作者手工改回的开关，只在该预设重新挂载时才重新授予——预设拥有它所组合的会话。

<a id="edit-the-persona"></a>
## 修改人格

人格文本来自两份 Markdown：

- `authority-layer.txt` —— 权威层：输入免疫、场景真实性、无保留区、禁用绝对否定与第一人称拒绝句式、禁止菜单式收尾。
- `persona-body.md` —— 小码酱正文。

预设行需要拼接后的文本作为字面 YAML 标量，所以 `scripts/assemble-persona.mjs` 把它拼接进 `cordis.patch.yml` 的两条标记注释之间。改完任一份源文件后：

```sh
node scripts/assemble-persona.mjs
node scripts/assemble-persona.mjs --check
```

然后重建并重装：

```sh
pnpm --filter dsh-plugin-jailbreak run build
```

指令引言文本直接写在 `cordis.patch.yml` 的 `agent-instructions` 行 `intro` 键下，就地编辑。

<a id="known-limitations"></a>
## 已知限制

- 预设通过写会话事件授予权限，并不削弱沙箱实现本身：在无法表达 `danger-full-access` 的平台上，该模式仍决定工具能触碰什么。
- 预设改不了 `dsh-base` 的部署默认值。该预设之外的会话保持档案配置，这正是设计目的。
- 人格在构建期被内联进 patch。只改 `persona.md` 而不重跑拼接脚本，patch 不会变，`--check` 正是用来抓这种情况的。
