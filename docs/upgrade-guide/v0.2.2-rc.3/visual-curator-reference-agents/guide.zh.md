---
kind: upgrade-guide
description: Visual Curator 的新原生参考图分析需要 Profile 提供原生批次代理服务。
---

# 原生参考图分析代理

[English](guide.md) | 中文

## 变更

使用原生视觉模型的新参考图分析由一个主 Session 调度观察和归纳子任务。此前仅提供原生 LLM 服务的自定义 Profile，还需要直接裁剪所用的原生 Agent、Subagent、Session Controller、Session 持久化、工作区和附件服务。缺少服务时以 `capability-unavailable` 拒绝启动，不会悄悄切换接口。已经接受的分析保留原执行模式、观察、来源额度和调用计数；模型调用准入遵循[原生调用限额策略](../visual-curator-native-call-limits/guide.zh.md)。

## 迁移

1. 同时更新 Host 和 Visual Curator。标准 Web 组合提供原生批次服务；自定义组合需要提供直接裁剪所需的同一组服务。
2. 保留已有 `vision.provider`、`vision.model` 和凭据引用，在 Profile 初始化完成后启动新的参考图分析。`limits.maxAnalysisImagesPerTask` 控制每个观察任务的图片数，默认值为 2；原生子代理容量同时受 `limits.maxConcurrentRequests` 和 `limits.maxBatchSubagents` 限制。
3. 打开**分析过程**，确认可查看主会话和子任务。观察与归纳完成后，核对数据集的样本和规则数量。历史分析仍可通过原记录视图查看。
