import type { BbPluginApi } from "@get-bb/plugin-sdk";

const MAX_RESULTS = 12;
const CACHE_TTL_MS = 30_000;
const STASH_LIMIT = 500;
const SKILL_PREFIX = "skill:";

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

function pathContext(name: string, filePath: string): string {
  return `Context for /skill:${name} (resolved by bb): read ${filePath} before continuing; the skill's supporting files live beside it.`;
}

function fallbackContext(name: string): string {
  return `Context for /skill:${name} (resolved by bb): bb could not resolve an absolute SKILL.md path for this skill on this host. Run \`bb skill list\` to find the skill instead of searching the filesystem.`;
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

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    filterByProvider: {
      type: "boolean",
      label: "Filter by thread provider",
      description:
        "Show only skills for the provider selected in this thread, plus bb, plugin and shared skills; new threads are not filtered. Turn off to show skills for every provider.",
      default: true,
    },
  });
  const cache = new Map<string, { at: number; skills: SkillCandidate[] }>();
  const stash = new Map<string, StashedSkill>();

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

  function remember(itemId: string, ref: StashedSkill): void {
    stash.delete(itemId);
    stash.set(itemId, ref);
    while (stash.size > STASH_LIMIT) {
      const oldest = stash.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      stash.delete(oldest);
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
        remember(itemId, {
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
}
