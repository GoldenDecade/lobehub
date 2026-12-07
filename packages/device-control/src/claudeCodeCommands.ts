import { readdir, readFile } from 'node:fs/promises';
import * as os from 'node:os';
import path from 'node:path';

import { pickTrimmedString } from '@lobechat/utils/object';
import matter from 'gray-matter';

import type { ProjectSkillItem, ProjectSkillScope } from './types';

export interface ListClaudeCodeCommandsOptions {
  configDir?: string;
  cwd?: string;
  home?: string;
}

const INVOCABLE_COMMAND_NAME = /^[\w.-]+(?::[\w.-]+)*$/;
const MAX_COMMAND_DEPTH = 4;

const collectMarkdownCommands = async (
  rootDir: string,
  currentDir: string,
  segments: string[],
  scope: ProjectSkillScope,
  depth: number,
  out: ProjectSkillItem[],
): Promise<void> => {
  if (depth > MAX_COMMAND_DEPTH) return;

  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  const sorted = [...entries]
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of sorted) {
    const entryPath = path.join(currentDir, entry.name);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      await collectMarkdownCommands(
        rootDir,
        entryPath,
        [...segments, entry.name],
        scope,
        depth + 1,
        out,
      );
      continue;
    }

    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const baseName = entry.name.slice(0, -3);
    if (!baseName) continue;

    const commandName = [...segments, baseName].join(':');
    if (!INVOCABLE_COMMAND_NAME.test(commandName)) continue;

    let description: string | undefined;
    try {
      const raw = await readFile(entryPath, 'utf8');
      const data = matter(raw).data as Record<string, unknown>;
      if (data['disable-slash-command'] === true || data['disable-slash-command'] === 'true') {
        continue;
      }
      description = pickTrimmedString(data.description);
    } catch {
      // Plain markdown commands without frontmatter remain valid.
    }

    out.push({
      description,
      name: commandName,
      path: entryPath,
      previewRoot: rootDir,
      scope,
      skillDir: path.dirname(entryPath),
      source: 'claude-code-command',
    });
  }
};

/**
 * Scan `<project>/.claude/commands/*.md` and `~/.claude/commands/*.md` (including
 * nested subdirectories joined as `subdir:command`) so user/project custom
 * commands appear in the slash menu alongside skills. Project commands win over
 * personal commands on a name collision.
 */
export const listClaudeCodeCommands = async (
  options: ListClaudeCodeCommandsOptions = {},
): Promise<ProjectSkillItem[]> => {
  const home = options.home ?? os.homedir();
  const userConfigDir = options.configDir || path.join(home, '.claude');
  const workingDirectory = options.cwd ? path.resolve(options.cwd) : undefined;

  const projectCommandsDir = workingDirectory
    ? path.join(workingDirectory, '.claude', 'commands')
    : undefined;
  const userCommandsDir = path.join(userConfigDir, 'commands');

  const projectItems: ProjectSkillItem[] = [];
  const userItems: ProjectSkillItem[] = [];

  await Promise.all([
    projectCommandsDir && path.resolve(projectCommandsDir) !== path.resolve(userCommandsDir)
      ? collectMarkdownCommands(
          projectCommandsDir,
          projectCommandsDir,
          [],
          'project',
          0,
          projectItems,
        )
      : Promise.resolve(),
    collectMarkdownCommands(userCommandsDir, userCommandsDir, [], 'device', 0, userItems),
  ]);

  const seen = new Set<string>();
  const merged: ProjectSkillItem[] = [];
  for (const item of [...projectItems, ...userItems]) {
    if (seen.has(item.name)) continue;
    seen.add(item.name);
    merged.push(item);
  }
  return merged;
};
