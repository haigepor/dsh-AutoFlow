---
description: "下一句提示会在回复期间准备候选，等本轮正常结束后再显示。按 Tab 即可填入草稿。"
kind: "package-reference"
---

# dsh-plugin-next-prompt

[English](README.md) | 中文

## Summary

本轮回答结束后，空输入框会显示一句建议。按 Tab 可以填入草稿，编辑后再发送。模型可以直接调用 `suggest_next_prompt` 给出建议；否则插件会在最终回答输出时提前生成候选，等本轮正常结束后再显示。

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

插件的 `cordis.patch.yml` 使用以下默认配置：

```yaml
- insert:
    - id: next-prompt
      name: dsh-plugin-next-prompt
      config:
        provider: ''
        model: ''
        prewarmMinChars: 32
        maxOutputTokens: 512
        timeoutMs: 15000
        maxInputChars: 6000
```

### When to choose it

如果希望在长回复结束后尽快看到下一句，保留默认预热。若希望辅助请求与主回复串行执行，将 `prewarmMinChars` 设为 `0`。

### Minimal configuration

`prewarmMinChars` 是开始预热所需的最少可见字符数。短回复会等到会话空闲后再请求。`maxInputChars` 限制对话和工具摘要的总长度，`maxOutputTokens` 限制每次生成的长度，`timeoutMs` 限制每次请求的时间。

### Choosing a model

在设置 → **通用设置** → **交互与快捷键** → **下一句提示** 中选择模型。默认跟随会话模型。选择其他模型后，插件会将 `provider` 和 `model` 写入配置，立即对所有会话生效。

## Understand the implementation

### Source map

- `src/host/plugin.ts` —— 注册工具，按会话和轮次管理候选的生成、取消和发布。
- `src/host/context.ts` —— 提取工具活动，并为用户需求、近期对话和回复首尾分配空间。
- `src/client/index.ts` —— 通用设置行和插件配置入口的注册：读取已存的选项、读取模型目录、以及写入路径。
- `src/client/section.tsx` —— 那一行与它的模型菜单。
- `src/client/copy.ts` —— 可见文案，按浏览器语言取中文或英文。
- `cordis.patch.yml` —— 唯一插入行 `next-prompt`。
- `index.js` / `client.js` —— 构建出的 Host 与浏览器入口；`pnpm run build` 两个都生成，`prepack` 在打包前跑它。

预热跳过子代理和标为过程说明的文本。候选暂存在内存中。模型直接给出建议时优先使用工具结果；用户取消或发起新一轮时丢弃旧候选。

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

请求包含本轮最初需求和最近补充、近期对话、工具执行概况，以及正在输出或已完成的答复节选。模型不使用工具，只用用户的语言回答一行，没有合适的建议就回答 `NONE`。

#### Token effect

两端都有界：输入最多 `maxInputChars` 个字符，输出最多 `maxOutputTokens`。它完全不碰对话本身的消息。

#### KV Cache effect

对对话没有影响。辅助请求是独立的序列，它的答复以记录形式进日志，模型永远不会读回。

## Known Limitations and Deferred Work

- **请求次数。** 每轮最多预热一次。如果后续工具调用或结尾的新问题、验证结果使候选失效，插件可在本轮结束后再请求一次。
- **等待时间。** 预热与回复并行。若回复结束时预测尚未完成，仍需等待剩余时间。
- **候选行需要读取器包。** profile 里没有 `@deepseek-ai/dsh-client-ui-next-prompt` 时，候选只进日志不会显示。
- **只在桌面端显示。** 手机输入框隐藏这一行与键帽，因为那里没有 Tab 键。
