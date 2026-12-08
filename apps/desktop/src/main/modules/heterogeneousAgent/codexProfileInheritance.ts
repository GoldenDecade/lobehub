import { chmod, lstat, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const FILE_MODE = 0o600;
const CODEX_SHARED_ENTRIES = ['skills', 'plugins', 'prompts', 'AGENTS.md'] as const;

const TOML_KEY_SEGMENT = String.raw`(?:[\w-]+|"(?:[^"\\]|\\.)*"|'[^']*')`;
const TOML_DOTTED_KEY = String.raw`${TOML_KEY_SEGMENT}(?:\s*\.\s*${TOML_KEY_SEGMENT})*`;
const TOML_TABLE_HEADER = new RegExp(
  String.raw`^\s*\[\[?\s*(${TOML_DOTTED_KEY})\s*\]\]?\s*(?:#.*)?$`,
);

const pathExists = async (target: string): Promise<boolean> => {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
};

const linkTypeFor = async (source: string): Promise<'junction' | undefined> => {
  if (process.platform !== 'win32') return undefined;
  return (await stat(source)).isDirectory() ? 'junction' : undefined;
};

const readTextOrUndefined = async (file: string): Promise<string | undefined> => {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
};

const normalizeTomlKey = (dottedKey: string) =>
  (dottedKey.match(new RegExp(TOML_KEY_SEGMENT, 'g')) ?? [])
    .map((segment) => {
      if (segment.startsWith('"')) {
        try {
          return JSON.parse(segment) as string;
        } catch {
          return segment.slice(1, -1);
        }
      }
      if (segment.startsWith("'")) return segment.slice(1, -1);
      return segment;
    })
    .join('.');

const isPluginsTable = (normalizedHeader: string) =>
  normalizedHeader === 'plugins' || normalizedHeader.startsWith('plugins.');

const collectExistingTableNames = (toml: string): Set<string> => {
  const names = new Set<string>();
  for (const line of toml.split(/\r?\n/)) {
    const rawHeader = TOML_TABLE_HEADER.exec(line)?.[1];
    if (rawHeader !== undefined) names.add(normalizeTomlKey(rawHeader));
  }
  return names;
};

interface ExtractedTomlSection {
  lines: string[];
  normalizedHeader: string;
}

const extractCodexPluginSections = (sourceToml: string): ExtractedTomlSection[] => {
  const sections: ExtractedTomlSection[] = [];
  let current: ExtractedTomlSection | undefined;

  for (const line of sourceToml.split(/\r?\n/)) {
    const rawHeader = TOML_TABLE_HEADER.exec(line)?.[1];
    if (rawHeader !== undefined) {
      const normalized = normalizeTomlKey(rawHeader);
      if (isPluginsTable(normalized)) {
        current = { lines: [line], normalizedHeader: normalized };
        sections.push(current);
      } else {
        current = undefined;
      }
      continue;
    }

    if (current) {
      current.lines.push(line);
    }
  }

  return sections.map((section) => {
    const trimmed = [...section.lines];
    while (trimmed.length > 1 && trimmed.at(-1)?.trim() === '') trimmed.pop();
    return { ...section, lines: trimmed };
  });
};

/**
 * Copy only `[plugins]` / `[plugins.*]` TOML tables from `~/.codex/config.toml`
 * into an isolated `CODEX_HOME/config.toml`, leaving auth, `model_provider`,
 * `profiles`, and `mcp_servers` untouched.
 */
export const mergeCodexProfilePluginConfig = async (
  profileDir: string,
  options: { defaultCodexHome?: string; home?: string } = {},
): Promise<void> => {
  const home = options.home ?? homedir();
  const defaultCodexHome =
    options.defaultCodexHome ?? (process.env.CODEX_HOME?.trim() || path.join(home, '.codex'));
  if (path.resolve(profileDir) === path.resolve(defaultCodexHome)) return;

  const sourceToml = await readTextOrUndefined(path.join(defaultCodexHome, 'config.toml'));
  if (!sourceToml) return;

  const pluginSections = extractCodexPluginSections(sourceToml);
  if (pluginSections.length === 0) return;

  const targetPath = path.join(profileDir, 'config.toml');
  const existingToml = (await readTextOrUndefined(targetPath)) ?? '';
  const existingTables = collectExistingTableNames(existingToml);

  const missingSections = pluginSections.filter(
    (section) => !existingTables.has(section.normalizedHeader),
  );
  if (missingSections.length === 0) return;

  const appended = missingSections.map((section) => section.lines.join('\n')).join('\n\n');
  const base = existingToml.trimEnd();
  const nextToml = base ? `${base}\n\n${appended}\n` : `${appended}\n`;

  await writeFile(targetPath, nextToml, { encoding: 'utf8', mode: FILE_MODE });
  await chmod(targetPath, FILE_MODE);
};

/**
 * Preserve the user's existing Codex skills, plugins, prompts, AGENTS.md, and
 * `[plugins.*]` enablement config when LobeHub runs Codex inside an isolated
 * `CODEX_HOME` profile (API binding or server-default).
 */
export const inheritCodexProfileResources = async (
  profileDir: string,
  options: { defaultCodexHome?: string; home?: string; linkEntries?: boolean } = {},
): Promise<void> => {
  const home = options.home ?? homedir();
  const defaultCodexHome =
    options.defaultCodexHome ?? (process.env.CODEX_HOME?.trim() || path.join(home, '.codex'));
  if (path.resolve(profileDir) === path.resolve(defaultCodexHome)) return;

  if (options.linkEntries !== false) {
    for (const entry of CODEX_SHARED_ENTRIES) {
      const source = path.join(defaultCodexHome, entry);
      const target = path.join(profileDir, entry);
      if (!(await pathExists(source)) || (await pathExists(target))) continue;
      try {
        await symlink(source, target, await linkTypeFor(source));
      } catch {
        // Best-effort symlink: a race or filesystem restriction must not block runs.
      }
    }
  }

  await mergeCodexProfilePluginConfig(profileDir, { defaultCodexHome, home }).catch(() => {});
};
