import type { AcpAvailableCommand, ProjectSkillItem } from '@lobechat/electron-client-ipc';

/**
 * Interactive client-only TUI/App commands that cannot be executed as raw
 * single-turn prompt text (e.g., `/btw` has its own side-question runner/UI,
 * `/compact` and `/newTopic` are LobeHub built-in commands).
 */
const CLIENT_ONLY_SLASH_COMMANDS = new Set([
  'agents',
  'btw',
  'clear',
  'compact',
  'config',
  'context',
  'copy',
  'credits',
  'diff',
  'effort',
  'exit',
  'model',
  'new',
  'newtopic',
  'permissions',
  'quit',
  'resume',
  'settings',
  'statusline',
  'tasks',
  'title',
  'usage',
]);

const bareCommandSuffix = (name: string): string => {
  const idx = name.lastIndexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
};

/**
 * Filter ACP-advertised slash commands so prompt-executable CLI commands (such
 * as `boost`, `plan`, `review`, `grill-me`) join the `/` menu while avoiding
 * duplicates against already-scanned `SKILL.md` skills (`plugin:skill` vs bare
 * `skill`) and skipping interactive client-only commands.
 */
export const mergeCliSlashCommands = (
  projectSkills: readonly ProjectSkillItem[] | undefined,
  acpCommands: readonly AcpAvailableCommand[] | undefined,
): AcpAvailableCommand[] => {
  if (!acpCommands || acpCommands.length === 0) return [];

  const exactSkillNames = new Set<string>();
  const bareSkillNames = new Set<string>();
  for (const skill of projectSkills ?? []) {
    const lower = skill.name.trim().toLowerCase();
    if (!lower) continue;
    exactSkillNames.add(lower);
    bareSkillNames.add(bareCommandSuffix(lower));
  }

  const seen = new Set<string>();
  const result: AcpAvailableCommand[] = [];
  for (const cmd of acpCommands) {
    const normalized = cmd.name.trim().replace(/^\/+/, '');
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    if (CLIENT_ONLY_SLASH_COMMANDS.has(lower)) continue;

    const bare = bareCommandSuffix(lower);
    if (
      exactSkillNames.has(lower) ||
      exactSkillNames.has(bare) ||
      (lower.includes(':') && bareSkillNames.has(bare)) ||
      bareSkillNames.has(lower)
    ) {
      continue;
    }

    if (seen.has(lower)) continue;
    seen.add(lower);
    result.push({ ...cmd, name: normalized });
  }

  return result;
};
