import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  extractAntigravityAcpCommandItems,
  listAntigravitySkills,
  resetAntigravitySkillsCache,
} from '../antigravitySkills';

const { detectCliMock, execFile, spawnMock } = vi.hoisted(() => ({
  detectCliMock: vi.fn(),
  execFile: vi.fn(),
  spawnMock: vi.fn(),
}));

vi.mock('node:child_process', () => ({ execFile, spawn: spawnMock }));

vi.mock('@lobechat/heterogeneous-agents/resolveCliCommand', () => ({
  detectHeterogeneousCliCommand: detectCliMock,
}));

let home: string;

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

const skill = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${name} skill\n${extra}---\n\n# ${name}\n`;

const createFakeAcpChild = (commands: Array<{ description?: string; name: string }>) => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    kill: vi.fn(() => {
      child.emit('exit', 0, null);
      child.emit('close', 0, null);
      return true;
    }),
    killed: false,
    pid: 9001,
    stdin,
    stdout,
  });

  let buf = '';
  stdin.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') {
        stdout.write(
          `${JSON.stringify({ id: msg.id, jsonrpc: '2.0', result: { protocolVersion: 1 } })}\n`,
        );
      } else if (msg.method === 'session/new') {
        stdout.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'agy-probe-1',
              update: {
                availableCommands: commands,
                sessionUpdate: 'available_commands_update',
              },
            },
          })}\n`,
        );
      }
    }
  });

  return child;
};

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'agy-skills-'));
  resetAntigravitySkillsCache();
  detectCliMock.mockReset().mockResolvedValue({ available: false });
  execFile.mockReset();
  spawnMock.mockReset();
});

afterEach(async () => {
  resetAntigravitySkillsCache();
  await rm(home, { force: true, recursive: true });
});

const roots = () => ({
  antigravityBuiltin: path.join(home, '.gemini', 'antigravity', 'builtin', 'skills'),
  antigravityGlobal: path.join(home, '.gemini', 'antigravity', 'skills'),
  builtin: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'skills'),
  cliGlobal: path.join(home, '.gemini', 'antigravity-cli', 'skills'),
  contribBuiltin: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'contrib', 'skills'),
  global: path.join(home, '.gemini', 'config', 'skills'),
  plugins: path.join(home, '.gemini', 'config', 'plugins'),
});

describe('listAntigravitySkills', () => {
  it('lists builtin, global and enabled-plugin skills, dropping internal ones', async () => {
    const { builtin, global, plugins } = roots();
    await write(path.join(builtin, 'native_swarm', 'SKILL.md'), skill('swarm'));
    await write(
      path.join(builtin, 'swarm_pane', 'SKILL.md'),
      skill('swarm_pane', 'disable-slash-command: true\n'),
    );
    await write(path.join(global, 'ego-browser', 'SKILL.md'), skill('ego-browser'));
    await write(
      path.join(plugins, 'sentry', 'skills', 'sentry-debug-issue', 'SKILL.md'),
      skill('sentry-debug-issue'),
    );
    await write(path.join(plugins, 'sentry', 'plugin.json'), JSON.stringify({ name: 'sentry' }));
    await write(
      path.join(plugins, 'draft', 'skills', 'draft-skill', 'SKILL.md'),
      skill('draft-skill'),
    );
    await write(
      path.join(plugins, 'draft', 'plugin.json'),
      JSON.stringify({ disabled: true, name: 'draft' }),
    );
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('agy not installed')));

    const skills = await listAntigravitySkills(home);

    expect(skills.map((item) => `${item.name}:${item.source}`)).toEqual([
      'ego-browser:antigravity-global',
      'sentry-debug-issue:antigravity-plugin',
      'swarm:antigravity-builtin',
    ]);
  });

  it('lets a user skill shadow a builtin of the same name', async () => {
    const { builtin, global } = roots();
    await write(path.join(global, 'swarm', 'SKILL.md'), skill('swarm'));
    await write(path.join(builtin, 'native_swarm', 'SKILL.md'), skill('swarm'));
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('no agy')));

    const skills = await listAntigravitySkills(home);

    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({ name: 'swarm', source: 'antigravity-global' });
  });

  it('trusts agy plugin list over the on-disk plugin.json and caches plugin lookups', async () => {
    const { plugins } = roots();
    await write(
      path.join(plugins, 'extra', 'skills', 'extra-skill', 'SKILL.md'),
      skill('extra-skill'),
    );
    execFile.mockImplementation((_cmd, args, _opts, cb) => {
      expect(args).toEqual(['plugin', 'list', '--json']);
      cb(null, JSON.stringify([{ enabled: true, path: path.join(plugins, 'extra') }]), '');
    });

    const skills = await listAntigravitySkills(home);
    const second = await listAntigravitySkills(home);

    expect(skills.map((item) => item.name)).toEqual(['extra-skill']);
    expect(second.map((item) => item.name)).toEqual(['extra-skill']);
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it('discovers ~/.gemini/antigravity-cli/skills, ~/.gemini/antigravity/skills and builtin fallbacks', async () => {
    const { antigravityBuiltin, antigravityGlobal, cliGlobal, contribBuiltin, global } = roots();
    await write(path.join(global, 'ego-browser', 'SKILL.md'), skill('ego-browser'));
    await write(path.join(cliGlobal, 'ego-browser', 'SKILL.md'), skill('ego-browser'));
    await write(path.join(cliGlobal, 'cli-only', 'SKILL.md'), skill('cli-only'));
    await write(path.join(antigravityGlobal, 'agy-home-only', 'SKILL.md'), skill('agy-home-only'));
    await write(
      path.join(contribBuiltin, 'document_deliverables', 'SKILL.md'),
      skill('document_deliverables'),
    );
    await write(
      path.join(antigravityBuiltin, 'legacy_builtin', 'SKILL.md'),
      skill('legacy_builtin'),
    );
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('no agy')));

    const skills = await listAntigravitySkills(home);

    expect(skills.map((item) => `${item.name}:${item.source}:${item.skillDir}`)).toEqual([
      `ego-browser:antigravity-global:${path.join(global, 'ego-browser')}`,
      `cli-only:antigravity-global:${path.join(cliGlobal, 'cli-only')}`,
      `agy-home-only:antigravity-global:${path.join(antigravityGlobal, 'agy-home-only')}`,
      `document_deliverables:antigravity-builtin:${path.join(contribBuiltin, 'document_deliverables')}`,
      `legacy_builtin:antigravity-builtin:${path.join(antigravityBuiltin, 'legacy_builtin')}`,
    ]);
  });

  it('probes agy acp available_commands_update, filters client-only commands, deduplicates, and caches', async () => {
    const { global } = roots();
    await write(path.join(global, 'swarm', 'SKILL.md'), skill('swarm'));

    detectCliMock.mockResolvedValue({
      available: true,
      path: '/usr/local/bin/agy',
      resolvedPathEnv: '/usr/local/bin:/usr/bin',
      version: '1.5.25',
    });
    spawnMock.mockImplementation(() =>
      createFakeAcpChild([
        { description: 'Side question', name: '/btw' },
        { description: 'Compact conversation', name: 'compact' },
        { description: 'Set goal', name: 'goal' },
        { description: 'Run swarm', name: 'swarm' },
        { description: 'Multi-agent boost\nSecond line', name: '/boost' },
        { description: 'Enter plan mode', name: 'plan' },
      ]),
    );

    const first = await listAntigravitySkills({ cwd: '/tmp/repo', home });
    const second = await listAntigravitySkills({ cwd: '/tmp/repo', home });

    expect(first.map((item) => ({ name: item.name, source: item.source }))).toEqual([
      { name: 'swarm', source: 'antigravity-global' },
      { name: 'boost', source: 'antigravity-builtin' },
      { name: 'plan', source: 'antigravity-builtin' },
    ]);
    expect(first.find((item) => item.name === 'boost')).toMatchObject({
      description: 'Multi-agent boost',
      path: '',
      previewRoot: '',
      skillDir: 'antigravity-command:boost',
    });
    expect(second).toEqual(first);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(
      '/usr/local/bin/agy',
      ['acp'],
      expect.objectContaining({
        cwd: path.resolve('/tmp/repo'),
        env: expect.objectContaining({ PATH: '/usr/local/bin:/usr/bin' }),
      }),
    );
  });

  it('returns nothing when agy is not installed and no skill dirs exist', async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error('not found')));

    expect(await listAntigravitySkills(home)).toEqual([]);
  });
});

describe('extractAntigravityAcpCommandItems', () => {
  it('filters client-only commands and normalizes leading slashes', () => {
    const items = extractAntigravityAcpCommandItems([
      { description: 'Boost', name: '/boost' },
      { description: 'Side question', name: 'btw' },
      { description: 'Bad name with space', name: 'bad cmd' },
      { description: 'Grill me', name: 'grill-me' },
    ]);

    expect(items.map((item) => item.name)).toEqual(['boost', 'grill-me']);
  });
});
