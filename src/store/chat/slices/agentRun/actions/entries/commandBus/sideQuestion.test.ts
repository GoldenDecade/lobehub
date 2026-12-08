import type * as LobeConstModule from '@lobechat/const';
import { LOADING_FLAT } from '@lobechat/const';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { messageMapKey } from '@/store/chat/utils/messageMapKey';

import {
  collectCompletedSideQuestionHistory,
  executeBtwSideQuestion,
  extractBtwQuestion,
} from './sideQuestion';

const {
  askSideQuestionMock,
  openWorkingSidebarMock,
  resolveTargetMock,
  toastInfoMock,
  toastWarningMock,
} = vi.hoisted(() => ({
  askSideQuestionMock: vi.fn(),
  openWorkingSidebarMock: vi.fn(),
  resolveTargetMock: vi.fn(),
  toastInfoMock: vi.fn(),
  toastWarningMock: vi.fn(),
}));

let isDesktopFlag = true;

vi.mock('@lobechat/const', async (importOriginal) => {
  const actual = await importOriginal<typeof LobeConstModule>();
  return {
    ...actual,
    get isDesktop() {
      return isDesktopFlag;
    },
  };
});

vi.mock('@lobehub/ui', () => ({
  toast: {
    info: toastInfoMock,
    warning: toastWarningMock,
  },
}));

vi.mock('i18next', () => ({
  t: (key: string) => key,
}));

vi.mock('@/helpers/executionTarget', () => ({
  resolveExecutionTarget: resolveTargetMock,
}));

vi.mock('@/store/electron', () => ({
  getElectronStoreState: () => ({ gatewayDeviceInfo: { deviceId: 'local-dev-1' } }),
}));

vi.mock('@/store/agent', () => ({
  getAgentStoreState: () => ({ localAgentWorkingDirectoryMap: {} }),
}));

vi.mock('@/store/sideQuestion', () => ({
  sideQuestionActions: {
    askSideQuestion: askSideQuestionMock,
  },
}));

vi.mock('@/store/global', () => ({
  useGlobalStore: {
    getState: () => ({ openWorkingSidebar: openWorkingSidebarMock }),
  },
}));

describe('commandBus /btw sideQuestion', () => {
  afterEach(() => {
    isDesktopFlag = true;
    vi.clearAllMocks();
  });

  it('extracts questions from command tags and raw /btw prefixes', () => {
    expect(
      extractBtwQuestion('<action type="btw" category="command" label="btw" /> Why?', true),
    ).toBe('Why?');
    expect(extractBtwQuestion('/btw How does this work?')).toBe('How does this work?');
    expect(extractBtwQuestion('   /btw   ')).toBe('');
    expect(extractBtwQuestion('normal message')).toBeNull();
    expect(extractBtwQuestion('/btwextra word')).toBeNull();
  });

  it('filters out loading and error messages from completed history', () => {
    const history = collectCompletedSideQuestionHistory([
      { content: 'User Q1', id: 'm1', role: 'user' },
      { content: 'Assistant A1', id: 'm2', role: 'assistant' },
      { content: LOADING_FLAT, id: 'm3', role: 'assistant' },
      {
        content: 'Errored reply',
        error: { message: 'fail', type: 'Error' as any },
        id: 'm4',
        role: 'assistant',
      },
    ] as any);

    expect(history).toEqual([
      { content: 'User Q1', role: 'user' },
      { content: 'Assistant A1', role: 'assistant' },
    ]);
  });

  it('dispatches /btw to connected remote devices with their bound deviceId and cwd', async () => {
    resolveTargetMock.mockReturnValue('device');
    askSideQuestionMock.mockResolvedValue('btw-remote-1');

    const handled = await executeBtwSideQuestion({
      agencyConfig: {
        boundDeviceId: 'remote-dev-99',
        executionTarget: 'device',
        workingDirByDevice: { 'remote-dev-99': '/remote/repo' },
      },
      agentId: 'agent-1',
      commandTriggered: false,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () => ({ dbMessagesMap: {}, operations: {} }) as any,
      heterogeneousProvider: { type: 'antigravity' },
      isGatewayMode: true,
      message: '/btw check status',
    });

    expect(handled).toBe(true);
    expect(toastWarningMock).not.toHaveBeenCalled();
    expect(askSideQuestionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agentType: 'antigravity',
        cwd: '/remote/repo',
        deviceId: 'remote-dev-99',
        question: 'check status',
      }),
    );
    expect(openWorkingSidebarMock).toHaveBeenCalledWith('side-question:btw-remote-1');
  });

  it('dispatches /btw from web when bound to a device, and blocks sandbox/auto targets', async () => {
    isDesktopFlag = false;
    resolveTargetMock.mockReturnValue('device');
    askSideQuestionMock.mockResolvedValue('btw-web-1');

    const handledWeb = await executeBtwSideQuestion({
      agencyConfig: {
        boundDeviceId: 'remote-dev-99',
        executionTarget: 'device',
        workingDirByDevice: { 'remote-dev-99': '/web/repo' },
      },
      agentId: 'agent-1',
      commandTriggered: false,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () => ({ dbMessagesMap: {}, operations: {} }) as any,
      heterogeneousProvider: { type: 'antigravity' },
      isGatewayMode: true,
      message: '/btw web check',
    });

    expect(handledWeb).toBe(true);
    expect(askSideQuestionMock).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: '/web/repo', deviceId: 'remote-dev-99' }),
    );

    askSideQuestionMock.mockClear();
    resolveTargetMock.mockReturnValue('sandbox');

    const handledSandbox = await executeBtwSideQuestion({
      agencyConfig: { executionTarget: 'sandbox' },
      agentId: 'agent-1',
      commandTriggered: false,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () => ({ dbMessagesMap: {}, operations: {} }) as any,
      heterogeneousProvider: { type: 'claude-code' },
      isGatewayMode: true,
      message: '/btw sandbox check',
    });

    expect(handledSandbox).toBe(true);
    expect(toastWarningMock).toHaveBeenCalledWith('btw.remoteNotSupported');
    expect(askSideQuestionMock).not.toHaveBeenCalled();
  });

  it('warns when /btw has empty question without dispatching', async () => {
    resolveTargetMock.mockReturnValue('local');

    const handled = await executeBtwSideQuestion({
      agentId: 'agent-1',
      commandTriggered: true,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () => ({ dbMessagesMap: {}, operations: {} }) as any,
      heterogeneousProvider: { type: 'claude-code' },
      isGatewayMode: false,
      message: '<action type="btw" category="command" label="btw" />   ',
    });

    expect(handled).toBe(true);
    expect(toastInfoMock).toHaveBeenCalledWith('btw.emptyQuestion');
    expect(askSideQuestionMock).not.toHaveBeenCalled();
  });

  it('dispatches local side question, detects active main run, and opens sidebar tab', async () => {
    resolveTargetMock.mockReturnValue('local');
    askSideQuestionMock.mockResolvedValue('btw-123');

    const handled = await executeBtwSideQuestion({
      agencyConfig: { executionTarget: 'local', workingDirByDevice: { 'local-dev-1': '/repo' } },
      agentId: 'agent-1',
      commandTriggered: false,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () =>
        ({
          activeAgentId: 'agent-1',
          dbMessagesMap: {
            [messageMapKey({ agentId: 'agent-1', topicId: 'topic-1' })]: [
              { content: 'Initial user turn', id: 'u1', role: 'user' },
              { content: LOADING_FLAT, id: 'a1', role: 'assistant' },
            ],
          },
          operations: {
            op1: {
              context: { agentId: 'agent-1', topicId: 'topic-1' },
              status: 'running',
              type: 'execHeterogeneousAgent',
            },
          },
          topicDataMap: {
            'agent_agent-1': {
              items: [
                {
                  id: 'topic-1',
                  metadata: {
                    heteroSessionId: 'agy-sess-1',
                    workingDirectory: '/repo',
                  },
                },
              ],
            },
          },
        }) as any,
      heterogeneousProvider: { type: 'antigravity' },
      isGatewayMode: false,
      message: '/btw explain the architecture',
    });

    expect(handled).toBe(true);
    expect(askSideQuestionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agentType: 'antigravity',
        cwd: '/repo',
        history: [{ content: 'Initial user turn', role: 'user' }],
        isMainRunning: true,
        parentAgentSessionId: 'agy-sess-1',
        question: 'explain the architecture',
      }),
    );
    expect(openWorkingSidebarMock).toHaveBeenCalledWith('side-question:btw-123');
  });

  it('marks isMainRunning false when no runtime operation is active', async () => {
    resolveTargetMock.mockReturnValue('local');
    askSideQuestionMock.mockResolvedValue('btw-idle');

    const handled = await executeBtwSideQuestion({
      agencyConfig: { executionTarget: 'local', workingDirByDevice: { 'local-dev-1': '/repo' } },
      agentId: 'agent-1',
      commandTriggered: false,
      context: { agentId: 'agent-1', topicId: 'topic-1' },
      getChatState: () =>
        ({
          activeAgentId: 'agent-1',
          dbMessagesMap: {
            [messageMapKey({ agentId: 'agent-1', topicId: 'topic-1' })]: [
              { content: 'Completed prompt', id: 'u1', role: 'user' },
            ],
          },
          operations: {
            opSend: {
              context: { agentId: 'agent-1', topicId: 'topic-1' },
              status: 'running',
              type: 'sendMessage',
            },
          },
          topicDataMap: {
            'agent_agent-1': {
              items: [
                {
                  id: 'topic-1',
                  metadata: {
                    heteroSessionId: 'agy-sess-idle',
                    workingDirectory: '/repo',
                  },
                },
              ],
            },
          },
        }) as any,
      heterogeneousProvider: { type: 'antigravity' },
      isGatewayMode: false,
      message: '/btw quick question',
    });

    expect(handled).toBe(true);
    expect(askSideQuestionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        isMainRunning: false,
        parentAgentSessionId: 'agy-sess-idle',
      }),
    );
  });
});
