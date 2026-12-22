---
description: "Give every Agent a short visible note before its first tool call, switchable from Settings."
kind: "package-reference"
---

# @deepseek-ai/dsh-commentary-guidance

English | [中文](README.zh.md)

## Summary

Agents open a tool-using turn with a brief plan. The opening detail setting changes the length of this note. All tiers ask for quiet routine work, prompt questions when a decision is needed, and a final answer as soon as the work is complete.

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

Step title language (`titleLanguage`) defaults to English. The required `step-title-language` context asks the model to summarize each new action in the selected language in task-list entries, tool descriptions and step headings. The next model request picks up the change even when opening notes are off. Existing titles stay in their original language.

Settings → General controls the opening note (on by default) and its detail (standard by default). With `periodicCheckpoints` off by default, the model gets one optional check after eight minutes and 14 tool results, or ten minutes and one result. Intermediate measurements and routine adjustments stay in step descriptions until the results change the decision. After twelve minutes of silence, it must report progress or identify the wait. Checks run on the next model request after work returns. A reminder alone does not reset the silence timer. Manual continuation asks for a short note on where work resumes. With periodic checks on, routine checkpoints default to eight steps (`quietSteps`), 15 results (`minResults`) and 180 seconds (`minSeconds`). A first successful edit can qualify earlier. A slow result also qualifies after 300 seconds (`longWaitSeconds`). An unanswered checkpoint gets one retry after two steps. Final answers take priority.

<a id="understand-the-implementation"></a>
## Understand the implementation

The plugin registers a required runtime context named `commentary-guidance` at the shared `COMMENTARY_GUIDANCE` order. A context is not a section: an effective `complete: true` persona — the red-team preset registers one — replaces the whole section list, while runtime contexts still render. Every preset, and every child Agent composed under it, therefore keeps the paragraph.

`required: true` keeps it when a composition disables optional runtime context. The registration is a Cordis effect and disappears when its plugin unloads. Turning off opening notes withdraws only the commentary text and reminders. The required `final-answer-guidance` and `step-title-language` contexts remain active.

The `commentaryCadence` projection tracks requests separately from distinct assistant prose. It records a digest to detect repeats and counts successful edits only when matching tool results arrive. Recovery rebuilds these facts from recorded events. The pre-step hook logs reminders in the session and gives new user messages priority.

<a id="model-experience"></a>
## Model Experience

### Turn commentary and responsiveness

#### What the model sees

The [guidance](src/index.ts) distinguishes user requests from tool results and reminders. It asks the model to batch routine operations and report only information that affects the expected outcome. Questions, material changes of plan and final answers can interrupt the quiet period. Final answers lead with the result. Simple answers usually take one to three sentences. Reports put unresolved issues next to the outcome, compare key measurements in a short Markdown table when useful and give a concrete recommendation only when needed. The answer stays visible without expandable sections. An explicit request for a different format or more detail takes priority. The model controls its output.

##### Shared guidance

```markdown
收到用户的新消息、提问或追问时，先用一两句话开场，说明目标和准备怎么验证，再调用工具。
```

#### Token effect

Runtime context is sent when its text changes. A quiet reminder applies only to the request immediately following a note. Token count depends on the model tokenizer.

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
