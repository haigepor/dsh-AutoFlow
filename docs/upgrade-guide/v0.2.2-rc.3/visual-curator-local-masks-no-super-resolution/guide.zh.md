---
kind: upgrade-guide
description: Visual Curator 移除学习型超分，并提供可选的本地对象掩码后端。
---

# Visual Curator 本地掩码与尺寸适配

[English](guide.md) | 中文

## 变更

Visual Curator 不再执行学习型背景重建或主体增强。ESPCN 权重、Worker 和 ONNX 运行依赖已移除，活动图片工作流不再包含增强节点。目标尺寸通过普通重采样适配，之后仍按配置独立复审质量。重采样不恢复细节，也不会让模糊结果自动通过。

历史增强设置、结果标识和复审回执仍可只读校验。冻结任务配置与源文件不改写。已有 `wallpaper.clarity` 和 `wallpaper.backgroundResolution` 设置不能在更新后的执行器中启用推理。

可选后端 `wallpaper.processing.sourceSegmentation.version: mediapipe-interactive-v1` 在独立的无界面 Chrome 进程中使用 MediaPipe 1.2.3 CPU 掩码。原生 Agent 选择提示点并独立审核掩码覆盖。未知掩码保留证据并停止生成，不静默回退到猜坐标；此后端默认关闭。

新直接裁剪任务冻结 `resolutionPolicy: resize-only-v1`，对实际交付像素执行一次完整质量复审；局部疑点核验与原图截断边的接缝检查保留。本地掩码实验目前仅支持静物，人物、动物、车辆及不确定掩码在生图前停止。

版本 `mediapipe-interactive-v2` 需为新任务显式启用，冻结可见部件归属、原图关系和局部掩码修正限额；v1 任务继续使用自身协议。当前受理还分别冻结 `processing.nativeAgentControls`：协调默认 low/4096/0，操作默认 low/1024/0，与证据采样分开；历史绑定缺少字段时保留继承。原生思考强度选择继续可见且可由用户修改，输出 token 与温度覆盖随批次结束。

## 迁移

1. 构建并加载更新后的插件。源码用户准备好重启桌面时运行 `pnpm run dev:desktop`；单独使用 `start:desktop` 会跳过构建。
2. 维护可编辑配置时移除过时的增强字段。保留冻结任务记录和全部历史结果，无需迁移数据。
3. 在新任务评估本地掩码时显式配置分割版本。需安装 Chrome，或选择 `browserChannel: msedge`、明确的 `executablePath`。固定版本的分割模型与包内 WASM 必须存在。像素、置信度和超时限制随任务冻结。
4. 确认活动工作流没有增强节点、最终尺寸正确，质量失败仍维持失败。扩大使用范围前，对照掩码身份、可见部件覆盖和完整工作流耗时。

新直接裁剪任务采用四边固定安全区，坐标换算允许一个输出像素误差，并冻结有界最终复审策略（继承模型原生推理/输出参数、180 秒、开始输出后静默 60 秒；不限制思考字符或上下文）。已有任务不升级。领取请求的输出参数及每个子代理的继承基线记录在原生投影中，任务切换时还原；新的 worker-controls 归属事件要求使用当前插件读取。MediaPipe v3 仍须显式启用，语义部件 ID 与可替换点位证据分开，采用原色轮廓/点标注，并在生图前阻止未解释的跨实体掩码冲突；v1/v2 历史保持不变。
