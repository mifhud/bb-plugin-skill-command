Type `$` in the composer, pick a skill, and the agent gets that skill's `SKILL.md` path as context it reads before continuing.

## What you get

A Skills group in the composer menu on every thread. Picking a row inserts a pill labelled `skill:<name>` into the message. At send time the plugin attaches an agent-only context, which the transcript does not show:

```text
Context for /skill:review (resolved by bb): read /abs/path/to/review/SKILL.md before continuing; the skill's supporting files live beside it.
```

The path is absolute on the host that runs the thread, so a thread on a remote host resolves to the remote path. When no path can be resolved, the context points the agent at `bb skill list` instead, and the send still goes through.

## How the menu is built

The rows come from `bb.sdk.skills.list` for the thread's project and environment, which is the same index bb uses elsewhere. Each row's subtitle names the providers that publish the skill; a file published by several providers is listed once, and a bundled provider skill is marked read-only. The menu accepts `$<name>` and the longer `$skill:<name>`, both matched against the same list. By default the list is filtered to the provider selected in the thread, with bb, plugin and shared skills always shown. The `filterByProvider` setting turns that filtering off. On a new thread, where no thread id exists to read the provider from, only bb, plugin and shared skills show until the thread is created.

## Coverage

- bb-staged skills: project, user, and plugin skills.
- Provider-native skills indexed for Codex, Claude Code, Pi, Cursor, OpenCode, omp, Grok Build, and Hermes Agent.
- Custom ACP agents, including any agent with configured `nativeSkillRoots`, such as Antigravity.

## Requirements

bb 0.50 or newer. No account, external service, or extra install; the plugin ships one skill of its own that documents `$` invocation for agents. It also carries a known limit: while installed, it holds the `$` composer trigger, so bb's built-in `$` skill command is replaced. The `/` skill menu is not affected.
