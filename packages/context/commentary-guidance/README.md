---
description: "Give every Agent a short visible note before its first tool call, switchable from Settings."
kind: "package-reference"
---

# @deepseek-ai/dsh-commentary-guidance

English | [中文](README.zh.md)

## Summary

Agents in this deployment open each reply with a visible note before the first tool call, keep later notes to key steps during multi-step work, and close with a structured summary instead of a process recap. The opening note has three tiers — concise (one line), standard (what is known, what comes next, what the step decides), and detailed (the turn's approach before work starts) — selected in Settings and shipped as `standard`. The same context carries a work plan ordered P0/P1/P2 by what blocks the result, the progress cadence for long tasks, and the closing format: outcome with its evidence, the decisions that governed it and the cost each accepts, changes by `path:line`, verification separated from what was deliberately skipped, gaps marked as ours or pre-existing, and claims held to the scope the evidence covers. A note then opens a quiet window, and the next `quietSteps` requests carry a reminder to call tools silently so several results accumulate before the model speaks again. One Settings switch controls the text, backed by this entry's volatile `enabled`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

`dsh-base` mounts this row for every profile, so no composition change is needed:

```yaml
- id: commentary-guidance
  name: '@deepseek-ai/dsh-commentary-guidance'
```

`enabled` defaults to true. Settings → General → "Say what comes next" flips it; "Opening note detail" chooses the tier; both writes land in the profile patch and update the live value without remounting the entry. `quietSteps` defaults to 4. After a note, the next four steps request quiet tool use. The model can still ask for input or deliver the final answer.

<a id="understand-the-implementation"></a>
## Understand the implementation

The plugin registers a required runtime context named `commentary-guidance` at the shared `COMMENTARY_GUIDANCE` order. A context is not a section: an effective `complete: true` persona — the red-team preset registers one — replaces the whole section list, while runtime contexts still render. Every preset, and every child Agent composed under it, therefore keeps the paragraph.

`required: true` keeps it when a composition disables optional runtime context. The registration is a Cordis effect and disappears when its plugin unloads. Turning the switch off keeps the registration and returns empty text on the next request.

The quiet window needs a decision the paragraph cannot make per request. A `commentaryCadence` Session projection records the last step of the current turn whose assistant message carried prose; `agent/pre-step` compares the coming step against it and, inside `(narratedStep, narratedStep + quietSteps]`, appends one `<system-reminder>` asking for silence. The answer comes from the Session log, so a resumed turn decides the same way, and the reminder is saved with its own message source.

<a id="model-experience"></a>
## Model Experience

### Turn commentary and responsiveness

#### What the model sees

Each Session carries one additional sourced user-role context. It opens with the compact rule below and continues with the Responsiveness block: one note when a turn starts work and again only at a phase boundary, no per-command narration, related calls batched into one step so a single note covers them, consequences rather than tool output, and one progress line per minute of long work. The full text lives in [the plugin entry](src/index.ts). It enters durable request history when its text changes, including the first request and the next request after a switch flip. Stable text does not repeat on every turn. This guidance asks the model to describe its next phase before tools and carry the result in its final answer; it does not enforce model behavior.

##### Shared guidance

```markdown
收到用户的新消息、提问或追问时，在发起第一次工具调用之前先输出简短可见文字回应（已知的先答，需要查或做的用一句 commentary 说清接下来要做什么），再调用工具；多步执行期间只在关键步骤之间穿插简短 commentary（交代阶段结果或下一步），不必每次工具调用都写，最终回复仍收束为结论与必要依据；不阻塞当前工作的消息，答完继续推进，不要直接停下。
```

#### Token effect

One context containing the Chinese rule and English Responsiveness block, delivered when its text changes rather than per turn. The full UTF-8 text is roughly 4.2 KB before its runtime-context frame; token count depends on the model tokenizer. A quiet-window step adds one short `<system-reminder>` message and nothing else.

#### KV Cache effect

The context sits at runtime-context order 130 and stays stable across turns of one Session. A switch flip changes only the context text, not the section order.

## Known Limitations and Deferred Work

<a id="known-limitations"></a>

- The compact rule ships in Chinese and the detailed Responsiveness block in English; changing the UI locale does not translate the model guidance.
- A Session keeps the context it already recorded. Turning the switch off publishes a replacement runtime-context snapshot on the next request; it does not rewrite earlier history.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
