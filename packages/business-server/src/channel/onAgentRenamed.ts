import type { LobeChatDatabase } from '@lobechat/database';

import { followAgentRename } from '@/database/repositories/channel/agentRename';

export interface OnAgentRenamedParams {
  agentId: string;
  db: LobeChatDatabase;
  /** The Agent's profile fields before the change. */
  previous: {
    avatar?: string | null;
    name: string | null;
    slug: string | null;
    title: string | null;
  };
}

/**
 * Follow-up for an Agent whose `name`, `title` or `avatar` changed, called after the change has
 * been committed. This implementation updates conversations that still show the previous name.
 * The caller logs failures without failing the profile change.
 */
export async function onAgentRenamed({ agentId, db, previous }: OnAgentRenamedParams) {
  await followAgentRename(db, agentId, previous);
}
