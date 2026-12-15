---
name: create-skill
description: Create or update an Agent Skill (`SKILL.md`) following DeepSeek Harness conventions, place it in the right project or user skills directory, structure progressive references, and verify discovery before handoff.
---

# Create Skill

Use this skill when the user asks to create, update, package, or troubleshoot an Agent Skill for DeepSeek Harness.

## 1. Choose the right location

- **Project-scoped skill (shared via Git)**: `<workspace>/.agents/skills/<skill-name>/SKILL.md`
- **User-scoped skill (personal across workspaces)**: `~/.dsh/skills/<skill-name>/SKILL.md`
- **Distributable plugin skill bundle**: `<plugin>/skills/<skill-name>/SKILL.md` registered through `ctx.skills.registerProvider(...)` (see `dsh-doc` if packaging as a Cordis bundle).

Use a short, lowercase kebab-case `<skill-name>` matching the directory name (for example `api-review` or `xlsx-toolkit`).

## 2. Author `SKILL.md`

Start with YAML frontmatter containing `name` and a concrete, trigger-oriented `description` (what the skill does AND when the model should load it):

```markdown
---
name: my-skill-name
description: What this skill accomplishes and the concrete user intents or file types that should trigger it.
---

# Title

Concise, imperative instructions...
```

### Authoring rules

- Keep `SKILL.md` concise and actionable (aim under 6,000 characters so tool-result pruning never truncates it).
- Move large reference tables, templates, or scripts into sibling `references/` or `scripts/` directories and link them with relative paths so the agent reads them only when needed.
- Specify deterministic commands, expected outputs, and clear stop/failure conditions rather than vague advice.
- Never embed secrets, credentials, or machine-specific absolute paths.

## 3. Verify before finishing

1. Confirm the YAML frontmatter parses cleanly and `name` matches the folder name.
2. Confirm every relative file link inside `SKILL.md` exists on disk.
3. Confirm the file ends with a single trailing newline and contains no stray tabs or broken fences.
4. Report the exact skill path and how to invoke it (automatic match by description or explicit `/<skill-name>`).
