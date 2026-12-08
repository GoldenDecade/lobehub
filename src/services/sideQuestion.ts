import type {
  AskHeteroSideQuestionParams,
  AskHeteroSideQuestionResult,
} from '@lobechat/electron-client-ipc';
import type {
  DeviceCancelSideQuestionResult,
  DeviceClient,
  DevicePollSideQuestionResult,
  DeviceStartSideQuestionResult,
} from '@lobechat/types';

import { lambdaClient } from '@/libs/trpc/client';
import { heterogeneousAgentService } from '@/services/electron/heterogeneousAgent';

export interface StartSideQuestionServiceParams extends AskHeteroSideQuestionParams {
  deviceId?: string;
}

/**
 * Side question chokepoint. Picks Electron IPC for local desktop sessions or
 * the `device.*SideQuestion` tRPC endpoints for remote / web sessions.
 */
class SideQuestionService {
  async startSideQuestion({
    deviceId,
    ...params
  }: StartSideQuestionServiceParams): Promise<DeviceStartSideQuestionResult> {
    if (deviceId) {
      return lambdaClient.device.startSideQuestion.mutate({
        agentType: params.agentType,
        args: params.args,
        command: params.command,
        cwd: params.cwd,
        deviceId,
        env: params.env,
        history: params.history,
        isMainRunning: params.isMainRunning,
        parentAgentSessionId: params.parentAgentSessionId,
        question: params.question,
        requestId: params.requestId,
      });
    }

    const res: AskHeteroSideQuestionResult =
      await heterogeneousAgentService.askSideQuestion(params);
    return res;
  }

  async pollSideQuestion(params: {
    client?: DeviceClient;
    cursor: number;
    deviceId: string;
    requestId: string;
  }): Promise<DevicePollSideQuestionResult> {
    return lambdaClient.device.pollSideQuestion.mutate(params);
  }

  async cancelSideQuestion(params: {
    client?: DeviceClient;
    deviceId?: string;
    requestId: string;
  }): Promise<DeviceCancelSideQuestionResult> {
    if (params.deviceId) {
      return lambdaClient.device.cancelSideQuestion.mutate({
        client: params.client,
        deviceId: params.deviceId,
        requestId: params.requestId,
      });
    }
    const cancelled = await heterogeneousAgentService.cancelSideQuestion(params.requestId);
    return { cancelled };
  }
}

export const sideQuestionService = new SideQuestionService();
