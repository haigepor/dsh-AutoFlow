---
description: "让每个 Agent 在第一次调用工具前先输出一段可见的简短说明，可在设置页开关。"
kind: "package-reference"
---

# @deepseek-ai/dsh-commentary-guidance

[English](README.md) | 中文

## 概述

这个部署里的 Agent 每次回复先输出一句可见的简短说明再调用工具，多步执行期间只在关键步骤之间补一句，最终回复仍然收束为结论与依据。同一条上下文还带着 Responsiveness 规则：开场说明覆盖什么、如何接上之前的工作、语气、只读操作可以省略，以及长任务的进度更新节奏。设置页一个开关控制整段文本，写的是本条目 `enabled` 这个 volatile 字段。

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

`enabled` 默认 true。设置 → 通用 → 「开场说明」可以关掉；写入落在档案补丁里，并更新实时值，不重新挂载条目。

<a id="understand-the-implementation"></a>
## 实现说明

插件在共享的 `COMMENTARY_GUIDANCE` 顺序位上注册一条 `required` 运行时上下文，名为 `commentary-guidance`。上下文不是段落：生效中的 `complete: true` 人格——红队预设就注册了一个——会把整个段落列表替换掉，运行时上下文仍然渲染。因此每个预设、以及挂在它们下面的每个子 Agent 都留得住这段话。

`required: true` 让它在组合关闭可选运行时上下文时仍然可见。注册是一个 Cordis effect，卸载插件时会撤销。关掉开关会保留注册，在下次请求时返回空文本。

<a id="model-experience"></a>
## 模型体验

### 对话开场与响应节奏

#### 模型看到什么

每个会话多一条带来源的用户角色上下文。开头是下面那段紧凑规则，接着是 Responsiveness 整块：动手前说一句，之后只在阶段变化时补一句；不逐条播报命令，能并行的调用放进同一步，让一句开场覆盖整组；结果之后只说影响，不复述输出；长任务大约每分钟一行进度，全文在[插件入口](src/index.ts)。它在文本变化时进入持久化请求历史，包括首次请求和开关翻转后的下次请求。文本不变时不会每轮重复。指引要求模型在动手前说明下一步阶段，最终回复带上结果；它不强制保证模型行为。

##### 共享指引

```markdown
收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出简短可见文字回应（已知的先答，需要查或做的用一句 commentary 说清接下来要做什么），再调用工具；多步执行期间只在关键步骤之间穿插简短 commentary（交代阶段结果或下一步），不必每次工具调用都写，最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。
```

#### token 影响

一条包含中文规则和英文 Responsiveness 整块的上下文，在文本变化时投递，不是每轮重复。运行时上下文包装前的完整 UTF-8 文本约 4.2 KB；token 数量取决于模型分词器。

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
