import { channelService } from '@/services/channel';

/** Visitors' conversations with the caller's shared Agent. */
export const fetchShareVisitors = (agentId: string) => channelService.shareVisitors(agentId);

/** The run topics of those conversations, grouped by visitor. */
export const fetchShareVisitorTopics = (agentId: string) =>
  channelService.shareVisitorTopics(agentId);

/** A visitor's run topic with its transcript; `undefined` when it cannot be read. */
export const fetchShareVisitorTopic = (topicId: string) =>
  channelService.shareVisitorTopic(topicId);
