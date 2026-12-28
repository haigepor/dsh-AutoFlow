---
description: "Predict the next message from the user’s goal and the turn outcome. Press Tab to edit the suggestion as a draft."
kind: "package-reference"
---

# dsh-plugin-next-prompt

English | [中文](README.zh.md)

## Summary

After a successful turn, the empty composer can preview up to two lines of a suggestion. Press Tab to take the full draft and edit it before sending. If you asked to see a narrow layout after a change and only unit tests ran, the draft might request a browser check at that width. A completed task without a clear next step can leave the composer empty.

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

The bundle ships these defaults in `cordis.patch.yml`:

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

The model can offer a line with `suggest_next_prompt`. Otherwise prediction waits for the final answer by default. Set `prewarmMinChars` to a positive value to enable prewarming.

### Minimal configuration

`prewarmMinChars` sets the minimum length of visible text before prediction. Short answers wait for idle. `maxInputChars` limits the combined dialog and tool summary. `maxOutputTokens` and `timeoutMs` cap each request’s output and duration.

### Choosing a model

Settings → **General** → **Interaction and shortcuts** → **Next-message suggestion** shows what the guess runs on and opens a menu of every model in the Host catalog. The default, *Follow the Session model*, uses the current model. To leave room for the draft, the auxiliary request uses the lightest available reasoning level among `off` and `low`, or the provider default if neither is available. This does not change the conversation’s reasoning setting. Any other entry pins one route for the whole deployment by writing `provider` and `model` into this bundle's row, which the Host reads live.

## Understand the implementation

### Source map

- `src/host/plugin.ts` — registers the tool and manages prediction, cancellation and publication per session and turn.
- `src/host/context.ts` — summarizes tool activity and budgets space for the request, recent dialog and both ends of the reply.
- `src/client/index.ts` — the General settings row and plugin configuration registration: the stored choice, the catalog read, and the write path.
- `src/client/section.tsx` — the row and its model menu.
- `src/client/copy.ts` — the visible copy, Chinese or English by the browser's language.
- `cordis.patch.yml` — the one inserted row, `next-prompt`.
- `index.js` / `client.js` — the built Host and browser entries; `pnpm run build` writes both, `prepack` runs that before packing.

Predictions continue after you retract and edit a message. They skip subagents and side conversations. Prewarming skips commentary. Candidates stay in memory until publication. A direct tool suggestion takes priority. Cancellation or a new turn discards the old candidate.

### Where the guess is stored

The tool call is an ordinary `tool/call` in the log. The completion appends `plugin:next-prompt/guess` through `appendPluginRecord`, which never enters the model-visible surface and survives fork and resume like the rest of the log. The composer row is `@deepseek-ai/dsh-client-ui-next-prompt`'s reader, which reads both writers off one window and expires a guess at the next `turn/start`.

## Further Exploration

- [Custom bundle architecture](../../architecture.md) — package layout, feature declarations, and distribution rules.
- `packages/client/ui-next-prompt` — the reader that publishes these guesses to the composer.
- `packages/client/ui-conversation` — the row and the Tab gesture that takes a guess.

## Dev Note

The record lives outside `SessionEventMap` on purpose: a guess is display data a reader may lose without changing how the log is interpreted, which is exactly the plugin-record contract. Read it defensively — a restored record carries whatever JSON an earlier build wrote.

## Model Experience

### Guess completion

#### What the model sees

If you pause an edit to discuss another file, the suggestion follows the new topic. When you return, it can pick up the remaining step, such as running the original test command with your revised expectations. When you leave a choice open or ask to wait for your decision, the predictor should skip the suggestion.

The request separates the current instructions and reply from earlier dialog. It keeps the original request and recent corrections, shares the remaining space across earlier messages and excludes tool narration and progress notes. The predictor has no tools. It names the action, object and relevant constraints in the user’s voice and language, or returns `NONE`.

For coding tasks, the draft suggests one stage at a time. A plan can lead to an edit across several files without adding a test run. Only successful edits appear as modified files. Once the edits land, the draft can suggest the pending check. Recent commands appear newest first with exit or interruption markers when available. A returned command or a background launch alone does not establish that tests passed. The summary excludes raw tool output.

#### Token effect

Bounded on both sides: at most `maxInputChars` characters in, `maxOutputTokens` out. It never touches the conversation's own messages.

#### KV Cache effect

None for the conversation. The auxiliary request is a separate series, and its answer enters the log as a record the model never reads back.

## Known Limitations and Deferred Work

- **Request count.** The default allows at most one auxiliary request per turn. With prewarming enabled, reuse requires a match with the final text. Appended items, changed numbers or further tool calls invalidate a prediction and can trigger one more request after completion.
- **Latency.** Prediction runs in the background. You can type while it runs.
- **The row needs the reader package.** Without `@deepseek-ai/dsh-client-ui-next-prompt` in the profile the guesses are logged but never shown.
- **Desktop only.** The composer hides the row and its keycap on a phone, which has no Tab key.
