import type { ChannelMessageSurface, InboundWebhookChannelRoute } from '@lobechat/types';

import { MessageModel } from '@/database/models/message';
import { ChannelError, ChannelRepository } from '@/database/repositories/channel';
import type { LobeChatDatabase } from '@/database/type';
import { notifyChannel } from '@/server/services/channel/notify';
import { runSurfaces, unpostedRunSurfaces } from '@/server/services/channel/runSurfaces';

export {
  assertChannelDelivery,
  CHANNEL_DELIVERY_INSTRUCTION,
  ChannelDeliveryError,
  channelOriginOfRun,
  createWebhookChannelReportHook,
  postRunAnswerToChannel,
  reportWebhookRunToChannel,
} from '@/server/services/inboundWebhook/channelDelivery';

export interface ChannelDeliveryScope {
  userId: string;
  workspaceId?: string;
}

/** Whether this server deployment has a Channel delivery implementation. */
export const isChannelDeliveryAvailable = (): boolean => true;

/**
 * Posts a person's message where an Agent's run topic answers a conversation, naming that Agent so
 * it answers there. Undefined when the topic is not such a run; throws when it is one and the post
 * fails, so the caller does not send the message somewhere the person never reads. The default
 * knows no such runs.
 */
export const postToChannelRun = async (
  _db: LobeChatDatabase,
  _params: {
    content: string;
    requestKey: string;
    scope: ChannelDeliveryScope;
    topicId: string;
  },
): Promise<{ channelId: string; threadId: string | null } | undefined> => undefined;

export interface WebhookRouteDeliveryParams {
  agentId: string;
  content: string;
  includeCards?: boolean;
  operationId: string;
  requestKey: string;
  route: InboundWebhookChannelRoute;
  scope: ChannelDeliveryScope;
  surfaceIds?: string[];
  topicId?: string;
  webhookId: string;
}

export interface WebhookRouteDeliveryResult {
  error?: Error;
  messageId?: string;
  result: 'posted' | 'silent' | 'unavailable';
}

const routeDeliverySurfaces = async (
  db: LobeChatDatabase,
  params: WebhookRouteDeliveryParams,
): Promise<ChannelMessageSurface[]> => {
  if (!params.topicId) return [];
  const messages = new MessageModel(db, params.scope.userId, params.scope.workspaceId);
  const named = params.surfaceIds?.map((id) => id.trim()).filter(Boolean);
  if (named?.length) {
    const latest = new Map(
      (await runSurfaces(messages, params.operationId, params.topicId)).map((surface) => [
        surface.surfaceId,
        surface,
      ]),
    );
    return [...new Set(named)].flatMap((id) => {
      const surface = latest.get(id);
      return surface ? [surface] : [];
    });
  }
  if (params.includeCards === false) return [];
  return unpostedRunSurfaces(messages, params.operationId, params.topicId);
};

/**
 * Posts one routed message (and optional A2UI cards) to a Layer 2 webhook route's Channel or
 * Thread as the webhook's Agent.
 */
export const deliverWebhookRouteToChannel = async (
  db: LobeChatDatabase,
  params: WebhookRouteDeliveryParams,
): Promise<WebhookRouteDeliveryResult> => {
  const surfaces = await routeDeliverySurfaces(db, params);
  const content = params.content.trim();
  if (!content && !surfaces.length) return { result: 'silent' };

  try {
    const message = await new ChannelRepository(
      db,
      params.scope.userId,
      params.scope.workspaceId,
    ).postAgentMessage(params.route.channelId, {
      agentId: params.agentId,
      content,
      metadata: {
        operationId: params.operationId,
        routeId: params.route.id,
        source: 'inbound-webhook',
        ...(params.topicId && { topicId: params.topicId }),
        webhookId: params.webhookId,
      },
      requestKey: params.requestKey,
      ...(surfaces.length > 0 && { surfaces }),
      threadId: params.route.threadId ?? null,
    });
    await notifyChannel(db, params.route.channelId);
    return { messageId: message.id, result: 'posted' };
  } catch (error) {
    if (error instanceof ChannelError) return { error, result: 'unavailable' };
    throw error;
  }
};
