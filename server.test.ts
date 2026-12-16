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
