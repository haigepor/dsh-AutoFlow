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

「步骤标题语言」（`titleLanguage`）默认为英文。必需的 `step-title-language` 上下文要求模型用所选语言在待办项、工具描述和步骤标题中概括新操作。即使关闭开场说明，下一次模型请求也会使用新设置。已有标题保留原文。

设置 → 通用设置可开关「开场说明」（默认开启）并选择详略（默认标准）。`periodicCheckpoints` 默认关闭。累计 14 条工具结果且经过 8 分钟，或有结果且经过 10 分钟时，提醒模型判断是否值得汇报。同一实验中的中间数据和常规调整只更新步骤短标题，结果影响决策时再集中汇报。静默达到 12 分钟后，要求模型说明进展或具体在等什么。提醒在工具返回后的下一次模型请求中发送，提醒本身不重置静默时间。手动继续任务时，先简述恢复位置。启用定期检查后，常规检查默认需要 8 步（`quietSteps`）、15 条结果（`minResults`）和 180 秒（`minSeconds`）。首次成功修改可提前触发检查；慢操作达到 300 秒（`longWaitSeconds`）也可触发。两个步骤后仍未回应时只追问一次。最终答复优先。

<a id="understand-the-implementation"></a>
## 实现说明

插件在共享的 `COMMENTARY_GUIDANCE` 顺序位上注册一条 `required` 运行时上下文，名为 `commentary-guidance`。上下文不是段落：生效中的 `complete: true` 人格——红队预设就注册了一个——会把整个段落列表替换掉，运行时上下文仍然渲染。因此每个预设、以及挂在它们下面的每个子 Agent 都留得住这段话。

`required: true` 让它在组合关闭可选运行时上下文时仍然可见。注册是一个 Cordis effect，卸载插件时会撤销。关闭开场说明后，不再发送开场与进度指引及提醒。最终答复指引 `final-answer-guidance` 和步骤标题语言指引 `step-title-language` 仍然生效。

`commentaryCadence` 投影分别记录汇报请求和新正文，用摘要识别重复内容。只有匹配到成功的工具结果才累计编辑次数。恢复会话时按日志重建。步骤开始前的提醒写入会话，用户新消息优先。

<a id="model-experience"></a>
## 模型体验

### 对话开场与响应节奏

#### 模型看到什么

[模型指引](src/index.ts)区分用户请求、工具结果和提醒，要求合并常规操作，只汇报会改变用户预期的结果。需要提问、实质性调整计划或给出最终答复时可立即输出。最终答复先说结果。简单问题通常用一到三句话回答。报告开头点明结果和未解决的问题，有可比数据时用简短的 Markdown 表格列出关键指标，必要时给出一条具体建议。正文直接展示，不使用折叠面板。用户明确指定格式或需要详细说明时，以用户要求为准。实际输出由模型决定。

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
