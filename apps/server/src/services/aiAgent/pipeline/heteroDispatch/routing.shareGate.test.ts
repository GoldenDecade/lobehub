import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveHeteroRouting } from './routing';

const { getScopedOnlineDevices } = vi.hoisted(() => ({
  getScopedOnlineDevices: vi.fn(),
}));

vi.mock('@/server/services/deviceGateway/managedDeviceWake', () => ({
  findWakeableManagedDevices: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/server/services/deviceGateway/scopedDevices', () => ({
  getScopedOnlineDevices,
}));

const deps = { db: {}, resolveDeviceWorkspaceId: vi.fn(), userId: 'creator' } as any;
const input = {
  canManageAgent: false,
  heteroType: 'claude-code',
  isPublicWorkspaceAgent: false,
} as any;
// No device is bound: the only place left for a Claude Code run is the sandbox.
const agentConfig = { agencyConfig: { executionTarget: 'sandbox' }, userId: 'creator' } as any;

describe('resolveHeteroRouting — share visitor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getScopedOnlineDevices.mockResolvedValue([]);
    deps.resolveDeviceWorkspaceId.mockResolvedValue(undefined);
  });

  it('routes a deviceless Claude Code agent to the cloud sandbox without a share gate', async () => {
    const routing = await resolveHeteroRouting(deps, { agentConfig, canUseDevice: true }, input);

    expect(routing.deviceHeteroPlan?.kind).toBe('sandbox');
  });

  it('never resolves to the cloud sandbox for a share visitor', async () => {
    const routing = await resolveHeteroRouting(
      deps,
      { agentConfig, canUseDevice: true, shareGate: { canUseDevice: true } as any },
      input,
    );

    expect(routing.deviceHeteroPlan?.kind).not.toBe('sandbox');
  });
});

describe('resolveHeteroRouting — sole online device fallback for unbound hetero agents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getScopedOnlineDevices.mockResolvedValue([]);
    deps.resolveDeviceWorkspaceId.mockResolvedValue(undefined);
  });

  it.each(['claude-code', 'codex', 'deepseek-harness', 'codebuddy'] as const)(
    'routes an unbound %s agent to the sole online device instead of sandbox/unrouted',
    async (heteroType) => {
      getScopedOnlineDevices.mockResolvedValue([
        { deviceId: 'desktop-win-1', online: true },
        { deviceId: 'old-laptop', online: false },
      ]);
      const routing = await resolveHeteroRouting(
        deps,
        {
          agentConfig: {
            agencyConfig: { heterogeneousProvider: { type: heteroType } },
            userId: 'creator',
          } as any,
          canUseDevice: true,
        },
        { ...input, heteroType },
      );

      expect(routing.deviceHeteroPlan).toEqual({
        deviceId: 'desktop-win-1',
        kind: 'device',
        target: 'device',
      });
      expect(routing.cliDeviceId).toBe('desktop-win-1');
    },
  );

  it('routes an unbound remote platform agent (openclaw) to the sole online device', async () => {
    getScopedOnlineDevices.mockResolvedValue([{ deviceId: 'desktop-win-1', online: true }]);
    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: {
          agencyConfig: { heterogeneousProvider: { type: 'openclaw' } },
          userId: 'creator',
        } as any,
        canUseDevice: true,
      },
      { ...input, heteroType: 'openclaw' },
    );

    expect(routing.remoteDeviceId).toBe('desktop-win-1');
  });

  it('does not override an explicit executionTarget=sandbox even when one device is online', async () => {
    getScopedOnlineDevices.mockResolvedValue([{ deviceId: 'desktop-win-1', online: true }]);
    const routing = await resolveHeteroRouting(deps, { agentConfig, canUseDevice: true }, input);

    expect(routing.deviceHeteroPlan).toEqual({ kind: 'sandbox', target: 'sandbox' });
    expect(getScopedOnlineDevices).not.toHaveBeenCalled();
  });

  it('does not guess when multiple devices are online simultaneously', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'desktop-1', online: true },
      { deviceId: 'desktop-2', online: true },
    ]);
    const dshRouting = await resolveHeteroRouting(
      deps,
      {
        agentConfig: {
          agencyConfig: { heterogeneousProvider: { type: 'deepseek-harness' } },
          userId: 'creator',
        } as any,
        canUseDevice: true,
      },
      { ...input, heteroType: 'deepseek-harness' },
    );

    expect(dshRouting.cliDeviceId).toBeUndefined();
    expect(dshRouting.deviceHeteroPlan?.kind).not.toBe('device');
  });

  it('never routes a share visitor to an unbound sole online device', async () => {
    getScopedOnlineDevices.mockResolvedValue([{ deviceId: 'desktop-win-1', online: true }]);
    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: {
          agencyConfig: { heterogeneousProvider: { type: 'claude-code' } },
          userId: 'creator',
        } as any,
        canUseDevice: true,
        shareGate: { canUseDevice: true } as any,
      },
      input,
    );

    expect(routing.cliDeviceId).toBeUndefined();
    expect(getScopedOnlineDevices).not.toHaveBeenCalled();
  });
});

describe('resolveHeteroRouting — executionTarget=auto online device routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getScopedOnlineDevices.mockResolvedValue([]);
    deps.resolveDeviceWorkspaceId.mockResolvedValue(undefined);
  });

  const autoAgentConfig = (extra?: Record<string, unknown>) =>
    ({
      agencyConfig: {
        boundDeviceId: null,
        executionTarget: 'auto',
        heterogeneousProvider: { type: 'antigravity' },
        ...extra,
      },
      userId: 'creator',
    }) as any;

  it('routes to the sending desktop (sourceDeviceId) even when multiple devices are online', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-gs', lastSeen: '2026-12-21T05:00:00Z', online: true, ownedByCaller: true },
      { deviceId: 'mac-home', lastSeen: '2026-12-21T01:00:00Z', online: true, ownedByCaller: true },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: autoAgentConfig(),
        canUseDevice: true,
        userMessageMetadata: { sourceDevice: { id: 'mac-home' } } as any,
      },
      { ...input, heteroType: 'antigravity' },
    );

    expect(routing.deviceHeteroPlan).toEqual({
      deviceId: 'mac-home',
      kind: 'device',
      target: 'device',
    });
    expect(routing.cliDeviceId).toBe('mac-home');
  });

  it('routes to the sole online device when triggered without sourceDeviceId', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-gs', lastSeen: '2026-12-21T05:00:00Z', online: false, ownedByCaller: true },
      { deviceId: 'mac-home', lastSeen: '2026-12-21T01:00:00Z', online: true, ownedByCaller: true },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      { agentConfig: autoAgentConfig(), canUseDevice: true },
      { ...input, heteroType: 'antigravity' },
    );

    expect(routing.cliDeviceId).toBe('mac-home');
    expect(routing.deviceHeteroPlan?.kind).toBe('device');
  });

  it('prefers online devices configured in workingDirByDevice and picks the most recently active one', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      {
        deviceId: 'other-mac',
        lastSeen: '2026-12-21T08:00:00Z',
        online: true,
        ownedByCaller: true,
      },
      {
        deviceId: 'mac-home',
        lastSeen: '2026-12-21T02:00:00Z',
        online: true,
        ownedByCaller: true,
      },
      {
        deviceId: 'mac-gs',
        lastSeen: '2026-12-21T06:00:00Z',
        online: true,
        ownedByCaller: true,
      },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: autoAgentConfig({
          workingDirByDevice: {
            'mac-gs': { path: '/Users/me/meta-team' },
            'mac-home': { path: '/Users/me/meta-team' },
            'other-mac': null,
          },
        }),
        canUseDevice: true,
      },
      { ...input, heteroType: 'antigravity' },
    );

    expect(routing.cliDeviceId).toBe('mac-gs');
  });

  it('prefers caller-owned devices over shared workspace machines', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      {
        deviceId: 'colleague-mac',
        lastSeen: '2026-12-21T09:00:00Z',
        online: true,
        ownedByCaller: false,
      },
      {
        deviceId: 'my-mac',
        lastSeen: '2026-12-21T03:00:00Z',
        online: true,
        ownedByCaller: true,
      },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      { agentConfig: autoAgentConfig(), canUseDevice: true },
      { ...input, heteroType: 'codex' },
    );

    expect(routing.cliDeviceId).toBe('my-mac');
  });

  it('respects an explicit requestedDeviceId over auto selection', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-gs', lastSeen: '2026-12-21T06:00:00Z', online: true, ownedByCaller: true },
      { deviceId: 'mac-home', lastSeen: '2026-12-21T01:00:00Z', online: true, ownedByCaller: true },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: autoAgentConfig(),
        canUseDevice: true,
        userMessageMetadata: { sourceDevice: { id: 'mac-gs' } } as any,
      },
      { ...input, heteroType: 'antigravity', requestedDeviceId: 'mac-home' },
    );

    expect(routing.cliDeviceId).toBe('mac-home');
    expect(getScopedOnlineDevices).not.toHaveBeenCalled();
  });

  it('leaves auto unrouted when zero devices are online', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-gs', lastSeen: '2026-12-21T06:00:00Z', online: false, ownedByCaller: true },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      { agentConfig: autoAgentConfig(), canUseDevice: true },
      { ...input, heteroType: 'antigravity' },
    );

    expect(routing.cliDeviceId).toBeUndefined();
    expect(routing.deviceHeteroPlan).toEqual({
      kind: 'device-unrouted',
      reason: 'no-bound-device',
      target: 'auto',
    });
  });

  it('never auto-routes a share visitor or a caller without device access', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-gs', lastSeen: '2026-12-21T06:00:00Z', online: true, ownedByCaller: true },
    ]);

    const shareRouting = await resolveHeteroRouting(
      deps,
      {
        agentConfig: autoAgentConfig(),
        canUseDevice: true,
        shareGate: { canUseDevice: true } as any,
      },
      { ...input, heteroType: 'antigravity' },
    );
    expect(shareRouting.cliDeviceId).toBeUndefined();

    const deniedRouting = await resolveHeteroRouting(
      deps,
      { agentConfig: autoAgentConfig(), canUseDevice: false },
      { ...input, heteroType: 'antigravity' },
    );
    expect(deniedRouting.cliDeviceId).toBeUndefined();
    expect(getScopedOnlineDevices).not.toHaveBeenCalled();
  });

  it('auto-routes remote platform agents (openclaw) with executionTarget=auto', async () => {
    getScopedOnlineDevices.mockResolvedValue([
      { deviceId: 'mac-home', lastSeen: '2026-12-21T05:00:00Z', online: true, ownedByCaller: true },
    ]);

    const routing = await resolveHeteroRouting(
      deps,
      {
        agentConfig: autoAgentConfig({ heterogeneousProvider: { type: 'openclaw' } }),
        canUseDevice: true,
      },
      { ...input, heteroType: 'openclaw' },
    );

    expect(routing.remoteDeviceId).toBe('mac-home');
  });
});
