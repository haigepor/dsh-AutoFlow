---
description: "面向变更请求面板的实验性 GitHub CLI 安装与登录入口。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-github-cli

[English](README.md) | 中文

## Summary

这个可选的实验性组合包在插件页增加一个 GitHub CLI 设置页：检查 Host 上是否存在 `gh`，显示版本与 `github.com` 登录状态，未安装时通过平台包管理器安装，未登录时打开官方终端登录流程。

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

在**插件**页开启本组合包。详情页会显示 GitHub CLI 是否已安装、版本，以及 `github.com` 是否已登录。**安装 GitHub CLI** 在 Windows 上使用 `winget`，在 macOS 上使用 Homebrew；其他系统显示官方安装页。**登录**会打开一个终端执行官方 `gh auth login` 命令，完成后页面刷新为已登录账号。现有的「变更请求」面板读取同一份 `gh` 凭据存储。

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>维护者细节 — 点击展开</summary>

`cordis.patch.yml` 插入一行 `@deepseek-ai/dsh-github-cli`，提供 `githubCli` Remote 和组合包详情页。Host 服务通过 `ctx.subprocess` 运行 `gh`、`winget` 或 `brew`，并为终端登录写一个临时脚本。安装成功后，它会把 `gh` 所在目录加入 Host 的 `PATH`，因此现有的 `forge-github` 提供方无需重启即可找到它。

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[GitHub CLI 手册](https://cli.github.com/manual/) · [Forge 子系统](../../../docs/subsystems/forge.zh.md) · [Forge 组合包](../forge-bundle/README.zh.md)

-----

<a id="model-experience"></a>
## Model Experience

无，因为本组合包只安装并登录 Host 工具，不贡献模型上下文或 Session 事件。

#### KV Cache effect

没有影响；本组合包不增加请求内容或工具 schema。

## Known Limitations and Deferred Work

- 自动安装仅支持 Windows `winget` 和 macOS Homebrew；Linux 及其他系统显示官方安装页。
- 登录会打开终端窗口，需要人工完成 GitHub 的浏览器授权流程。
