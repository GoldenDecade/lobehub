export interface SideQuestionHistoryTurn {
  content: string;
  role: 'assistant' | 'user';
}

export interface BuildSideQuestionPromptOptions {
  forked: boolean;
  history?: SideQuestionHistoryTurn[];
  maxHistoryChars?: number;
  maxHistoryTurns?: number;
  question: string;
}

export const SIDE_QUESTION_READ_ONLY_PREAMBLE = [
  'You are answering a quick, read-only /btw side question in an isolated branch/session.',
  'Constraints:',
  '- Answer concisely and directly based on the workspace and conversation context.',
  '- Do NOT modify, create, or delete any files, and do NOT run mutating shell commands.',
  '- Read-only inspection (reading files, git status/diff/log) is permitted only when needed to answer.',
  '- Do NOT try to continue or finish the main conversation task.',
].join('\n');

const selectRecentHistory = (
  history: SideQuestionHistoryTurn[],
  maxTurns: number,
  maxChars: number,
): { omitted: boolean; turns: SideQuestionHistoryTurn[] } => {
  const normalized = history
    .map((turn) => ({
      content: turn.content.trim(),
      role: turn.role,
    }))
    .filter((turn) => turn.content.length > 0);

  const tail = normalized.slice(-maxTurns);
  let totalChars = 0;
  const kept: SideQuestionHistoryTurn[] = [];

  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const turn = tail[i];
    const nextTotal = totalChars + turn.content.length + 16;
    if (kept.length > 0 && nextTotal > maxChars) break;
    kept.unshift(
      turn.content.length > maxChars
        ? { content: `${turn.content.slice(0, maxChars)}\n…[truncated]`, role: turn.role }
        : turn,
    );
    totalChars = nextTotal;
  }

  return {
    omitted: kept.length < normalized.length,
    turns: kept,
  };
};

export const buildSideQuestionPrompt = ({
  forked,
  history = [],
  maxHistoryChars = 16_000,
  maxHistoryTurns = 12,
  question,
}: BuildSideQuestionPromptOptions): string => {
  const trimmedQuestion = question.trim();
  const sections = [SIDE_QUESTION_READ_ONLY_PREAMBLE];

  if (!forked && history.length > 0) {
    const { omitted, turns } = selectRecentHistory(history, maxHistoryTurns, maxHistoryChars);
    if (turns.length > 0) {
      const renderedTurns = turns.map(
        (turn) => `${turn.role === 'user' ? 'User' : 'Assistant'}:\n${turn.content}`,
      );
      sections.push(
        [
          '<completed_conversation_context>',
          ...(omitted ? ['(Earlier completed turns omitted for brevity.)'] : []),
          ...renderedTurns,
          '</completed_conversation_context>',
        ].join('\n\n'),
      );
    }
  }

  sections.push(`Side question:\n${trimmedQuestion}`);
  return sections.join('\n\n');
};
