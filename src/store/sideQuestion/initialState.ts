import type {
  SideQuestionExecutionMode,
  SideQuestionHistoryTurn,
} from '@lobechat/electron-client-ipc';
import type { HeterogeneousAgentType } from '@lobechat/heterogeneous-agents';
import type { DeviceClient } from '@lobechat/types';

export type SideQuestionTurnStatus = 'cancelled' | 'done' | 'error' | 'streaming';

export interface SideQuestionToolActivity {
  apiName: string;
  id: string;
  status: 'done' | 'error' | 'running';
  summary?: string;
}

export interface SideQuestionTurn {
  answer: string;
  createdAt: number;
  error?: string;
  id: string;
  mode: SideQuestionExecutionMode;
  question: string;
  reasoning: string;
  requestId: string;
  status: SideQuestionTurnStatus;
  tools?: SideQuestionToolActivity[];
}

export interface SideQuestionSession {
  agentType: HeterogeneousAgentType;
  args?: string[];
  command?: string;
  createdAt: number;
  cwd: string;
  deviceClient?: DeviceClient;
  deviceId?: string;
  env?: Record<string, string>;
  id: string;
  parentAgentSessionId?: string;
  parentHistory: SideQuestionHistoryTurn[];
  parentSessionId?: string;
  parentTopicId?: string;
  title: string;
  turns: SideQuestionTurn[];
  updatedAt: number;
}

export interface RequestTarget {
  sessionId: string;
  turnId: string;
}

export interface SideQuestionState {
  requestMap: Record<string, RequestTarget>;
  sessions: Record<string, SideQuestionSession>;
}

export const initialState: SideQuestionState = {
  requestMap: {},
  sessions: {},
};
