---
description: "根据用户目标和本轮结果预测下一条消息。按 Tab 填入草稿，编辑后再发送。"
kind: "package-reference"
---

# dsh-plugin-next-prompt

[English](README.md) | 中文

## Summary

本轮正常结束后，空输入框可显示一条建议，最多预览两行。按 Tab 将完整建议填入草稿，编辑后再发送。比如你说过改完布局要看窄屏效果，而目前只跑了单测，建议可以具体到用浏览器检查窄屏布局。任务已完成且没有明确后续时，输入框可以不显示建议。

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
        prewarmMinChars: 0
        maxOutputTokens: 512
        timeoutMs: 15000
        maxInputChars: 6000
```

### When to choose it

模型可以直接调用 `suggest_next_prompt` 给出建议。否则，默认等本轮结束，根据最终答复预测。将 `prewarmMinChars` 设为正数可开启预热。

### Minimal configuration

`prewarmMinChars` 是开始预热所需的最少可见字符数。短回复会等到会话空闲后再请求。`maxInputChars` 限制对话和工具摘要的总长度，`maxOutputTokens` 限制每次生成的长度，`timeoutMs` 限制每次请求的时间。

### Choosing a model

在设置 → **通用设置** → **交互与快捷键** → **下一句提示** 中选择模型。默认跟随会话模型。辅助预测优先关闭推理，不能关闭时选用低强度。模型不提供这两档时沿用提供商默认值。会话本身的思考强度不变。选择其他模型后，插件会将 `provider` 和 `model` 写入配置，立即对所有会话生效。

## Understand the implementation

### Source map

- `src/host/plugin.ts` —— 注册工具，按会话和轮次管理候选的生成、取消和发布。
- `src/host/context.ts` —— 提取工具活动，并为用户需求、近期对话和回复首尾分配空间。
- `src/client/index.ts` —— 通用设置行和插件配置入口的注册：读取已存的选项、读取模型目录、以及写入路径。
- `src/client/section.tsx` —— 那一行与它的模型菜单。
- `src/client/copy.ts` —— 可见文案，按浏览器语言取中文或英文。
- `cordis.patch.yml` —— 唯一插入行 `next-prompt`。
- `index.js` / `client.js` —— 构建出的 Host 与浏览器入口；`pnpm run build` 两个都生成，`prepack` 在打包前跑它。

撤回消息并重新编辑后，主会话仍可获得提示。预测跳过子代理和侧边会话，预热也会跳过进度播报。候选暂存在内存中。模型直接给出建议时优先使用工具结果；用户取消或发起新一轮时丢弃旧候选。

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

暂停修改、转去讨论另一个文件时，提示跟随新话题。明确回到原任务后，提示可以接上未完成的步骤，例如用原来的测试命令验证纠正后的预期。方案尚未选定或需要等你决定时，预测模型应跳过建议。

预测请求将本轮指令和答复与历史对话分开，保留最初需求和近期更正。较早的消息共享剩余篇幅，不含工具调用过程中的说明和进度播报。预测模型不使用工具，按用户的语言和口吻写出操作、对象及相关约束，没有合适的建议就回答 `NONE`。

编程任务一次只建议一个阶段。方案明确后，可以建议同时修改多个文件，不附带运行测试的操作。只有编辑成功的文件才记为已修改。改完后再建议待做的验证。最近的命令按时间倒序列出，并在有记录时附上退出码或中断状态。命令返回或转入后台本身不能说明测试通过。摘要不包含工具原始输出。

#### Token effect

两端都有界：输入最多 `maxInputChars` 个字符，输出最多 `maxOutputTokens`。它完全不碰对话本身的消息。

#### KV Cache effect

对对话没有影响。辅助请求是独立的序列，它的答复以记录形式进日志，模型永远不会读回。

## Known Limitations and Deferred Work

- **请求次数。** 默认每轮最多一次辅助请求。开启预热后，只有预热文本和最终正文一致时才可复用候选。追加明细、修改数字或继续调用工具都会让预热失效，结束后可再请求一次。
- **等待时间。** 预测在后台执行，等待期间可以直接输入。
- **候选行需要读取器包。** profile 里没有 `@deepseek-ai/dsh-client-ui-next-prompt` 时，候选只进日志不会显示。
- **只在桌面端显示。** 手机输入框隐藏这一行与键帽，因为那里没有 Tab 键。
