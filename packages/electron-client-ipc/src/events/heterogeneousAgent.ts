import type { AcpAvailableCommand, HeterogeneousAgentRuntimeStatus } from '../types';

export interface HeterogeneousAgentBroadcastEvents {
  heteroAgentCommandsUpdated: (params: {
    agentType: string;
    commands: AcpAvailableCommand[];
    cwd: string;
  }) => void;
  heteroAgentRuntimeStatus: (params: HeterogeneousAgentRuntimeStatus) => void;
}
