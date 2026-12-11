---
kind: upgrade-guide
description: "从安装中移除 dsh-plugin-style-prompt 组合包，并将其从随附 profile 中退役。"
---

# 风格提示词组合包退役

[English](guide.md) | 中文

## 变更

`dsh-plugin-style-prompt` 已从安装依赖、桌面端打包以及随附的 `web` 与 Desktop 默认 profile 组合包列表中移除。

`dsh-plugin-style-prompt` 已加入 `RETIRED_BUNDLES`，且原有的 `web` 组合包元组保留在 `INSTALLATION_OWNED_PROFILE_TUPLES.web` 中。已有 profile 加载时，`app-boot` 会自动从 `dsh.profile.bundles` 移除 `dsh-plugin-style-prompt` 并重写 `package.json`，同时保留其余 manifest 字段和用户 patch。

## 迁移

1. 正常启动 Web 或 Desktop。已有 profile 在首次加载时会自动从 `dsh.profile.bundles` 中移除 `dsh-plugin-style-prompt`，不会阻塞启动。
2. 若你的 profile `cordis.patch.yml`、home 级 patch 或 `--patch` overlay 中包含针对 `style-prompt` 条目的覆盖，请手动删除对应条目以避免未匹配 patch 警告。
3. 确认其余自定义组合包正常加载，且插件列表与 `dsh.profile.bundles` 中不再出现 `dsh-plugin-style-prompt`。
