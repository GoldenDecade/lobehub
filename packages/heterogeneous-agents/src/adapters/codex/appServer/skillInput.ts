import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { rewriteHeteroSkillTags } from '../../../protocol/nativeSkillSyntax';
import type { UserInput } from './protocol';

export interface ResolveCodexSkillInputOptions {
  codexHome?: string;
  cwd?: string;
  home?: string;
}

type CodexSkillUserInput = Extract<UserInput, { type: 'skill' }>;

const MAX_PLUGIN_DEPTH = 4;
const CODEX_DOLLAR_SKILL_REGEX = /(?:^|\s)\$([\w.-]+)(?=$|\s|[.,!?;:，。！？；：])/g;

const findPluginSkillFile = (dir: string, skillName: string, depth: number): string | undefined => {
  if (depth > MAX_PLUGIN_DEPTH) return undefined;

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }

  const names = entries.map((e) => e.name);
  if (names.includes('skills') || names.includes('.codex-plugin')) {
    const candidate = path.join(dir, 'skills', skillName, 'SKILL.md');
    if (existsSync(candidate)) return candidate;
    return undefined;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
    const hit = findPluginSkillFile(path.join(dir, entry.name), skillName, depth + 1);
    if (hit) return hit;
  }
  return undefined;
};

/**
 * Resolve a Codex skill's `SKILL.md` path using Codex's own discovery order:
 * project `.codex/skills` & `.agents/skills` (nearest up to `.git`), then
 * `~/.codex/skills`, `~/.codex/skills/.system`, `~/.agents/skills`, and
 * `~/.codex/plugins/cache`.
 */
export const resolveCodexSkillPath = (
  name: string,
  options: ResolveCodexSkillInputOptions = {},
): string | undefined => {
  if (!name || !/^[\w.-]+$/.test(name)) return undefined;

  const home = options.home ?? homedir();
  const codexHome = options.codexHome ?? process.env.CODEX_HOME ?? path.join(home, '.codex');
  const candidates: string[] = [];

  if (options.cwd) {
    let current = path.resolve(options.cwd);
    for (let depth = 0; depth < 32; depth += 1) {
      candidates.push(
        path.join(current, '.codex', 'skills', name, 'SKILL.md'),
        path.join(current, '.agents', 'skills', name, 'SKILL.md'),
      );
      if (existsSync(path.join(current, '.git'))) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  candidates.push(
    path.join(codexHome, 'skills', name, 'SKILL.md'),
    path.join(codexHome, 'skills', '.system', name, 'SKILL.md'),
    path.join(home, '.agents', 'skills', name, 'SKILL.md'),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  return findPluginSkillFile(path.join(codexHome, 'plugins', 'cache'), name, 0);
};

export interface ExtractedCodexSkillInputs {
  skillInputs: CodexSkillUserInput[];
  text: string;
}

export const extractCodexSkillInputs = (
  text: string,
  options: ResolveCodexSkillInputOptions = {},
): ExtractedCodexSkillInputs => {
  const resolvedPaths = new Map<string, string>();
  const lookup = (name: string): string | undefined => {
    if (resolvedPaths.has(name)) return resolvedPaths.get(name);
    const found = resolveCodexSkillPath(name, options);
    if (found) resolvedPaths.set(name, found);
    return found;
  };

  const rewritten = rewriteHeteroSkillTags(text, 'codex', {
    isCodexSkill: (name) => !!lookup(name),
  });

  const seen = new Set<string>();
  const skillInputs: CodexSkillUserInput[] = [];
  const appendSkill = (name: string) => {
    if (seen.has(name)) return;
    const skillPath = lookup(name);
    if (!skillPath) return;
    seen.add(name);
    skillInputs.push({ name, path: skillPath, type: 'skill' });
  };

  for (const ref of rewritten.skills) appendSkill(ref.name);

  let match: RegExpExecArray | null;
  CODEX_DOLLAR_SKILL_REGEX.lastIndex = 0;
  while ((match = CODEX_DOLLAR_SKILL_REGEX.exec(rewritten.text)) !== null) {
    appendSkill(match[1]);
  }

  return { skillInputs, text: rewritten.text };
};
