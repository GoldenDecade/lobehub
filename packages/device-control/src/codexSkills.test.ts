import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listCodexSkills } from './codexSkills';

let home: string;

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

const skill = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${name} skill\n${extra}---\n\n# ${name}\n`;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'codex-skills-'));
});

afterEach(async () => {
  await rm(home, { force: true, recursive: true });
});

describe('listCodexSkills', () => {
  it('discovers .system builtin skills and cached plugin skills while skipping disabled plugins', async () => {
    const codexHome = path.join(home, '.codex');
    await write(
      path.join(codexHome, 'skills', '.system', 'imagegen', 'SKILL.md'),
      skill('imagegen'),
    );
    await write(
      path.join(codexHome, 'skills', '.system', 'internal', 'SKILL.md'),
      skill('internal', 'disable-slash-command: true\n'),
    );
    await write(
      path.join(
        codexHome,
        'plugins',
        'cache',
        'openai-bundled',
        'browser',
        '1.0.0',
        '.codex-plugin',
        'plugin.json',
      ),
      JSON.stringify({ name: 'browser', skills: './skills/' }),
    );
    await write(
      path.join(
        codexHome,
        'plugins',
        'cache',
        'openai-bundled',
        'browser',
        '1.0.0',
        'skills',
        'open-tab',
        'SKILL.md',
      ),
      skill('open-tab'),
    );
    await write(
      path.join(
        codexHome,
        'plugins',
        'cache',
        'openai-bundled',
        'disabled-plug',
        '1.0.0',
        '.codex-plugin',
        'plugin.json',
      ),
      JSON.stringify({ name: 'disabled-plug' }),
    );
    await write(
      path.join(
        codexHome,
        'plugins',
        'cache',
        'openai-bundled',
        'disabled-plug',
        '1.0.0',
        'skills',
        'hidden-skill',
        'SKILL.md',
      ),
      skill('hidden-skill'),
    );
    await write(
      path.join(codexHome, 'config.toml'),
      [
        '[plugins."browser@openai-bundled"]',
        'enabled = true',
        '',
        '[plugins."disabled-plug@openai-bundled"]',
        'enabled = false',
        '',
      ].join('\n'),
    );

    const skills = await listCodexSkills(home);

    expect(skills.map((item) => `${item.name}:${item.source}`)).toEqual([
      'imagegen:codex-builtin',
      'open-tab:codex-plugin',
    ]);
  });

  it('prefers .system builtin skills over plugin skills on name collision', async () => {
    const codexHome = path.join(home, '.codex');
    await write(path.join(codexHome, 'skills', '.system', 'shared', 'SKILL.md'), skill('shared'));
    await write(
      path.join(
        codexHome,
        'plugins',
        'cache',
        'vendor',
        'plug',
        '1.0.0',
        'skills',
        'shared',
        'SKILL.md',
      ),
      skill('shared'),
    );

    const skills = await listCodexSkills(home);

    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ name: 'shared', source: 'codex-builtin' });
  });
});
