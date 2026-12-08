import type {
  DeviceCancelSideQuestionResult,
  DeviceClient,
  DevicePollSideQuestionResult,
  DeviceSideQuestionHistoryTurn,
  DeviceStartSideQuestionResult,
} from '@lobechat/types';

import type { DeviceClientGetter } from './types';

interface SideQuestionRpcScope {
  client?: DeviceClient;
  deviceId: string;
  timeout?: number;
  userId: string;
  workspaceId?: string;
}

type SideQuestionRpcMethod = 'cancelSideQuestion' | 'pollSideQuestion' | 'startSideQuestion';

async function invokeSideQuestionRpc<T>(
  getClient: DeviceClientGetter,
  method: SideQuestionRpcMethod,
  params: SideQuestionRpcScope,
  rpcParams: Record<string, unknown>,
): Promise<T> {
  const { client: sessionClient, deviceId, timeout = 15_000, userId, workspaceId } = params;
  const client = getClient();
  if (!client) throw new Error('Device gateway is not configured on this deployment.');

  const result = await client.invokeRpc<T>(
    {
      ...(sessionClient ? { clientKinds: [sessionClient] } : {}),
      deviceId,
      timeout,
      userId,
      workspaceId,
    },
    { method, params: rpcParams },
  );
  if (!result.success) throw new Error(result.error || `${method} failed`);
  return result.data as T;
}

export async function startSideQuestion(
  getClient: DeviceClientGetter,
  params: Omit<SideQuestionRpcScope, 'client'> & {
    agentType: string;
    args?: string[];
    command?: string;
    cwd: string;
    env?: Record<string, string>;
    history: DeviceSideQuestionHistoryTurn[];
    isMainRunning: boolean;
    parentAgentSessionId?: string;
    question: string;
    requestId: string;
  },
): Promise<DeviceStartSideQuestionResult> {
  return invokeSideQuestionRpc(getClient, 'startSideQuestion', params, {
    agentType: params.agentType,
    args: params.args,
    command: params.command,
    cwd: params.cwd,
    env: params.env,
    history: params.history,
    isMainRunning: params.isMainRunning,
    parentAgentSessionId: params.parentAgentSessionId,
    question: params.question,
    requestId: params.requestId,
  });
}

export async function pollSideQuestion(
  getClient: DeviceClientGetter,
  params: SideQuestionRpcScope & { cursor: number; requestId: string },
): Promise<DevicePollSideQuestionResult> {
  return invokeSideQuestionRpc(getClient, 'pollSideQuestion', params, {
    cursor: params.cursor,
    requestId: params.requestId,
  });
}

export async function cancelSideQuestion(
  getClient: DeviceClientGetter,
  params: SideQuestionRpcScope & { requestId: string },
): Promise<DeviceCancelSideQuestionResult> {
  return invokeSideQuestionRpc(getClient, 'cancelSideQuestion', params, {
    requestId: params.requestId,
  });
}
