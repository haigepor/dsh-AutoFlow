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

设置 → 通用设置可开关「开场说明」（默认开启）并选择详略（默认标准）。配置还支持 `quietSteps`（4）、`minResults`（8）、`minSeconds`（90）和 `longWaitSeconds`（180）。常规汇报需要经过 4 步、收到 8 条结果且间隔满 90 秒。已有 8 条结果后首次编辑成功，可以提前触发汇报。慢操作在 3 分钟后返回结果也可触发。两个步骤仍没有回应时只追问一次。此后仅当首次编辑成功或工具累计两次报错且满足最小间隔时再提醒。最终答复优先。

<a id="understand-the-implementation"></a>
## 实现说明

插件在共享的 `COMMENTARY_GUIDANCE` 顺序位上注册一条 `required` 运行时上下文，名为 `commentary-guidance`。上下文不是段落：生效中的 `complete: true` 人格——红队预设就注册了一个——会把整个段落列表替换掉，运行时上下文仍然渲染。因此每个预设、以及挂在它们下面的每个子 Agent 都留得住这段话。

`required: true` 让它在组合关闭可选运行时上下文时仍然可见。注册是一个 Cordis effect，卸载插件时会撤销。关掉开关会保留注册，在下次请求时返回空文本。

`commentaryCadence` 投影分别记录汇报请求和新正文，用摘要识别重复内容。只有匹配到成功的工具结果才累计编辑次数。恢复会话时按日志重建。步骤开始前的提醒写入会话，用户新消息优先。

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

运行时上下文在正文变化时投递。仅在说明后的下一次请求中附加静默提醒。实际 token 数量取决于模型分词器。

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
