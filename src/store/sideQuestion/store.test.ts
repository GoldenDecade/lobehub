import { afterEach, describe, expect, it, vi } from 'vitest';

import { sideQuestionActions, sideQuestionSelectors, useSideQuestionStore } from './index';

const {
  askSideQuestionMock,
  cancelRemoteSideQuestionMock,
  cancelSideQuestionMock,
  pollRemoteSideQuestionMock,
  startRemoteSideQuestionMock,
} = vi.hoisted(() => ({
  askSideQuestionMock: vi.fn(),
  cancelRemoteSideQuestionMock: vi.fn(),
  cancelSideQuestionMock: vi.fn(),
  pollRemoteSideQuestionMock: vi.fn(),
  startRemoteSideQuestionMock: vi.fn(),
}));

vi.mock('@/services/electron/heterogeneousAgent', () => ({
  heterogeneousAgentService: {
    askSideQuestion: askSideQuestionMock,
    cancelSideQuestion: cancelSideQuestionMock,
  },
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    device: {
      cancelSideQuestion: { mutate: cancelRemoteSideQuestionMock },
      pollSideQuestion: { mutate: pollRemoteSideQuestionMock },
      startSideQuestion: { mutate: startRemoteSideQuestionMock },
    },
  },
}));

describe('sideQuestion store', () => {
  afterEach(() => {
    sideQuestionActions.reset();
    vi.clearAllMocks();
  });

  it('creates a side question session, streams chunks, and completes', async () => {
    askSideQuestionMock.mockResolvedValue({ mode: 'fork', requestId: 'ignored' });

    const id = await sideQuestionActions.askSideQuestion({
      agentType: 'antigravity',
      cwd: '/repo',
      history: [{ content: 'Main question', role: 'user' }],
      isMainRunning: false,
      parentAgentSessionId: 'agy-1',
      question: 'Why did Vite warn about __dirname?',
    });

    const initialSession = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState());
    expect(initialSession?.turns).toHaveLength(1);
    expect(initialSession?.turns[0]?.mode).toBe('fork');
    expect(initialSession?.turns[0]?.status).toBe('streaming');

    const reqId = initialSession!.turns[0]!.requestId;
    sideQuestionActions.handleEvent({
      event: {
        data: { chunkType: 'reasoning', reasoning: 'Thinking...' },
        operationId: reqId,
        timestamp: 1,
        type: 'stream_chunk',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleEvent({
      event: {
        data: {
          chunkType: 'reasoning',
          reasoning: 'Thinking deeper about ACP events.',
          snapshotMode: 'replace',
        },
        operationId: reqId,
        timestamp: 2,
        type: 'stream_chunk',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleEvent({
      event: {
        data: {
          toolCallId: 'tool-1',
          toolCalling: {
            apiName: 'read_file',
            arguments: JSON.stringify({ Path: '/Users/dev/project/.gitmodules' }),
            id: 'tool-1',
          },
        },
        operationId: reqId,
        timestamp: 3,
        type: 'tool_start',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleEvent({
      event: {
        data: { isSuccess: true, toolCallId: 'tool-1' },
        operationId: reqId,
        timestamp: 4,
        type: 'tool_end',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleEvent({
      event: {
        data: { chunkType: 'text', content: 'Because vitest config uses CJS loader.' },
        operationId: reqId,
        timestamp: 5,
        type: 'stream_chunk',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleComplete({ mode: 'fallback', requestId: reqId });

    const completed = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState());
    expect(completed?.turns[0]).toMatchObject({
      answer: 'Because vitest config uses CJS loader.',
      mode: 'fallback',
      reasoning: 'Thinking deeper about ACP events.',
      status: 'done',
      tools: [
        {
          apiName: 'read_file',
          id: 'tool-1',
          status: 'done',
          summary: '/Users/dev/project/.gitmodules',
        },
      ],
    });
    expect(sideQuestionSelectors.isSessionStreaming(id)(useSideQuestionStore.getState())).toBe(
      false,
    );
  });

  it('appends follow-up turn with completed Q&A history and supports cancel/remove', async () => {
    askSideQuestionMock.mockResolvedValue({ mode: 'fallback', requestId: 'ignored' });
    cancelSideQuestionMock.mockResolvedValue(true);

    const id = await sideQuestionActions.askSideQuestion({
      agentType: 'claude-code',
      cwd: '/repo',
      history: [{ content: 'Prior turn', role: 'user' }],
      isMainRunning: true,
      question: 'First side question',
    });

    const firstReqId = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState())!
      .turns[0]!.requestId;
    sideQuestionActions.handleEvent({
      event: {
        data: { chunkType: 'text', content: 'First answer' },
        operationId: firstReqId,
        timestamp: 1,
        type: 'stream_chunk',
      },
      requestId: firstReqId,
    });
    sideQuestionActions.handleComplete({ mode: 'fallback', requestId: firstReqId });

    await sideQuestionActions.askSideQuestion({
      agentType: 'claude-code',
      cwd: '/repo',
      history: [],
      isMainRunning: true,
      question: 'Follow up question',
      sideQuestionId: id,
    });

    expect(askSideQuestionMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        history: [
          { content: 'Prior turn', role: 'user' },
          { content: 'First side question', role: 'user' },
          { content: 'First answer', role: 'assistant' },
        ],
        question: 'Follow up question',
      }),
    );

    await sideQuestionActions.cancelTurn(id);
    expect(cancelSideQuestionMock).toHaveBeenCalledTimes(1);
    expect(
      sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState())?.turns[1]?.status,
    ).toBe('cancelled');

    sideQuestionActions.removeSession(id);
    expect(sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState())).toBeUndefined();
  });

  it('polls remote device side questions until completion and supports remote cancellation', async () => {
    startRemoteSideQuestionMock.mockResolvedValue({
      client: 'desktop',
      mode: 'fork',
      requestId: 'ignored',
    });
    pollRemoteSideQuestionMock
      .mockResolvedValueOnce({
        events: [
          {
            data: { chunkType: 'text', content: 'Remote ' },
            operationId: 'op',
            timestamp: 1,
            type: 'stream_chunk',
          },
        ],
        mode: 'fork',
        nextCursor: 1,
        status: 'running',
      })
      .mockResolvedValueOnce({
        events: [
          {
            data: { chunkType: 'text', content: 'answer' },
            operationId: 'op',
            timestamp: 2,
            type: 'stream_chunk',
          },
        ],
        mode: 'fork',
        nextCursor: 2,
        status: 'done',
      });
    cancelRemoteSideQuestionMock.mockResolvedValue({ cancelled: true });

    const id = await sideQuestionActions.askSideQuestion({
      agentType: 'antigravity',
      cwd: '/remote/repo',
      deviceId: 'remote-dev-1',
      history: [],
      isMainRunning: false,
      parentAgentSessionId: 'agy-remote-1',
      question: 'Remote check?',
    });

    await vi.waitFor(() => {
      const session = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState());
      expect(session?.turns[0]?.status).toBe('done');
    });

    const completed = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState());
    expect(completed?.deviceClient).toBe('desktop');
    expect(completed?.turns[0]?.answer).toBe('Remote answer');
    expect(pollRemoteSideQuestionMock).toHaveBeenCalledTimes(2);
    expect(askSideQuestionMock).not.toHaveBeenCalled();

    // Test remote cancel
    let resolvePoll: (val: any) => void;
    pollRemoteSideQuestionMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );

    await sideQuestionActions.askSideQuestion({
      agentType: 'antigravity',
      cwd: '/remote/repo',
      history: [],
      isMainRunning: false,
      question: 'Cancel remote?',
      sideQuestionId: id,
    });

    await sideQuestionActions.cancelTurn(id);
    expect(cancelRemoteSideQuestionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        client: 'desktop',
        deviceId: 'remote-dev-1',
      }),
    );
    resolvePoll!({ events: [], mode: 'fork', nextCursor: 0, status: 'cancelled' });
  });
});
