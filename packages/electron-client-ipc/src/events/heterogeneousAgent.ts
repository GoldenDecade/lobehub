import type {
  AcpAvailableCommand,
  HeterogeneousAgentRuntimeStatus,
  HeteroSideQuestionCompletePayload,
  HeteroSideQuestionErrorPayload,
  HeteroSideQuestionEventPayload,
} from '../types';

export interface HeterogeneousAgentBroadcastEvents {
  heteroAgentCommandsUpdated: (params: {
    agentType: string;
    commands: AcpAvailableCommand[];
    cwd: string;
  }) => void;
  heteroAgentRuntimeStatus: (params: HeterogeneousAgentRuntimeStatus) => void;
  heteroSideQuestionComplete: (params: HeteroSideQuestionCompletePayload) => void;
  heteroSideQuestionError: (params: HeteroSideQuestionErrorPayload) => void;
  heteroSideQuestionEvent: (params: HeteroSideQuestionEventPayload) => void;
}
