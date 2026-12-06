import type { LobeChatDatabase } from '@lobechat/database';
import {
  agentDisplayName,
  type InboundWebhookChannelDelivery,
  type InboundWebhookDeliveryTargets,
} from '@lobechat/types';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { ChannelRepository, withDisplayTitles } from '@/database/repositories/channel';
import { channelMembers, channelMessages, channels, channelThreads } from '@/database/schemas';
import { notTrashed } from '@/database/utils/softDelete';
import { normalizeWorkspaceId } from '@/database/utils/workspace';
import { AgentService } from '@/server/services/agent';
import { ChannelService } from '@/server/services/channel/ChannelService';
import { isChannelEnabled } from '@/server/services/channel/featureGate';

import type { ChannelDeliveryScope } from './runDelivery';

const THREAD_TITLE_LENGTH = 80;

/** The creator's default direct delivery, when the deployment supports it. */
export const resolveDefaultChannelDelivery = async (
  db: LobeChatDatabase,
  scope: ChannelDeliveryScope,
  agentId: string,
): Promise<InboundWebhookChannelDelivery | undefined> => {
  if (!(await isChannelEnabled(scope.userId))) return undefined;
  const direct = await new ChannelService(db, scope.userId, scope.workspaceId).openDirect(agentId);
  if (!direct || direct.channel.isDeleted || direct.channel.status === 'archived') return undefined;
  return { channelId: direct.channel.id };
};

/** The caller's available delivery targets for this Agent. */
export const listAgentDeliveryTargets = async (
  db: LobeChatDatabase,
  scope: ChannelDeliveryScope,
  agentId: string,
): Promise<InboundWebhookDeliveryTargets> => {
  if (!(await isChannelEnabled(scope.userId)))
    return { available: false, channels: [], directChannel: null };

  const workspaceId = normalizeWorkspaceId(scope.workspaceId);
  const agentMember = alias(channelMembers, 'webhook_target_agent_member');
  const groupRows = await db
    .select({ channel: channels })
    .from(channels)
    .innerJoin(channelMembers, eq(channelMembers.channelId, channels.id))
    .innerJoin(agentMember, eq(agentMember.channelId, channels.id))
    .where(
      and(
        eq(channelMembers.actorType, 'user'),
        eq(channelMembers.userId, scope.userId),
        eq(channelMembers.status, 'active'),
        eq(agentMember.actorType, 'agent'),
        eq(agentMember.agentId, agentId),
        eq(agentMember.status, 'active'),
        sql`coalesce((${agentMember.config} ->> 'muted')::boolean, false) = false`,
        isNull(channels.agentId),
        isNull(channels.agentPairKey),
        workspaceId ? eq(channels.workspaceId, workspaceId) : isNull(channels.workspaceId),
        notTrashed(channels.isDeleted),
        eq(channels.status, 'active'),
      ),
    )
    .orderBy(desc(channels.updatedAt));

  const titledGroups = await withDisplayTitles(
    db,
    groupRows.map(({ channel }) => channel),
  );
  const groupIds = titledGroups.map((channel) => channel.id);

  const threadRows = groupIds.length
    ? await db
        .select({
          channelId: channelThreads.channelId,
          threadId: channelThreads.id,
          title: sql<string | null>`coalesce(
            nullif(${channelThreads.metadata} ->> 'title', ''),
            nullif(left(split_part(btrim(${channelMessages.content}), E'\n', 1), ${THREAD_TITLE_LENGTH}), '')
          )`,
        })
        .from(channelThreads)
        .innerJoin(
          channelMessages,
          and(
            eq(channelMessages.channelId, channelThreads.channelId),
            eq(channelMessages.id, channelThreads.rootMessageId),
          ),
        )
        .where(
          and(
            inArray(channelThreads.channelId, groupIds),
            eq(channelThreads.status, 'active'),
            notTrashed(channelThreads.isDeleted),
          ),
        )
        .orderBy(desc(channelThreads.rootSequence))
    : [];

  const threadsByChannel = new Map<string, Array<{ threadId: string; title: string | null }>>();
  for (const row of threadRows) {
    const list = threadsByChannel.get(row.channelId) ?? [];
    list.push({ threadId: row.threadId, title: row.title });
    threadsByChannel.set(row.channelId, list);
  }

  const repository = new ChannelRepository(db, scope.userId, scope.workspaceId);
  const direct = await repository.findDirectAccess(agentId);
  let directChannel: InboundWebhookDeliveryTargets['directChannel'] = null;
  if (direct) {
    if (!direct.channel.isDeleted && direct.channel.status !== 'archived') {
      directChannel = { channelId: direct.channel.id, title: direct.channel.title };
    }
  } else {
    const agent = await new AgentService(db, scope.userId, scope.workspaceId).getAgentConfigById(
      agentId,
    );
    if (agent) directChannel = { channelId: null, title: agentDisplayName(agent, 'Agent') };
  }

  return {
    available: true,
    channels: titledGroups.map((channel) => ({
      channelId: channel.id,
      threads: threadsByChannel.get(channel.id) ?? [],
      title: channel.displayTitle,
    })),
    directChannel,
  };
};
