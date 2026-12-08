import { lstat, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inheritCodexProfileResources } from './codexProfileInheritance';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'codex-profile-inherit-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('inheritCodexProfileResources', () => {
  it('symlinks skills/plugins/prompts/AGENTS.md and merges ONLY [plugins.*] tables at 0600', async () => {
    const home = path.join(root, 'home');
    const defaultCodexHome = path.join(home, '.codex');
    const profileDir = path.join(root, 'profile');

    await mkdir(path.join(defaultCodexHome, 'skills', 'imagegen'), { recursive: true });
    await mkdir(path.join(defaultCodexHome, 'plugins', 'cache'), { recursive: true });
    await mkdir(path.join(defaultCodexHome, 'prompts'), { recursive: true });
    await mkdir(profileDir, { recursive: true });
    await writeFile(path.join(defaultCodexHome, 'AGENTS.md'), '# Codex Rules\n');
    await writeFile(
      path.join(defaultCodexHome, 'config.toml'),
      [
        'model = "o3"',
        'model_provider = "secret-proxy"',
        '',
        '[model_providers.secret-proxy]',
        'base_url = "https://private.example"',
        'env_key = "SECRET_API_KEY"',
        '',
        '[mcp_servers.private_mcp]',
        'command = "npx"',
        '',
        '[plugins."browser@openai-bundled"]',
        'enabled = true',
        '',
        '[plugins."disabled-plug@mkt"]',
        'enabled = false',
        '',
      ].join('\n'),
    );
    await writeFile(
      path.join(profileDir, 'config.toml'),
      [
        'model_provider = "lobehub_host"',
        '',
        '[plugins."browser@openai-bundled"]',
        'enabled = false',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );

    await inheritCodexProfileResources(profileDir, { defaultCodexHome, home });

    expect((await lstat(path.join(profileDir, 'skills'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'plugins'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'prompts'))).isSymbolicLink()).toBe(true);
    expect((await lstat(path.join(profileDir, 'AGENTS.md'))).isSymbolicLink()).toBe(true);

    const targetConfig = path.join(profileDir, 'config.toml');
    const written = await readFile(targetConfig, 'utf8');
    expect(written).toContain('model_provider = "lobehub_host"');
    expect(written).not.toContain('secret-proxy');
    expect(written).not.toContain('SECRET_API_KEY');
    expect(written).not.toContain('private_mcp');
    expect(written).not.toContain('model = "o3"');
    // Existing plugin table stays overridden; missing plugin table is appended once.
    expect(written).toContain('[plugins."browser@openai-bundled"]\nenabled = false');
    expect(written).toContain('[plugins."disabled-plug@mkt"]\nenabled = false');
    if (process.platform !== 'win32') {
      expect((await stat(targetConfig)).mode & 0o777).toBe(0o600);
    }

    // Running again is idempotent.
    await inheritCodexProfileResources(profileDir, { defaultCodexHome, home });
    expect(await readFile(targetConfig, 'utf8')).toBe(written);
  });

  it('is a no-op when profileDir equals defaultCodexHome', async () => {
    const home = path.join(root, 'home');
    const defaultCodexHome = path.join(home, '.codex');
    await mkdir(defaultCodexHome, { recursive: true });
    await writeFile(path.join(defaultCodexHome, 'config.toml'), '[plugins.foo]\nenabled = true\n');

    await inheritCodexProfileResources(defaultCodexHome, { defaultCodexHome, home });

    expect(await readFile(path.join(defaultCodexHome, 'config.toml'), 'utf8')).toBe(
      '[plugins.foo]\nenabled = true\n',
    );
  });
});
