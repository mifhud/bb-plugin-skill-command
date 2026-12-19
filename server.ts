import type { BbPluginApi } from "@get-bb/plugin-sdk";

const MAX_RESULTS = 12;
const CACHE_TTL_MS = 30_000;
const STASH_LIMIT = 500;
const SKILL_PREFIX = "skill:";
const COMMAND_PREFIX = "command:";
const AGENT_PREFIX = "agent:";
const SCAN_LIST_LIMIT = 500;
const SCAN_READ_CONCURRENCY = 8;

interface SkillCandidate {
  id: string;
  name: string;
  filePath: string;
  providers: readonly string[];
  scope: string;
  pluginId: string | null;
  manageable: boolean;
}

interface StashedSkill extends SkillCandidate {
  projectId: string;
  environmentId: string | null;
}

type NativeScope = "project" | "user";

interface NativeRootSpec {
  provider: string;
  origin: NativeScope;
  path: string;
}

interface CommandCandidate {
  id: string;
  name: string;
  filePath: string;
  provider: string;
  scope: NativeScope;
  description: string | null;
  argumentHint: string | null;
}

interface AgentCandidate {
  id: string;
  name: string;
  filePath: string;
  provider: string;
  scope: NativeScope;
  description: string | null;
}

interface ScanWorkspace {
  providerId: string | null;
  hostId: string | null;
  workspacePath: string | null;
}

interface RootFileTask {
  spec: NativeRootSpec;
  rootPath: string;
  absolutePath: string;
  relativePath: string;
}

// Provider-native command roots on the thread host. Project roots live in the
// workspace; user roots live under the host home directory.
const COMMAND_ROOTS: readonly NativeRootSpec[] = [
  { provider: "claude-code", origin: "project", path: ".claude/commands" },
  { provider: "opencode", origin: "project", path: ".opencode/commands" },
  { provider: "omp", origin: "project", path: ".omp/commands" },
  { provider: "claude-code", origin: "user", path: ".claude/commands" },
  { provider: "opencode", origin: "user", path: ".config/opencode/commands" },
  { provider: "omp", origin: "user", path: ".omp/agent/commands" },
];

// Provider-native agent definition roots on the thread host. Project roots live
// in the workspace; user roots live under the host home directory.
const AGENT_ROOTS: readonly NativeRootSpec[] = [
  { provider: "claude-code", origin: "project", path: ".claude/agents" },
  { provider: "opencode", origin: "project", path: ".opencode/agents" },
  { provider: "omp", origin: "project", path: ".omp/agents" },
  { provider: "claude-code", origin: "user", path: ".claude/agents" },
  { provider: "opencode", origin: "user", path: ".config/opencode/agents" },
  { provider: "omp", origin: "user", path: ".omp/agent/agents" },
];

function subtitleFor(skill: SkillCandidate): string {
  const parts = [...skill.providers];
  if (skill.pluginId !== null && skill.pluginId !== "") {
    parts.push(`plugin:${skill.pluginId}`);
  }
  if (!parts.includes(skill.scope)) {
    parts.push(skill.scope);
  }
  const label = parts.join(" · ");
  return skill.manageable ? label : `${label} · read-only`;
}

function subtitleForNativeDefinition(
  provider: string,
  scope: NativeScope,
  description: string | null,
): string {
  const parts = [provider, scope];
  if (description !== null && description !== "") {
    parts.push(description.replace(/\s+/gu, " "));
  }
  return parts.join(" · ");
}

function subtitleForCommand(command: CommandCandidate): string {
  return subtitleForNativeDefinition(
    command.provider,
    command.scope,
    command.description,
  );
}

function subtitleForAgent(agent: AgentCandidate): string {
  return subtitleForNativeDefinition(
    agent.provider,
    agent.scope,
    agent.description,
  );
}

function pathContext(name: string, filePath: string): string {
  return `Context for /skill:${name} (resolved by bb): read ${filePath} before continuing; the skill's supporting files live beside it.`;
}

function fallbackContext(name: string): string {
  return `Context for /skill:${name} (resolved by bb): bb could not resolve an absolute SKILL.md path for this skill on this host. Run \`bb skill list\` to find the skill instead of searching the filesystem.`;
}

function commandPathContext(name: string, filePath: string): string {
  return `Context for /command:${name} (resolved by bb): read ${filePath} before continuing; that markdown file defines the provider command.`;
}

function commandFallbackContext(name: string): string {
  return `Context for /command:${name} (resolved by bb): bb could not resolve an absolute markdown path for this command on this host. Ask the user for the command file path instead of guessing.`;
}

function agentPathContext(name: string, filePath: string): string {
  return `Context for /agent:${name} (resolved by bb): read ${filePath} before continuing; that markdown file defines the agent.`;
}

function agentFallbackContext(name: string): string {
  return `Context for /agent:${name} (resolved by bb): bb could not resolve an absolute markdown path for this agent on this host. Ask the user for the agent file path instead of guessing.`;
}

function encodeItemId(id: string): string {
  return Buffer.from(id, "utf8").toString("base64url");
}

// Skill listings name some providers differently from thread provider ids
// (for example `grok-build` for `acp-grok`), so compare normalized names.
const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  "grok-build": "grok",
  hermes: "hermes-agent",
};

function normalizeProvider(provider: string): string {
  const trimmed = provider.trim().toLowerCase();
  const bare = trimmed.startsWith("acp-") ? trimmed.slice("acp-".length) : trimmed;
  return PROVIDER_ALIASES[bare] ?? bare;
}

function isUniversalSkill(skill: SkillCandidate): boolean {
  return (
    skill.providers.length === 0 ||
    skill.providers.some((provider) => normalizeProvider(provider) === "shared") ||
    skill.scope.startsWith("bb-") ||
    skill.scope.startsWith("shared-") ||
    skill.scope === "plugin"
  );
}

function matchesThreadProvider(
  skill: SkillCandidate,
  providerId: string | null,
): boolean {
  if (isUniversalSkill(skill)) {
    return true;
  }
  if (providerId === null || providerId.trim() === "") {
    // A new-thread draft has no thread to read the selected provider from,
    // so its menu stays unfiltered by provider.
    return true;
  }
  const wanted = normalizeProvider(providerId);
  return skill.providers.some(
    (provider) => normalizeProvider(provider) === wanted,
  );
}

function matchesNativeProvider(
  provider: string,
  providerId: string | null,
): boolean {
  if (providerId === null || providerId.trim() === "") {
    return true;
  }
  return normalizeProvider(provider) === normalizeProvider(providerId);
}

function hostPathSeparator(path: string): "/" | "\\" {
  if (path.includes("/")) {
    return "/";
  }
  if (path.includes("\\") || /^[A-Za-z]:/u.test(path)) {
    return "\\";
  }
  return "/";
}

function stripSlashes(value: string): string {
  return value.replace(/^[\\/]+|[\\/]+$/gu, "");
}

// Join paths with the separator style of the host path. Each part may use
// either slash style, as BB returns slash-normalized relative file paths.
function joinHostPath(root: string, ...parts: string[]): string {
  const sep = hostPathSeparator(root);
  const isRoot =
    root === "/" ||
    root === "\\" ||
    /^[A-Za-z]:[\\/]$/u.test(root) ||
    /^\\\\[^\\]+\\[^\\]+\\$/u.test(root);
  let result = isRoot ? root : root.replace(/[\\/]+$/u, "");
  for (const part of parts) {
    const cleaned = stripSlashes(part).replace(/[\\/]+/gu, sep);
    if (cleaned === "" || cleaned === ".") {
      continue;
    }
    if (
      result === "/" ||
      result === "\\" ||
      /^[A-Za-z]:[\\/]$/u.test(result) ||
      /^\\\\[^\\]+\\[^\\]+\\$/u.test(result)
    ) {
      result = `${result}${cleaned}`;
    } else {
      result = `${result}${sep}${cleaned}`;
    }
  }
  return result === "" ? sep : result;
}

function parseFrontmatter(content: string): Map<string, string> {
  const values = new Map<string, string>();
  const match = /^\uFEFF?\s*---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
  if (match === null) {
    return values;
  }
  const lines = (match[1] ?? "").split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line);
    if (field === null) {
      continue;
    }
    const key = (field[1] ?? "").toLowerCase();
    let value = (field[2] ?? "").trim();
    if (/^[|>][+-]?$/u.test(value)) {
      const folded = value.startsWith(">");
      const block: string[] = [];
      while (index + 1 < lines.length) {
        const next = lines[index + 1] ?? "";
        if (next.trim() !== "" && !/^\s/u.test(next)) {
          break;
        }
        block.push(next.trim());
        index += 1;
      }
      value = folded
        ? block.filter((part) => part !== "").join(" ")
        : block.join("\n");
    } else if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    const trimmed = value.trim();
    if (trimmed !== "") {
      values.set(key, trimmed);
    }
  }
  return values;
}

function parseCommandFrontmatter(content: string): {
  description: string | null;
  argumentHint: string | null;
} {
  const values = parseFrontmatter(content);
  return {
    description: values.get("description") ?? null,
    argumentHint: values.get("argument-hint") ?? null,
  };
}

function parseAgentFrontmatter(content: string): {
  name: string | null;
  description: string | null;
} {
  const values = parseFrontmatter(content);
  return {
    name: values.get("name") ?? null,
    description: values.get("description") ?? null,
  };
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) {
        return;
      }
      results[index] = await fn(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    filterByProvider: {
      type: "boolean",
      label: "Filter by thread provider",
      description:
        "Show only skills, provider commands, and agents for the provider selected in this thread, plus bb, plugin and shared skills; new threads are not filtered. Turn off to show entries for every provider.",
      default: true,
    },
  });
  const cache = new Map<string, { at: number; skills: SkillCandidate[] }>();
  const commandCache = new Map<
    string,
    { at: number; commands: CommandCandidate[] }
  >();
  const agentCache = new Map<
    string,
    { at: number; agents: AgentCandidate[] }
  >();
  const stash = new Map<string, StashedSkill>();
  const commandStash = new Map<string, CommandCandidate>();
  const agentStash = new Map<string, AgentCandidate>();

  async function listSkills(
    projectId: string,
    environmentId: string | null,
  ): Promise<SkillCandidate[]> {
    const key = `${projectId}|${environmentId ?? ""}`;
    const hit = cache.get(key);
    if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) {
      return hit.skills;
    }
    const response = await bb.sdk.skills.list({ projectId, environmentId });
    const skills = response.skills;
    cache.set(key, { at: Date.now(), skills });
    return skills;
  }

  async function threadInfoFor(
    threadId: string | null,
  ): Promise<{ environmentId: string | null; providerId: string | null }> {
    if (threadId === null) {
      return { environmentId: null, providerId: null };
    }
    try {
      const thread = await bb.sdk.threads.get({ threadId });
      return {
        environmentId: thread.environmentId ?? null,
        providerId: thread.providerId ?? null,
      };
    } catch {
      return { environmentId: null, providerId: null };
    }
  }

  async function scanWorkspaceFor(
    projectId: string | null,
    threadId: string | null,
    signal: AbortSignal,
  ): Promise<ScanWorkspace> {
    let environmentId: string | null = null;
    let providerId: string | null = null;
    let hostId: string | null = null;
    let workspacePath: string | null = null;
    if (threadId !== null) {
      try {
        const thread = await bb.sdk.threads.get({ threadId, signal });
        environmentId = thread.environmentId ?? null;
        providerId = thread.providerId ?? null;
      } catch {
        environmentId = null;
        providerId = null;
      }
      if (environmentId !== null && !signal.aborted) {
        try {
          const environment = await bb.sdk.environments.get({
            environmentId,
            signal,
          });
          hostId = environment.hostId ?? null;
          workspacePath = environment.path ?? null;
        } catch {
          hostId = null;
          workspacePath = null;
        }
      }
    }
    if (!signal.aborted && projectId !== null && (hostId === null || workspacePath === null)) {
      try {
        const project = await bb.sdk.projects.get({ projectId, signal });
        const sources = project.sources ?? [];
        const defaultSource =
          sources.find((source) => source.isDefault) ?? sources[0];
        const sameHost =
          hostId === null
            ? undefined
            : (sources.find(
                (source) => source.hostId === hostId && source.isDefault,
              ) ??
              sources.find((source) => source.hostId === hostId));
        const source = sameHost ?? defaultSource;
        if (source !== undefined) {
          if (hostId === null) {
            hostId = source.hostId;
          }
          if (workspacePath === null && source.hostId === hostId) {
            workspacePath = source.path;
          }
        }
      } catch {
        // Keep whatever the environment gave us; host user roots may still work.
      }
    }
    return { providerId, hostId, workspacePath };
  }

  async function discoverRootFiles(
    hostId: string,
    workspacePath: string | null,
    specs: readonly NativeRootSpec[],
    signal: AbortSignal,
  ): Promise<RootFileTask[]> {
    if (signal.aborted) {
      return [];
    }
    let homeDir: string | null = null;
    try {
      const home = await bb.sdk.hosts.directory({ hostId, signal });
      if (signal.aborted) {
        return [];
      }
      homeDir = home.directory;
    } catch {
      if (signal.aborted) {
        return [];
      }
      homeDir = null;
    }

    const roots: Array<{ spec: NativeRootSpec; rootPath: string }> = [];
    for (const spec of specs) {
      if (spec.origin === "project") {
        if (workspacePath === null || workspacePath === "") {
          continue;
        }
        roots.push({
          spec,
          rootPath: joinHostPath(workspacePath, spec.path),
        });
      } else {
        if (homeDir === null || homeDir === "") {
          continue;
        }
        roots.push({ spec, rootPath: joinHostPath(homeDir, spec.path) });
      }
    }

    const listings = await Promise.all(
      roots.map(async (entry) => {
        if (signal.aborted) {
          return null;
        }
        try {
          const response = await bb.sdk.files.list({
            hostId,
            path: entry.rootPath,
            limit: SCAN_LIST_LIMIT,
            signal,
          });
          if (signal.aborted) {
            return null;
          }
          return { entry, files: response.files };
        } catch {
          // Missing provider directories are normal for providers not in use.
          return null;
        }
      }),
    );
    if (signal.aborted) {
      return [];
    }

    const tasks: RootFileTask[] = [];
    for (const listed of listings) {
      if (listed === null) {
        continue;
      }
      for (const file of listed.files) {
        const relativePath = stripSlashes(file.path).replace(/\\/gu, "/");
        if (!relativePath.toLowerCase().endsWith(".md")) {
          continue;
        }
        const withoutExtension = relativePath.slice(0, -3);
        const segments = withoutExtension
          .split("/")
          .filter((segment) => segment !== "" && segment !== ".");
        if (segments.length === 0) {
          continue;
        }
        tasks.push({
          spec: listed.entry.spec,
          rootPath: listed.entry.rootPath,
          absolutePath: joinHostPath(listed.entry.rootPath, file.path),
          relativePath,
        });
      }
    }
    return tasks;
  }

  async function readHostText(
    hostId: string,
    filePath: string,
    signal: AbortSignal,
  ): Promise<string | null> {
    if (signal.aborted) {
      return null;
    }
    try {
      const response = await bb.sdk.files.read({
        hostId,
        path: filePath,
        signal,
      });
      if (signal.aborted) {
        return null;
      }
      return response.contentEncoding === "base64"
        ? Buffer.from(response.content, "base64").toString("utf8")
        : response.content;
    } catch {
      return null;
    }
  }

  function fileSegments(relativePath: string): string[] {
    return relativePath
      .slice(0, -3)
      .split("/")
      .filter((segment) => segment !== "" && segment !== ".");
  }

  async function scanCommands(
    hostId: string,
    workspacePath: string | null,
    signal: AbortSignal,
  ): Promise<CommandCandidate[]> {
    const tasks = await discoverRootFiles(
      hostId,
      workspacePath,
      COMMAND_ROOTS,
      signal,
    );
    if (signal.aborted) {
      return [];
    }
    const commands = await mapLimit(
      tasks,
      SCAN_READ_CONCURRENCY,
      async (task): Promise<CommandCandidate | null> => {
        if (signal.aborted) {
          return null;
        }
        const content = await readHostText(hostId, task.absolutePath, signal);
        if (signal.aborted) {
          return null;
        }
        let description: string | null = null;
        let argumentHint: string | null = null;
        if (content !== null) {
          const metadata = parseCommandFrontmatter(content);
          description = metadata.description;
          argumentHint = metadata.argumentHint;
        }
        const segments = fileSegments(task.relativePath);
        if (segments.length === 0) {
          return null;
        }
        return {
          id: `${task.spec.provider}:${task.spec.origin}:${task.absolutePath}`,
          name: segments.join(":"),
          filePath: task.absolutePath,
          provider: task.spec.provider,
          scope: task.spec.origin,
          description,
          argumentHint,
        };
      },
    );
    if (signal.aborted) {
      return [];
    }
    return commands.filter(
      (command): command is CommandCandidate => command !== null,
    );
  }

  async function listCommands(
    hostId: string,
    workspacePath: string | null,
    signal: AbortSignal,
  ): Promise<CommandCandidate[]> {
    const key = `${hostId}|${workspacePath ?? ""}`;
    const hit = commandCache.get(key);
    if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) {
      return hit.commands;
    }
    const commands = await scanCommands(hostId, workspacePath, signal);
    if (!signal.aborted) {
      commandCache.set(key, { at: Date.now(), commands });
    }
    return commands;
  }

  async function scanAgents(
    hostId: string,
    workspacePath: string | null,
    signal: AbortSignal,
  ): Promise<AgentCandidate[]> {
    const tasks = await discoverRootFiles(
      hostId,
      workspacePath,
      AGENT_ROOTS,
      signal,
    );
    if (signal.aborted) {
      return [];
    }
    const agents = await mapLimit(
      tasks,
      SCAN_READ_CONCURRENCY,
      async (task): Promise<AgentCandidate | null> => {
        if (signal.aborted) {
          return null;
        }
        const content = await readHostText(hostId, task.absolutePath, signal);
        if (signal.aborted) {
          return null;
        }
        const metadata =
          content === null
            ? { name: null, description: null }
            : parseAgentFrontmatter(content);
        const segments = fileSegments(task.relativePath);
        if (task.spec.provider === "claude-code") {
          // Claude Code ignores agent files without a frontmatter name; they
          // are documentation, not definitions.
          if (metadata.name === null) {
            return null;
          }
        } else if (task.spec.provider === "omp") {
          // omp requires both name and description in agent frontmatter.
          if (metadata.name === null || metadata.description === null) {
            return null;
          }
        }
        const name = metadata.name ?? segments.join("/");
        if (name === "") {
          return null;
        }
        return {
          id: `${task.spec.provider}:${task.spec.origin}:${task.absolutePath}`,
          name,
          filePath: task.absolutePath,
          provider: task.spec.provider,
          scope: task.spec.origin,
          description: metadata.description,
        };
      },
    );
    if (signal.aborted) {
      return [];
    }
    return agents.filter(
      (agent): agent is AgentCandidate => agent !== null,
    );
  }

  async function listAgents(
    hostId: string,
    workspacePath: string | null,
    signal: AbortSignal,
  ): Promise<AgentCandidate[]> {
    const key = `${hostId}|${workspacePath ?? ""}`;
    const hit = agentCache.get(key);
    if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) {
      return hit.agents;
    }
    const agents = await scanAgents(hostId, workspacePath, signal);
    if (!signal.aborted) {
      agentCache.set(key, { at: Date.now(), agents });
    }
    return agents;
  }

  function remember<T>(map: Map<string, T>, itemId: string, ref: T): void {
    map.delete(itemId);
    map.set(itemId, ref);
    while (map.size > STASH_LIMIT) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      map.delete(oldest);
    }
  }

  bb.ui.registerMentionProvider({
    id: "skill-command",
    label: "Skills",
    triggers: ["$"],
    async search({ query, projectId, threadId }) {
      if (projectId === null) {
        return [];
      }
      const raw = query.trim();
      const needle = (
        raw.toLowerCase().startsWith(SKILL_PREFIX)
          ? raw.slice(SKILL_PREFIX.length)
          : raw
      ).toLowerCase();
      const { environmentId, providerId } = await threadInfoFor(threadId);
      // Re-read inside the handler so a settings change applies without a reload.
      let filterByProvider = true;
      try {
        filterByProvider = (await settings.get()).filterByProvider;
      } catch {
        filterByProvider = true;
      }
      let skills: SkillCandidate[];
      try {
        skills = await listSkills(projectId, environmentId);
      } catch {
        return [];
      }
      const matches = skills
        .filter(
          (skill) =>
            (needle === "" || skill.name.toLowerCase().includes(needle)) &&
            (!filterByProvider || matchesThreadProvider(skill, providerId)),
        )
        .sort((a, b) => {
          const rank = (name: string) =>
            name.toLowerCase().startsWith(needle) ? 0 : 1;
          return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
        })
        .slice(0, MAX_RESULTS);
      return matches.map((skill) => {
        const itemId = encodeItemId(skill.id);
        remember(stash, itemId, {
          ...skill,
          projectId,
          environmentId,
        });
        return {
          id: itemId,
          title: `${SKILL_PREFIX}${skill.name}`,
          subtitle: subtitleFor(skill),
        };
      });
    },
    async resolve(itemId) {
      const ref = stash.get(itemId);
      if (ref === undefined) {
        return { context: fallbackContext("selected skill") };
      }
      let filePath = ref.filePath;
      try {
        const skills = await listSkills(ref.projectId, ref.environmentId);
        const fresh = skills.find((skill) => skill.id === ref.id);
        if (fresh !== undefined) {
          filePath = fresh.filePath;
        }
      } catch {
        filePath = ref.filePath;
      }
      return {
        context:
          filePath === ""
            ? fallbackContext(ref.name)
            : pathContext(ref.name, filePath),
      };
    },
  });

  bb.ui.registerMentionProvider({
    id: "provider-command",
    label: "Commands",
    triggers: ["#"],
    async search({ query, projectId, threadId, experimental_signal }) {
      if (experimental_signal.aborted) {
        return [];
      }
      if (projectId === null && threadId === null) {
        return [];
      }
      const raw = query.trim();
      const needle = (
        raw.toLowerCase().startsWith(COMMAND_PREFIX)
          ? raw.slice(COMMAND_PREFIX.length)
          : raw
      ).toLowerCase();
      // Re-read inside the handler so a settings change applies without a reload.
      let filterByProvider = true;
      try {
        filterByProvider = (await settings.get()).filterByProvider;
      } catch {
        filterByProvider = true;
      }
      if (experimental_signal.aborted) {
        return [];
      }
      const workspace = await scanWorkspaceFor(
        projectId,
        threadId,
        experimental_signal,
      );
      if (experimental_signal.aborted || workspace.hostId === null) {
        return [];
      }
      let commands: CommandCandidate[];
      try {
        commands = await listCommands(
          workspace.hostId,
          workspace.workspacePath,
          experimental_signal,
        );
      } catch {
        return [];
      }
      if (experimental_signal.aborted) {
        return [];
      }
      const filtered = commands.filter(
        (command) =>
          (needle === "" || command.name.toLowerCase().includes(needle)) &&
          (!filterByProvider ||
            matchesNativeProvider(command.provider, workspace.providerId)),
      );
      const seen = new Set<string>();
      const deduped = filtered
        .slice()
        .sort((a, b) => {
          const rank = (scope: NativeScope) => (scope === "project" ? 0 : 1);
          return rank(a.scope) - rank(b.scope);
        })
        .filter((command) => {
          const key = command.name.toLowerCase();
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        });
      const matches = deduped
        .sort((a, b) => {
          const rank = (name: string) =>
            name.toLowerCase().startsWith(needle) ? 0 : 1;
          return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
        })
        .slice(0, MAX_RESULTS);
      return matches.map((command) => {
        const itemId = encodeItemId(command.id);
        remember(commandStash, itemId, command);
        return {
          id: itemId,
          title: `#${COMMAND_PREFIX}${command.name}`,
          subtitle: subtitleForCommand(command),
        };
      });
    },
    async resolve(itemId) {
      const ref = commandStash.get(itemId);
      if (ref === undefined) {
        return { context: commandFallbackContext("selected command") };
      }
      return {
        context:
          ref.filePath === ""
            ? commandFallbackContext(ref.name)
            : commandPathContext(ref.name, ref.filePath),
      };
    },
  });

  bb.ui.registerMentionProvider({
    id: "provider-agent",
    label: "Agents",
    triggers: ["#"],
    async search({ query, projectId, threadId, experimental_signal }) {
      if (experimental_signal.aborted) {
        return [];
      }
      if (projectId === null && threadId === null) {
        return [];
      }
      const raw = query.trim();
      const needle = (
        raw.toLowerCase().startsWith(AGENT_PREFIX)
          ? raw.slice(AGENT_PREFIX.length)
          : raw
      ).toLowerCase();
      // Re-read inside the handler so a settings change applies without a reload.
      let filterByProvider = true;
      try {
        filterByProvider = (await settings.get()).filterByProvider;
      } catch {
        filterByProvider = true;
      }
      if (experimental_signal.aborted) {
        return [];
      }
      const workspace = await scanWorkspaceFor(
        projectId,
        threadId,
        experimental_signal,
      );
      if (experimental_signal.aborted || workspace.hostId === null) {
        return [];
      }
      let agents: AgentCandidate[];
      try {
        agents = await listAgents(
          workspace.hostId,
          workspace.workspacePath,
          experimental_signal,
        );
      } catch {
        return [];
      }
      if (experimental_signal.aborted) {
        return [];
      }
      const filtered = agents.filter(
        (agent) =>
          (needle === "" || agent.name.toLowerCase().includes(needle)) &&
          (!filterByProvider ||
            matchesNativeProvider(agent.provider, workspace.providerId)),
      );
      const seen = new Set<string>();
      const deduped = filtered
        .slice()
        .sort((a, b) => {
          const rank = (scope: NativeScope) => (scope === "project" ? 0 : 1);
          return rank(a.scope) - rank(b.scope);
        })
        .filter((agent) => {
          const key = agent.name.toLowerCase();
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        });
      const matches = deduped
        .sort((a, b) => {
          const rank = (name: string) =>
            name.toLowerCase().startsWith(needle) ? 0 : 1;
          return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
        })
        .slice(0, MAX_RESULTS);
      return matches.map((agent) => {
        const itemId = encodeItemId(agent.id);
        remember(agentStash, itemId, agent);
        return {
          id: itemId,
          title: `#${AGENT_PREFIX}${agent.name}`,
          subtitle: subtitleForAgent(agent),
        };
      });
    },
    async resolve(itemId) {
      const ref = agentStash.get(itemId);
      if (ref === undefined) {
        return { context: agentFallbackContext("selected agent") };
      }
      return {
        context:
          ref.filePath === ""
            ? agentFallbackContext(ref.name)
            : agentPathContext(ref.name, ref.filePath),
      };
    },
  });
}
