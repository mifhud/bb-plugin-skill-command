Type `$` in the composer to pick a skill, or `#` to pick a provider command. The agent gets the picked markdown file's absolute path as context it reads before continuing.

## What you get

A Skills group on `$` and a Commands group on `#` in the composer menu on every thread. Picking a skill inserts a pill labelled `skill:<name>`; picking a command inserts a pill labelled `command:<name>`. At send time the plugin attaches an agent-only context, which the transcript does not show:

```text
Context for /skill:review (resolved by bb): read /abs/path/to/review/SKILL.md before continuing; the skill's supporting files live beside it.
```

```text
Context for /command:review (resolved by bb): read /abs/path/.claude/commands/review.md before continuing; that markdown file defines the provider command.
```

Paths are absolute on the host that runs the thread, so a thread on a remote host resolves to the remote path. When no skill path can be resolved, the context points the agent at `bb skill list` instead; an unknown command item falls back to a context asking for the file path. The send still goes through.

## How the menus are built

The `$` rows come from `bb.sdk.skills.list` for the thread's project and environment, which is the same index bb uses elsewhere. Each row's subtitle names the providers that publish the skill; a file published by several providers is listed once, and a bundled provider skill is marked read-only. The menu accepts `$<name>` and the longer `$skill:<name>`, both matched against the same list.

The `#` rows come from a direct host scan of provider command roots. The workspace root comes from the thread environment or, for a new thread, the project's default or first source; the home directory comes from the host directory call. The scanned roots are `.claude/commands` (workspace and home), `.opencode/commands` (workspace) and `~/.config/opencode/commands`, and `.omp/commands` (workspace) and `~/.omp/agent/commands`. Only `.md` files are listed. Nested files use colon-separated names (`nested/ship.md` becomes `nested:ship`), the subtitle shows provider, project or user scope, and the frontmatter `description`, and the menu accepts `#<name>` and `#command:<name>`. Project entries win over user entries with the same command name. Missing command directories are skipped, and scans are cached for 30 seconds.

By default both menus are filtered to the provider selected in the thread, with bb, plugin and shared skills always shown for `$`. The `filterByProvider` setting turns that filtering off. On a new thread, where no thread id exists to read the provider from, the menus are not filtered by provider.

## Coverage

- `$` skills: bb-staged project, user, and plugin skills; provider-native skills indexed for Codex, Claude Code, Pi, Cursor, OpenCode, omp, Grok Build, and Hermes Agent; and custom ACP agents, including any agent with configured `nativeSkillRoots`, such as Antigravity.
- `#` provider commands: Claude Code, OpenCode, and omp commands from their documented project and user roots on the thread host.

## Requirements

bb 0.50 or newer. No account, external service, or extra install; the plugin ships one skill of its own that documents `$` and `#` invocation for agents. It also carries a known limit: while installed, it holds the `$` and `#` composer triggers, so bb's built-in `$` skill command is replaced. The `/` skill menu is not affected.
