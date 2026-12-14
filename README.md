# bb-plugin-skill-command

Invoke any bb skill by name from the composer and have bb resolve it to its absolute `SKILL.md` path as agent-only context.

## Usage

Type `$` in the composer, then the skill name (for example `$review`), pick the skill from the Skills group, and send. The plugin also accepts the longer `$skill:<name>` form (`$skill:review`) and matches it the same way, because the `skill:` prefix is stripped from the query before filtering. Picking inserts a pill labelled `skill:<name>`. At send time the plugin attaches an agent-only context the user does not see in the transcript:

```text
Context for /skill:review (resolved by bb): read /abs/path/to/review/SKILL.md before continuing; the skill's supporting files live beside it.
```

If no absolute path can be resolved for the picked skill, the context instead points the agent at `bb skill list`. Resolution never blocks the send.

## Coverage

The menu is backed by `bb.sdk.skills.list` for the thread's project and environment, so it covers every coding agent bb indexes skills for: Codex, Claude Code, and Pi through their provider plugins, and Cursor, OpenCode, omp, Grok Build, Hermes Agent, and custom ACP agents (including Antigravity/agy and any agent with configured `nativeSkillRoots`) through the ACP provider. It also includes bb-staged skills (project, user, plugin) and `sharedSkillRoots`. Provider attribution is shown in each row's subtitle, a file shared by several providers is listed once, and bundled provider skills are marked read-only. Paths come from the host scan for the thread's environment, so remote hosts resolve correctly.

## Known limits

- The plugin claims the `$` composer trigger, so while it is installed bb's built-in `$` skill command no longer runs. The `/` skill menu is not affected.
- A bare `$` shows the composer's "Type to search mentions" hint instead of a skill list, because the host runs a provider search only once the query is non-empty (an empty `q` returns no groups, and the composer keeps the menu in its hint state). Type at least one character, for example `$rev` or `$skill:rev`, to get rows.
- A literal `/skill:<name>` trigger is not available in the plugin SDK today. Composers in bb own `/` as a command trigger for core skills, and there is no plugin slash-command surface. Adding one is core bb work (an experimental SDK command-provider surface plus composer aggregation), separate from this plugin. The inserted context already uses the `/skill:<name>` wording, so the agent-visible result is the same once that surface exists.
- Skills that have no `SKILL.md` file on disk cannot be resolved to a path and get the `bb skill list` fallback.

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
