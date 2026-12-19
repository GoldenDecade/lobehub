import type {
  ChannelCliPosted,
  ChannelCliPostParams,
  ChannelDetail,
  ChannelListItem,
  ChannelRenamedThread,
  ChannelThreadStatus,
} from '@lobechat/types';

import { type AnyProcedure, wrapChannelApi } from './channel';
import { getTrpcClient } from './client';

interface Query<Input, Output> {
  query: (input: Input) => Promise<Output>;
}

interface Mutation<Input, Output> {
  mutate: (input: Input) => Promise<Output>;
}

export interface ChannelAgentSelectionInput {
  agentId: string;
  description?: string;
  deviceId?: string;
  name?: string;
  workingDirectory?: string;
}

export interface ChannelCreatedMember {
  agentId?: string | null;
  description?: string | null;
  id: string;
  name?: string | null;
  status?: string;
}

/**
 * The ordinary, member-authorised `channel.*` procedures the app itself uses. They take the
 * caller's own login (device login, `LOBEHUB_JWT` user token) or an agent run's `caller:act`
 * token on the procedures granted under `channel:manage`, and check Channel membership like the
 * app does.
 */
export interface ChannelUserApi {
  addAgent: Mutation<
    { agent: ChannelAgentSelectionInput; channelId: string; joinProject?: boolean },
    { data: ChannelCreatedMember; success: boolean }
  >;
  archiveThread: Mutation<{ channelId: string; threadId: string }, { success: boolean }>;
  create: Mutation<
    {
      agents?: ChannelAgentSelectionInput[];
      joinProject?: boolean;
      projectId?: string;
      title: string;
      userIds?: string[];
    },
    { data: { channel: ChannelListItem; member: { id: string } }; success: boolean }
  >;
  detail: Query<
    { before?: number; channelId: string; limit?: number; threadId?: string },
    { data: ChannelDetail }
  >;
  list: Query<void, { data: ChannelListItem[] }>;
  openDirect: Mutation<
    { agentId: string; direct?: boolean },
    { data: string | null; success: boolean }
  >;
  postAsAgent: Mutation<
    Omit<ChannelCliPostParams, 'progress'> & { agentId: string; requestKey: string },
    ChannelCliPosted
  >;
  removeMember: Mutation<{ channelId: string; memberId: string }, { success: boolean }>;
  renameThread: Mutation<
    { channelId: string; threadId: string; title: string },
    { data: ChannelRenamedThread; success: boolean }
  >;
  unarchiveThread: Mutation<{ channelId: string; threadId: string }, { success: boolean }>;
}

export const getChannelUserApi = async (): Promise<ChannelUserApi> => {
  const client = await getTrpcClient();
  return wrapChannelApi<ChannelUserApi>(
    (client as unknown as { channel: Record<string, AnyProcedure> }).channel,
  );
};

const EXCERPT_LENGTH = 280;

const excerpt = (text: string | null | undefined) => {
  if (!text) return '';
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text;
};

/** The caller's Channels, newest activity first, optionally narrowed like the run's `list`. */
export const listOwnChannels = async (
  api: ChannelUserApi,
  options: { agentId?: string; limit?: number; query?: string },
) => {
  const { data } = await api.list.query();
  const query = options.query?.trim().toLowerCase();
  const matched = data.filter(
    (channel) =>
      (!options.agentId ||
        channel.agentId === options.agentId ||
        channel.agentIds?.includes(options.agentId)) &&
      (!query || channel.displayTitle.toLowerCase().includes(query)),
  );
  const limit = options.limit ?? 20;
  return {
    channels: matched.slice(0, limit).map((channel) => ({
      agentIds: channel.agentIds ?? (channel.agentId ? [channel.agentId] : []),
      id: channel.id,
      lastMessageAt: channel.lastMessage?.createdAt ?? null,
      title: channel.displayTitle,
    })),
    hasMore: matched.length > limit,
  };
};

type PublicMessage = ChannelDetail['messages'][number];
type Attachment = ChannelDetail['attachments'][number];

/**
 * A message as the caller reads it. Its files carry the name and signed URL the view already
 * resolved: a member cannot open another member's personal files by id, so the ids alone would
 * leave a file-only message unreadable.
 */
const projectMessage = (message: PublicMessage, attachments: Map<string, Attachment>) => ({
  attachments: message.fileIds.map((id) => {
    const file = attachments.get(id);
    return file
      ? { fileType: file.fileType, id, name: file.name, size: file.size, url: file.url }
      : { id };
  }),
  author: { name: message.author.name, type: message.author.type },
  content: message.deletedAt ? '' : message.content,
  createdAt: message.createdAt,
  deleted: !!message.deletedAt,
  id: message.id,
});

/**
 * One page of a Channel's main timeline, or of one of its Threads, read as the caller. A Thread's
 * opening message lives on the main timeline, so its page carries it as `rootMessage`: a Thread
 * without replies still shows what it is about.
 */
export const readOwnHistory = async (
  api: ChannelUserApi,
  options: { before?: number; channelId: string; limit?: number; threadId?: string },
) => {
  const { data } = await api.detail.query({
    before: options.before,
    channelId: options.channelId,
    limit: options.limit ?? 10,
    threadId: options.threadId,
  });
  const messages = [...data.messages].sort((a, b) => a.sequence - b.sequence);
  const attachments = new Map(data.attachments.map((file) => [file.id, file]));
  const project = (message: PublicMessage) => projectMessage(message, attachments);
  return {
    channel: { id: data.channel.id, title: data.channel.displayTitle },
    messages: messages.map(project),
    nextBeforeSequence: data.hasMore && messages.length > 0 ? messages[0].sequence : null,
    ...(options.threadId
      ? { rootMessage: data.rootMessage ? project(data.rootMessage) : null }
      : {}),
    threadId: options.threadId ?? null,
  };
};

/** Concurrent Thread reads when filling in Threads the main page does not summarise. */
const THREAD_READ_CONCURRENCY = 5;
/** Replies read per Thread to fill its summary; more than this reports `replyCount: null`. */
const THREAD_REPLY_PAGE = 100;

interface ThreadFacts {
  lastReply: { author: string | null; content: string; createdAt: Date | string } | null;
  replyCount: number | null;
  root: string;
}

const mapLimit = async <T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) => {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

/**
 * Every Thread of a Channel, newest first, read as the caller: what each is about, whether it is
 * archived and its latest reply, so a person or a scheduled run can decide what to archive.
 *
 * The Channel view lists every Thread but summarises only those whose root is on the main
 * timeline page it loaded; each older Thread is read on its own, so no Thread is reported
 * without its root and latest reply.
 */
export const listOwnThreads = async (
  api: ChannelUserApi,
  options: { channelId: string; status?: ChannelThreadStatus },
) => {
  const { data } = await api.detail.query({ channelId: options.channelId, limit: 100 });
  const roots = new Map(data.messages.map((message) => [message.id, message]));
  const threads = [...data.threads]
    .reverse()
    .filter((thread) => !options.status || thread.status === options.status);

  const facts = await mapLimit(threads, THREAD_READ_CONCURRENCY, async (thread) => {
    const root = roots.get(thread.rootMessageId);
    if (root && thread.lastReply !== undefined)
      return {
        lastReply: thread.lastReply
          ? {
              author: thread.lastReply.author.name,
              content: excerpt(thread.lastReply.content),
              createdAt: thread.lastReply.createdAt,
            }
          : null,
        replyCount: thread.replyCount ?? null,
        root: excerpt(root.content),
      } satisfies ThreadFacts;

    const { data: view } = await api.detail.query({
      channelId: options.channelId,
      limit: THREAD_REPLY_PAGE,
      threadId: thread.id,
    });
    const replies = view.messages.filter((message) => message.id !== thread.rootMessageId);
    const last = replies.reduce<(typeof replies)[number] | undefined>(
      (newest, message) => (!newest || message.sequence > newest.sequence ? message : newest),
      undefined,
    );
    return {
      lastReply: last
        ? {
            author: last.author.name,
            content: excerpt(last.deletedAt ? '' : last.content),
            createdAt: last.createdAt,
          }
        : null,
      replyCount: view.hasMore ? null : replies.length,
      root: excerpt(view.rootMessage?.content),
    } satisfies ThreadFacts;
  });

  return {
    channel: { id: data.channel.id, title: data.channel.displayTitle },
    threads: threads.map((thread, index) => ({
      ...facts[index],
      status: thread.status,
      threadId: thread.id,
      title: thread.title ?? null,
    })),
  };
};

/** Active human and Agent members of a Channel, including member UUIDs for `remove-member`. */
export const listChannelMembers = async (api: ChannelUserApi, channelId: string) => {
  const { data } = await api.detail.query({ channelId, limit: 1 });
  return {
    channel: { id: data.channel.id, title: data.channel.displayTitle },
    members: data.members
      .filter((member) => member.status === 'active')
      .map((member) => ({
        actorType: member.actorType,
        agentId: member.agentId,
        description: member.description,
        ...(member.environment ? { environment: member.environment } : {}),
        id: member.id,
        muted: member.muted ?? false,
        name:
          member.actorType === 'agent'
            ? member.name
            : (member.userName ?? member.username ?? member.name),
        role: member.role,
        userId: member.userId,
      })),
  };
};

/** Create a new group Channel, optionally seeded with initial Agents or people. */
export const createGroupChannel = async (
  api: ChannelUserApi,
  options: {
    agentIds?: string[];
    joinProject?: boolean;
    projectId?: string;
    title: string;
    userIds?: string[];
  },
) => {
  const title = options.title.trim();
  if (!title) throw new Error('Channel title cannot be empty');
  const agentIds = [...new Set((options.agentIds ?? []).map((id) => id.trim()).filter(Boolean))];
  const userIds = [...new Set((options.userIds ?? []).map((id) => id.trim()).filter(Boolean))];
  const { data } = await api.create.mutate({
    agents: agentIds.map((agentId) => ({ agentId })),
    ...(options.joinProject ? { joinProject: true } : {}),
    ...(options.projectId ? { projectId: options.projectId } : {}),
    title,
    userIds,
  });
  return {
    agentIds,
    id: data.channel.id,
    projectId: data.channel.projectId ?? null,
    reference: `<#${data.channel.id}>`,
    title: data.channel.displayTitle ?? data.channel.title,
    userIds,
  };
};

/** Add an Agent to an existing group Channel (idempotent if already an active member). */
export const addChannelAgent = async (
  api: ChannelUserApi,
  options: {
    agentId: string;
    channelId: string;
    description?: string;
    deviceId?: string;
    joinProject?: boolean;
    name?: string;
    workingDirectory?: string;
  },
) => {
  if (options.workingDirectory && !options.deviceId)
    throw new Error('--cwd requires --device <deviceId>');
  const { data } = await api.addAgent.mutate({
    agent: {
      agentId: options.agentId,
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.deviceId ? { deviceId: options.deviceId } : {}),
      ...(options.name ? { name: options.name } : {}),
      ...(options.workingDirectory ? { workingDirectory: options.workingDirectory } : {}),
    },
    channelId: options.channelId,
    ...(options.joinProject ? { joinProject: true } : {}),
  });
  return {
    agentId: data.agentId ?? options.agentId,
    channelId: options.channelId,
    memberId: data.id,
    name: data.name ?? null,
    status: data.status ?? 'active',
  };
};

/** Remove an active member from a group Channel by member UUID, agent ID, or user ID. */
export const removeChannelMemberBySelector = async (
  api: ChannelUserApi,
  options: {
    agentId?: string;
    channelId: string;
    memberId?: string;
    userId?: string;
  },
) => {
  const selectors = [options.memberId, options.agentId, options.userId].filter(Boolean);
  if (selectors.length !== 1)
    throw new Error(
      'Pass exactly one of --member <memberId>, --agent <agentId>, or --user <userId>',
    );

  let memberId = options.memberId;
  if (!memberId) {
    const { data } = await api.detail.query({ channelId: options.channelId, limit: 1 });
    const target = data.members.find(
      (member) =>
        member.status === 'active' &&
        (options.agentId
          ? member.actorType === 'agent' && member.agentId === options.agentId
          : member.actorType === 'user' && member.userId === options.userId),
    );
    if (!target) {
      const targetDesc = options.agentId ? `agent ${options.agentId}` : `user ${options.userId}`;
      throw new Error(`Active ${targetDesc} not found in channel ${options.channelId}`);
    }
    memberId = target.id;
  }

  await api.removeMember.mutate({ channelId: options.channelId, memberId });
  return {
    ...(options.agentId ? { agentId: options.agentId } : {}),
    channelId: options.channelId,
    memberId,
    removed: true,
    ...(options.userId ? { userId: options.userId } : {}),
  };
};

/** Open (or reuse) the caller's direct conversation Channel with an Agent. */
export const openDirectChannel = async (api: ChannelUserApi, agentId: string) => {
  const { data: channelId } = await api.openDirect.mutate({ agentId, direct: true });
  if (!channelId) throw new Error(`Direct conversation with agent ${agentId} could not be opened`);
  return {
    agentId,
    channelId,
    reference: `<#${channelId}>`,
  };
};
