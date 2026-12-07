import type { SideQuestionSession, SideQuestionState } from './initialState';

const sessionById =
  (id?: string) =>
  (s: SideQuestionState): SideQuestionSession | undefined =>
    id ? s.sessions[id] : undefined;

const isSessionStreaming =
  (id?: string) =>
  (s: SideQuestionState): boolean =>
    Boolean(id && s.sessions[id]?.turns.some((turn) => turn.status === 'streaming'));

export const sideQuestionSelectors = {
  isSessionStreaming,
  sessionById,
};
