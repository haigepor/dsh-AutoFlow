---
description: "Experimental GitHub CLI installation and sign-in entry for the change requests panel."
kind: "package-bundle"
---

# @deepseek-ai/dsh-github-cli

English | [中文](README.zh.md)

## Summary

This optional experimental bundle adds a GitHub CLI setup page to the Plugins page. It checks whether `gh` exists on the Host, reports its version and `github.com` sign-in state, installs it through the platform package manager when missing, and opens the official terminal sign-in flow when needed.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
  - [Dev Note](#dev-note)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Turn the bundle on in **Plugins**. Its details page shows whether GitHub CLI is installed, which version it reports, and whether `github.com` is signed in. **Install GitHub CLI** uses `winget` on Windows and Homebrew on macOS; other systems show the official installation page. **Sign in** opens a terminal with the official `gh auth login` command, then the page refreshes to the signed-in account. The existing change requests panel reads the same `gh` credential store.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

`cordis.patch.yml` inserts one row, `@deepseek-ai/dsh-github-cli`, which provides the `githubCli` Remote and the bundle details page. The Host service uses `ctx.subprocess` to run `gh`, `winget`, or `brew`, and writes a temporary login script for the terminal. It prepends the installed `gh` directory to the Host's `PATH` after a successful install, so the existing `forge-github` provider finds it without restarting.

### Dev Note

`githubCli.status` checks the exit code of `gh auth status --hostname github.com` before reporting an account. Account text may appear on either stdout or stderr.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[GitHub CLI manual](https://cli.github.com/manual/) · [Forge subsystem](../../../docs/subsystems/forge.md) · [Forge bundle](../forge-bundle/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as the bundle only installs and signs in to host tooling without contributing model context or Session events.

#### KV Cache effect

No effect; the bundle adds no request content or tool schema.

## Known Limitations and Deferred Work

- Automatic installation is limited to Windows `winget` and macOS Homebrew; Linux and other systems show the official installation page.
- Sign-in opens a terminal window and requires the human to complete GitHub's browser flow.
