import path from 'node:path';

import type { AcpAvailableCommand } from '@lobechat/heterogeneous-agents/spawn';

const cache = new Map<string, AcpAvailableCommand[]>();

const cacheKey = (agentType: string, cwd: string) => `${agentType}::${path.resolve(cwd)}`;

export const setCachedAcpCommands = (
  agentType: string,
  cwd: string,
  commands: AcpAvailableCommand[],
): void => {
  if (!agentType || !cwd) return;
  cache.set(cacheKey(agentType, cwd), commands);
};

export const getCachedAcpCommands = (agentType: string, cwd?: string): AcpAvailableCommand[] => {
  if (!agentType || !cwd) return [];
  return cache.get(cacheKey(agentType, cwd)) ?? [];
};

export const clearCachedAcpCommands = (): void => {
  cache.clear();
};
