import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { extractCodexSkillInputs, resolveCodexSkillPath } from './skillInput';

let root: string;

const write = async (file: string, content = '# Skill\n') => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'codex-skill-input-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('extractCodexSkillInputs', () => {
  it('rewrites <skill> and leading /name tags to $name and resolves SKILL.md paths', async () => {
    const home = path.join(root, 'home');
    const cwd = path.join(root, 'repo');
    const sysSkill = path.join(home, '.codex', 'skills', '.system', 'imagegen', 'SKILL.md');
    const projSkill = path.join(cwd, '.agents', 'skills', 'tdd', 'SKILL.md');

    await write(path.join(cwd, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await write(sysSkill);
    await write(projSkill);

    const res = extractCodexSkillInputs(
      '/imagegen draw icon with <skill name="tdd" label="tdd" /> and $imagegen',
      { cwd, home },
    );

    expect(res.text).toBe('$imagegen draw icon with $tdd and $imagegen');
    expect(res.skillInputs).toEqual([
      { name: 'imagegen', path: sysSkill, type: 'skill' },
      { name: 'tdd', path: projSkill, type: 'skill' },
    ]);
  });

  it('extracts mid-line /skill and custom codexHome skills into Codex skill inputs', async () => {
    const customCodexHome = path.join(root, 'custom-codex');
    const customSkill = path.join(customCodexHome, 'skills', 'imagegen', 'SKILL.md');
    await write(customSkill);

    const res = extractCodexSkillInputs('请帮我调用 /imagegen，生成封面', {
      codexHome: customCodexHome,
    });

    expect(res).toEqual({
      skillInputs: [{ name: 'imagegen', path: customSkill, type: 'skill' }],
      text: '请帮我调用 $imagegen，生成封面',
    });
  });

  it('ignores ordinary shell env vars like $HOME and $PATH', async () => {
    const home = path.join(root, 'home');
    const res = extractCodexSkillInputs('print $HOME and $PATH', { home });
    expect(res).toEqual({ skillInputs: [], text: 'print $HOME and $PATH' });
  });

  it('finds plugin cache SKILL.md and falls back cleanly when skill is missing on disk', async () => {
    const home = path.join(root, 'home');
    const pluginSkill = path.join(
      home,
      '.codex',
      'plugins',
      'cache',
      'openai-bundled',
      'browser',
      '1.0.0',
      'skills',
      'open-tab',
      'SKILL.md',
    );
    await write(pluginSkill);

    expect(resolveCodexSkillPath('open-tab', { home })).toBe(pluginSkill);

    const missing = extractCodexSkillInputs('<skill name="nonexistent" /> hello', { home });
    expect(missing).toEqual({
      skillInputs: [],
      text: '$nonexistent hello',
    });
  });
});
