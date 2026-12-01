---
kind: upgrade-guide
description: "Visual Curator 批次子代理上限改为 1–10、默认 10；已保存的大于 10 的值需要修改配置。"
---

# Visual Curator 批次子代理上限

[English](guide.md) | 中文

## 变更

Visual Curator 的 `limits.maxBatchSubagents` 接受 1 到 10 的整数，默认值为 10。此前接受 1–32，默认值为 6。已保存的 11 到 32 现在会导致配置校验失败。显式设置的 6 继续保留为 6。已受理的批次保留冻结上限，包括正在以 6 运行的批次；修改档案设置不会热改这些批次。

实际并发还受原生全局上限约束，取更严格的值。[子代理复用与任务隔离](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.zh.md)保留原图、回执和原生会话历史。本次变更不需要迁移 Session 格式或 SDK。

## 迁移

1. 在档案设置或 `cordis.yml` 中打开 Visual Curator 插件配置。如果 `limits.maxBatchSubagents` 为 11–32，将其改为所需的 1 到 10 的整数。保留显式的 6 可以继续使用该上限；省略此键时，新批次使用默认值 10。

   ```yaml
   limits:
     maxBatchSubagents: 10
   ```

2. 等当前工作空闲后重新加载 Host，再创建新批次。确认原生任务板显示所选的批次上限；全局上限更严格时，实际有效上限应更低。已有受理批次保留已保存的值。
3. 保留现有任务记录、原图和生图回执。不要改写 Session 日志，也不要为了应用新默认值而重启运行中的批次。
