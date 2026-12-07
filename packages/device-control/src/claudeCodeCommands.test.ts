import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listClaudeCodeCommands } from './claudeCodeCommands';

let root: string;

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'claude-commands-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('listClaudeCodeCommands', () => {
  it('discovers user and project markdown commands including nested namespaces, preferring project on collision', async () => {
    const home = path.join(root, 'home');
    const cwd = path.join(root, 'project');

    await write(
      path.join(home, '.claude', 'commands', 'review.md'),
      '---\ndescription: User review command\n---\n\nReview changes.\n',
    );
    await write(
      path.join(home, '.claude', 'commands', 'ops', 'deploy.md'),
      '---\ndescription: Deploy service\n---\n\nDeploy.\n',
    );
    await write(
      path.join(home, '.claude', 'commands', 'hidden.md'),
      '---\ndisable-slash-command: true\n---\n\nHidden.\n',
    );
    await write(
      path.join(cwd, '.claude', 'commands', 'review.md'),
      '---\ndescription: Project review command\n---\n\nProject review.\n',
    );

    const commands = await listClaudeCodeCommands({ cwd, home });

    expect(commands).toEqual([
      expect.objectContaining({
        description: 'Project review command',
        name: 'review',
        scope: 'project',
        source: 'claude-code-command',
      }),
      expect.objectContaining({
        description: 'Deploy service',
        name: 'ops:deploy',
        scope: 'device',
        source: 'claude-code-command',
      }),
    ]);
  });
});
