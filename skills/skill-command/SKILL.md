---
name: skill-command
description: Invoke any bb skill with $skill:<name> or a provider command with #command:<name> in the composer. bb resolves the picked entry to an agent-only context giving its absolute markdown path on the thread's host. Use when the user invokes a skill or provider command through this plugin, or asks how $ or # invocation works.
---

# Skill command

This plugin lets the user invoke a bb skill or a provider command by name from the composer.

## How skill invocation works

- The user types `$skill:<name>` (or just `$<name>`) in the composer and picks a skill from the Skills menu group.
- Picking inserts a pill labelled `skill:<name>` into the message.
- At send time the plugin resolves the pill to an agent-only context the user does not see in the transcript. The context names the absolute `SKILL.md` path on the thread's host and tells the agent to read it before continuing, with supporting files beside it.
- When no absolute path can be resolved for a skill, the context instead directs the agent to `bb skill list`. The send is never blocked by a failed resolution.

## How provider command invocation works

- The user types `#command:<name>` (or just `#<name>`) in the composer and picks a command from the Commands menu group.
- Picking inserts a pill labelled `command:<name>` into the message.
- At send time the plugin resolves the pill to an agent-only context naming the absolute markdown path on the thread's host and telling the agent to read it before continuing.
- Nested command files use colon-separated names, like bb's provider command listing: `nested/ship.md` is `nested:ship`.
- An unknown or unresolved command item gets a fallback context asking for the file path. The send is never blocked.

## Coverage

The `$` menu lists every skill `bb.sdk.skills.list` returns for the thread's project and environment: bb-staged skills (project, user, plugin) and provider-native skills indexed by the server for Codex, Claude Code, Pi, Cursor, OpenCode, omp, Grok Build, Hermes Agent, custom ACP agents with `nativeSkillRoots` (including Antigravity/agy), and `sharedSkillRoots`. Provider attribution from the listing is shown as the subtitle, and a file read by several providers appears once, as Shared, following bb's own listing.

The `#` menu scans provider command roots on the thread host through bb's host file APIs, using the thread environment workspace or, on a new thread, the project's default or first source, plus the host home directory. It covers Claude Code (`.claude/commands` in the workspace and `~/.claude/commands`), OpenCode (`.opencode/commands` and `~/.config/opencode/commands`), and omp (`.omp/commands` and `~/.omp/agent/commands`). Only `.md` files are listed; nested paths become names joined by `:`, the subtitle shows provider, project/user scope, and the frontmatter `description`, and a project command wins over a user command with the same name. Missing roots are skipped. Host config-dir overrides, vendor plugin command roots, and provider-native `command-file` roots outside these directories are not scanned.

By default both menus are filtered to the provider selected in the thread: a provider-native skill shows only when that provider publishes it, while bb, plugin and shared skills always show; commands show only from the matching provider's roots. The `filterByProvider` plugin setting (boolean, default on, in Settings → Installed plugins → Skill command) turns that filtering off and shows every provider's entries. Settings are re-read on each search. When the thread's provider cannot be known, as on a new thread with no thread id yet, the menu is not filtered by provider.

## Limits

- The plugin claims the `$` and `#` composer triggers. While it is installed, they open this plugin's menus instead of bb's built-in `$` skill command menu. The `/` skill menu is unchanged.
- A literal `/skill:<name>` trigger does not exist in the plugin SDK yet. It needs a core command-provider surface in bb itself, which is separate work from this plugin. The agent-only context this plugin inserts is already written in `/skill:<name>` form so it reads the same way once that surface lands.
- A skill with no `SKILL.md` file on disk has no path to resolve. The agent gets the `bb skill list` fallback for those.
- Provider command scans use the documented default root directories because the plugin SDK does not expose host config-dir overrides. Vendor plugin command roots are not included.
- Provider filtering needs a thread id to look up the selected provider. Without one, as on a new thread, the menus show entries from every provider unfiltered until the thread exists.
