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

async function bootCommands(options: CommandBootOptions = {}) {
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
    (candidate) => candidate.triggers?.includes("#"),
  );
  if (!provider) {
    throw new Error("command mention provider was not registered");
  }
  booted = host;
  return provider;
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
    ).toEqual(["skill-command", "provider-command"]);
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
    expect(review[0]?.title).toBe("command:review");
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
    expect(nested.map((item) => item.title)).toEqual(["command:nested:ship"]);
    expect(nested[0]?.subtitle).toBe("claude-code · project");

    const global = await provider.search({
      trigger: "#",
      query: "command:global",
      projectId: "proj_1",
      threadId: "thr_1",
      experimental_signal: signal,
    });
    expect(global.map((item) => item.title)).toEqual(["command:global"]);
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
    expect(items.map((item) => item.title)).toEqual(["command:plan"]);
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
      "command:plan",
      "command:review",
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
      "command:plan",
      "command:review",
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
      "command:plan",
      "command:review",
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
    expect(item?.title).toBe("command:nested:ship");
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
      "command:broken",
      "command:good",
    ]);
    expect(items.find((item) => item.title === "command:good")?.subtitle).toContain(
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
    expect(items.map((item) => item.title)).toEqual(["command:review"]);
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
