import { isDesktop, LOADING_FLAT } from '@lobechat/const';
import type { SideQuestionHistoryTurn } from '@lobechat/electron-client-ipc';
import { resolveHeterogeneousAgentCommand } from '@lobechat/heterogeneous-agents';
import type {
  ConversationContext,
  HeterogeneousProviderConfig,
  LobeAgentAgencyConfig,
  UIChatMessage,
} from '@lobechat/types';
import { buildHeteroSpawnArgs, normalizeHeterogeneousProviderConfig } from '@lobechat/types';
import { toast } from '@lobehub/ui';
import { t } from 'i18next';

import { resolveAgentWorkingDirectory } from '@/helpers/agentWorkingDirectory';
import { resolveExecutionTarget } from '@/helpers/executionTarget';
import { getAgentStoreState } from '@/store/agent';
import { topicSelectors } from '@/store/chat/selectors';
import type { ChatStore } from '@/store/chat/store';
import { messageMapKey } from '@/store/chat/utils/messageMapKey';
import { getElectronStoreState } from '@/store/electron';
import { useGlobalStore } from '@/store/global';
import { sideQuestionTabKey } from '@/store/global/initialState';
import { sideQuestionActions } from '@/store/sideQuestion';

import {
  getNativeHeteroSessionBindingKey,
  resolveHeteroResume,
} from '../../transports/hetero/heteroResume';

const LEADING_BTW_TAG_RE = /^<action\b[^>]*\btype=["']btw["'][^>]*\/>\s*/i;
const LEADING_BTW_SLASH_RE = /^\/btw(?:\s+([\s\S]*)|$)/i;

const RUNTIME_OP_TYPES = new Set([
  'callLLM',
  'execAgentRuntime',
  'execHeterogeneousAgent',
  'execServerAgentRuntime',
  'reasoning',
  'toolCalling',
]);

export const extractBtwQuestion = (message: string, hasBtwTag = false): string | null => {
  const trimmedStart = message.trimStart();
  if (hasBtwTag) {
    const withoutTag = trimmedStart.replace(LEADING_BTW_TAG_RE, '').trimStart();
    const slashMatch = LEADING_BTW_SLASH_RE.exec(withoutTag);
    return (slashMatch ? (slashMatch[1] ?? '') : withoutTag).trim();
  }

  const slashMatch = LEADING_BTW_SLASH_RE.exec(trimmedStart);
  if (!slashMatch) return null;
  return (slashMatch[1] ?? '').trim();
};

export const collectCompletedSideQuestionHistory = (
  messages: UIChatMessage[],
): SideQuestionHistoryTurn[] => {
  const turns: SideQuestionHistoryTurn[] = [];
  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const content = typeof msg.content === 'string' ? msg.content.trim() : '';
    if (!content || content === LOADING_FLAT) continue;
    if (msg.error) continue;
    turns.push({ content, role: msg.role });
  }
  return turns;
};

export interface ExecuteBtwSideQuestionParams {
  agencyConfig?: LobeAgentAgencyConfig;
  agentId: string;
  commandTriggered?: boolean;
  context: ConversationContext;
  getChatState: () => ChatStore;
  heterogeneousProvider?: HeterogeneousProviderConfig;
  isGatewayMode: boolean;
  message: string;
  workspaceScoped?: boolean;
}

export const executeBtwSideQuestion = async ({
  agencyConfig,
  agentId,
  commandTriggered = false,
  context,
  getChatState,
  heterogeneousProvider,
  isGatewayMode,
  message,
  workspaceScoped = false,
}: ExecuteBtwSideQuestionParams): Promise<boolean> => {
  if (!heterogeneousProvider) return false;

  const question = extractBtwQuestion(message, commandTriggered);
  if (question === null) return false;

  const effectiveTarget = resolveExecutionTarget(agencyConfig, {
    clientExecutionAvailable: isDesktop,
    deviceRoutingAvailable: isGatewayMode,
    isHetero: true,
    workspaceScoped,
  });
  const localDeviceId = getElectronStoreState().gatewayDeviceInfo?.deviceId;
  const boundDeviceId = agencyConfig?.boundDeviceId;
  let remoteDeviceId: string | undefined;

  if (effectiveTarget === 'device') {
    if (!boundDeviceId) {
      toast.warning(t('btw.remoteNotSupported', { ns: 'chat' }));
      return true;
    }
    if (!isDesktop || boundDeviceId !== localDeviceId) {
      remoteDeviceId = boundDeviceId;
    }
  } else if (effectiveTarget !== 'local' || !isDesktop) {
    toast.warning(t('btw.remoteNotSupported', { ns: 'chat' }));
    return true;
  }

  if (!question) {
    toast.info(t('btw.emptyQuestion', { ns: 'chat' }));
    return true;
  }

  const normalized = normalizeHeterogeneousProviderConfig(heterogeneousProvider);
  const chatState = getChatState();
  const topic =
    context.topicId && chatState.topicDataMap
      ? topicSelectors.getTopicById(context.topicId)(chatState)
      : undefined;
  const workingDirectory =
    resolveAgentWorkingDirectory({
      agencyConfig,
      currentDeviceId: remoteDeviceId ?? localDeviceId ?? undefined,
      legacyAgentWorkingDirectory: getAgentStoreState().localAgentWorkingDirectoryMap[agentId],
      topicWorkingDirectory: topic?.metadata?.workingDirectory,
      topicWorkingDirectoryConfig: topic?.metadata?.workingDirectoryConfig,
      workspaceScoped,
    }) ?? '';

  const providerBinding = normalized.authMode === 'api';
  const { resumeSessionId } = resolveHeteroResume(topic?.metadata, workingDirectory || undefined, {
    currentBindingKey: providerBinding
      ? undefined
      : getNativeHeteroSessionBindingKey(normalized.type),
    providerBinding,
  });

  const isMainRunning = Object.values(chatState.operations).some(
    (op) =>
      op.status === 'running' &&
      RUNTIME_OP_TYPES.has(op.type) &&
      op.context?.agentId === context.agentId &&
      op.context?.topicId === context.topicId,
  );

  const history = collectCompletedSideQuestionHistory(
    chatState.dbMessagesMap[messageMapKey(context)] || [],
  );

  const sideQuestionId = await sideQuestionActions.askSideQuestion({
    agentType: normalized.type,
    args: buildHeteroSpawnArgs(normalized),
    command: resolveHeterogeneousAgentCommand(normalized.type, normalized.command),
    cwd: workingDirectory,
    deviceId: remoteDeviceId,
    env: normalized.env,
    history,
    isMainRunning,
    parentAgentSessionId: resumeSessionId,
    parentTopicId: context.topicId ?? undefined,
    question,
  });

  useGlobalStore.getState().openWorkingSidebar(sideQuestionTabKey(sideQuestionId));
  return true;
};
