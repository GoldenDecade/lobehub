import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inheritClaudeProfileResources } from './claudeProfileInheritance';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'claude-profile-inherit-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('inheritClaudeProfileResources', () => {
  it('symlinks skills/plugins/commands/agents/CLAUDE.md and merges sanitized settings and mcpServers', async () => {
    const home = path.join(root, 'home');
    const defaultClaude = path.join(home, '.claude');
    const profileDir = path.join(root, 'profile');

    await mkdir(path.join(defaultClaude, 'skills', 'tdd'), { recursive: true });
    await mkdir(path.join(defaultClaude, 'plugins'), { recursive: true });
    await mkdir(path.join(defaultClaude, 'commands'), { recursive: true });
    await mkdir(path.join(defaultClaude, 'agents'), { recursive: true });
    await mkdir(profileDir, { recursive: true });
    await writeFile(path.join(defaultClaude, 'CLAUDE.md'), '# Global Rules\n');
    await writeFile(
      path.join(defaultClaude, 'settings.json'),
      JSON.stringify({
        apiKeyHelper: '/bin/secret-helper',
        enabledPlugins: { 'openviking-memory@official': true },
        env: {
          ANTHROPIC_API_KEY: 'sk-secret',
          ANTHROPIC_BASE_URL: 'https://private.example',
          CUSTOM_NON_AUTH: 'keep-me',
        },
        model: 'opus',
      }),
    );
    await writeFile(
      path.join(home, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          customA: { command: 'npx', args: ['a'] },
          shared: { command: 'npx', args: ['default-shared'] },
        },
        oauthAccount: { emailAddress: 'secret@example.com' },
        projects: { '/secret': {} },
        userID: 'secret-user',
      }),
    );
    await writeFile(
      path.join(profileDir, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          shared: { command: 'npx', args: ['profile-override'] },
        },
        oauthAccount: { emailAddress: 'profile@example.com' },
      }),
    );

    await inheritClaudeProfileResources(profileDir, { defaultConfigDir: defaultClaude, home });

    expect((await lstat(path.join(profileDir, 'skills'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'plugins'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'commands'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'agents'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'CLAUDE.md'))).isSymbolicLink()).toBe(true);

    const writtenSettings = JSON.parse(
      await readFile(path.join(profileDir, 'settings.json'), 'utf8'),
    );
    expect(writtenSettings).toEqual({
      enabledPlugins: { 'openviking-memory@official': true },
      env: { CUSTOM_NON_AUTH: 'keep-me' },
      model: 'opus',
    });

    const written = JSON.parse(await readFile(path.join(profileDir, '.claude.json'), 'utf8'));
    expect(written).toEqual({
      mcpServers: {
        customA: { command: 'npx', args: ['a'] },
        shared: { command: 'npx', args: ['profile-override'] },
      },
      oauthAccount: { emailAddress: 'profile@example.com' },
    });
    expect(written.userID).toBeUndefined();
    expect(written.projects).toBeUndefined();
  });

  it('is a no-op when profileDir is the default ~/.claude directory', async () => {
    const home = path.join(root, 'home');
    const defaultClaude = path.join(home, '.claude');
    await mkdir(defaultClaude, { recursive: true });

    await inheritClaudeProfileResources(defaultClaude, { defaultConfigDir: defaultClaude, home });

    await expect(readFile(path.join(defaultClaude, '.claude.json'), 'utf8')).rejects.toThrow();
  });
});
