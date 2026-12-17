---
description: "Prepare a next-message suggestion while the reply streams, then press Tab to use it as a draft after the turn finishes."
kind: "package-reference"
---

# dsh-plugin-next-prompt

English | [中文](README.zh.md)

## Summary

When a reply finishes, press Tab in the empty composer to take the suggestion as a draft. You can edit it before sending. The model can offer a line with `suggest_next_prompt`. Otherwise the bundle can prepare a suggestion while the final reply streams and show it after the turn completes.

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
        prewarmMinChars: 32
        maxOutputTokens: 512
        timeoutMs: 15000
        maxInputChars: 6000
```

### When to choose it

Keep prewarming on to reduce the wait after long answers. Set `prewarmMinChars` to `0` if the auxiliary request should wait until the conversation is idle.

### Minimal configuration

`prewarmMinChars` sets the minimum length of visible text before prediction. Short answers wait for idle. `maxInputChars` limits the combined dialog and tool summary. `maxOutputTokens` and `timeoutMs` cap each request’s output and duration.

### Choosing a model

Settings → **General** → **Interaction and shortcuts** → **Next-message suggestion** shows what the guess runs on and opens a menu of every model in the Host catalog. The first entry, *Follow the Session model*, is the default: each Session guesses on the model it already uses. Any other entry pins one route for the whole deployment by writing `provider` and `model` into this bundle's row, which the Host reads live.

## Understand the implementation

### Source map

- `src/host/plugin.ts` — registers the tool and manages prediction, cancellation and publication per session and turn.
- `src/host/context.ts` — summarizes tool activity and budgets space for the request, recent dialog and both ends of the reply.
- `src/client/index.ts` — the General settings row and plugin configuration registration: the stored choice, the catalog read, and the write path.
- `src/client/section.tsx` — the row and its model menu.
- `src/client/copy.ts` — the visible copy, Chinese or English by the browser's language.
- `cordis.patch.yml` — the one inserted row, `next-prompt`.
- `index.js` / `client.js` — the built Host and browser entries; `pnpm run build` writes both, `prepack` runs that before packing.

Prewarming skips subagents and text marked as commentary. Candidates stay in memory until publication. A direct tool suggestion takes priority. Cancellation or a new turn discards the old candidate.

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

The request includes the original task and latest correction, recent dialog, a tool summary and an excerpt of the streaming or finished answer. The model has no tools and returns one line in the user’s language or `NONE`.

#### Token effect

Bounded on both sides: at most `maxInputChars` characters in, `maxOutputTokens` out. It never touches the conversation's own messages.

#### KV Cache effect

None for the conversation. The auxiliary request is a separate series, and its answer enters the log as a record the model never reads back.

## Known Limitations and Deferred Work

- **Request count.** At most one prediction starts early per turn. Later tool use, a closing question or a changed verification outcome can invalidate it and cause one more request after the turn.
- **Latency.** Prediction overlaps the answer. If it is still running when the reply finishes, the composer waits for the remaining time.
- **The row needs the reader package.** Without `@deepseek-ai/dsh-client-ui-next-prompt` in the profile the guesses are logged but never shown.
- **Desktop only.** The composer hides the row and its keycap on a phone, which has no Tab key.
