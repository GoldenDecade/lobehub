import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import type { AgentStreamEvent } from '@lobechat/electron-client-ipc';
import type * as SpawnModule from '@lobechat/heterogeneous-agents/spawn';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SideQuestionRunner } from './sideQuestionRunner';

const {
  antigravityCtorMock,
  antigravityRunMock,
  detectCliMock,
  inheritClaudeMock,
  resolveCliSpawnPlanMock,
  spawnAgentMock,
  spawnManagedMock,
} = vi.hoisted(() => ({
  antigravityCtorMock: vi.fn(),
  antigravityRunMock: vi.fn(),
  detectCliMock: vi.fn(async (agentType: string, command?: string) => ({
    available: true,
    path: command || agentType,
    resolvedPathEnv: '/usr/local/bin',
  })),
  inheritClaudeMock: vi.fn(async () => {}),
  resolveCliSpawnPlanMock: vi.fn(
    async (command: string, args: string[], env: NodeJS.ProcessEnv) => ({
      args,
      command,
      env,
    }),
  ),
  spawnAgentMock: vi.fn(),
  spawnManagedMock: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.0' },
}));

vi.mock('@lobechat/heterogeneous-agents/resolveCliCommand', () => ({
  detectHeterogeneousCliCommand: detectCliMock,
}));

vi.mock('./claudeProfileInheritance', () => ({
  inheritClaudeProfileResources: inheritClaudeMock,
}));

vi.mock('@lobechat/utils/managedProcess', () => ({
  spawnManaged: spawnManagedMock,
}));

vi.mock('@lobechat/heterogeneous-agents/spawn', async (importOriginal) => {
  const actual = await importOriginal<typeof SpawnModule>();

  class MockAntigravityAcpSession {
    options: any;
    close = vi.fn();

    constructor(options: any) {
      this.options = options;
      antigravityCtorMock(options);
    }

    run() {
      return antigravityRunMock(this.options);
    }
  }

  return {
    ...actual,
    AntigravityAcpSession: MockAntigravityAcpSession,
    buildAntigravityAcpPrompt: vi.fn(async (prompt: string) => [{ text: prompt, type: 'text' }]),
    resolveCliSpawnPlan: resolveCliSpawnPlanMock,
    spawnAgent: spawnAgentMock,
  };
});

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 25));

async function* eventsFrom(list: AgentStreamEvent[]) {
  for (const item of list) {
    yield item;
  }
}

describe('SideQuestionRunner', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('uses native fork for antigravity when main is idle, and handles onForkFallback', async () => {
    const broadcast = vi.fn();
    antigravityRunMock.mockImplementationOnce(async (opts: any) => {
      opts.onForkFallback?.();
      await opts.onEvents([
        {
          data: { chunkType: 'text', content: 'Side answer from fallback' },
          operationId: opts.operationId,
          timestamp: Date.now(),
          type: 'stream_chunk',
        },
      ]);
    });

    const runner = new SideQuestionRunner({
      broadcast,
      getNetworkProxy: () => undefined,
      resolveParentAgentSessionId: async () => 'agy-parent-1',
    });

    const res = await runner.ask({
      agentType: 'antigravity',
      cwd: '/repo',
      history: [{ content: 'Main question', role: 'user' }],
      isMainRunning: false,
      question: 'Why?',
      requestId: 'req-agy-1',
      sessionId: 'sess-1',
    });

    expect(res).toEqual({ mode: 'fork', requestId: 'req-agy-1' });
    await flushMicrotasks();

    expect(antigravityCtorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/repo',
        forkSessionId: 'agy-parent-1',
      }),
    );
    expect(broadcast).toHaveBeenCalledWith(
      'heteroSideQuestionComplete',
      expect.objectContaining({ mode: 'fallback', requestId: 'req-agy-1' }),
    );
  });

  it('skips antigravity fork directly when main conversation is mid-flight', async () => {
    const broadcast = vi.fn();
    antigravityRunMock.mockImplementationOnce(async () => {});

    const runner = new SideQuestionRunner({
      broadcast,
      getNetworkProxy: () => undefined,
      resolveParentAgentSessionId: async () => 'agy-parent-1',
    });

    const res = await runner.ask({
      agentType: 'antigravity',
      cwd: '/repo',
      history: [{ content: 'Completed prompt', role: 'user' }],
      isMainRunning: true,
      question: 'Side?',
      requestId: 'req-agy-2',
      sessionId: 'sess-1',
    });

    expect(res).toEqual({ mode: 'fallback', requestId: 'req-agy-2' });
    await flushMicrotasks();

    expect(antigravityCtorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        forkSessionId: undefined,
      }),
    );
    expect(antigravityCtorMock.mock.calls[0]?.[0]?.prompt?.[0]?.text).toContain(
      '<completed_conversation_context>',
    );
  });

  it('forks claude-code with --fork-session and falls back on pre-output error', async () => {
    const broadcast = vi.fn();
    spawnAgentMock
      .mockResolvedValueOnce({
        events: eventsFrom([
          {
            data: { message: 'Session locked' },
            operationId: 'req-cc-1',
            stepIndex: 0,
            timestamp: Date.now(),
            type: 'error',
          },
        ]),
        exit: Promise.resolve({ code: 1, signal: null }),
        kill: vi.fn(),
        pid: 101,
      })
      .mockResolvedValueOnce({
        events: eventsFrom([
          {
            data: { chunkType: 'text', content: 'Fallback Claude reply' },
            operationId: 'req-cc-1',
            stepIndex: 0,
            timestamp: Date.now(),
            type: 'stream_chunk',
          },
        ]),
        exit: Promise.resolve({ code: 0, signal: null }),
        kill: vi.fn(),
        pid: 102,
      });

    const runner = new SideQuestionRunner({
      broadcast,
      getNetworkProxy: () => undefined,
      resolveParentAgentSessionId: async () => undefined,
    });

    await runner.ask({
      agentType: 'claude-code',
      cwd: '/repo',
      env: { CLAUDE_CONFIG_DIR: '/tmp/claude-profile' },
      history: [{ content: 'Old Q', role: 'user' }],
      isMainRunning: false,
      parentAgentSessionId: 'cc-parent-1',
      question: 'Explain?',
      requestId: 'req-cc-1',
    });

    await flushMicrotasks();

    expect(inheritClaudeMock).toHaveBeenCalledWith('/tmp/claude-profile');
    expect(spawnAgentMock).toHaveBeenCalledTimes(2);
    expect(spawnAgentMock.mock.calls[0]?.[0]).toMatchObject({
      extraArgs: ['--fork-session'],
      resumeSessionId: 'cc-parent-1',
    });
    expect(spawnAgentMock.mock.calls[1]?.[0]).toMatchObject({
      resumeSessionId: undefined,
    });
    expect(broadcast).not.toHaveBeenCalledWith('heteroSideQuestionError', expect.anything());
    expect(broadcast).toHaveBeenCalledWith('heteroSideQuestionComplete', {
      mode: 'fallback',
      requestId: 'req-cc-1',
    });
  });

  it('runs codex exec fork and falls back cleanly when fork exits non-zero', async () => {
    const broadcast = vi.fn();
    spawnManagedMock.mockImplementationOnce(() => {
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const stdin = new PassThrough();
      const proc = Object.assign(new EventEmitter(), {
        kill: vi.fn(),
        stderr,
        stdin,
        stdout,
      });
      queueMicrotask(() => {
        stderr.write('fork unsupported');
        stdout.end();
        proc.emit('exit', 1, null);
      });
      return proc;
    });

    spawnAgentMock.mockResolvedValueOnce({
      events: eventsFrom([
        {
          data: { chunkType: 'text', content: 'Fallback Codex reply' },
          operationId: 'req-codex-1',
          stepIndex: 0,
          timestamp: Date.now(),
          type: 'stream_chunk',
        },
      ]),
      exit: Promise.resolve({ code: 0, signal: null }),
      kill: vi.fn(),
      pid: 202,
    });

    const runner = new SideQuestionRunner({
      broadcast,
      getNetworkProxy: () => undefined,
      resolveParentAgentSessionId: async () => undefined,
    });

    const res = await runner.ask({
      agentType: 'codex',
      args: ['--sandbox', 'workspace-write', '--model', 'gpt-5'],
      cwd: '/repo',
      history: [{ content: 'Main question', role: 'user' }],
      isMainRunning: false,
      parentAgentSessionId: 'thread-123',
      question: 'Side question',
      requestId: 'req-codex-1',
    });

    expect(res).toEqual({ mode: 'fork', requestId: 'req-codex-1' });
    await flushMicrotasks();

    expect(spawnManagedMock).toHaveBeenCalledWith(
      'codex',
      expect.arrayContaining(['exec', 'fork', '--json', '--ephemeral', 'thread-123', '-']),
      expect.anything(),
    );
    expect(spawnManagedMock.mock.calls[0]?.[1]).not.toContain('--sandbox');
    expect(broadcast).toHaveBeenCalledWith('heteroSideQuestionComplete', {
      mode: 'fallback',
      requestId: 'req-codex-1',
    });
  });

  it('cancels an active side question without falling back or broadcasting error', async () => {
    const broadcast = vi.fn();
    const killMock = vi.fn();

    spawnAgentMock.mockResolvedValueOnce({
      events: {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise(() => {}),
        }),
      },
      exit: new Promise(() => {}),
      kill: killMock,
      pid: 303,
    });

    const runner = new SideQuestionRunner({
      broadcast,
      getNetworkProxy: () => undefined,
      resolveParentAgentSessionId: async () => undefined,
    });

    await runner.ask({
      agentType: 'claude-code',
      cwd: '/repo',
      history: [],
      isMainRunning: true,
      question: 'Long question',
      requestId: 'req-cancel-1',
    });

    await flushMicrotasks();
    expect(runner.cancel('req-cancel-1')).toBe(true);
    expect(killMock).toHaveBeenCalledWith('SIGTERM');
    expect(runner.cancel('req-cancel-1')).toBe(false);
    expect(broadcast).not.toHaveBeenCalledWith('heteroSideQuestionError', expect.anything());
  });
});
