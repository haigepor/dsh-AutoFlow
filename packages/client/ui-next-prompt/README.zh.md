---
description: "把每个会话的下一句候选发布到输入框空行的浏览器读取器：同时读取 suggest_next_prompt 的工具调用与空闲补全写入的插件记录，来源是同一个会话窗口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-next-prompt

[English](README.md) | 中文

## Summary

`dsh-client-ui-next-prompt` 用「用户最可能发来的下一句」填满输入框的空行。它从同一个会话窗口读两个写入方——某一轮发出的 `suggest_next_prompt` 工具调用，以及某个空闲轮追加的插件记录——把这一轮仍然占有的最新候选发布到 `ctx.conversation.nextPrompt`。输入框用这一行替代占位符，按 Tab 把它填成普通草稿文本。本包不生产候选；生产的 `dsh-plugin-next-prompt`。

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Web 组合已经把它当作 Client 行挂载；profile 只需要再加上生产候选的那个 bundle。

```yaml
- id: ui-next-prompt
  name: '@deepseek-ai/dsh-client-ui-next-prompt'
```

### When to choose it

和 `dsh-plugin-next-prompt` 一起用：那个 bundle 生产，本包显示。没有 bundle 时这一行保持原样。

### Minimal configuration

不需要配置。本包没有旋钮；它的每个判断都是对会话日志的一次读取。

## Understand the implementation

### Source map

- `src/client/tool-contract.ts` —— 两个半边约定的工具名、记录类型与行字符上限。
- `src/client/guess.ts` —— 重放读取器：运行中这一轮仍然占有的最新候选，两个写入方都认。
- `src/client/index.ts` —— 生产者：每个已打开会话一个窗口订阅，发布到 `ctx.conversation.nextPrompt`。
- `src/index.ts` —— 空的 Host 半边；本包只发浏览器代码。

候选不会存两遍：工具调用与记录本身就是日志里的记录，重放、回退、切换会话都会落到同一个答案。比候选更新的 `turn/start` 会让它过期，用户一发送，这一行就清掉。

## Further Exploration

- `custom-plugins/workspace/dsh-plugin-next-prompt` —— 写入这些候选的工具与空闲补全。
- `packages/client/ui-conversation` —— 输入框的候选行、`Tab` 键帽，以及本包写入的 `NextPrompts` 注册表。

## Dev Note

两个写入方共享的是字面量而不是 import：bundle 不能导入包的值，所以 `tool-contract.ts` 重述了 bundle 声明的工具名与记录类型。只改一边而不改另一边，会让这一行静默地不再更新。

## Model Experience

### Row content

#### What the model sees

什么都看不到。候选是显示数据：工具调用里已经有 `suggest_next_prompt`，记录 `plugin:next-prompt/guess` 永不进入模型可见表面。

#### Token effect

没有。本包不往请求里加任何内容。

#### KV Cache effect

没有。它发布的内容都到不了请求头。

## Known Limitations and Deferred Work

- **每轮一个候选。** 更新的候选替换旧的，而不是同时给出两个。
- **消费只发生在客户端本地。** Tab 清掉注册表条目，日志里的调用仍在，重新加载后会再读出来，所以取走之后再刷新会看到它重新出现，直到下一轮开始。
- **只在桌面端显示。** 手机输入框隐藏这一行与键帽，因为那里没有 Tab 键。
