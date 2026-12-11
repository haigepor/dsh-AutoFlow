---
description: "The browser reader that publishes each Session's next-message guess into the composer's empty-row offer, reading both the suggest_next_prompt tool call and the idle completion's plugin record off one session window."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-next-prompt

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-next-prompt` fills the composer's empty row with the message the user is most likely to send next. It reads two writers off one session window — the `suggest_next_prompt` tool call a turn makes, and the plugin record an idle turn appends — and publishes the newest guess a turn still owns into `ctx.conversation.nextPrompt`. The composer shows that line in place of its placeholder and Tab types it as ordinary draft text. Nothing here produces a guess; `dsh-plugin-next-prompt` does.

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

The Web composition already mounts it as a Client row; a profile needs nothing else beyond the bundle that produces the guesses.

```yaml
- id: ui-next-prompt
  name: '@deepseek-ai/dsh-client-ui-next-prompt'
```

### When to choose it

Choose it together with `dsh-plugin-next-prompt`: the bundle produces, this package shows. Without the bundle the row simply stays as it was.

### Minimal configuration

None. The package has no knobs; every decision it makes is a reading of the session log.

## Understand the implementation

### Source map

- `src/client/tool-contract.ts` — the tool name, the record type, and the row's character limit the two sides agree on.
- `src/client/guess.ts` — the replay reader: the newest guess the running turn still owns, from either writer.
- `src/client/index.ts` — the producer: one window subscription per opened Session, publishing into `ctx.conversation.nextPrompt`.
- `src/index.ts` — an empty Host half; this package ships browser code only.

The guess is not stored twice: the tool call and the record are the log of record, and replay, rewind, and session switches all land on the same answer. A `turn/start` newer than the guess expires it, which is how the row clears when the user sends something.

## Further Exploration

- `custom-plugins/workspace/dsh-plugin-next-prompt` — the tool and the idle completion that write these guesses.
- `packages/client/ui-conversation` — the composer row, its `Tab` keycap, and the `NextPrompts` registry this package writes.

## Dev Note

The two writers share literals, not imports: a bundle cannot import a package's values, so `tool-contract.ts` restates the tool name and record type the bundle declares. Changing one without the other silently stops the row from updating.

## Model Experience

### Row content

#### What the model sees

Nothing. The guess is display data: the tool call already carries `suggest_next_prompt`, and the record `plugin:next-prompt/guess` never enters the model-visible surface.

#### Token effect

None. This package adds no request content.

#### KV Cache effect

None. Nothing it publishes reaches a request header.

## Known Limitations and Deferred Work

- **One guess per turn.** A newer guess replaces an older one rather than offering both.
- **Consumption is client-local.** Tab clears the registry entry; the logged call stays in the history and is read again on a reload, so a reload after taking the line shows it again until the next turn starts.
- **Desktop only.** The row and its keycap are hidden on a phone composer, which has no Tab key.
