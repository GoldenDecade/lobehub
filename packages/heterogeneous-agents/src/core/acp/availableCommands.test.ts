import { describe, expect, it } from 'vitest';

import { parseAcpAvailableCommandsUpdate } from './availableCommands';

describe('parseAcpAvailableCommandsUpdate', () => {
  it('parses camelCase available_commands_update notifications and strips leading slashes', () => {
    const parsed = parseAcpAvailableCommandsUpdate({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: {
          availableCommands: [
            { description: 'Deep multi-agent reasoning', name: '/boost' },
            {
              description: 'Draft a plan',
              input: { hint: '<task>' },
              name: 'plan',
            },
            { description: 'Duplicate boost', name: 'BOOST' },
            { description: 'Invalid with space', name: 'bad cmd' },
          ],
          sessionUpdate: 'available_commands_update',
        },
      },
    });

    expect(parsed).toEqual([
      { description: 'Deep multi-agent reasoning', name: 'boost' },
      { description: 'Draft a plan', inputHint: '<task>', name: 'plan' },
    ]);
  });

  it('ignores unrelated session/update notifications', () => {
    expect(
      parseAcpAvailableCommandsUpdate({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'sess-1',
          update: { content: { text: 'hi', type: 'text' }, sessionUpdate: 'agent_message_chunk' },
        },
      }),
    ).toBeUndefined();
  });
});
