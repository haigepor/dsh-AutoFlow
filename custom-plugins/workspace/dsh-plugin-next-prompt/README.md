---
description: "The next-message guess bundle: a suggest_next_prompt tool plus one cheap completion per idle turn, both landing in the session log for the composer's empty-row offer, with Tab taking the line as a draft."
kind: "package-reference"
---

# dsh-plugin-next-prompt

English | [中文](README.zh.md)

## Summary

This bundle offers the empty composer the message the user is most likely to send next. Two writers fill that row: the `suggest_next_prompt` tool lets the model name the line inside the conversation it already has, and when a turn ends without it, one small completion over the conversation tail names it instead. Both land in the session log, and the composer's built-in row reads them there. Tab types the line as ordinary draft text, never as a send.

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

The Web profile template already selects it, so a fresh installation has it on. On any other profile:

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

Choose it when an unfilled composer row is worse than one small request per turn. Turn it off for profiles that meter every request, and for agents whose turns must stay single-route.

### Minimal configuration

Every field has a default, so the row above can be just `- id: next-prompt` and its `name`. The completion always runs on the model the session already selected — there is no route to configure. `maxOutputTokens` caps the answer, `timeoutMs` aborts a slow attempt, and `maxInputChars` bounds the tail the guess may read.

### Choosing a model

Settings → **General** → **Interaction and shortcuts** → **Next-message suggestion** shows what the guess runs on and opens a menu of every model in the Host catalog. The first entry, *Follow the Session model*, is the default: each Session guesses on the model it already uses. Any other entry pins one route for the whole deployment by writing `provider` and `model` into this bundle's row, which the Host reads live.

## Understand the implementation

### Source map

- `src/host/plugin.ts` — the tool, the idle trigger, the request, and the pure helpers `guessFromAnswer`, `tailOf`, `alreadySuggested`, `resolveRoute`, `assertGuess`.
- `src/client/index.ts` — the General settings row and plugin configuration registration: the stored choice, the catalog read, and the write path.
- `src/client/section.tsx` — the row and its model menu.
- `src/client/copy.ts` — the visible copy, Chinese or English by the browser's language.
- `cordis.patch.yml` — the one inserted row, `next-prompt`.
- `index.js` / `client.js` — the built Host and browser entries; `pnpm run build` writes both, `prepack` runs that before packing.

A turn that already called the tool is skipped, so the two producers never pay for one turn twice. Subagent sessions are skipped: their tail is the parent's work. One failure leaves the composer exactly as it was.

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

One request built from the newest readable messages, each as `role: text`, capped by `maxInputChars`, with a system instruction to answer one short line in the user's language, without quotes or labels, or `NONE`. The request carries no tools.

#### Token effect

Bounded on both sides: at most `maxInputChars` characters in, `maxOutputTokens` out. It never touches the conversation's own messages.

#### KV Cache effect

None for the conversation. The auxiliary request is a separate series, and its answer enters the log as a record the model never reads back.

## Known Limitations and Deferred Work

- **One request per idle turn.** A turn that never called the tool costs one extra completion; there is no batching across sessions.
- **No cheaper-model route.** The guess runs on the session's own model; picking a cheaper one needs per-model price data this repository does not ship.
- **The row needs the reader package.** Without `@deepseek-ai/dsh-client-ui-next-prompt` in the profile the guesses are logged but never shown.
- **Desktop only.** The composer hides the row and its keycap on a phone, which has no Tab key.
