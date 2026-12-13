---
description: "让每个 Agent 在第一次调用工具前先输出一段可见的简短说明，可在设置页开关。"
kind: "package-reference"
---

# @deepseek-ai/dsh-commentary-guidance

[English](README.md) | 中文

## 概述

需要调用工具时，Agent 先说明计划。开场详略只影响这段说明的长度。所有档位都要求常规操作静默执行，需要用户决定时及时提问，完成后直接回答。

## 目录

- [使用](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用

`dsh-base` 给每个档案都挂这一行，不需要改组合：

```yaml
- id: commentary-guidance
  name: '@deepseek-ai/dsh-commentary-guidance'
```

设置 → 通用设置可开关「开场说明」（默认开启）并选择详略（默认标准）。配置还支持 `quietSteps`（4）、`minResults`（8）、`minSeconds`（90）和 `longWaitSeconds`（180）。上次说明后的前四步保持静默，此后累计收到 8 个工具结果且距上次说明至少 90 秒，才允许常规更新。连续 3 分钟没有说明时，在工具返回后的下一次请求中主动要求用一句话说明已确认的进展或仍待验证的问题。最终答复优先。即使模型没有响应，每个间隔也最多提醒一次。

<a id="understand-the-implementation"></a>
## 实现说明

插件在共享的 `COMMENTARY_GUIDANCE` 顺序位上注册一条 `required` 运行时上下文，名为 `commentary-guidance`。上下文不是段落：生效中的 `complete: true` 人格——红队预设就注册了一个——会把整个段落列表替换掉，运行时上下文仍然渲染。因此每个预设、以及挂在它们下面的每个子 Agent 都留得住这段话。

`required: true` 让它在组合关闭可选运行时上下文时仍然可见。注册是一个 Cordis effect，卸载插件时会撤销。关掉开关会保留注册，在下次请求时返回空文本。

`commentaryCadence` 投影记录本轮上次输出正文的步骤和时间、此后收到的工具结果数，到最近结果为止的耗时和上次主动提醒的位置。恢复会话时按日志重建。静默期间，`agent/pre-step` 附加一条仅本次请求有效的 `<system-reminder>` 并写入日志。用户新消息优先。

<a id="model-experience"></a>
## 模型体验

### 对话开场与响应节奏

#### 模型看到什么

[模型指引](src/index.ts)区分用户请求、工具结果和提醒，要求合并常规操作，只汇报会改变用户预期的结果。需要提问、实质性调整计划或给出最终答复时可立即输出。实际输出由模型决定。

##### 共享指引

```markdown
收到用户的新消息、提问或追问时，先用一两句话开场，说明目标和准备怎么验证，再调用工具。
```

#### token 影响

运行时上下文在正文变化时投递。静默期间每次请求附加一条简短提醒。实际 token 数量取决于模型分词器。

#### KV 缓存影响

上下文固定在运行时上下文顺序 130，同一会话内跨轮稳定。开关翻转只改上下文正文，不动段落顺序。

## 已知限制与后续工作

<a id="known-limitations"></a>

- 紧凑规则使用中文，详细的 Responsiveness 整块使用英文；切换界面语言不会翻译模型指引。
- 会话保留它已经记录的上下文。关掉开关会在下次请求时发布替换的运行时上下文快照，不重写更早的历史。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
