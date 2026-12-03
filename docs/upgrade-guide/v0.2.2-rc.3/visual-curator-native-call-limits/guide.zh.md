---
kind: upgrade-guide
description: 视觉策展的原生直接裁剪继续统计模型调用次数，不按配置的模型调用上限停止。
---

# 原生直接裁剪调用限额

[English](guide.md) | 中文

## 变更

原生直接裁剪会统计模型请求，到达 `limits.maxVisionCalls` 时仍可继续。符合条件的已保存原生直接裁剪任务恢复后也采用此准入策略，并保留原有计数及冻结的图片要求。兼容供应商接口的请求仍受配置的模型调用上限约束。下载及并发限制仍适用。已有记录无需转换。

## 迁移

1. 同步更新 Host 和视觉策展，然后在当前工作暂停或结束时重启 profile。保留 `vision.provider`、`vision.model` 和凭据引用。为兼容供应商请求保留 `limits.maxVisionCalls`。
2. 检查新直接裁剪批次的 `limits.maxDownloadBytes`、`limits.maxConcurrentRequests` 和 `limits.maxBatchSubagents`。即使原生模型调用不设上限，这些限制仍然生效。
3. 启动原生直接裁剪批次，或在所属会话恢复符合条件的已保存批次。确认原生任务板显示 `budget.limit: null`，且工作执行时真实调用计数增长。已完成的部分结果仍可读取。需要额外处理时，启动新的直接裁剪批次。见[插件参考](../../../../custom-plugins/workspace/dsh-plugin-visual-curator/README.zh.md#wallpaper-workflow)。
