import { SideQuestionRunner as BaseSideQuestionRunner } from '@lobechat/device-control/side-question';
import type {
  AskHeteroSideQuestionParams,
  AskHeteroSideQuestionResult,
  HeteroSideQuestionCompletePayload,
  HeteroSideQuestionErrorPayload,
  HeteroSideQuestionEventPayload,
  NetworkProxySettings,
} from '@lobechat/electron-client-ipc';
import { app as electronApp } from 'electron';

import { buildInheritedSpawnEnv } from '@/controllers/heterogeneousAgentSpawnEnv';
import { buildProxyEnv } from '@/modules/networkProxy/envBuilder';

import { inheritClaudeProfileResources } from './claudeProfileInheritance';

export interface SideQuestionBroadcastFn {
  (channel: 'heteroSideQuestionComplete', payload: HeteroSideQuestionCompletePayload): void;
  (channel: 'heteroSideQuestionError', payload: HeteroSideQuestionErrorPayload): void;
  (channel: 'heteroSideQuestionEvent', payload: HeteroSideQuestionEventPayload): void;
}

export interface SideQuestionRunnerDeps {
  broadcast: SideQuestionBroadcastFn;
  getNetworkProxy: () => NetworkProxySettings | undefined;
  resolveParentAgentSessionId: (sessionId: string) => Promise<string | undefined>;
}

/** Desktop IPC wrapper around `@lobechat/device-control/side-question`'s shared runner. */
export class SideQuestionRunner {
  private readonly inner: BaseSideQuestionRunner;

  constructor(deps: SideQuestionRunnerDeps) {
    this.inner = new BaseSideQuestionRunner({
      broadcast: deps.broadcast as any,
      clientVersion:
        typeof electronApp?.getVersion === 'function' ? electronApp.getVersion() : '1.0.0',
      getBaseEnv: () => ({
        ...buildInheritedSpawnEnv(),
        ...buildProxyEnv(deps.getNetworkProxy()),
      }),
      prepareClaudeConfigDir: (targetConfigDir) =>
        inheritClaudeProfileResources({ targetConfigDir }),
      resolveParentAgentSessionId: deps.resolveParentAgentSessionId,
    });
  }

  cancel(requestId: string): boolean {
    return this.inner.cancel(requestId);
  }

  ask(params: AskHeteroSideQuestionParams): Promise<AskHeteroSideQuestionResult> {
    return this.inner.ask(params);
  }
}
