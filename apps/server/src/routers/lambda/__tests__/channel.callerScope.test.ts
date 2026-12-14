// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCallerFactory } from '@/libs/trpc/lambda';
import { trpc } from '@/libs/trpc/lambda/init';

vi.mock('@/database/core/db-adaptor', () => ({
  getServerDB: vi.fn(() => ({})),
}));

vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async (importOriginal) => {
  const { authedProcedure } = await import('@/libs/trpc/lambda');
  return { ...(await importOriginal<object>()), wsExternalCompatProcedure: authedProcedure };
});

vi.mock('@/server/featureFlags', () => ({
  getServerFeatureFlagsStateFromRuntimeConfig: vi.fn(async () => ({ enableChannels: true })),
}));

const service = vi.hoisted(() => ({
  addAgent: vi.fn(),
  addUser: vi.fn(),
  create: vi.fn(),
  detail: vi.fn(),
  openDirect: vi.fn(),
  remove: vi.fn(),
  removeMember: vi.fn(),
  repository: {
    list: vi.fn(),
  },
  send: vi.fn(),
}));

vi.mock('@/server/services/heterogeneousAgent/callerToken', () => ({
  HeteroCallerTokenError: class extends Error {
    status: 401 | 403 = 403;
  },
  authorizeHeteroCallerToken: vi.fn(async ({ claims }: { claims: { sub: string } }) => ({
    operationId: 'op-1',
    userId: claims.sub,
  })),
}));

vi.mock('@/server/services/channel/ChannelService', () => ({
  ChannelService: vi.fn(function () {
    return service;
  }),
}));

const { channelRouter } = await import('../channel');

const callerToken = {
  aud: 'urn:lobehub:hetero-operation',
  capabilities: ['caller:act', 'hetero:ingest', 'hetero:finish'],
  exp: 2,
  iat: 1,
  iss: 'urn:lobehub:internal',
  jti: 'jti-1',
  operation_id: 'op-1',
  purpose: 'hetero-operation',
  sub: 'user-1',
};

/**
 * Mounted under `channel` so `oidcAuth` + `apiKeyScopeGuard` evaluate the real `channel.*` paths
 * with the scopes an agent run's `caller:act` token carries.
 */
const agentRunCaller = (ctx: Record<string, unknown> = {}) =>
  createCallerFactory(trpc.router({ channel: channelRouter }))({
    oidcAuth: callerToken,
    ...ctx,
  } as never).channel;

const restrictedKeyCaller = () =>
  createCallerFactory(trpc.router({ channel: channelRouter }))({
    apiKeyScopes: ['agent:write', 'chat:write', 'workspace:write'],
    userId: 'user-1',
  } as never).channel;

const channelId = 'chn_S5ezZpbeYwXZ';
const memberId = '00000000-0000-4000-8000-000000000001';

describe('channel router with agent run caller scopes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service.repository.list.mockResolvedValue([{ displayTitle: 'market', id: channelId }]);
    service.detail.mockResolvedValue({
      channel: { displayTitle: 'market', id: channelId },
      members: [],
    });
    service.create.mockResolvedValue({
      channel: { displayTitle: 'ops', id: channelId },
      member: { id: memberId },
    });
    service.addAgent.mockResolvedValue({
      agentId: 'agt_1',
      id: memberId,
      name: 'ops-ha-gs',
      status: 'active',
    });
    service.openDirect.mockResolvedValue({ channel: { id: 'chn_Direct000001' } });
    service.removeMember.mockResolvedValue(undefined);
  });

  it('allows listing, creating, adding agents, opening direct channels and removing members', async () => {
    const caller = agentRunCaller();

    await expect(caller.list()).resolves.toEqual({
      data: [{ displayTitle: 'market', id: channelId }],
      success: true,
    });
    await expect(caller.detail({ channelId, limit: 1 })).resolves.toMatchObject({
      data: { channel: { id: channelId } },
      success: true,
    });
    await expect(
      caller.create({ agents: [{ agentId: 'agt_1' }], title: 'ops' }),
    ).resolves.toMatchObject({
      data: { channel: { id: channelId } },
      success: true,
    });
    await expect(
      caller.addAgent({ agent: { agentId: 'agt_1' }, channelId }),
    ).resolves.toMatchObject({
      data: { agentId: 'agt_1', id: memberId },
      success: true,
    });
    await expect(caller.openDirect({ agentId: 'agt_1', direct: true })).resolves.toEqual({
      data: 'chn_Direct000001',
      success: true,
    });
    await expect(caller.removeMember({ channelId, memberId })).resolves.toEqual({ success: true });
  });

  it('still refuses impersonated sends, channel deletion and user invites', async () => {
    const caller = agentRunCaller();

    await expect(
      caller.send({ channelId, content: 'hi', requestKey: 'req-1' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.remove({ channelId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.addUser({ channelId, userId: 'user-2' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(service.send).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
    expect(service.addUser).not.toHaveBeenCalled();
  });

  it('keeps every channel management procedure closed to restricted API keys', async () => {
    const caller = restrictedKeyCaller();

    await expect(caller.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.detail({ channelId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.create({ title: 'ops' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.addAgent({ agent: { agentId: 'agt_1' }, channelId })).rejects.toMatchObject(
      { code: 'FORBIDDEN' },
    );
    await expect(caller.openDirect({ agentId: 'agt_1', direct: true })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(caller.removeMember({ channelId, memberId })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
