import {
  createSideQuestionDeps,
  type SideQuestionDeps,
  SideQuestionSessionManager,
} from '@lobechat/device-control/side-question';
import { app as electronApp } from 'electron';

import { buildInheritedSpawnEnv } from '@/controllers/heterogeneousAgentSpawnEnv';
import type { App } from '@/core/App';
import { buildProxyEnv } from '@/modules/networkProxy/envBuilder';

import { inheritClaudeProfileResources } from './claudeProfileInheritance';

let remoteSideQuestions: SideQuestionSessionManager | undefined;

/**
 * Device-control `/btw` side-question handlers so another desktop or web client
 * can run read-only side questions on this machine over the device gateway.
 */
export const getRemoteSideQuestionDeps = (app: App): SideQuestionDeps => {
  remoteSideQuestions ??= new SideQuestionSessionManager({
    client: 'desktop',
    clientVersion:
      typeof electronApp?.getVersion === 'function' ? electronApp.getVersion() : '1.0.0',
    getBaseEnv: () => ({
      ...buildInheritedSpawnEnv(),
      ...buildProxyEnv(app.storeManager.get('networkProxy')),
    }),
    prepareClaudeConfigDir: (targetConfigDir) => inheritClaudeProfileResources({ targetConfigDir }),
  });
  return createSideQuestionDeps(remoteSideQuestions);
};
