import { readdir, readFile } from 'node:fs/promises';
import * as os from 'node:os';
import path from 'node:path';

import matter from 'gray-matter';

import type { ProjectSkillItem, ProjectSkillSource } from './types';

type CodexSkillSource = Extract<ProjectSkillSource, 'codex-builtin' | 'codex-plugin'>;

const INVOCABLE_CODEX_SKILL_NAME = /^[\w.-]+$/;
const MAX_PLUGIN_SCAN_DEPTH = 4;

const readString = (data: Record<string, unknown>, field: string) => {
  const value = data[field];
  return typeof value === 'string' ? value.trim() : undefined;
};

const isSlashCommandDisabled = (data: Record<string, unknown>): boolean => {
  const value = data['disable-slash-command'];
  return value === true || value === 'true';
};

const listChildDirs = async (dir: string, includeDot = false): Promise<string[]> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          (includeDot || !entry.name.startsWith('.')),
      )
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
};

const readCodexSkillItem = async (
  skillDir: string,
  source: CodexSkillSource,
): Promise<ProjectSkillItem | null> => {
  try {
    const skillFile = path.join(skillDir, 'SKILL.md');
    const raw = await readFile(skillFile, 'utf8');
    let data: Record<string, unknown> = {};
    try {
      data = (matter(raw).data ?? {}) as Record<string, unknown>;
    } catch {
      data = {};
    }
    if (isSlashCommandDisabled(data)) return null;

    const name = readString(data, 'name') || path.basename(skillDir);
    if (!INVOCABLE_CODEX_SKILL_NAME.test(name)) return null;

    return {
      description: readString(data, 'description') || undefined,
      disableModelInvocation: data['disable-model-invocation'] === true,
      name,
      path: skillFile,
      previewRoot: skillDir,
      scope: 'device',
      skillDir,
      source,
    };
  } catch {
    return null;
  }
};

/**
 * Parse `[plugins."<id>"]` sections in `~/.codex/config.toml` for `enabled = false`
 * without introducing a TOML parser dependency.
 */
const readCodexPluginEnablement = async (codexHome: string): Promise<Map<string, boolean>> => {
  const result = new Map<string, boolean>();
  let raw: string;
  try {
    raw = await readFile(path.join(codexHome, 'config.toml'), 'utf8');
  } catch {
    return result;
  }

  let currentPluginId: string | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('[')) {
      const match = /^\[plugins\.(?:"([^"]+)"|'([^']+)'|([^\]]+))\]$/.exec(trimmed);
      currentPluginId = match ? (match[1] ?? match[2] ?? match[3])?.trim() : undefined;
      continue;
    }

    if (!currentPluginId) continue;
    const enabledMatch = /^enabled\s*=\s*(true|false)\b/.exec(trimmed);
    if (enabledMatch) {
      result.set(currentPluginId, enabledMatch[1] === 'true');
    }
  }

  return result;
};

const readCodexPluginManifest = async (
  pluginRoot: string,
): Promise<{ disabled?: boolean; name?: string; skills?: string }> => {
  for (const candidate of [
    path.join(pluginRoot, '.codex-plugin', 'plugin.json'),
    path.join(pluginRoot, 'plugin.json'),
  ]) {
    try {
      const parsed = JSON.parse(await readFile(candidate, 'utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as { disabled?: boolean; name?: string; skills?: string };
      }
    } catch {
      // Try next manifest path.
    }
  }
  return {};
};

const scanSystemSkills = async (codexHome: string): Promise<ProjectSkillItem[]> => {
  const systemRoot = path.join(codexHome, 'skills', '.system');
  const names = await listChildDirs(systemRoot);
  const items = await Promise.all(
    names.map((name) => readCodexSkillItem(path.join(systemRoot, name), 'codex-builtin')),
  );
  return items.filter((item): item is ProjectSkillItem => item !== null);
};

interface PluginSkillRoot {
  pluginIdCandidates: string[];
  skillsDir: string;
}

const collectPluginSkillRoots = async (
  dir: string,
  depth: number,
  segments: string[],
  out: PluginSkillRoot[],
): Promise<void> => {
  if (depth > MAX_PLUGIN_SCAN_DEPTH) return;

  const childNames = await listChildDirs(dir, true);
  const hasManifest = childNames.includes('.codex-plugin');
  const hasSkillsDir = childNames.includes('skills');

  if (hasManifest || hasSkillsDir) {
    const manifest = hasManifest ? await readCodexPluginManifest(dir) : {};
    if (manifest.disabled === true) return;

    const skillsRel =
      typeof manifest.skills === 'string' && manifest.skills.trim()
        ? manifest.skills.trim()
        : 'skills';
    const skillsDir = path.resolve(dir, skillsRel);
    const marketplace = segments[0];
    const pluginFolder = manifest.name?.trim() || segments[1] || segments.at(-1);
    const pluginIdCandidates = [
      ...(marketplace && pluginFolder ? [`${pluginFolder}@${marketplace}`] : []),
      ...(pluginFolder ? [pluginFolder] : []),
    ];
    out.push({ pluginIdCandidates, skillsDir });
    return;
  }

  await Promise.all(
    childNames
      .filter((name) => !name.startsWith('.'))
      .map((name) =>
        collectPluginSkillRoots(path.join(dir, name), depth + 1, [...segments, name], out),
      ),
  );
};

const scanPluginSkills = async (codexHome: string): Promise<ProjectSkillItem[]> => {
  const cacheRoot = path.join(codexHome, 'plugins', 'cache');
  const enablement = await readCodexPluginEnablement(codexHome);
  const roots: PluginSkillRoot[] = [];
  await collectPluginSkillRoots(cacheRoot, 0, [], roots);

  const items: ProjectSkillItem[] = [];
  for (const root of roots) {
    const explicitlyDisabled = root.pluginIdCandidates.some((id) => enablement.get(id) === false);
    if (explicitlyDisabled) continue;

    const skillDirs = await listChildDirs(root.skillsDir);
    const loaded = await Promise.all(
      skillDirs.map((name) => readCodexSkillItem(path.join(root.skillsDir, name), 'codex-plugin')),
    );
    for (const item of loaded) {
      if (item) items.push(item);
    }
  }
  return items;
};

/**
 * Discover Codex's built-in `.system` skills (`~/.codex/skills/.system/`) and
 * cached plugin skills (`~/.codex/plugins/cache/`). Builtin skills win over
 * plugin skills on name collision (and project/device `.codex/skills` win over
 * both in `collectSkills`).
 */
export const listCodexSkills = async (
  home = os.homedir(),
  codexHomeOverride?: string,
): Promise<ProjectSkillItem[]> => {
  const codexHome = codexHomeOverride || path.join(home, '.codex');
  const [builtinSkills, pluginSkills] = await Promise.all([
    scanSystemSkills(codexHome),
    scanPluginSkills(codexHome),
  ]);

  const seen = new Set<string>();
  const skills: ProjectSkillItem[] = [];
  for (const skill of [...builtinSkills, ...pluginSkills]) {
    if (seen.has(skill.name)) continue;
    seen.add(skill.name);
    skills.push(skill);
  }
  return skills;
};
