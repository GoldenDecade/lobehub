import { isDesktop } from '@lobechat/const';
import type { AcpAvailableCommand } from '@lobechat/electron-client-ipc';
import { useWatchBroadcast } from '@lobechat/electron-client-ipc';
import { useEffect, useState } from 'react';

import { heterogeneousAgentService } from '@/services/electron/heterogeneousAgent';

const normalizeCwd = (value: string | undefined) =>
  value ? value.replace(/[/\\]+$/, '') : undefined;

export const useAcpCommands = (
  agentType: string | undefined,
  cwd: string | undefined,
  remoteDeviceId?: string,
): AcpAvailableCommand[] => {
  const [commands, setCommands] = useState<AcpAvailableCommand[]>([]);
  const enabled = isDesktop && !!agentType && !!cwd && !remoteDeviceId;

  useEffect(() => {
    if (!enabled) {
      setCommands([]);
      return;
    }

    let cancelled = false;
    void heterogeneousAgentService
      .getAvailableCommands({ agentType, cwd })
      .then((cached) => {
        if (!cancelled) setCommands(Array.isArray(cached) ? cached : []);
      })
      .catch(() => {
        if (!cancelled) setCommands([]);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, agentType, cwd]);

  useWatchBroadcast('heteroAgentCommandsUpdated', (payload) => {
    if (!enabled) return;
    if (payload.agentType !== agentType) return;
    if (normalizeCwd(payload.cwd) !== normalizeCwd(cwd)) return;
    setCommands(payload.commands);
  });

  return commands;
};
