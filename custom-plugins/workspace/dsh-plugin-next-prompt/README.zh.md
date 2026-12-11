---
description: "下一句提示 bundle：suggest_next_prompt 工具加上每轮空闲后的一次廉价补全，两者都落进会话日志供输入框的空行展示，按 Tab 把那一行填成草稿。"
kind: "package-reference"
---

# dsh-plugin-next-prompt

[English](README.md) | 中文

## Summary

这个 bundle 给空输入框准备用户最可能发来的下一句。两个写入方填这一行：`suggest_next_prompt` 工具让模型在已有的对话里直接说出候选；某一轮结束时模型没有调用，就由一次针对对话尾部的小补全代劳。两者都落进会话日志，输入框内置的候选行从那里读取。按 Tab 把这一行填成普通草稿文本，而不是直接发送。

## Table of Contents

- [Use this bundle](#use-this-bundle)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-bundle"></a>
## Use this bundle

Web 的 profile 模板已经选中它，新装即有。其它 profile 里加上：

```yaml
# profile cordis.patch.yml
- id: next-prompt
  name: dsh-plugin-next-prompt
  config:
    maxOutputTokens: 96
    timeoutMs: 15000
    maxInputChars: 4000
```

### When to choose it

当「候选行空着」比「每轮一个很小的请求」更糟时选它。按请求计费严格的 profile、要求单一路线的 agent，关掉它。

### Minimal configuration

每个字段都有默认值，上面那段可以缩成只有 `- id: next-prompt` 和 `name`。补全始终跑在会话已经选中的模型上——没有路线要配。`maxOutputTokens` 限制答复长度，`timeoutMs` 中止过慢的一次调用，`maxInputChars` 限定候选可读的对话尾部。

### Choosing a model

设置 → **下一句提示** 会显示候选当前跑在什么上，并打开一个列出宿主全部模型的菜单。第一项「跟随会话模型」是默认值：每个会话用它自己正在用的模型。选其它项则把某条路线钉住、对整个部署生效——做法是把 `provider` 和 `model` 写进本 bundle 的行配置，宿主实时读取。

## Understand the implementation

### Source map

- `src/host/plugin.ts` —— 工具、空闲触发、请求构造，以及纯函数 `guessFromAnswer`、`tailOf`、`alreadySuggested`、`resolveRoute`、`assertGuess`。
- `src/client/index.ts` —— 设置页章节的注册：读取已存的选项、读取模型目录、以及写入路径。
- `src/client/section.tsx` —— 那一行与它的模型菜单。
- `src/client/copy.ts` —— 可见文案，按浏览器语言取中文或英文。
- `cordis.patch.yml` —— 唯一插入行 `next-prompt`。
- `index.js` / `client.js` —— 构建出的 Host 与浏览器入口；`pnpm run build` 两个都生成，`prepack` 在打包前跑它。

已经调用过工具的那一轮会被跳过，两个生产者不会为同一轮各付一次。子代理会话跳过：它们的尾部是父代理的工作。一次失败让输入框保持原样。

### Where the guess is stored

工具调用就是日志里一条普通 `tool/call`。补全通过 `appendPluginRecord` 追加 `plugin:next-prompt/guess`，永不进入模型可见表面，并和日志其余部分一样随 fork 与恢复保留。候选行由 `@deepseek-ai/dsh-client-ui-next-prompt` 的读取器提供，它把两个写入方从同一个窗口读出来，并在下一个 `turn/start` 让旧候选过期。

## Further Exploration

- [Custom bundle architecture](../../architecture.md) —— 包布局、特性声明与分发规则。
- `packages/client/ui-next-prompt` —— 把这些候选发布给输入框的读取器。
- `packages/client/ui-conversation` —— 候选行与按 Tab 取用的手势。

## Dev Note

记录刻意放在 `SessionEventMap` 之外：候选是显示数据，读取方丢掉它不影响日志其余部分的解释，这正好是插件记录的契约。要防御式读取——恢复出来的记录带着旧版写入方的任意 JSON。

## Model Experience

### Guess completion

#### What the model sees

一次请求，由最新的若干条可读消息按 `role: text` 拼成，受 `maxInputChars` 限制；系统指令要求用用户的语言答一行短句，不带引号与标签，没有像样的下一句则答 `NONE`。请求不带工具。

#### Token effect

两端都有界：输入最多 `maxInputChars` 个字符，输出最多 `maxOutputTokens`。它完全不碰对话本身的消息。

#### KV Cache effect

对对话没有影响。辅助请求是独立的序列，它的答复以记录形式进日志，模型永远不会读回。

## Known Limitations and Deferred Work

- **每个空闲轮一次请求。** 没调用工具的那一轮会多一次补全，跨会话不做批量。
- **没有更便宜的路线。** 候选跑在会话自己的模型上；想换成更便宜的模型，需要本仓库并未内置的逐模型价格数据。
- **候选行需要读取器包。** profile 里没有 `@deepseek-ai/dsh-client-ui-next-prompt` 时，候选只进日志不会显示。
- **只在桌面端显示。** 手机输入框隐藏这一行与键帽，因为那里没有 Tab 键。
