import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { AntigravityAcpSession } from './session';

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, spawn: spawnMock };
});

interface RpcMessage {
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

describe('AntigravityAcpSession available_commands_update', () => {
  it('captures available_commands_update during session/new before acceptUpdates becomes true', async () => {
    const onAvailableCommands = vi.fn();
    spawnMock.mockImplementation(() =>
      createFakeProcess((msg, send) => {
        if (msg.method === 'initialize') {
          send({
            id: msg.id,
            result: {
              agentCapabilities: { sessionCapabilities: { fork: {}, resume: {} } },
              protocolVersion: 1,
            },
          });
        } else if (msg.method === 'session/new') {
          send({
            method: 'session/update',
            params: {
              sessionId: 'agy-1',
              update: {
                availableCommands: [
                  { description: 'Multi-agent deep reasoning', name: '/boost' },
                  { description: 'Create plan', name: 'plan' },
                ],
                sessionUpdate: 'available_commands_update',
              },
            },
          });
          send({ id: msg.id, result: { sessionId: 'agy-1' } });
        } else if (msg.method === 'session/prompt') {
          send({ id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }),
    );

    const session = new AntigravityAcpSession({
      args: [],
      clientVersion: '1.0.0',
      commandPath: 'agy',
      cwd: '/repo',
      env: {},
      onAvailableCommands,
      onEvents: () => {},
      onRawMessage: () => {},
      onRuntimeStatus: () => {},
      onSessionId: () => {},
      onStderr: () => {},
      operationId: 'op-1',
      prompt: [{ text: 'hello', type: 'text' }],
      sessionId: 'sess-1',
    });

    await session.run();

    expect(onAvailableCommands).toHaveBeenCalledWith([
      { description: 'Multi-agent deep reasoning', name: 'boost' },
      { description: 'Create plan', name: 'plan' },
    ]);
  });
});
