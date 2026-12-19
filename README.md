# bb-plugin-skill-command

Invoke any bb skill with `$`, or a provider command or agent definition with `#` from the composer and have bb resolve it to an absolute markdown path as agent-only context.

## Usage

### Skills

Type `$` in the composer, then the skill name (for example `$review`), pick the skill from the Skills group, and send. The plugin also accepts the longer `$skill:<name>` form (`$skill:review`) and matches it the same way, because the `skill:` prefix is stripped from the query before filtering. Picking inserts a pill labelled `skill:<name>`. At send time the plugin attaches an agent-only context the user does not see in the transcript:

```text
Context for /skill:review (resolved by bb): read /abs/path/to/review/SKILL.md before continuing; the skill's supporting files live beside it.
```

If no absolute path can be resolved for the picked skill, the context instead points the agent at `bb skill list`. Resolution never blocks the send.

### Provider commands

Type `#` in the composer, then the command name (for example `#review`), pick the command from the Commands group, and send. The longer `#command:<name>` form matches the same entry. Picking inserts a pill labelled `#command:<name>`. At send time the plugin attaches an agent-only context naming the absolute markdown file on the thread's host:

```text
Context for /command:review (resolved by bb): read /abs/path/.claude/commands/review.md before continuing; that markdown file defines the provider command.
```

Nested command files use colon-separated names, matching bb's provider command listing: a file at `nested/ship.md` is listed as `#command:nested:ship`. The row subtitle names the provider and whether the command came from the project or user root, and appends the frontmatter `description` when the file has one. Resolution never blocks the send; an unknown picked item gets a fallback context asking for the file path.

### Provider agents

Type `#` in the composer, then the agent name (for example `#reviewer`), pick the agent from the Agents group, and send. The longer `#agent:<name>` form matches the same entry. Picking inserts a pill labelled `#agent:<name>`. At send time the plugin attaches an agent-only context naming the absolute markdown agent definition on the thread's host:

```text
Context for /agent:code-reviewer (resolved by bb): read /abs/path/.claude/agents/reviewer.md before continuing; that markdown file defines the agent.
```

Claude Code and omp use the frontmatter `name` as the agent name. OpenCode uses frontmatter `name` when present and otherwise derives the agent ID from the file path, so a nested file at `team/reviewer.md` is listed as `#agent:team/reviewer`. The row subtitle names the provider and whether the agent came from the project or user root, and appends the frontmatter `description` when the file has one. Resolution never blocks the send; an unknown picked item gets a fallback context asking for the agent file path.

## Coverage

The `$` menu is backed by `bb.sdk.skills.list` for the thread's project and environment, so it covers every coding agent bb indexes skills for: Codex, Claude Code, and Pi through their provider plugins, and Cursor, OpenCode, omp, Grok Build, Hermes Agent, and custom ACP agents (including Antigravity/agy and any agent with configured `nativeSkillRoots`) through the ACP provider. It also includes bb-staged skills (project, user, plugin) and `sharedSkillRoots`. Provider attribution is shown in each row's subtitle, a file shared by several providers is listed once, and bundled provider skills are marked read-only. Paths come from the host scan for the thread's environment, so remote hosts resolve correctly.

The `#` menu scans command roots on the thread host with bb's host file APIs. It reads the workspace root from the thread environment, or from the project's default or first source for a new thread, and reads the home directory from the host itself so remote hosts resolve correctly. The scanned roots are:

- Claude Code: `.claude/commands` in the workspace and `~/.claude/commands` in the host home.
- OpenCode: `.opencode/commands` in the workspace and `~/.config/opencode/commands` in the host home.
- omp: `.omp/commands` in the workspace and `~/.omp/agent/commands` in the host home.

Only `.md` files are listed. Missing root directories are skipped, and when the same command name exists in both a project and a user root, the project entry wins. Scans are cached for 30 seconds per host and workspace, and searches stop when the composer's abort signal fires.

The same `#` trigger scans provider agent roots on the thread host, using the workspace and host home directory:

- Claude Code: `.claude/agents` in the workspace and `~/.claude/agents` in the host home. Agent identity comes from the frontmatter `name`; a markdown file without one is treated as documentation and skipped.
- OpenCode: `.opencode/agents` in the workspace and `~/.config/opencode/agents` in the host home. The frontmatter `name` overrides the path-derived agent ID, and nested paths become slash-separated IDs such as `team/reviewer`.
- omp: `.omp/agents` in the workspace and `~/.omp/agent/agents` in the host home. Both frontmatter `name` and `description` are required.

Only `.md` files are listed. Missing roots are skipped, a project agent wins over a user agent with the same name, scans are cached for 30 seconds per host and workspace, and searches stop when the composer's abort signal fires.

By default all three groups are filtered to the provider selected in the thread. A provider-native skill shows only when that provider publishes it, while bb, plugin and shared skills always show. Commands and agents show only from the matching provider's roots. A new thread has no provider to read yet, so its menu is not filtered by provider. Turn the `filterByProvider` setting off in Settings → Installed plugins → Skill command to show entries from every provider again. The setting is read on each search, so a change applies without reloading the plugin.

## Known limits

- The plugin uses the `$` and `#` composer triggers, so while it is installed bb's built-in `$` skill command no longer runs. The `/` skill menu is not affected.
- A bare trigger shows the composer's "Type to search mentions" hint instead of a list, because the host runs a provider search only once the query is non-empty (an empty `q` returns no groups, and the composer keeps the menu in its hint state). Type at least one character, for example `$rev`, `$skill:rev`, `#rev`, `#command:rev`, or `#agent:rev`.
- A literal `/skill:<name>` trigger is not available in the plugin SDK today. Composers in bb own `/` as a command trigger for core skills, and there is no plugin slash-command surface. Adding one is core bb work (an experimental SDK command-provider surface plus composer aggregation), separate from this plugin. The inserted context already uses the `/skill:<name>` wording, so the agent-visible result is the same once that surface exists.
- Skills that have no `SKILL.md` file on disk cannot be resolved to a path and get the `bb skill list` fallback.
- Provider command roots are the documented default directories above. Host-side `CLAUDE_CONFIG_DIR`, `XDG_CONFIG_HOME`, `OPENCODE_CONFIG_DIR`, `OMP_PROFILE`, and agent-directory overrides are not readable through the plugin SDK, so scans do not follow them. Vendor plugin command roots declared by installed provider plugins are also not scanned, and `.md` files nested in subdirectories are named with `:` like bb's own listing.
- Agent scans cover the documented Claude Code, OpenCode, and omp directories above. Other providers' agent definition directories, such as Codex TOML agents under `.codex/agents`, and agents defined inside OpenCode JSONC `agents` configuration are not scanned. Host-side config-dir overrides are not followed.
- Provider filtering needs the thread's provider. A mention search only receives the thread id, so a new thread, before a thread exists to read the picked provider from, shows entries from every provider unfiltered. Matching bb's built-in menu on a new thread would need bb to pass the draft's selected provider to mention providers, which the SDK does not do today.

## Develop

```bash
npm install
npm run types       # refresh SDK types if bb drifts
npm run typecheck
npm test
npm run build       # bb plugin build .
```

## Install

```bash
bb plugin install /home/miftahulhuda/01-projects/me/bb-plugin-skill-command
```
