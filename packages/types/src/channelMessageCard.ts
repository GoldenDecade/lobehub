import { surfacesToText, toSurfaceRecords } from '@lobehub/a2ui/records';
import type { A2uiSurfaceRecord } from '@lobehub/a2ui/types';

import type { ChannelMemberGrantStatus, ChannelMessageMetadata } from './channel';
import type { DeviceGrantScope } from './deviceGrant';

/**
 * `metadata.deviceGrant` of the message an Agent posts in its direct conversation with a device
 * owner when someone asks to run it on their private device in a Channel. Only `grantId` is
 * authoritative; the rest is the server's snapshot at request time, so the card reads without
 * the Channel.
 */
export interface ChannelDeviceGrantRequest {
  agentName: string | null;
  channelId: string;
  channelTitle: string;
  deviceId: string;
  deviceName: string | null;
  grantId: string;
  requesterName: string | null;
  requesterUserId: string | null;
  workingDirectory: string;
}

/** A request card as its reader sees it: `expired` once the grant was replaced or removed. */
export type ChannelDeviceGrantCard = ChannelDeviceGrantRequest & {
  /** When a scoped per-person grant ends; null or absent means until revoked. */
  expiresAt?: Date | null;
  /** Which scope was approved; `everyone` is the Channel-wide grant in `channel_member_grants`. */
  scope?: DeviceGrantScope | 'everyone';
  status: ChannelMemberGrantStatus | 'expired';
};

/** `metadata.deviceGrant` of a device request card, or undefined for anything else. */
export const channelMessageDeviceGrant = (
  metadata: ChannelMessageMetadata | null | undefined,
): ChannelDeviceGrantRequest | undefined => {
  const request = metadata?.deviceGrant as Partial<ChannelDeviceGrantRequest> | undefined;
  return typeof request?.grantId === 'string' &&
    typeof request.channelId === 'string' &&
    typeof request.deviceId === 'string' &&
    typeof request.workingDirectory === 'string'
    ? {
        agentName: request.agentName ?? null,
        channelId: request.channelId,
        channelTitle: request.channelTitle ?? '',
        deviceId: request.deviceId,
        deviceName: request.deviceName ?? null,
        grantId: request.grantId,
        requesterName: request.requesterName ?? null,
        requesterUserId: request.requesterUserId ?? null,
        workingDirectory: request.workingDirectory,
      }
    : undefined;
};

/**
 * The stored text of a request card, for every reader that does not render the card: list
 * previews, notifications and the Agent itself. Clients that render cards localize their own.
 */
export const deviceGrantRequestText = (request: ChannelDeviceGrantRequest) =>
  `[Device request] ${request.requesterName || 'A member'} asks to run ${
    request.agentName || 'this Agent'
  } in "${request.channelTitle}" on ${request.deviceName || request.deviceId} (${
    request.workingDirectory
  }).`;

/**
 * `metadata.deviceExecRequest` of the message an Agent posts in its direct conversation with a
 * device's enroller when its run is refused `lh device exec` there for want of a grant. Only
 * `requestId` (a `device_exec_grants` row) is authoritative; the rest is the server's snapshot at
 * request time, so the card reads without the run. Decided with `device.decideDeviceExec`.
 */
export interface ChannelDeviceExecRequest {
  /** The Agent whose run asked, when the request came from one. */
  agentId?: string | null;
  /** The Agent whose run asked. */
  agentName: string | null;
  /** The Channel the run started in, when it came from a Channel job. */
  channelId?: string | null;
  /** Display title of the Channel the run started in, when applicable. */
  channelTitle?: string | null;
  /** The command the run wanted to execute, cut to a short preview. */
  command: string | null;
  deviceId: string;
  deviceName: string | null;
  /** The agent run that asked, when the request came from one. */
  operationId?: string | null;
  requesterName: string | null;
  requesterUserId: string;
  requestId: string;
  /** The workspace the device belongs to; the decision is made in it. */
  workspaceId: string;
}

/**
 * An exec request card as its reader sees it. `approved` carries the grant's expiry and scope;
 * `expired` once the request was withdrawn, a `once` grant was spent, or the grant ended.
 */
export type ChannelDeviceExecRequestCard = ChannelDeviceExecRequest & {
  expiresAt: Date | null;
  lastUsedAt?: Date | null;
  scope?: DeviceGrantScope;
  status: 'approved' | 'expired' | 'pending' | 'rejected';
};

/**
 * Where a connector an Agent asks for comes from. Catalog sources (`lobehub`, `composio`,
 * `official`) connect through the flow the catalog owns; `custom` is an MCP server outside the
 * catalogs, connected by its URL.
 */
export type ChannelConnectorSource = 'composio' | 'custom' | 'lobehub' | 'official';

/**
 * `metadata.connector` of the card an Agent posts in its own conversation to ask the person to
 * connect a connector it needs; the person connects in place. Only the reader's own connectors
 * decide whether it shows as connected, so the card is a request, never a status.
 */
export interface ChannelConnectorRequest {
  /** The Agent that asked; it uses the connector once the reader connects it. */
  agentId: string;
  /** How a `custom` server authorizes; null for catalog sources, which own their flow. */
  auth: 'none' | 'oauth' | null;
  identifier: string;
  /** Display name; the catalog's label for catalog sources. */
  name: string;
  /** Why the Agent needs it, in its own words; null when it gave none. */
  reason: string | null;
  source: ChannelConnectorSource;
  /** The MCP server of a `custom` connector; null for catalog sources. */
  url: string | null;
}

const CONNECTOR_SOURCES = new Set<ChannelConnectorSource>([
  'composio',
  'custom',
  'lobehub',
  'official',
]);

/** `metadata.connector` of a connector request card, or undefined for anything else. */
export const channelMessageConnector = (
  metadata: ChannelMessageMetadata | null | undefined,
): ChannelConnectorRequest | undefined => {
  const request = metadata?.connector as Partial<ChannelConnectorRequest> | undefined;
  if (
    typeof request?.agentId !== 'string' ||
    typeof request.identifier !== 'string' ||
    !CONNECTOR_SOURCES.has(request.source as ChannelConnectorSource)
  )
    return undefined;
  const custom = request.source === 'custom';
  if (custom && typeof request.url !== 'string') return undefined;
  return {
    agentId: request.agentId,
    auth: custom ? (request.auth === 'oauth' ? 'oauth' : 'none') : null,
    identifier: request.identifier,
    name: typeof request.name === 'string' && request.name ? request.name : request.identifier,
    reason: typeof request.reason === 'string' && request.reason ? request.reason : null,
    source: request.source as ChannelConnectorSource,
    url: custom ? (request.url as string) : null,
  };
};

/**
 * The stored text of a connector request card, for every reader that does not render the card:
 * list previews, notifications and other Agents. Clients that render cards localize their own.
 */
export const connectorRequestText = (request: ChannelConnectorRequest) =>
  `[Connector request] Connect ${request.name} so this Agent can use it.${
    request.reason ? ` ${request.reason}` : ''
  }`;

/**
 * A connector the running Agent asks its requester to connect (`lobe-channel.requestConnector`,
 * `lh connector request`). A catalog identifier is enough; a server outside the catalogs also
 * needs its `url`.
 */
export interface ChannelRequestConnectorParams {
  /** How a server outside the catalogs authorizes; defaults to `oauth`. */
  auth?: 'none' | 'oauth';
  identifier: string;
  /** Display name of a server outside the catalogs; catalog connectors use their own label. */
  name?: string;
  /** One sentence on what the Agent will do with it, shown on the card. */
  reason?: string;
  /** The HTTPS endpoint of an MCP server outside the catalogs. */
  url?: string;
}

/**
 * A saved credential the running Agent asks its requester for (`lobe-channel.requestCredential`,
 * `lh vault request`). The person saves or allows it on the card; the Agent only names it.
 */
export interface ChannelRequestCredentialParams {
  /** The environment variable the Agent needs it in, e.g. `GITHUB_TOKEN`; the first of `keys`. */
  key: string;
  /**
   * Every environment variable the Agent needs together, e.g. `S3_ACCESS_KEY_ID` and
   * `S3_SECRET_ACCESS_KEY`; they go on one card the person answers once. Servers from before
   * several keys per card take only `key`.
   */
  keys?: string[];
  /** One sentence on what the Agent will do with it, shown on the card. */
  reason?: string;
}

/** The card a credential request posted; the person answers it there. */
export interface ChannelCredentialRequestResult {
  /** The first of `keys`. */
  key: string;
  /** Every key the card asks for; absent from servers that took one key per card. */
  keys?: string[];
  messageId: string;
}

/** The card a connector request posted; the person connects from it. */
export interface ChannelConnectorRequestResult {
  messageId: string;
  name: string;
  source: ChannelConnectorSource;
}

/**
 * A card an Agent drew in its reply, stored in `metadata.surfaces` and drawn by `@lobehub/a2ui`:
 * its stored record, with `state` set once a person acted on it.
 */
export type ChannelMessageSurface = A2uiSurfaceRecord;

/** `metadata.surfaces` of an Agent's reply, keeping only well-formed entries. */
export const channelMessageSurfaces = (
  metadata: ChannelMessageMetadata | null | undefined,
): ChannelMessageSurface[] => toSurfaceRecords(metadata?.surfaces);

/** A reply's cards as text, for where cards can't be drawn: history an Agent reads, previews. */
export const channelSurfacesText = (surfaces: ChannelMessageSurface[]) => surfacesToText(surfaces);

/**
 * A message the running Agent posts as itself (`lobe-channel.postMessage`): on the main timeline
 * or a Thread of its current Channel, of another Channel where it is an active member, or in a
 * person's direct conversation with it.
 */
export interface ChannelPostMessageParams {
  /** Another Channel the Agent is a member of; omit for the Channel it is answering in. */
  channelId?: string;
  /** The post's own words; may be empty when it carries cards. */
  content?: string;
  /**
   * Carry the cards this run drew (`lobe-a2ui.renderUI`) and has not posted yet. Default true;
   * false posts none.
   */
  includeCards?: boolean;
  /**
   * The cards to carry instead, by `surfaceId`: each one's latest drawing, even one already posted.
   */
  surfaceIds?: string[];
  /** A Thread of that Channel; omit for its main timeline. */
  threadId?: string;
  /**
   * A person (from `listChannels`) to post to directly instead: the post lands in their direct
   * conversation with the Agent, opened for them when there is none. Not with `channelId`.
   */
  userId?: string;
}

/** Where a `postMessage` landed. */
export interface ChannelPostedMessage {
  /**
   * With `userId`: the person cannot use the Agent yet, so their reply waits for its owner's
   * approval (an access request card in the owner's direct conversation with it).
   */
  awaitingApproval?: boolean;
  /** How many cards went out with it. */
  cards: number;
  channelId: string;
  channelTitle: string;
  messageId: string;
  /** With `userId`: the person whose direct conversation it landed in. */
  person?: string;
  /** The cards it carried; neither a later post nor the run's own answer carries them again. */
  surfaceIds?: string[];
  /** The Thread it is in; null on the main timeline. */
  threadId: string | null;
  /** Absent for a person's direct conversation, which only that person opens. */
  url?: string;
}
