import { lstat, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import { isPlainObject } from 'es-toolkit';

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const SHARED_READONLY_ENTRIES = ['skills', 'plugins', 'commands', 'CLAUDE.md'] as const;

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

const readJsonRecord = async (file: string): Promise<Record<string, unknown> | undefined> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    return isPlainObject(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

const readSourceMcpServers = async (
  home: string,
  defaultConfigDir: string,
): Promise<Record<string, unknown> | undefined> => {
  for (const candidate of [
    path.join(home, '.claude.json'),
    path.join(defaultConfigDir, '.claude.json'),
  ]) {
    const parsed = await readJsonRecord(candidate);
    if (parsed && isPlainObject(parsed.mcpServers)) {
      const servers = parsed.mcpServers as Record<string, unknown>;
      if (Object.keys(servers).length > 0) return servers;
    }
  }
  return undefined;
};

/**
 * Merge ONLY the top-level `mcpServers` map from `~/.claude.json` (or
 * `~/.claude/.claude.json`) into an isolated `CLAUDE_CONFIG_DIR/.claude.json`,
 * leaving all account/session/identity keys untouched.
 */
export const mergeClaudeProfileMcpServers = async (
  profileDir: string,
  options: { defaultConfigDir?: string; home?: string } = {},
): Promise<void> => {
  const home = options.home ?? homedir();
  const defaultConfigDir = options.defaultConfigDir ?? path.join(home, '.claude');
  if (path.resolve(profileDir) === path.resolve(defaultConfigDir)) return;

  const sourceMcpServers = await readSourceMcpServers(home, defaultConfigDir);
  if (!sourceMcpServers) return;

  const targetPath = path.join(profileDir, '.claude.json');
  const existingProfile = (await readJsonRecord(targetPath)) ?? {};
  const existingServers = isPlainObject(existingProfile.mcpServers)
    ? (existingProfile.mcpServers as Record<string, unknown>)
    : {};

  const mergedServers: Record<string, unknown> = {
    ...sourceMcpServers,
    ...existingServers,
  };

  if (
    Object.keys(mergedServers).length === Object.keys(existingServers).length &&
    Object.keys(mergedServers).every((key) => key in existingServers)
  ) {
    return;
  }

  const nextProfile: Record<string, unknown> = {
    ...existingProfile,
    mcpServers: mergedServers,
  };

  await writeFile(targetPath, `${JSON.stringify(nextProfile, null, 2)}\n`, {
    encoding: 'utf8',
    mode: FILE_MODE,
  });
};

/**
 * Preserve the user's existing Claude Code skills, plugins, commands, CLAUDE.md,
 * and `mcpServers` when LobeHub runs Claude Code inside an isolated
 * `CLAUDE_CONFIG_DIR` profile (API binding, server-default, or account routing).
 */
export const inheritClaudeProfileResources = async (
  profileDir: string,
  options: { defaultConfigDir?: string; home?: string; linkEntries?: boolean } = {},
): Promise<void> => {
  const home = options.home ?? homedir();
  const defaultConfigDir = options.defaultConfigDir ?? path.join(home, '.claude');
  if (path.resolve(profileDir) === path.resolve(defaultConfigDir)) return;

  if (options.linkEntries !== false) {
    for (const entry of SHARED_READONLY_ENTRIES) {
      const source = path.join(defaultConfigDir, entry);
      const target = path.join(profileDir, entry);
      if (!(await pathExists(source)) || (await pathExists(target))) continue;
      try {
        await symlink(source, target, await linkTypeFor(source));
      } catch {
        // Best-effort symlink: a race or filesystem restriction must not block runs.
      }
    }
  }

  await mergeClaudeProfileMcpServers(profileDir, { defaultConfigDir, home }).catch(() => {});
};

export const CLAUDE_PROFILE_DIRECTORY_MODE = DIRECTORY_MODE;
