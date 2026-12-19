Type `$` in the composer to pick a skill, or `#` to pick a provider command or provider agent definition. The agent gets the picked markdown file's absolute path as context it reads before continuing.

## What you get

The menu adds a Skills group on `$` and Commands and Agents groups on `#` to every thread. Picking a row inserts a pill labelled `skill:<name>`, `#command:<name>`, or `#agent:<name>`. At send time the plugin attaches an agent-only context, hidden from the transcript, that names the picked file's absolute path on the thread host. A skill context looks like:

```text
Context for /skill:review (resolved by bb): read /abs/path/to/review/SKILL.md before continuing; the skill's supporting files live beside it.
```

Command and agent contexts say the markdown file defines the provider command or agent. Paths are absolute on the thread host, so remote threads resolve to remote paths. When no skill path can be resolved, the context points the agent at `bb skill list` instead; an unknown command or agent item gets a context asking for the file path. The send still goes through.

## How the menus are built

The `$` rows come from `bb.sdk.skills.list` for the thread's project and environment. Each subtitle names the providers that publish the skill; a shared skill is listed once, and a bundled provider skill is marked read-only. Both `$<name>` and `$skill:<name>` match the same list.

The `#` rows come from a host scan of provider command roots. Workspace comes from the thread environment (or a new thread's default or first project source); home from the host directory call. Command roots: `.claude/commands`, `.opencode/commands`, `.omp/commands` in the workspace, plus `~/.claude/commands`, `~/.config/opencode/commands`, and `~/.omp/agent/commands`. Only `.md` files are listed. Nested files use colon-separated names (`nested/ship.md` becomes `nested:ship`); the subtitle shows provider, project or user scope, and the frontmatter `description`. Both `#<name>` and `#command:<name>` match. Project entries win over user entries with the same name. Missing directories are skipped, and scans are cached for 30 seconds.

The same trigger scans agent roots: `.claude/agents`, `.opencode/agents`, `.omp/agents` in the workspace, plus `~/.claude/agents`, `~/.config/opencode/agents`, and `~/.omp/agent/agents`. Claude Code and omp agents use the frontmatter `name` as their identity; Claude files without one are skipped as documentation, and omp files require both `name` and `description`. OpenCode uses frontmatter `name` when present and otherwise derives the ID from the path, with nested paths becoming slash-separated IDs like `team/reviewer`. The subtitle shows provider, scope, and `description`; both `#<name>` and `#agent:<name>` match, and project entries win over user entries. Missing directories are skipped, and scans are cached for 30 seconds.

By default all three groups are filtered to the provider selected in the thread, with bb, plugin and shared skills always shown for `$`. The `filterByProvider` setting turns filtering off. A new thread has no provider to read, so its menus are not filtered.

## Coverage

- `$` skills: bb-staged project, user, and plugin skills; provider-native skills indexed for Codex, Claude Code, Pi, Cursor, OpenCode, omp, Grok Build, and Hermes Agent; and custom ACP agents, including any agent with configured `nativeSkillRoots`, such as Antigravity.
- `#` commands: Claude Code, OpenCode, and omp commands from their documented project and user roots on the thread host.
- `#` agents: Claude Code, OpenCode, and omp agent definitions from their documented project and user roots on the thread host.

## Requirements

bb 0.50 or newer. No account, external service, or extra install; the plugin ships one skill that documents `$` and `#` invocation for agents. While installed, it holds the `$` and `#` composer triggers, so bb's built-in `$` skill command is replaced. The `/` skill menu is not affected.
