import type * as SpawnModule from '@lobechat/heterogeneous-agents/spawn';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSideQuestionDeps, SideQuestionSessionManager } from '../sideQuestion';

const { antigravityRunMock, detectCliMock } = vi.hoisted(() => ({
  antigravityRunMock: vi.fn(),
  detectCliMock: vi.fn(async (agentType: string, command?: string) => ({
    available: true,
    path: command || agentType,
  })),
}));

vi.mock('@lobechat/heterogeneous-agents/resolveCliCommand', () => ({
  detectHeterogeneousCliCommand: detectCliMock,
}));

vi.mock('@lobechat/heterogeneous-agents/spawn', async (importOriginal) => {
  const actual = await importOriginal<typeof SpawnModule>();

  class MockAntigravityAcpSession {
    options: any;
    close = vi.fn();

    constructor(options: any) {
      this.options = options;
    }

    run() {
      return antigravityRunMock(this.options);
    }
  }

  return {
    ...actual,
    AntigravityAcpSession: MockAntigravityAcpSession,
    buildAntigravityAcpPrompt: vi.fn(async (prompt: string) => [{ text: prompt, type: 'text' }]),
  };
});

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 25));

describe('SideQuestionSessionManager', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('buffers streamed events across cursor polls and completes', async () => {
    antigravityRunMock.mockImplementation(async (options) => {
      await options.onEvents([
        {
          data: { chunkType: 'text', content: 'Part 1 ' },
          operationId: options.operationId,
          timestamp: 1,
          type: 'stream_chunk',
        },
      ]);
      await flushMicrotasks();
      await options.onEvents([
        {
          data: { chunkType: 'text', content: 'Part 2' },
          operationId: options.operationId,
          timestamp: 2,
          type: 'stream_chunk',
        },
      ]);
    });

    const manager = new SideQuestionSessionManager({ client: 'desktop', clientVersion: '2.3.7' });
    const deps = createSideQuestionDeps(manager);

    const startRes = await deps.startSideQuestion({
      agentType: 'antigravity',
      cwd: '/repo',
      history: [],
      isMainRunning: false,
      parentAgentSessionId: 'agy-1',
      question: 'Check status',
      requestId: 'req-poll-1',
    });

    expect(startRes).toEqual({
      client: 'desktop',
      mode: 'fork',
      requestId: 'req-poll-1',
    });

    await flushMicrotasks();
    const firstPoll = await deps.pollSideQuestion({ cursor: 0, requestId: 'req-poll-1' });
    expect(firstPoll.events).toHaveLength(1);
    expect(firstPoll.nextCursor).toBe(1);
    expect(firstPoll.status).toBe('running');

    await flushMicrotasks();
    const secondPoll = await deps.pollSideQuestion({
      cursor: firstPoll.nextCursor,
      requestId: 'req-poll-1',
    });
    expect(secondPoll.events).toHaveLength(1);
    expect(secondPoll.nextCursor).toBe(2);
    expect(secondPoll.status).toBe('done');
    expect(secondPoll.mode).toBe('fork');
  });

  it('cancels an active buffered side question', async () => {
    let closeFn: ReturnType<typeof vi.fn> | undefined;
    antigravityRunMock.mockImplementation(
      () =>
        new Promise<void>((_resolve) => {
          closeFn = vi.fn();
        }),
    );

    const manager = new SideQuestionSessionManager({ client: 'cli', clientVersion: '2.3.7' });
    await manager.start({
      agentType: 'antigravity',
      cwd: '/repo',
      history: [],
      isMainRunning: true,
      question: 'Long question',
      requestId: 'req-cancel-1',
    });

    const cancelRes = await manager.cancel({ requestId: 'req-cancel-1' });
    expect(cancelRes).toEqual({ cancelled: true });

    const pollRes = await manager.poll({ cursor: 0, requestId: 'req-cancel-1' });
    expect(pollRes.status).toBe('cancelled');
    void closeFn;
  });

  it('returns error status when polling an unknown requestId', async () => {
    const manager = new SideQuestionSessionManager({ client: 'desktop' });
    const res = await manager.poll({ cursor: 0, requestId: 'missing' });
    expect(res).toMatchObject({
      events: [],
      nextCursor: 0,
      status: 'error',
    });
    expect(res.error).toContain('not found');
  });
});
