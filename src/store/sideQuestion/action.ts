import type {
  HeteroSideQuestionCompletePayload,
  HeteroSideQuestionErrorPayload,
  HeteroSideQuestionEventPayload,
  MainBroadcastEventKey,
  SideQuestionExecutionMode,
  SideQuestionHistoryTurn,
} from '@lobechat/electron-client-ipc';
import type { HeterogeneousAgentType } from '@lobechat/heterogeneous-agents';
import { nanoid } from 'nanoid';

import { heterogeneousAgentService } from '@/services/electron/heterogeneousAgent';
import type { StoreSetter } from '@/store/types';
import { setNamespace } from '@/utils/storeDebug';

import {
  initialState,
  type SideQuestionSession,
  type SideQuestionState,
  type SideQuestionTurn,
} from './initialState';
import { useSideQuestionStore } from './store';

const n = setNamespace('sideQuestion');

export interface AskSideQuestionInput {
  agentType: HeterogeneousAgentType;
  args?: string[];
  command?: string;
  cwd: string;
  env?: Record<string, string>;
  history: SideQuestionHistoryTurn[];
  isMainRunning: boolean;
  parentAgentSessionId?: string;
  parentSessionId?: string;
  parentTopicId?: string;
  question: string;
  sideQuestionId?: string;
}

const buildSessionTitle = (question: string): string => {
  const normalized = question.trim().replaceAll(/\s+/g, ' ');
  return normalized.length > 36 ? `${normalized.slice(0, 36)}…` : normalized;
};

const readErrorDataMessage = (eventData: unknown): string | undefined => {
  if (!eventData || typeof eventData !== 'object') return undefined;
  const message = (eventData as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() ? message.trim() : undefined;
};

export class SideQuestionActionImpl {
  readonly #get: () => SideQuestionState;
  readonly #set: StoreSetter<SideQuestionState>;
  #unsubscribers: Array<() => void> = [];
  #subscribed = false;

  constructor(set: StoreSetter<SideQuestionState>, get: () => SideQuestionState) {
    this.#set = set;
    this.#get = get;
  }

  private ensureSubscribed(): void {
    if (this.#subscribed) return;
    if (typeof window === 'undefined' || !window.electron?.ipcRenderer?.on) return;

    this.#subscribed = true;
    const subscribe = <T>(event: MainBroadcastEventKey, handler: (data: T) => void) => {
      const unsub = window.electron.ipcRenderer.on(event, (_e: unknown, payload: T) => {
        handler(payload);
      });
      if (typeof unsub === 'function') this.#unsubscribers.push(unsub);
    };

    subscribe<HeteroSideQuestionEventPayload>('heteroSideQuestionEvent', (payload) => {
      this.handleEvent(payload);
    });
    subscribe<HeteroSideQuestionCompletePayload>('heteroSideQuestionComplete', (payload) => {
      this.handleComplete(payload);
    });
    subscribe<HeteroSideQuestionErrorPayload>('heteroSideQuestionError', (payload) => {
      this.handleError(payload);
    });
  }

  private updateTurn(
    requestId: string,
    updater: (turn: SideQuestionTurn) => SideQuestionTurn,
    actionName: string,
  ): void {
    const state = this.#get();
    const target = state.requestMap[requestId];
    if (!target) return;
    const session = state.sessions[target.sessionId];
    if (!session) return;

    const nextTurns = session.turns.map((turn) =>
      turn.id === target.turnId ? updater(turn) : turn,
    );
    this.#set(
      {
        sessions: {
          ...state.sessions,
          [target.sessionId]: {
            ...session,
            turns: nextTurns,
            updatedAt: Date.now(),
          },
        },
      },
      false,
      n(actionName),
    );
  }

  async askSideQuestion(input: AskSideQuestionInput): Promise<string> {
    this.ensureSubscribed();

    const question = input.question.trim();
    const sideQuestionId = input.sideQuestionId ?? `btw-${nanoid(10)}`;
    const turnId = `turn-${nanoid(8)}`;
    const requestId = `req-${nanoid(12)}`;
    const now = Date.now();
    const existing = this.#get().sessions[sideQuestionId];

    const initialMode: SideQuestionExecutionMode =
      !input.isMainRunning &&
      Boolean(input.parentAgentSessionId) &&
      (input.agentType === 'antigravity' ||
        input.agentType === 'claude-code' ||
        input.agentType === 'codex')
        ? 'fork'
        : 'fallback';

    const turn: SideQuestionTurn = {
      answer: '',
      createdAt: now,
      id: turnId,
      mode: initialMode,
      question,
      reasoning: '',
      requestId,
      status: 'streaming',
    };

    const accumulatedHistory: SideQuestionHistoryTurn[] = existing
      ? [
          ...existing.parentHistory,
          ...existing.turns.flatMap((t): SideQuestionHistoryTurn[] =>
            t.status === 'done'
              ? [
                  { content: t.question, role: 'user' },
                  ...(t.answer.trim() ? [{ content: t.answer, role: 'assistant' as const }] : []),
                ]
              : [],
          ),
        ]
      : input.history;

    const session: SideQuestionSession = existing
      ? {
          ...existing,
          turns: [...existing.turns, turn],
          updatedAt: now,
        }
      : {
          agentType: input.agentType,
          args: input.args,
          command: input.command,
          createdAt: now,
          cwd: input.cwd,
          env: input.env,
          id: sideQuestionId,
          parentAgentSessionId: input.parentAgentSessionId,
          parentHistory: input.history,
          parentSessionId: input.parentSessionId,
          parentTopicId: input.parentTopicId,
          title: buildSessionTitle(question),
          turns: [turn],
          updatedAt: now,
        };

    const state = this.#get();
    this.#set(
      {
        requestMap: {
          ...state.requestMap,
          [requestId]: { sessionId: sideQuestionId, turnId },
        },
        sessions: {
          ...state.sessions,
          [sideQuestionId]: session,
        },
      },
      false,
      n('askSideQuestion/start'),
    );

    try {
      const result = await heterogeneousAgentService.askSideQuestion({
        agentType: session.agentType,
        args: session.args,
        command: session.command,
        cwd: session.cwd,
        env: session.env,
        history: accumulatedHistory,
        isMainRunning: input.isMainRunning,
        parentAgentSessionId: session.parentAgentSessionId,
        question,
        requestId,
        sessionId: session.parentSessionId,
      });
      if (result.mode !== turn.mode) {
        this.updateTurn(
          requestId,
          (current) => ({ ...current, mode: result.mode }),
          'askSideQuestion/mode',
        );
      }
    } catch (error) {
      this.handleError({
        error: error instanceof Error ? error.message : String(error),
        requestId,
      });
    }

    return sideQuestionId;
  }

  async cancelTurn(sideQuestionId: string): Promise<void> {
    const session = this.#get().sessions[sideQuestionId];
    if (!session) return;
    const streamingTurn = [...session.turns].reverse().find((t) => t.status === 'streaming');
    if (!streamingTurn) return;

    this.updateTurn(
      streamingTurn.requestId,
      (turn) => ({ ...turn, status: 'cancelled' }),
      'cancelTurn',
    );
    await heterogeneousAgentService.cancelSideQuestion(streamingTurn.requestId).catch(() => {});
  }

  handleEvent({ event, requestId }: HeteroSideQuestionEventPayload): void {
    if (event.type === 'stream_chunk') {
      const data = event.data as { chunkType?: string; content?: string } | undefined;
      const content = typeof data?.content === 'string' ? data.content : '';
      if (!content) return;

      if (data?.chunkType === 'reasoning') {
        this.updateTurn(
          requestId,
          (turn) => ({ ...turn, reasoning: turn.reasoning + content }),
          'handleEvent/reasoning',
        );
      } else if (data?.chunkType === 'text') {
        this.updateTurn(
          requestId,
          (turn) => ({ ...turn, answer: turn.answer + content }),
          'handleEvent/text',
        );
      }
      return;
    }

    if (event.type === 'error') {
      const message = readErrorDataMessage(event.data);
      if (message) {
        this.updateTurn(
          requestId,
          (turn) => ({ ...turn, error: message, status: 'error' }),
          'handleEvent/error',
        );
      }
    }
  }

  handleComplete({ mode, requestId }: HeteroSideQuestionCompletePayload): void {
    this.updateTurn(
      requestId,
      (turn) => ({
        ...turn,
        mode,
        status: turn.status === 'cancelled' || turn.status === 'error' ? turn.status : 'done',
      }),
      'handleComplete',
    );
  }

  handleError({ error, requestId }: HeteroSideQuestionErrorPayload): void {
    this.updateTurn(
      requestId,
      (turn) => ({
        ...turn,
        error,
        status: turn.status === 'cancelled' ? 'cancelled' : 'error',
      }),
      'handleError',
    );
  }

  removeSession(sideQuestionId: string): void {
    const state = this.#get();
    const targetSession = state.sessions[sideQuestionId];
    if (!targetSession) return;

    const streamingTurn = targetSession.turns.find((t) => t.status === 'streaming');
    if (streamingTurn) {
      void heterogeneousAgentService.cancelSideQuestion(streamingTurn.requestId).catch(() => {});
    }

    const nextSessions = { ...state.sessions };
    delete nextSessions[sideQuestionId];

    const nextRequestMap = { ...state.requestMap };
    for (const [reqId, mapping] of Object.entries(nextRequestMap)) {
      if (mapping.sessionId === sideQuestionId) delete nextRequestMap[reqId];
    }

    this.#set({ requestMap: nextRequestMap, sessions: nextSessions }, false, n('removeSession'));
  }

  reset(): void {
    for (const unsub of this.#unsubscribers) unsub();
    this.#unsubscribers = [];
    this.#subscribed = false;
    this.#set(initialState, false, n('reset'));
  }
}

export const sideQuestionActions = new SideQuestionActionImpl(
  useSideQuestionStore.setState,
  useSideQuestionStore.getState,
);
