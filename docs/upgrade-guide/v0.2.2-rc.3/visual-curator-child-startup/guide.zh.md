---
kind: upgrade-guide
description: "Visual Curator 在原生子代理创建超时后停止当前图片搜索，不再要求协调代理重复派发。"
---

# Visual Curator 子代理启动失败

[English](guide.md) | 中文

## 变更

Visual Curator 将原生找图子代理创建超时记为 `NATIVE_CHILD_STARTUP_TIMEOUT`，不再返回要求重试参数的 `INVALID_ARGS`。当前图片的搜索执行失败，协调代理及依赖它的工作代理停止；其他图片的搜索独立进行。已有结果保留，启动期限仍为 60 秒。

S/A 流水线进度仅读取当前找图会话，不再每次轮询都重建全部历史启动视图。

## 迁移

失败代码的调用方需将 `NATIVE_CHILD_STARTUP_TIMEOUT` 识别为本地启动失败，而非可自动重试的参数错误。检查桌面服务状态后，明确重试受影响图片。重启桌面加载更新前先停止已有工作；历史任务无需迁移，此更新不自动重启失败任务。
