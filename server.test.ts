import {
  createFakePluginHost,
  type FakePluginHost,
} from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it } from "vitest";

import plugin from "./server";

const signal = new AbortController().signal;

const SKILLS = [
  {
    id: "skill_project_review",
    name: "review",
    description: "Review code",
    providers: ["codex", "claude-code"],
    scope: "project",
    pluginId: null,
    filePath: "/work/one/.bb/skills/review/SKILL.md",
    manageable: true,
    registrySkillId: null,
  },
  {
    id: "skill_native_humanizer",
    name: "humanizer",
    description: null,
    providers: ["opencode"],
    scope: "user",
    pluginId: null,
    filePath: "/home/me/.config/opencode/skills/humanizer/SKILL.md",
    manageable: false,
    registrySkillId: null,
  },
  {
    id: "skill_shared_note",
    name: "shared-note",
    description: null,
    providers: ["opencode"],
    scope: "shared-project",
    pluginId: null,
    filePath: "/work/one/.bb/skills/shared-note/SKILL.md",
    manageable: true,
    registrySkillId: null,
  },
  {
    id: "skill_broken",
    name: "broken-skill",
    description: null,
    providers: [],
    scope: "project",
    pluginId: null,
    filePath: "",
    manageable: true,
    registrySkillId: null,
  },
];

let booted: FakePluginHost | null = null;

interface BootOptions {
  providerId?: string | null;
  filterByProvider?: boolean;
}

async function boot(options: BootOptions = {}) {
  const { providerId = "codex", filterByProvider } = options;
  const host = createFakePluginHost({
    pluginId: "skill-command",
    ...(filterByProvider === undefined ? {} : { settings: { filterByProvider } }),
  });
  host.harness.sdk.stub("skills.list", async () => ({ skills: SKILLS }));
  host.harness.sdk.stub("threads.get", async () => ({
    environmentId: "env_1",
    providerId,
  }));
  await plugin(host.bb);
  const provider = host.harness.registrations.mentionProviders[0];
  if (!provider) {
    throw new Error("skill mention provider was not registered");
  }
  booted = host;
  return provider;
}

interface CommandBootOptions {
  providerId?: string | null;
  filterByProvider?: boolean;
  environment?: { hostId: string; path: string | null } | null;
  projectSources?: readonly {
    hostId: string;
    path: string;
    isDefault?: boolean;
  }[];
  homeDir?: string | null;
  homeError?: boolean;
  filesByPath?: Record<string, readonly string[]>;
  contentByPath?: Record<string, string>;
}

async function bootNative(
  mentionId: "provider-command" | "provider-agent",
  options: CommandBootOptions = {},
) {
  const {
    providerId = "claude-code",
    filterByProvider,
    environment = { hostId: "host_1", path: "/work/project" },
    projectSources = [
      { hostId: "host_1", path: "/work/project", isDefault: true },
    ],
    homeDir = "/home/me",
    homeError = false,
    filesByPath = {},
    contentByPath = {},
  } = options;
  const host = createFakePluginHost({
    pluginId: "skill-command",
    ...(filterByProvider === undefined ? {} : { settings: { filterByProvider } }),
  });
  host.harness.sdk.stub("skills.list", async () => ({ skills: SKILLS }));
  host.harness.sdk.stub("threads.get", async () => ({
    environmentId: environment === null ? null : "env_1",
    providerId,
  }));
  host.harness.sdk.stub("environments.get", async () => ({
    hostId: environment?.hostId ?? "host_1",
    path: environment?.path ?? null,
  }));
  host.harness.sdk.stub("projects.get", async () => ({
    sources: projectSources.map((source, index) => ({
      id: `src_${index}`,
      projectId: "proj_1",
      hostId: source.hostId,
      path: source.path,
      isDefault: source.isDefault ?? index === 0,
      type: "local_path" as const,
      createdAt: 0,
      updatedAt: 0,
    })),
  }));
  host.harness.sdk.stub("hosts.directory", async () => {
    if (homeError || homeDir === null) {
      throw new Error("home unavailable");
    }
    return { directory: homeDir, entries: [], parent: null, roots: [] };
  });
  host.harness.sdk.stub("files.list", async (args: { path: string }) => {
    const files = filesByPath[args.path];
    if (files === undefined) {
      throw new Error(`missing ${args.path}`);
    }
    return {
      files: files.map((filePath) => ({
        name: filePath.split(/[\\/]/u).pop() ?? filePath,
        path: filePath,
      })),
      truncated: false,
    };
  });
  host.harness.sdk.stub("files.read", async (args: { path: string }) => {
    const content = contentByPath[args.path];
    if (content === undefined) {
      throw new Error(`missing ${args.path}`);
    }
    return {
      path: args.path,
      content,
      contentEncoding: "utf8" as const,
      sha256: "0".repeat(64),
      sizeBytes: content.length,
    };
  });
  await plugin(host.bb);
  const provider = host.harness.registrations.mentionProviders.find(
    (candidate) => candidate.id === mentionId,
  );
  if (!provider) {
    throw new Error(`${mentionId} mention provider was not registered`);
  }
  booted = host;
  return provider;
}

async function bootCommands(options: CommandBootOptions = {}) {
  return bootNative("provider-command", options);
}

async function bootAgents(options: CommandBootOptions = {}) {
  return bootNative("provider-agent", options);
}

afterEach(async () => {
  await booted?.harness.dispose();
  booted = null;
});

describe("skill-command mention provider", () => {
  it("registers for the $ trigger", async () => {
    const provider = await boot();
    expect(provider.triggers).toEqual(["$"]);
  });

  it("searches by the text after the skill: prefix and labels providers", async () => {
    const provider = await boot();
    const items = await provider.search({
      trigger: "$",
      query: "skill:rev",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("skill:review");
    expect(items[0]?.subtitle).toContain("codex");
    expect(items[0]?.subtitle).toContain("project");
  });

  it("searches by bare name and marks provider skills read-only", async () => {
    const provider = await boot({ providerId: "acp-opencode" });
    const items = await provider.search({
      trigger: "$",
      query: "humanizer",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["skill:humanizer"]);
    expect(items[0]?.subtitle).toContain("read-only");
  });

  it("hides skills from other providers by default", async () => {
    const provider = await boot();
    const items = await provider.search({
      trigger: "$",
      query: "humanizer",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items).toEqual([]);
  });

  it("shows every provider's skills when filterByProvider is off", async () => {
    const provider = await boot({ filterByProvider: false });
    const items = await provider.search({
      trigger: "$",
      query: "humanizer",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["skill:humanizer"]);
  });

  it("shows shared skills on a non-matching provider thread", async () => {
    const provider = await boot();
    const items = await provider.search({
      trigger: "$",
      query: "shared",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["skill:shared-note"]);
  });

  it("shows every provider's skills when the thread provider is unknown", async () => {
    const provider = await boot({ providerId: null });
    const items = await provider.search({
      trigger: "$",
      query: "humanizer",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["skill:humanizer"]);
    const universal = await provider.search({
      trigger: "$",
      query: "broken",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(universal.map((item) => item.title)).toEqual([
      "skill:broken-skill",
    ]);
  });

  it("returns nothing without a project", async () => {
    const provider = await boot();
    const items = await provider.search({
      trigger: "$",
      query: "skill:",
      projectId: null,
      threadId: null,
      experimental_signal: signal,
    });
    expect(items).toEqual([]);
  });

  it("resolves a picked skill to its absolute SKILL.md path", async () => {
    const provider = await boot();
    const [item] = await provider.search({
      trigger: "$",
      query: "skill:review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    if (!item) {
      throw new Error("expected a search result");
    }
    const { context } = await provider.resolve(item.id);
    expect(context).toContain(
      "Context for /skill:review (resolved by bb): read /work/one/.bb/skills/review/SKILL.md before continuing",
    );
  });

  it("falls back to bb skill list when no path can be resolved", async () => {
    const provider = await boot();
    const [item] = await provider.search({
      trigger: "$",
      query: "skill:broken",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    if (!item) {
      throw new Error("expected a search result");
    }
    const { context } = await provider.resolve(item.id);
    expect(context).toContain("`bb skill list`");
  });

  it("does not block the send for an unknown item", async () => {
    const provider = await boot();
    const { context } = await provider.resolve("unknown-item");
    expect(context).toContain("`bb skill list`");
  });
});

describe("provider command mention provider", () => {
  it("registers a separate Commands provider for the # trigger", async () => {
    const provider = await bootCommands();
    expect(provider.label).toBe("Commands");
    expect(provider.triggers).toEqual(["#"]);
    expect(
      booted?.harness.registrations.mentionProviders.map((entry) => entry.id),
    ).toEqual(["skill-command", "provider-command", "provider-agent"]);
  });

  it("scans project and user command roots with nested names and frontmatter descriptions", async () => {
    const projectRoot = "/work/project/.claude/commands";
    const userRoot = "/home/me/.claude/commands";
    const provider = await bootCommands({
      filesByPath: {
        [projectRoot]: ["review.md", "nested/ship.md", "notes.txt"],
        [userRoot]: ["global.md"],
      },
      contentByPath: {
        [`${projectRoot}/review.md`]:
          "---\ndescription: Review code carefully\nargument-hint: \"[file]\"\n---\n# Review",
        [`${projectRoot}/nested/ship.md`]: "# Ship\nNo frontmatter",
        [`${userRoot}/global.md`]:
          "---\ndescription: Global helper\n---\n",
      },
    });
    const review = await provider.search({
      trigger: "#",
      query: "review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(review).toHaveLength(1);
    expect(review[0]?.title).toBe("#command:review");
    expect(review[0]?.subtitle).toBe(
      "claude-code · project · Review code carefully",
    );

    const nested = await provider.search({
      trigger: "#",
      query: "ship",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(nested.map((item) => item.title)).toEqual(["#command:nested:ship"]);
    expect(nested[0]?.subtitle).toBe("claude-code · project");

    const global = await provider.search({
      trigger: "#",
      query: "command:global",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(global.map((item) => item.title)).toEqual(["#command:global"]);
    expect(global[0]?.subtitle).toContain("user");
  });

  it("resolves a picked command to its absolute markdown path", async () => {
    const projectRoot = "/work/project/.claude/commands";
    const provider = await bootCommands({
      filesByPath: { [projectRoot]: ["review.md"] },
      contentByPath: {
        [`${projectRoot}/review.md`]:
          "---\ndescription: Review code\n---\n",
      },
    });
    const [item] = await provider.search({
      trigger: "#",
      query: "review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    if (!item) {
      throw new Error("expected a search result");
    }
    const { context } = await provider.resolve(item.id);
    expect(context).toContain(
      "Context for /command:review (resolved by bb): read /work/project/.claude/commands/review.md before continuing",
    );
  });

  it("prefers a project command over a user command with the same name", async () => {
    const projectRoot = "/work/project/.claude/commands";
    const userRoot = "/home/me/.claude/commands";
    const provider = await bootCommands({
      filesByPath: {
        [projectRoot]: ["review.md"],
        [userRoot]: ["review.md"],
      },
      contentByPath: {
        [`${projectRoot}/review.md`]:
          "---\ndescription: Project review\n---\n",
        [`${userRoot}/review.md`]: "---\ndescription: User review\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.subtitle).toContain("Project review");
    expect(items[0]?.subtitle).not.toContain("User review");
    const { context } = await provider.resolve(items[0]?.id ?? "");
    expect(context).toContain("/work/project/.claude/commands/review.md");
  });

  it("filters commands to the thread provider by default", async () => {
    const provider = await bootCommands({
      providerId: "acp-opencode",
      filesByPath: {
        "/work/project/.claude/commands": ["review.md"],
        "/work/project/.opencode/commands": ["plan.md"],
      },
      contentByPath: {
        "/work/project/.claude/commands/review.md": "# Review",
        "/work/project/.opencode/commands/plan.md": "# Plan",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["#command:plan"]);
  });

  it("shows every provider's commands when filterByProvider is off", async () => {
    const provider = await bootCommands({
      providerId: "acp-opencode",
      filterByProvider: false,
      filesByPath: {
        "/work/project/.claude/commands": ["review.md"],
        "/work/project/.opencode/commands": ["plan.md"],
      },
      contentByPath: {
        "/work/project/.claude/commands/review.md": "# Review",
        "/work/project/.opencode/commands/plan.md": "# Plan",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#command:plan",
      "#command:review",
    ]);
  });

  it("leaves new and unknown-provider drafts unfiltered", async () => {
    const provider = await bootCommands({
      providerId: null,
      filesByPath: {
        "/work/project/.claude/commands": ["review.md"],
        "/work/project/.opencode/commands": ["plan.md"],
      },
      contentByPath: {
        "/work/project/.claude/commands/review.md": "# Review",
        "/work/project/.opencode/commands/plan.md": "# Plan",
      },
    });
    const unknown = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(unknown.map((item) => item.title)).toEqual([
      "#command:plan",
      "#command:review",
    ]);

    await booted?.harness.dispose();
    const newThread = await bootCommands({
      projectSources: [
        { hostId: "host_new", path: "/work/new", isDefault: true },
      ],
      filesByPath: {
        "/work/new/.claude/commands": ["review.md"],
        "/work/new/.opencode/commands": ["plan.md"],
      },
      contentByPath: {
        "/work/new/.claude/commands/review.md": "# Review",
        "/work/new/.opencode/commands/plan.md": "# Plan",
      },
    });
    const items = await newThread.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: null,
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#command:plan",
      "#command:review",
    ]);
    expect(booted?.harness.sdk.callsTo("projects.get")).toHaveLength(1);
    expect(booted?.harness.sdk.callsTo("environments.get")).toHaveLength(0);
    expect(
      (booted?.harness.sdk.callsTo("files.list")[0]?.[0] as { hostId?: string })
        ?.hostId,
    ).toBe("host_new");
  });

  it("resolves a remote host workspace and Windows paths", async () => {
    const commandDir = "C:\\work\\project\\.claude\\commands";
    const commandFile = "C:\\work\\project\\.claude\\commands\\nested\\ship.md";
    const provider = await bootCommands({
      environment: {
        hostId: "host_remote",
        path: "C:\\work\\project",
      },
      homeDir: "C:\\Users\\me",
      filesByPath: {
        [commandDir]: ["nested\\ship.md"],
      },
      contentByPath: {
        [commandFile]: "---\ndescription: Deploy it\n---\n",
      },
    });
    const [item] = await provider.search({
      trigger: "#",
      query: "ship",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(item?.title).toBe("#command:nested:ship");
    const readCalls = booted?.harness.sdk.callsTo("files.read") ?? [];
    expect(readCalls).toHaveLength(1);
    expect(readCalls[0]?.[0]).toMatchObject({
      hostId: "host_remote",
      path: commandFile,
    });
    expect(
      booted?.harness.sdk.callsTo("hosts.directory")[0]?.[0],
    ).toMatchObject({ hostId: "host_remote" });
    const { context } = await provider.resolve(item?.id ?? "");
    expect(context).toContain(commandFile);
  });

  it("ignores missing command directories and unreadable command files", async () => {
    const projectRoot = "/work/project/.claude/commands";
    const provider = await bootCommands({
      filesByPath: {
        [projectRoot]: ["broken.md", "good.md"],
      },
      contentByPath: {
        [`${projectRoot}/good.md`]: "---\ndescription: Works\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#command:broken",
      "#command:good",
    ]);
    expect(items.find((item) => item.title === "#command:good")?.subtitle).toContain(
      "Works",
    );
  });

  it("still scans project commands when the host home directory is unavailable", async () => {
    const projectRoot = "/work/project/.claude/commands";
    const provider = await bootCommands({
      homeError: true,
      filesByPath: {
        [projectRoot]: ["review.md"],
      },
      contentByPath: {
        [`${projectRoot}/review.md`]: "# Review",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["#command:review"]);
  });

  it("stops immediately when the search signal is already aborted", async () => {
    const provider = await bootCommands({
      filesByPath: {
        "/work/project/.claude/commands": ["review.md"],
      },
      contentByPath: {
        "/work/project/.claude/commands/review.md": "# Review",
      },
    });
    const controller = new AbortController();
    controller.abort();
    const items = await provider.search({
      trigger: "#",
      query: "review",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: controller.signal,
    });
    expect(items).toEqual([]);
    expect(booted?.harness.sdk.callsTo("files.list")).toHaveLength(0);
  });

  it("does not block the send for an unknown command item", async () => {
    const provider = await bootCommands();
    const { context } = await provider.resolve("unknown-item");
    expect(context).toContain("could not resolve an absolute markdown path");
  });
});

describe("provider agent mention provider", () => {
  it("registers a separate Agents provider on the # trigger", async () => {
    const provider = await bootAgents();
    expect(provider.id).toBe("provider-agent");
    expect(provider.label).toBe("Agents");
    expect(provider.triggers).toEqual(["#"]);
    expect(
      booted?.harness.registrations.mentionProviders.map((entry) => entry.id),
    ).toEqual(["skill-command", "provider-command", "provider-agent"]);
  });

  it("scans project and user agent roots with provider-specific names and frontmatter", async () => {
    const claudeProject = "/work/project/.claude/agents";
    const claudeUser = "/home/me/.claude/agents";
    const opencodeProject = "/work/project/.opencode/agents";
    const opencodeUser = "/home/me/.config/opencode/agents";
    const ompProject = "/work/project/.omp/agents";
    const ompUser = "/home/me/.omp/agent/agents";
    const provider = await bootAgents({
      providerId: null,
      filesByPath: {
        [claudeProject]: ["reviewer.md", "docs.md", "nested/extra.md"],
        [claudeUser]: ["global.md"],
        [opencodeProject]: ["team/reviewer.md", "custom.md", "notes.txt"],
        [opencodeUser]: ["global-opencode.md"],
        [ompProject]: ["omp-agent.md", "missing-description.md"],
        [ompUser]: ["global-omp.md"],
      },
      contentByPath: {
        [`${claudeProject}/reviewer.md`]:
          "---\nname: code-reviewer\ndescription: Reviews code carefully\n---\n# Review",
        [`${claudeProject}/docs.md`]:
          "---\ndescription: Documentation only\n---\n",
        [`${claudeProject}/nested/extra.md`]:
          '---\nname: extra-helper\ndescription: "Nested helper"\n---\n',
        [`${claudeUser}/global.md`]:
          "---\nname: global-reviewer\ndescription: Global review\n---\n",
        [`${opencodeProject}/team/reviewer.md`]:
          "---\ndescription: Nested OpenCode agent\n---\n",
        [`${opencodeProject}/custom.md`]:
          "---\nname: opencode-custom\ndescription: Custom ID\n---\n",
        [`${opencodeUser}/global-opencode.md`]:
          "---\nname: global-opencode\ndescription: Global OpenCode\n---\n",
        [`${ompProject}/omp-agent.md`]:
          "---\nname: omp-agent\ndescription: OMP helper\n---\n",
        [`${ompProject}/missing-description.md`]:
          "---\nname: no-description\n---\n",
        [`${ompUser}/global-omp.md`]:
          "---\nname: global-omp\ndescription: Global OMP\n---\n",
      },
    });
    const all = await provider.search({
      trigger: "#",
      query: "agent:",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(all).toHaveLength(8);
    expect(new Set(all.map((item) => item.title))).toEqual(
      new Set([
        "#agent:code-reviewer",
        "#agent:extra-helper",
        "#agent:global-opencode",
        "#agent:global-omp",
        "#agent:global-reviewer",
        "#agent:omp-agent",
        "#agent:opencode-custom",
        "#agent:team/reviewer",
      ]),
    );

    const claude = await provider.search({
      trigger: "#",
      query: "code-reviewer",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(claude.map((item) => item.title)).toEqual(["#agent:code-reviewer"]);
    expect(claude[0]?.subtitle).toBe(
      "claude-code · project · Reviews code carefully",
    );

    const nested = await provider.search({
      trigger: "#",
      query: "team",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(nested.map((item) => item.title)).toEqual(["#agent:team/reviewer"]);
    expect(nested[0]?.subtitle).toBe(
      "opencode · project · Nested OpenCode agent",
    );

    const overridden = await provider.search({
      trigger: "#",
      query: "opencode-custom",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(overridden.map((item) => item.title)).toEqual([
      "#agent:opencode-custom",
    ]);
    expect(overridden[0]?.subtitle).toBe("opencode · project · Custom ID");

    const globalOpencode = await provider.search({
      trigger: "#",
      query: "global-opencode",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(globalOpencode.map((item) => item.title)).toEqual([
      "#agent:global-opencode",
    ]);
    expect(globalOpencode[0]?.subtitle).toBe(
      "opencode · user · Global OpenCode",
    );

    const omp = await provider.search({
      trigger: "#",
      query: "omp-agent",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(omp.map((item) => item.title)).toEqual(["#agent:omp-agent"]);
    expect(omp[0]?.subtitle).toBe("omp · project · OMP helper");

    const globalOmp = await provider.search({
      trigger: "#",
      query: "global-omp",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(globalOmp.map((item) => item.title)).toEqual(["#agent:global-omp"]);
    expect(globalOmp[0]?.subtitle).toBe("omp · user · Global OMP");

    for (const skipped of ["docs", "no-description"]) {
      const items = await provider.search({
        trigger: "#",
        query: skipped,
        projectId: "proj_1",
        threadId: "thr_1",
        experimental_signal: signal,
      });
      expect(items).toEqual([]);
    }
  });

  it("resolves a picked agent to its absolute markdown path", async () => {
    const projectRoot = "/work/project/.claude/agents";
    const provider = await bootAgents({
      filesByPath: { [projectRoot]: ["reviewer.md"] },
      contentByPath: {
        [`${projectRoot}/reviewer.md`]:
          "---\nname: code-reviewer\ndescription: Reviews code\n---\n",
      },
    });
    const [item] = await provider.search({
      trigger: "#",
      query: "agent:code",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    if (!item) {
      throw new Error("expected a search result");
    }
    const { context } = await provider.resolve(item.id);
    expect(context).toContain(
      "Context for /agent:code-reviewer (resolved by bb): read /work/project/.claude/agents/reviewer.md before continuing",
    );
  });

  it("prefers a project agent over a user agent with the same name", async () => {
    const projectRoot = "/work/project/.claude/agents";
    const userRoot = "/home/me/.claude/agents";
    const provider = await bootAgents({
      filesByPath: {
        [projectRoot]: ["shared.md"],
        [userRoot]: ["shared.md"],
      },
      contentByPath: {
        [`${projectRoot}/shared.md`]:
          "---\nname: shared-agent\ndescription: Project agent\n---\n",
        [`${userRoot}/shared.md`]:
          "---\nname: shared-agent\ndescription: User agent\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "shared",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.subtitle).toContain("Project agent");
    expect(items[0]?.subtitle).not.toContain("User agent");
    const { context } = await provider.resolve(items[0]?.id ?? "");
    expect(context).toContain("/work/project/.claude/agents/shared.md");
  });

  it("filters agents to the thread provider by default", async () => {
    const provider = await bootAgents({
      providerId: "acp-opencode",
      filesByPath: {
        "/work/project/.claude/agents": ["claude.md"],
        "/work/project/.opencode/agents": ["plan.md"],
        "/work/project/.omp/agents": ["omp.md"],
      },
      contentByPath: {
        "/work/project/.claude/agents/claude.md":
          "---\nname: claude-agent\ndescription: Claude\n---\n",
        "/work/project/.opencode/agents/plan.md":
          "---\nname: opencode-agent\ndescription: OpenCode\n---\n",
        "/work/project/.omp/agents/omp.md":
          "---\nname: omp-agent\ndescription: OMP\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["#agent:opencode-agent"]);
  });

  it("shows every provider's agents when filterByProvider is off", async () => {
    const provider = await bootAgents({
      providerId: "acp-opencode",
      filterByProvider: false,
      filesByPath: {
        "/work/project/.claude/agents": ["claude.md"],
        "/work/project/.opencode/agents": ["plan.md"],
      },
      contentByPath: {
        "/work/project/.claude/agents/claude.md":
          "---\nname: claude-agent\n---\n",
        "/work/project/.opencode/agents/plan.md":
          "---\nname: opencode-agent\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#agent:claude-agent",
      "#agent:opencode-agent",
    ]);
  });

  it("leaves new and unknown-provider agent menus unfiltered", async () => {
    const provider = await bootAgents({
      providerId: null,
      filesByPath: {
        "/work/project/.claude/agents": ["claude.md"],
        "/work/project/.opencode/agents": ["plan.md"],
      },
      contentByPath: {
        "/work/project/.claude/agents/claude.md":
          "---\nname: claude-agent\n---\n",
        "/work/project/.opencode/agents/plan.md":
          "---\nname: opencode-agent\n---\n",
      },
    });
    const unknown = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(unknown.map((item) => item.title)).toEqual([
      "#agent:claude-agent",
      "#agent:opencode-agent",
    ]);

    await booted?.harness.dispose();
    const newThread = await bootAgents({
      projectSources: [
        { hostId: "host_new", path: "/work/new", isDefault: true },
      ],
      filesByPath: {
        "/work/new/.claude/agents": ["claude.md"],
        "/work/new/.opencode/agents": ["plan.md"],
      },
      contentByPath: {
        "/work/new/.claude/agents/claude.md":
          "---\nname: claude-agent\n---\n",
        "/work/new/.opencode/agents/plan.md":
          "---\nname: opencode-agent\n---\n",
      },
    });
    const items = await newThread.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: null,
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#agent:claude-agent",
      "#agent:opencode-agent",
    ]);
    expect(booted?.harness.sdk.callsTo("projects.get")).toHaveLength(1);
    expect(booted?.harness.sdk.callsTo("environments.get")).toHaveLength(0);
    expect(
      (booted?.harness.sdk.callsTo("files.list")[0]?.[0] as { hostId?: string })
        ?.hostId,
    ).toBe("host_new");
  });

  it("resolves a remote host workspace and Windows agent paths", async () => {
    const agentDir = "C:\\work\\project\\.opencode\\agents";
    const agentFile = "C:\\work\\project\\.opencode\\agents\\nested\\ship.md";
    const provider = await bootAgents({
      providerId: "opencode",
      environment: {
        hostId: "host_remote",
        path: "C:\\work\\project",
      },
      homeDir: "C:\\Users\\me",
      filesByPath: {
        [agentDir]: ["nested\\ship.md"],
      },
      contentByPath: {
        [agentFile]: "---\ndescription: Deploy it\n---\n",
      },
    });
    const [item] = await provider.search({
      trigger: "#",
      query: "ship",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(item?.title).toBe("#agent:nested/ship");
    const readCalls = booted?.harness.sdk.callsTo("files.read") ?? [];
    expect(readCalls).toHaveLength(1);
    expect(readCalls[0]?.[0]).toMatchObject({
      hostId: "host_remote",
      path: agentFile,
    });
    expect(
      booted?.harness.sdk.callsTo("hosts.directory")[0]?.[0],
    ).toMatchObject({ hostId: "host_remote" });
    const { context } = await provider.resolve(item?.id ?? "");
    expect(context).toContain(agentFile);
  });

  it("ignores missing roots and unreadable files, keeping OpenCode path-derived names", async () => {
    const claudeRoot = "/work/project/.claude/agents";
    const opencodeRoot = "/work/project/.opencode/agents";
    const provider = await bootAgents({
      providerId: null,
      filesByPath: {
        [claudeRoot]: ["broken.md", "good.md"],
        [opencodeRoot]: ["unreadable.md"],
      },
      contentByPath: {
        [`${claudeRoot}/good.md`]:
          "---\nname: good-agent\ndescription: Works\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual([
      "#agent:good-agent",
      "#agent:unreadable",
    ]);
    expect(
      items.find((item) => item.title === "#agent:good-agent")?.subtitle,
    ).toContain("Works");
    expect(
      items.find((item) => item.title === "#agent:unreadable")?.subtitle,
    ).toBe("opencode · project");
  });

  it("still scans project agents when the host home directory is unavailable", async () => {
    const projectRoot = "/work/project/.claude/agents";
    const provider = await bootAgents({
      homeError: true,
      filesByPath: {
        [projectRoot]: ["reviewer.md"],
      },
      contentByPath: {
        [`${projectRoot}/reviewer.md`]:
          "---\nname: code-reviewer\n---\n",
      },
    });
    const items = await provider.search({
      trigger: "#",
      query: "code",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(items.map((item) => item.title)).toEqual(["#agent:code-reviewer"]);
  });

  it("stops immediately when the agent search signal is already aborted", async () => {
    const provider = await bootAgents({
      filesByPath: {
        "/work/project/.claude/agents": ["reviewer.md"],
      },
      contentByPath: {
        "/work/project/.claude/agents/reviewer.md":
          "---\nname: code-reviewer\n---\n",
      },
    });
    const controller = new AbortController();
    controller.abort();
    const items = await provider.search({
      trigger: "#",
      query: "code",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: controller.signal,
    });
    expect(items).toEqual([]);
    expect(booted?.harness.sdk.callsTo("files.list")).toHaveLength(0);
  });

  it("does not block the send for an unknown agent item", async () => {
    const provider = await bootAgents();
    const { context } = await provider.resolve("unknown-item");
    expect(context).toContain("/agent:selected agent");
    expect(context).toContain("could not resolve an absolute markdown path");
  });
});
