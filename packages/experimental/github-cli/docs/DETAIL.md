# GitHub CLI

This experimental plugin gives the change requests panel a place to install and sign in to the GitHub CLI on the Host.

The plugin checks for `gh` and runs `gh auth status --hostname github.com`. When `gh` is missing, its details page can install it with `winget` on Windows or Homebrew on macOS. When it is installed but signed out, the page opens a terminal with the official `gh auth login --hostname github.com --git-protocol https --web` flow. The panel reads the same credential store, so a completed sign-in makes GitHub change requests available without a restart.
