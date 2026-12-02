---
kind: upgrade-guide
description: "Visual Curator 新代理批次必须执行灯箱复核，候选数量上限不能为零。"
---

# Visual Curator 绝对风格检查

[English](guide.md) | 中文

## 变更

新的 `agent-batch` 找图任务固定 `searchQuality` 版本 `8`、`contactSheetProtocol: style-gate-v2` 和 V4 找图技能。只有灯箱复核的最终判定为 `fit` 的候选才能入选。允许零结果。技术失败或复核预算耗尽时停止筛选，不按基础分补齐目标数量。历史 v7 Run 保留冻结策略。

此前设置 `limits.searchContactSheetMaxCandidates: 0` 可以关闭灯箱复核。新的 `agent-batch` 启动会拒绝此值，返回 `CuratorError`，错误码为 `invalid-input`，阶段为 `search-start`。配置解析器仍接受零以保留历史任务，但不能用它关闭新批次的复核。

## 迁移

1. 在 profile overlay 或 `cordis.yml` 的 Visual Curator Provider 配置中，删除显式的 `limits.searchContactSheetMaxCandidates: 0`，使用默认值 `20`，或将其设置为 `1` 到 `24` 的整数。

   ```yaml
   limits:
     searchContactSheetMaxCandidates: 20
   ```

2. 等当前工作空闲后重新加载 Host，再启动新的 `agent-batch` 找图任务。确认任务受理成功，入选结果的最终判定均为 `fit`。任务完成但零匹配不表示发生技术失败。
3. 保留现有任务记录和 Session 日志。继续已受理任务时仍使用已保存策略；需要版本 `8` 时创建新任务。
