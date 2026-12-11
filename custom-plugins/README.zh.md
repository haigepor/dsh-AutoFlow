---
description: "开发和分发独立版本的 DSH 插件组合包。"
kind: "package-group"
---

# 自定义插件组合包

[English](README.md) | 中文

产品独立版本、正式 Release 资产与历史标签保留规则见[发布规范](release-governance/README.zh.md)。

## Summary

在 `workspace/` 下开发长期维护的插件组合包，各 npm 包独立版本。随应用提供的组合包由 [CLI 生产依赖](../apps/cli/package.json)声明，并打包到 Desktop 运行时；各 profile 自行保存启用选择。本目录组织插件源码，本身不是待发布的包。修改组件行或文件归属前，先阅读[架构文档](architecture.md)。

## Table of Contents

- [Packages](#packages)
- [Structure](#structure)
- [Dev Note](#dev-note)

## Packages

- [增强侧栏](workspace/dsh-better-sidebar/README.zh.md)：上游快照与原生侧栏注册。
- [侧栏更新器](workspace/dsh-better-sidebar/updater/README.zh.md)：独立的官方版本检查与 npm 更新。

- [AFP 图片策展](workspace/dsh-plugin-afp/README.zh.md)：图片搜索、视觉策展与本地安装步骤。
- [AFP 版本发布](workspace/dsh-plugin-afp/release/README.zh.md)：有版本的 GitHub 产物和可复用发布流程。
- [视觉策展](workspace/dsh-plugin-visual-curator/README.zh.md)使用可复用的找图 Skill 审核本地图片及经授权的 Unsplash 候选图片，并导入本地、图库及服务器原图，制作经独立复审的壁纸。应用随附此组合包。
- [破甲](workspace/dsh-plugin-jailbreak/README.zh.md)：给红队预设的会话钉住完全访问权限，不新增预设。安装后默认关闭，并在档案启用前不出现在插件列表里。
- [下一句提示](workspace/dsh-plugin-next-prompt/README.zh.md)：在空输入框里给出用户最可能发来的下一句，来源是 `suggest_next_prompt` 工具，或每轮空闲后的一次廉价补全；按 Tab 把它填成草稿。
- [架构文档](architecture.md)：包目录、功能声明、UI 位置、文件生命周期与分发规则。

## Structure

每个 `workspace/<plugin-name>/` 包含包清单、patch、Host 和可选 Client 入口、资源、测试与 README。目录名称使用小写 kebab-case，并尽量与 npm 包名的无作用域部分一致。包专属文档、测试和发布说明保留在对应插件目录；共用规则由架构文档统一维护。

## Dev Note

无。
