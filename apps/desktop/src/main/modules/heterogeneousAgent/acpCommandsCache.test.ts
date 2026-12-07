import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  clearCachedAcpCommands,
  getCachedAcpCommands,
  setCachedAcpCommands,
} from './acpCommandsCache';

afterEach(() => {
  clearCachedAcpCommands();
});

describe('acpCommandsCache', () => {
  it('stores and retrieves ACP available commands keyed by agentType and normalized cwd', () => {
    const repoPath = path.join(path.sep, 'tmp', 'repo');
    setCachedAcpCommands('antigravity', `${repoPath}${path.sep}`, [
      { description: 'Boost reasoning', name: 'boost' },
    ]);

    expect(getCachedAcpCommands('antigravity', repoPath)).toEqual([
      { description: 'Boost reasoning', name: 'boost' },
    ]);
    expect(getCachedAcpCommands('cursor', repoPath)).toEqual([]);
  });
});
