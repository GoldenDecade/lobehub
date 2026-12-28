import { isExternalAgentType } from '@lobechat/heterogeneous-agents';
import { sortDevicesByActivity } from '@lobechat/types';
import pMap from 'p-map';

import { resolveExecutionPlan, resolveWorkspaceScoped } from '@/helpers/executionTarget';
import { findWakeableManagedDevices } from '@/server/services/deviceGateway/managedDeviceWake';
import { getScopedOnlineDevices } from '@/server/services/deviceGateway/scopedDevices';

import { supportsCloudHeterogeneousSandbox } from '../../helpers/heteroErrors';
import type { ExecRunContext } from '../../types';
import type { HeteroDispatchDeps, HeteroDispatchInput } from './types';

/**
 * Legacy desktop-connected agents created before `ConnectAgent` persisted
 * `boundDeviceId` / `executionTarget` store only `{ heterogeneousProvider }`.
 * On server-dispatched runs (Channels, group conversations, web) with no
 * explicit target or device pin, route to the caller's sole online device
 * rather than falling back to cloud sandbox or failing with "No bound device".
 * Never guesses across multiple online devices, never overrides explicit
 * `sandbox`/`none`/`device`/`local`/`auto`, and never applies to share visitors.
 */
const resolveSoleOnlineUnboundDevice = async (
  deps: Pick<HeteroDispatchDeps, 'db' | 'userId' | 'workspaceId'>,
  params: {
    agencyConfig?: ExecRunContext['agentConfig']['agencyConfig'];
    canUseDevice: boolean;
    localDeviceId?: string;
    requestedDeviceId?: string;
    shareGate?: ExecRunContext['shareGate'];
  },
): Promise<string | undefined> => {
  if (
    params.shareGate ||
    !params.canUseDevice ||
    params.requestedDeviceId ||
    params.localDeviceId ||
    params.agencyConfig?.executionTarget !== undefined ||
    params.agencyConfig?.boundDeviceId ||
    params.agencyConfig?.executionTargetSelectionPolicy === 'fixed'
  ) {
    return undefined;
  }

  const scopes = deps.workspaceId ? [deps.workspaceId, undefined] : [undefined];
  const pools = await pMap(
    scopes,
    (scope) => getScopedOnlineDevices(deps.db, deps.userId, scope).catch(() => []),
    { concurrency: 2 },
  );
  const onlineIds = new Set<string>();
  for (const devices of pools) {
    for (const device of devices) {
      if (device.online) onlineIds.add(device.deviceId);
    }
  }
  return onlineIds.size === 1 ? [...onlineIds][0] : undefined;
};

/**
 * Auto-route a heterogeneous agent with explicit `executionTarget: 'auto'` to
 * an online device when no explicit `requestedDeviceId` was supplied.
 *
 * Unlike built-in agents (which can start unrouted and call `remote-device`
 * mid-turn), a hetero CLI or external agent must pick a host device before it
 * can spawn. Precedence across multi-machine setups:
 * 1. The sending desktop (`sourceDeviceId` / `localDeviceId`), while online.
 * 2. The sole online device when only one is connected.
 * 3. With multiple online devices and no sending-device hint (web, CLI,
 *    Channel, agent-to-agent dispatch): narrow to devices configured in
 *    `agencyConfig.workingDirByDevice` (when any are online), prefer
 *    caller-owned devices over shared workspace machines, and pick the most
 *    recently active device.
 *
 * Never overrides explicit `requestedDeviceId`, `fixed` policy, or other
 * targets, and never runs for share visitors or senders without device access.
 */
const resolveAutoOnlineDevice = async (
  deps: Pick<HeteroDispatchDeps, 'db' | 'userId' | 'workspaceId'>,
  params: {
    agencyConfig?: ExecRunContext['agentConfig']['agencyConfig'];
    canUseDevice: boolean;
    localDeviceId?: string;
    requestedDeviceId?: string;
    shareGate?: ExecRunContext['shareGate'];
    sourceDeviceId?: string;
  },
): Promise<string | undefined> => {
  if (
    params.shareGate ||
    !params.canUseDevice ||
    params.requestedDeviceId ||
    params.agencyConfig?.executionTarget !== 'auto' ||
    params.agencyConfig?.executionTargetSelectionPolicy === 'fixed'
  ) {
    return undefined;
  }

  const scopes = deps.workspaceId ? [deps.workspaceId, undefined] : [undefined];
  const pools = await pMap(
    scopes,
    (scope) => getScopedOnlineDevices(deps.db, deps.userId, scope).catch(() => []),
    { concurrency: 2 },
  );

  const seen = new Set<string>();
  const onlineDevices: Awaited<ReturnType<typeof getScopedOnlineDevices>> = [];
  for (const devices of pools) {
    for (const device of devices) {
      if (!device.online || seen.has(device.deviceId)) continue;
      seen.add(device.deviceId);
      onlineDevices.push(device);
    }
  }
  if (onlineDevices.length === 0) return undefined;

  const preferredSourceId = params.sourceDeviceId || params.localDeviceId;
  if (preferredSourceId && seen.has(preferredSourceId)) return preferredSourceId;

  if (onlineDevices.length === 1) return onlineDevices[0].deviceId;

  const sorted = sortDevicesByActivity(onlineDevices);
  const workingDirByDevice = params.agencyConfig?.workingDirByDevice;
  const configuredOnline =
    workingDirByDevice && typeof workingDirByDevice === 'object'
      ? sorted.filter((device) => {
          const entry = workingDirByDevice[device.deviceId];
          return entry !== null && entry !== undefined;
        })
      : [];
  const candidates = configuredOnline.length > 0 ? configuredOnline : sorted;
  const ownCandidates = candidates.filter((device) => device.ownedByCaller !== false);

  return (ownCandidates.length > 0 ? ownCandidates : candidates)[0]?.deviceId;
};

/**
 * Where a hetero run goes: the platform device of a remote agent, or the
 * execution plan of a local CLI agent with the device it names. Reads only
 * the request and the device registry — never the prepared run — so it runs
 * alongside `prepareHeteroRun`.
 */
export const resolveHeteroRouting = async (
  deps: HeteroDispatchDeps,
  ctx: Pick<ExecRunContext, 'agentConfig' | 'canUseDevice' | 'shareGate'> &
    Partial<Pick<ExecRunContext, 'topicId' | 'userMessageMetadata'>>,
  input: Pick<
    HeteroDispatchInput,
    | 'builtinTools'
    | 'callerTools'
    | 'canManageAgent'
    | 'effectiveRequestedDeviceId'
    | 'heteroType'
    | 'isPublicWorkspaceAgent'
    | 'localDeviceId'
    | 'memberDeviceOverride'
    | 'requestTrigger'
    | 'requestedDeviceId'
  >,
) => {
  const { agentConfig, canUseDevice, shareGate } = ctx;
  const {
    canManageAgent,
    effectiveRequestedDeviceId,
    heteroType,
    isPublicWorkspaceAgent,
    localDeviceId,
    memberDeviceOverride,
    requestTrigger,
    requestedDeviceId,
  } = input;
  const isRemoteHetero = isExternalAgentType(heteroType);

  const effectiveRequestDeviceId = isRemoteHetero ? effectiveRequestedDeviceId : requestedDeviceId;
  const soleOnlineDeviceId = await resolveSoleOnlineUnboundDevice(deps, {
    agencyConfig: agentConfig.agencyConfig,
    canUseDevice,
    localDeviceId,
    requestedDeviceId: effectiveRequestDeviceId,
    shareGate,
  });
  const autoOnlineDeviceId = soleOnlineDeviceId
    ? undefined
    : await resolveAutoOnlineDevice(deps, {
        agencyConfig: agentConfig.agencyConfig,
        canUseDevice,
        localDeviceId,
        requestedDeviceId: effectiveRequestDeviceId,
        shareGate,
        sourceDeviceId: ctx.userMessageMetadata?.sourceDevice?.id,
      });
  const resolvedFallbackDeviceId = soleOnlineDeviceId ?? autoOnlineDeviceId;
  const effectiveAgencyConfig = resolvedFallbackDeviceId
    ? {
        ...agentConfig.agencyConfig,
        boundDeviceId: resolvedFallbackDeviceId,
        executionTarget: (isRemoteHetero || autoOnlineDeviceId ? 'device' : 'local') as
          'device' | 'local',
      }
    : agentConfig.agencyConfig;

  const platformPlan = isRemoteHetero
    ? resolveExecutionPlan({
        agencyConfig: effectiveAgencyConfig,
        canUseDevice,
        clientExecutionAvailable: Boolean(localDeviceId),
        isHetero: true,
        localDeviceId,
        requestedDeviceId: effectiveRequestedDeviceId,
        sandboxExecutionAvailable: false,
        trigger: requestTrigger,
        workspaceScoped: resolveWorkspaceScoped(
          isPublicWorkspaceAgent && !canManageAgent,
          memberDeviceOverride,
        ),
      })
    : undefined;
  const remoteDeviceId = platformPlan?.kind === 'device' ? platformPlan.deviceId : undefined;
  const remoteDeviceWorkspaceId = remoteDeviceId
    ? await deps.resolveDeviceWorkspaceId(remoteDeviceId)
    : undefined;
  const usesCallersPersonalDevice =
    platformPlan?.kind === 'device' &&
    !remoteDeviceWorkspaceId &&
    (effectiveRequestedDeviceId === remoteDeviceId ||
      resolvedFallbackDeviceId === remoteDeviceId ||
      (platformPlan.target === 'local' &&
        effectiveAgencyConfig?.executionTargetSelectionPolicy !== 'fixed') ||
      (!canManageAgent && memberDeviceOverride?.boundDeviceId === remoteDeviceId));
  const remoteDeviceUserId = usesCallersPersonalDevice
    ? deps.userId
    : (agentConfig.userId ?? deps.userId);

  // Resolve CLI-device routing before persisting the marker. Cancellation
  // must address the same device even though local CLI agents use a different
  // dispatch transport from notify-based external agents.
  // A bound managed cloud device that is offline resolves to
  // `device-wakeable`: it is woken and the dispatch waits for it.
  const wakeableCliDevices =
    !isRemoteHetero && canUseDevice
      ? await findWakeableManagedDevices(
          { db: deps.db, userId: deps.userId, workspaceId: deps.workspaceId },
          [requestedDeviceId, effectiveAgencyConfig?.boundDeviceId],
        )
      : [];
  const cliPlanParams = {
    agencyConfig: effectiveAgencyConfig,
    clientExecutionAvailable: false,
    isHetero: true,
    requestedDeviceId,
    // A share visitor's run never falls back to the cloud sandbox: it would
    // hold the creator's credentials in a box the visitor's prompt controls.
    // Nor does a run with caller tools: the sandbox runner cannot mount them.
    // Codex there runs on the ChatGPT login kept for `deps.userId`, whose token
    // works outside of LobeHub too, so a sender who may not use their devices
    // (e.g. a stranger writing to the bot) does not get to prompt it either.
    sandboxExecutionAvailable:
      !shareGate &&
      !input.callerTools?.length &&
      input.builtinTools !== 'none' &&
      supportsCloudHeterogeneousSandbox(heteroType) &&
      (heteroType !== 'codex' || canUseDevice),
    trigger: requestTrigger,
    wakeableDeviceIds: wakeableCliDevices.map((device) => device.deviceId),
  };
  const deviceHeteroPlan = !isRemoteHetero
    ? resolveExecutionPlan({ ...cliPlanParams, canUseDevice })
    : undefined;
  const cliDeviceId =
    deviceHeteroPlan?.kind === 'device' || deviceHeteroPlan?.kind === 'device-wakeable'
      ? deviceHeteroPlan.deviceId
      : undefined;
  // Whether the sandbox is a fallback for a sender denied the agent's device:
  // with access the same request would have routed to a device. Lets a failed
  // sandbox run tell the sender why it ran there instead.
  const deviceAccessDenied =
    deviceHeteroPlan?.kind === 'sandbox' &&
    !canUseDevice &&
    ['device', 'device-wakeable'].includes(
      resolveExecutionPlan({ ...cliPlanParams, canUseDevice: true }).kind,
    );
  const cliDeviceWorkspaceId = cliDeviceId
    ? await deps.resolveDeviceWorkspaceId(cliDeviceId)
    : undefined;

  return {
    cliDeviceId,
    cliDeviceWorkspaceId,
    deviceAccessDenied,
    deviceHeteroPlan,
    remoteDeviceId,
    remoteDeviceUserId,
    remoteDeviceWorkspaceId,
    wakeableCliDevices,
  };
};
