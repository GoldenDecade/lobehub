import { Command } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { registerChannelCommand } from './channel';

const {
  addAgent,
  create,
  detail,
  hasOperationToken,
  list,
  listChannels,
  openDirect,
  output,
  removeMember,
} = vi.hoisted(() => ({
  addAgent: vi.fn(),
  create: vi.fn(),
  detail: vi.fn(),
  hasOperationToken: vi.fn(),
  list: vi.fn(),
  listChannels: vi.fn(),
  openDirect: vi.fn(),
  output: vi.fn(),
  removeMember: vi.fn(),
}));

vi.mock('./goal/reads', () => ({
  channelRunOperationId: () =>
    hasOperationToken() ? undefined : process.env.LOBEHUB_OPERATION_ID || undefined,
  hasOperationToken,
  inChannelRun: () => hasOperationToken() || !!process.env.LOBEHUB_OPERATION_ID,
}));

vi.mock('../api/client', () => ({
  getTrpcClient: async () => ({
    channel: {
      addAgent: { mutate: addAgent },
      create: { mutate: create },
      detail: { query: detail },
      list: { query: list },
      listChannels: { query: listChannels },
      openDirect: { mutate: openDirect },
      removeMember: { mutate: removeMember },
    },
  }),
}));

vi.mock('../utils/format', () => ({ outputJson: output }));

describe('Channel CLI management commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasOperationToken.mockReturnValue(true);
  });

  const run = (args: string[]) => {
    const program = new Command();
    registerChannelCommand(program);
    return program.parseAsync(args, { from: 'user' });
  };

  const fakeJwt = (payload: Record<string, unknown>) =>
    `hdr.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

  it('lists Channels through channel.list when an operation token lacks channel:message', async () => {
    vi.stubEnv(
      'LOBEHUB_JWT',
      fakeJwt({ capabilities: ['caller:act', 'hetero:ingest'], purpose: 'hetero-operation' }),
    );
    try {
      list.mockResolvedValue({
        data: [
          {
            agentId: null,
            agentIds: ['agt_1'],
            displayTitle: 'market',
            id: 'chn_S5ezZpbeYwXZ',
            lastMessage: null,
          },
        ],
      });
      await run(['channel', 'list', '--query', 'mar', '--json']);
      expect(listChannels).not.toHaveBeenCalled();
      expect(list).toHaveBeenCalledTimes(1);
      expect(output).toHaveBeenCalledWith({
        channels: [
          {
            agentIds: ['agt_1'],
            id: 'chn_S5ezZpbeYwXZ',
            lastMessageAt: null,
            title: 'market',
          },
        ],
        hasMore: false,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps channel.listChannels when an operation token carries channel:message', async () => {
    vi.stubEnv(
      'LOBEHUB_JWT',
      fakeJwt({
        capabilities: ['caller:act', 'channel:read', 'channel:message'],
        purpose: 'hetero-operation',
      }),
    );
    try {
      const page = { channels: [{ id: 'chn_S5ezZpbeYwXZ', title: 'market' }], hasMore: false };
      listChannels.mockResolvedValue(page);
      await run(['channel', 'list', '--json']);
      expect(listChannels).toHaveBeenCalledTimes(1);
      expect(list).not.toHaveBeenCalled();
      expect(output).toHaveBeenCalledWith(page);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('lists active members of a Channel', async () => {
    detail.mockResolvedValue({
      data: {
        channel: { displayTitle: 'market', id: 'chn_S5ezZpbeYwXZ' },
        members: [
          {
            actorType: 'user',
            agentId: null,
            description: null,
            id: 'mem-user',
            name: null,
            role: 'owner',
            status: 'active',
            userId: 'user-1',
            userName: 'wangqiang',
            username: 'wq',
          },
          {
            actorType: 'agent',
            agentId: 'agt_ops',
            description: 'HA specialist',
            environment: { deviceId: 'dev-1', deviceName: 'mac-gs', workingDirectory: '/repo' },
            id: 'mem-agent',
            muted: true,
            name: 'ops-ha-gs',
            role: null,
            status: 'active',
            userId: null,
            userName: null,
            username: null,
          },
          {
            actorType: 'agent',
            agentId: 'agt_removed',
            description: null,
            id: 'mem-old',
            name: 'old-agent',
            role: null,
            status: 'removed',
            userId: null,
            userName: null,
            username: null,
          },
        ],
      },
    });

    await run(['channel', 'members', 'chn_S5ezZpbeYwXZ', '--json']);
    expect(detail).toHaveBeenCalledWith({ channelId: 'chn_S5ezZpbeYwXZ', limit: 1 });
    expect(output).toHaveBeenCalledWith({
      channel: { id: 'chn_S5ezZpbeYwXZ', title: 'market' },
      members: [
        {
          actorType: 'user',
          agentId: null,
          description: null,
          id: 'mem-user',
          muted: false,
          name: 'wangqiang',
          role: 'owner',
          userId: 'user-1',
        },
        {
          actorType: 'agent',
          agentId: 'agt_ops',
          description: 'HA specialist',
          environment: { deviceId: 'dev-1', deviceName: 'mac-gs', workingDirectory: '/repo' },
          id: 'mem-agent',
          muted: true,
          name: 'ops-ha-gs',
          role: null,
          userId: null,
        },
      ],
    });
  });

  it('creates a group Channel with repeatable --agent and --user options', async () => {
    create.mockResolvedValue({
      data: {
        channel: {
          displayTitle: 'release-war-room',
          id: 'chn_NewGroup0001',
          projectId: 'pro_1',
          title: 'release-war-room',
        },
        member: { id: 'mem-owner' },
      },
      success: true,
    });

    await run([
      'channel',
      'create',
      '--title',
      'release-war-room',
      '--agent',
      'agt_1',
      '--agent',
      'agt_2',
      '--agent',
      'agt_1',
      '--user',
      'usr_2',
      '--project',
      'pro_1',
      '--join-project',
      '--json',
    ]);

    expect(create).toHaveBeenCalledWith({
      agents: [{ agentId: 'agt_1' }, { agentId: 'agt_2' }],
      joinProject: true,
      projectId: 'pro_1',
      title: 'release-war-room',
      userIds: ['usr_2'],
    });
    expect(output).toHaveBeenCalledWith({
      agentIds: ['agt_1', 'agt_2'],
      id: 'chn_NewGroup0001',
      projectId: 'pro_1',
      reference: '<#chn_NewGroup0001>',
      title: 'release-war-room',
      userIds: ['usr_2'],
    });
  });

  it('adds an Agent to a group Channel and rejects --cwd without --device', async () => {
    addAgent.mockResolvedValue({
      data: { agentId: 'agt_ops', id: 'mem-agent', name: 'ops-ha-gs', status: 'active' },
      success: true,
    });

    await run([
      'channel',
      'add-agent',
      'chn_S5ezZpbeYwXZ',
      '--agent',
      'agt_ops',
      '--name',
      'ops-ha-gs',
      '--description',
      'HA ops',
      '--device',
      'dev-1',
      '--cwd',
      '/repo',
      '--join-project',
      '--json',
    ]);

    expect(addAgent).toHaveBeenCalledWith({
      agent: {
        agentId: 'agt_ops',
        description: 'HA ops',
        deviceId: 'dev-1',
        name: 'ops-ha-gs',
        workingDirectory: '/repo',
      },
      channelId: 'chn_S5ezZpbeYwXZ',
      joinProject: true,
    });
    expect(output).toHaveBeenCalledWith({
      agentId: 'agt_ops',
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: 'mem-agent',
      name: 'ops-ha-gs',
      status: 'active',
    });

    addAgent.mockClear();
    await expect(
      run(['channel', 'add-agent', 'chn_S5ezZpbeYwXZ', '--agent', 'agt_ops', '--cwd', '/repo']),
    ).rejects.toThrow('--cwd requires --device');
    expect(addAgent).not.toHaveBeenCalled();
  });

  it('removes a member directly by --member, or resolves active --agent / --user via detail', async () => {
    removeMember.mockResolvedValue({ success: true });

    await run([
      'channel',
      'remove-member',
      'chn_S5ezZpbeYwXZ',
      '--member',
      '00000000-0000-4000-8000-000000000001',
      '--json',
    ]);
    expect(detail).not.toHaveBeenCalled();
    expect(removeMember).toHaveBeenLastCalledWith({
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: '00000000-0000-4000-8000-000000000001',
    });
    expect(output).toHaveBeenLastCalledWith({
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: '00000000-0000-4000-8000-000000000001',
      removed: true,
    });

    detail.mockResolvedValue({
      data: {
        channel: { displayTitle: 'market', id: 'chn_S5ezZpbeYwXZ' },
        members: [
          {
            actorType: 'agent',
            agentId: 'agt_ops',
            id: '00000000-0000-4000-8000-000000000002',
            status: 'active',
          },
          {
            actorType: 'user',
            id: '00000000-0000-4000-8000-000000000003',
            status: 'active',
            userId: 'usr_colleague',
          },
        ],
      },
    });

    await run(['channel', 'remove-member', 'chn_S5ezZpbeYwXZ', '--agent', 'agt_ops', '--json']);
    expect(removeMember).toHaveBeenLastCalledWith({
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: '00000000-0000-4000-8000-000000000002',
    });
    expect(output).toHaveBeenLastCalledWith({
      agentId: 'agt_ops',
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: '00000000-0000-4000-8000-000000000002',
      removed: true,
    });

    await run([
      'channel',
      'remove-member',
      'chn_S5ezZpbeYwXZ',
      '--user',
      'usr_colleague',
      '--json',
    ]);
    expect(removeMember).toHaveBeenLastCalledWith({
      channelId: 'chn_S5ezZpbeYwXZ',
      memberId: '00000000-0000-4000-8000-000000000003',
    });

    removeMember.mockClear();
    await expect(run(['channel', 'remove-member', 'chn_S5ezZpbeYwXZ'])).rejects.toThrow(
      'Pass exactly one',
    );
    await expect(
      run([
        'channel',
        'remove-member',
        'chn_S5ezZpbeYwXZ',
        '--member',
        '00000000-0000-4000-8000-000000000001',
        '--agent',
        'agt_ops',
      ]),
    ).rejects.toThrow('Pass exactly one');
    await expect(
      run(['channel', 'remove-member', 'chn_S5ezZpbeYwXZ', '--agent', 'agt_missing']),
    ).rejects.toThrow('Active agent agt_missing not found');
    expect(removeMember).not.toHaveBeenCalled();
  });

  it('opens a direct Channel with an Agent and fails clearly when unavailable', async () => {
    openDirect.mockResolvedValueOnce({ data: 'chn_Direct000001', success: true });
    await run(['channel', 'open-direct', 'agt_ops', '--json']);
    expect(openDirect).toHaveBeenCalledWith({ agentId: 'agt_ops', direct: true });
    expect(output).toHaveBeenCalledWith({
      agentId: 'agt_ops',
      channelId: 'chn_Direct000001',
      reference: '<#chn_Direct000001>',
    });

    openDirect.mockResolvedValueOnce({ data: null, success: true });
    await expect(run(['channel', 'open-direct', 'agt_bad'])).rejects.toThrow(
      'Direct conversation with agent agt_bad could not be opened',
    );
  });
});
