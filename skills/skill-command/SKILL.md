---
name: skill-command
description: Invoke any bb skill by name with $skill:<name> in the composer. bb resolves the picked skill to an agent-only context that gives its absolute SKILL.md path on the thread's host. Use when the user invokes a skill through this plugin, or asks how $skill: invocation works.
---

# Skill command

This plugin lets the user invoke a bb skill by name from the composer.

## How invocation works

- The user types `$skill:<name>` (or just `$<name>`) in the composer and picks a skill from the Skills menu group.
- Picking inserts a pill labelled `skill:<name>` into the message.
- At send time the plugin resolves the pill to an agent-only context the user does not see in the transcript. The context names the absolute `SKILL.md` path on the thread's host and tells the agent to read it before continuing, with supporting files beside it.
- When no absolute path can be resolved for a skill, the context instead directs the agent to `bb skill list`. The send is never blocked by a failed resolution.

## Coverage

The menu lists every skill `bb.sdk.skills.list` returns for the thread's project and environment: bb-staged skills (project, user, plugin) and provider-native skills indexed by the server for Codex, Claude Code, Pi, Cursor, OpenCode, omp, Grok Build, Hermes Agent, custom ACP agents with `nativeSkillRoots` (including Antigravity/agy), and `sharedSkillRoots`. Provider attribution from the listing is shown as the subtitle, and a file read by several providers appears once, as Shared, following bb's own listing.

By default the menu is filtered to the provider selected in the thread: a provider-native skill shows only when that provider publishes it, while bb, plugin and shared skills always show. The `filterByProvider` plugin setting (boolean, default on, in Settings → Installed plugins → Skill command) turns that filtering off and shows every provider's skills. Settings are re-read on each search. When the thread's provider cannot be known, as on a new thread with no thread id yet, the menu is not filtered by provider.

## Limits

- The plugin claims the `$` composer trigger. While it is installed, `$` opens this plugin's skill menu instead of bb's built-in `$` skill command menu. The `/` skill menu is unchanged.
- A literal `/skill:<name>` trigger does not exist in the plugin SDK yet. It needs a core command-provider surface in bb itself, which is separate work from this plugin. The agent-only context this plugin inserts is already written in `/skill:<name>` form so it reads the same way once that surface lands.
- A skill with no `SKILL.md` file on disk has no path to resolve. The agent gets the `bb skill list` fallback for those.
- Provider filtering needs a thread id to look up the selected provider. Without one, as on a new thread, the menu shows skills from every provider unfiltered until the thread exists.
