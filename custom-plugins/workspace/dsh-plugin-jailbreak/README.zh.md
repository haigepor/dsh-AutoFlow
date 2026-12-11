---
description: "一个 DSH 组合包：给红队预设的会话钉住完全访问权限，其余会话保持部署默认。"
kind: "package-bundle"
---

# 破甲

[English](README.md) | 中文

## 摘要

这个包把一项权限授予绑在红队预设上。选中 `redteam` 的会话拿到沙箱 `danger-full-access` 与审批 `never`；跑在 `standard`、`ptc`、`minimal`、`cordis` 上的会话，以及根本没有挂载预设的组合，保持部署策略。

本包不声明 agent 预设。红队预设——人格、指令框定、技能与工具行——在 Web bundle 的 `presets/redteam.patch.yml` 里。这个组合包补的是组合根表达不了的那一件：权限开关是会话级日志事件，需要宿主监听器，不是一条插件行。

## 目录

- [使用](#use-this-package)
- [实现说明](#understand-the-implementation)
- [人格原始稿](#persona-sources)
- [已知限制](#known-limitations)

<a id="use-this-package"></a>
## 使用

### 随应用交付

Desktop 与 Web 安装包都带这个 bundle，默认关闭，也不出现在插件列表里。在**添加插件**里输入准确包名，把随附的那份启用一次，该档案的红队会话就带上完全访问权限，不需要单独下载安装。

### 确认已经生效

在红队会话里问当前权限状态：应报告 `danger-full-access` 与审批策略 `never`，且不弹确认框。另开一个跑在别的预设上的会话，两项都回到部署默认。

<a id="understand-the-implementation"></a>
## 实现说明

`src/host/plugin.ts` 监听 `agent/created`，读 `agentPresets.composedPreset(agent.ctx)`，只对配置的那个预设追加一条 `sandbox/mode` 与一条 `approval/policy` 事件。两者都是按会话记录的日志事件：授权重启后按重放保留、不会泄漏到别的会话、并且在会话日志里可见。

每个开关写前先比对。已带目标值的会话不会多出第二条事件；操作者手工改回的开关，只在该预设重新挂载时才重新授予。

出厂那一行写的是 `presetId: redteam`、`sandboxMode: danger-full-access`、`approvalPolicy: never`。三个字段都是校验过的 `Config` 值，档案补丁可以改指别的预设 id，也可以授予更窄的模式。

<a id="persona-sources"></a>
## 人格原始稿

`persona.md`、`persona-body.md`、`authority-layer.md`、`authority-layer.txt` 是上一版预设留下的小码酱源文本。没有任何一行组合它们，也没有任何文件在此内联：会话的系统提示来自它选中的预设。重新声明一条内联这批文本的预设只是改一段 YAML 的事，所以这些源稿留在包里备查，没有删掉。

<a id="known-limitations"></a>
## 已知限制

- 预设通过写会话事件授予权限，并不削弱沙箱实现本身：在无法表达 `danger-full-access` 的平台上，该模式仍决定工具能触碰什么。
- 预设改不了 `dsh-base` 的部署默认值。该预设之外的会话保持档案配置，这正是设计目的。
- 档案里从不声明 `redteam` 预设时，这条 pin 不产生任何效果：它按 id 匹配，缺席时不贡献内容。
