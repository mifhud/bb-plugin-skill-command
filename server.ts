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

export default function plugin(bb: BbPluginApi) {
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

  async function environmentIdFor(
    threadId: string | null,
  ): Promise<string | null> {
    if (threadId === null) {
      return null;
    }
    try {
      const thread = await bb.sdk.threads.get({ threadId });
      return thread.environmentId ?? null;
    } catch {
      return null;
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
      const environmentId = await environmentIdFor(threadId);
      let skills: SkillCandidate[];
      try {
        skills = await listSkills(projectId, environmentId);
      } catch {
        return [];
      }
      const matches = skills
        .filter(
          (skill) =>
            needle === "" || skill.name.toLowerCase().includes(needle),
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
