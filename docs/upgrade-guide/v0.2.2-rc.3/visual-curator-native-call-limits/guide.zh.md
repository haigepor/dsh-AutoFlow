---
kind: upgrade-guide
description: Visual Curator 的原生分析、找图和直接裁剪不再执行模型调用次数上限。
---

# 原生图片流程调用限额

[English](guide.md) | 中文

## 变更

Visual Curator 的原生分析、找图和直接裁剪会统计主代理、子代理及上下文压缩请求，但不再因达到 `limits.maxVisionCalls` 而停止。原生找图也会在超过 `limits.maxSearchPlanningRounds` 后继续规划查询，并在超过 `limits.maxSearchBoundaryReviews` 后继续所需的独立复核。来源页数、候选数、下载量和并发额度继续生效。匹配规则、评分和独立复核要求保持有效。

恢复已保存的原生分析、找图或直接裁剪时使用该调用准入策略，保留已有计数和冻结的图片要求。兼容接口请求继续使用配置的模型调用上限。无需转换已有记录。

## 迁移

1. 同时更新 Host 和 Visual Curator，在当前任务暂停或完成后重启 Profile。保留 `vision.provider`、`vision.model` 和凭据引用。已有调用限额字段仍用于执行这些限额的流程。
2. 开启定时原生找图前，核对 `limits.maxSearchPages`、`limits.maxCandidates`、`limits.maxDownloadBytes`、`limits.maxConcurrentRequests` 和 `limits.maxBatchSubagents`。有限的 `maxVisionCalls` 值不构成原生分析、找图或直接裁剪的调用次数上限。
3. 启动原生任务，或先打开所属 Session，再恢复暂停或中断的任务。确认任务板显示 `budget.limit: null`，真实调用计数持续增长。已完成的部分结果 Run 仍可读取；需要额外工作时启动新批次。调度及入选行为见[插件参考](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.zh.md)。
