import { afterEach, describe, expect, it, vi } from 'vitest';

import { sideQuestionActions, sideQuestionSelectors, useSideQuestionStore } from './index';

const { askSideQuestionMock, cancelSideQuestionMock } = vi.hoisted(() => ({
  askSideQuestionMock: vi.fn(),
  cancelSideQuestionMock: vi.fn(),
}));

vi.mock('@/services/electron/heterogeneousAgent', () => ({
  heterogeneousAgentService: {
    askSideQuestion: askSideQuestionMock,
    cancelSideQuestion: cancelSideQuestionMock,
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
        data: { chunkType: 'reasoning', content: 'Thinking...' },
        operationId: reqId,
        timestamp: 1,
        type: 'stream_chunk',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleEvent({
      event: {
        data: { chunkType: 'text', content: 'Because vitest config uses CJS loader.' },
        operationId: reqId,
        timestamp: 2,
        type: 'stream_chunk',
      },
      requestId: reqId,
    });
    sideQuestionActions.handleComplete({ mode: 'fallback', requestId: reqId });

    const completed = sideQuestionSelectors.sessionById(id)(useSideQuestionStore.getState());
    expect(completed?.turns[0]).toMatchObject({
      answer: 'Because vitest config uses CJS loader.',
      mode: 'fallback',
      reasoning: 'Thinking...',
      status: 'done',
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
});
