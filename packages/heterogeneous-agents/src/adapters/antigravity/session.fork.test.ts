import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import type { AgentStreamEvent } from '@lobechat/agent-gateway-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AntigravityAcpSession } from './session';

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, spawn: spawnMock };
});

interface RpcMessage {
  error?: { code: number; message: string };
  id?: number | string;
  method?: string;
  params?: Record<string, any>;
  result?: unknown;
}

const createFakeProcess = (
  onRequest: (message: RpcMessage, send: (m: RpcMessage) => void) => void,
) => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    kill: vi.fn(() => {
      child.emit('exit', 0, null);
      return true;
    }),
    pid: 4242,
    stderr,
    stdin,
    stdout,
  }) as unknown as ChildProcess;

  let buffer = '';
  const send = (message: RpcMessage) => {
    stdout.write(`${JSON.stringify(message)}\n`);
  };
  stdin.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      onRequest(JSON.parse(line) as RpcMessage, send);
    }
  });
  return child;
};

describe('AntigravityAcpSession fork behavior', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses session/fork when supported and drains replay updates without mutating parent', async () => {
    const requests: RpcMessage[] = [];
    spawnMock.mockImplementation(() =>
      createFakeProcess((msg, send) => {
        if (msg.method) requests.push(msg);
        if (msg.method === 'initialize') {
          send({
            id: msg.id,
            result: {
              agentCapabilities: { sessionCapabilities: { fork: {}, load: {}, resume: {} } },
              protocolVersion: 1,
            },
          });
        } else if (msg.method === 'session/fork') {
          send({
            method: 'session/update',
            params: {
              sessionId: 'forked-agy-1',
              update: {
                content: { text: 'historical replay', type: 'text' },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          });
          send({
            id: msg.id,
            result: {
              configOptions: [{ currentValue: 'gemini-4-pro', id: 'model', options: [] }],
              sessionId: 'forked-agy-1',
            },
          });
        } else if (msg.method === 'session/prompt') {
          send({
            method: 'session/update',
            params: {
              sessionId: 'forked-agy-1',
              update: {
                content: { text: 'Direct side answer', type: 'text' },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          });
          send({ id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }),
    );

    const emitted: AgentStreamEvent[] = [];
    const fallbackFn = vi.fn(() => [{ text: 'fallback prompt', type: 'text' as const }]);
    const onSessionId = vi.fn();

    const session = new AntigravityAcpSession({
      args: ['acp'],
      clientVersion: '1.0.0',
      commandPath: 'agy',
      cwd: '/repo',
      env: {},
      forkSessionId: 'parent-agy-1',
      onEvents: (events) => {
        emitted.push(...events);
      },
      onForkFallback: fallbackFn,
      onRawMessage: () => {},
      onRuntimeStatus: () => {},
      onSessionId,
      onStderr: () => {},
      operationId: 'op-fork-1',
      prompt: [{ text: 'forked prompt', type: 'text' }],
      sessionId: 'sess-fork-1',
    });

    await session.run();

    expect(requests.map((r) => r.method)).toEqual(['initialize', 'session/fork', 'session/prompt']);
    expect(requests[1]?.params).toEqual({
      cwd: '/repo',
      mcpServers: [],
      sessionId: 'parent-agy-1',
    });
    expect(requests[2]?.params).toEqual({
      prompt: [{ text: 'forked prompt', type: 'text' }],
      sessionId: 'forked-agy-1',
    });
    expect(fallbackFn).not.toHaveBeenCalled();
    expect(onSessionId).toHaveBeenCalledWith('forked-agy-1');

    expect(
      emitted.some(
        (event: any) =>
          event.type === 'stream_chunk' &&
          event.data?.chunkType === 'text' &&
          event.data?.content === 'historical replay',
      ),
    ).toBe(false);
    expect(
      emitted.some(
        (event: any) =>
          event.type === 'stream_chunk' &&
          event.data?.chunkType === 'text' &&
          event.data?.content === 'Direct side answer',
      ),
    ).toBe(true);
  });

  it('falls back to session/new with rebuilt prompt when session/fork rejects', async () => {
    const requests: RpcMessage[] = [];
    spawnMock.mockImplementation(() =>
      createFakeProcess((msg, send) => {
        if (msg.method) requests.push(msg);
        if (msg.method === 'initialize') {
          send({
            id: msg.id,
            result: {
              agentCapabilities: { sessionCapabilities: { fork: {}, load: {}, resume: {} } },
              protocolVersion: 1,
            },
          });
        } else if (msg.method === 'session/fork') {
          send({
            error: { code: -32_602, message: 'Cannot fork active session' },
            id: msg.id,
          });
        } else if (msg.method === 'session/new') {
          send({ id: msg.id, result: { sessionId: 'fresh-agy-2' } });
        } else if (msg.method === 'session/prompt') {
          send({ id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }),
    );

    const fallbackFn = vi.fn(() => [{ text: 'fallback with history', type: 'text' as const }]);
    const session = new AntigravityAcpSession({
      args: ['acp'],
      clientVersion: '1.0.0',
      commandPath: 'agy',
      cwd: '/repo',
      env: {},
      forkSessionId: 'parent-agy-1',
      onEvents: () => {},
      onForkFallback: fallbackFn,
      onRawMessage: () => {},
      onRuntimeStatus: () => {},
      onSessionId: () => {},
      onStderr: () => {},
      operationId: 'op-fork-2',
      prompt: [{ text: 'forked prompt', type: 'text' }],
      sessionId: 'sess-fork-2',
    });

    await session.run();

    expect(requests.map((r) => r.method)).toEqual([
      'initialize',
      'session/fork',
      'session/new',
      'session/prompt',
    ]);
    expect(fallbackFn).toHaveBeenCalledTimes(1);
    expect(requests[3]?.params).toEqual({
      prompt: [{ text: 'fallback with history', type: 'text' }],
      sessionId: 'fresh-agy-2',
    });
  });

  it('skips session/fork and runs session/new when agent lacks fork capability', async () => {
    const requests: RpcMessage[] = [];
    spawnMock.mockImplementation(() =>
      createFakeProcess((msg, send) => {
        if (msg.method) requests.push(msg);
        if (msg.method === 'initialize') {
          send({
            id: msg.id,
            result: {
              agentCapabilities: { sessionCapabilities: { load: {}, resume: {} } },
              protocolVersion: 1,
            },
          });
        } else if (msg.method === 'session/new') {
          send({ id: msg.id, result: { sessionId: 'fresh-agy-3' } });
        } else if (msg.method === 'session/prompt') {
          send({ id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }),
    );

    const fallbackFn = vi.fn(() => [{ text: 'fallback prompt', type: 'text' as const }]);
    const session = new AntigravityAcpSession({
      args: ['acp'],
      clientVersion: '1.0.0',
      commandPath: 'agy',
      cwd: '/repo',
      env: {},
      forkSessionId: 'parent-agy-1',
      onEvents: () => {},
      onForkFallback: fallbackFn,
      onRawMessage: () => {},
      onRuntimeStatus: () => {},
      onSessionId: () => {},
      onStderr: () => {},
      operationId: 'op-fork-3',
      prompt: [{ text: 'forked prompt', type: 'text' }],
      sessionId: 'sess-fork-3',
    });

    await session.run();

    expect(requests.map((r) => r.method)).toEqual(['initialize', 'session/new', 'session/prompt']);
    expect(fallbackFn).toHaveBeenCalledTimes(1);
    expect(requests[2]?.params).toEqual({
      prompt: [{ text: 'fallback prompt', type: 'text' }],
      sessionId: 'fresh-agy-3',
    });
  });
});
