import { describe, expect, it } from 'vitest';

import { buildSideQuestionPrompt, SIDE_QUESTION_READ_ONLY_PREAMBLE } from './sideQuestionPrompt';

describe('buildSideQuestionPrompt', () => {
  it('omits serialized history when forked natively', () => {
    const prompt = buildSideQuestionPrompt({
      forked: true,
      history: [{ content: 'Previous user turn', role: 'user' }],
      question: 'Why did the build skip CSS?',
    });

    expect(prompt).toContain(SIDE_QUESTION_READ_ONLY_PREAMBLE);
    expect(prompt).not.toContain('<completed_conversation_context>');
    expect(prompt).toContain('Side question:\nWhy did the build skip CSS?');
  });

  it('includes bounded completed history when degraded to a fresh session', () => {
    const prompt = buildSideQuestionPrompt({
      forked: false,
      history: [
        { content: 'Old turn 1', role: 'user' },
        { content: 'Old reply 2', role: 'assistant' },
        { content: 'Recent turn 3', role: 'user' },
      ],
      maxHistoryTurns: 2,
      question: 'Explain the error',
    });

    expect(prompt).toContain('<completed_conversation_context>');
    expect(prompt).toContain('(Earlier completed turns omitted for brevity.)');
    expect(prompt).not.toContain('Old turn 1');
    expect(prompt).toContain('Assistant:\nOld reply 2');
    expect(prompt).toContain('User:\nRecent turn 3');
    expect(prompt).toContain('Side question:\nExplain the error');
  });

  it('enforces character bounds while retaining the latest completed turn', () => {
    const prompt = buildSideQuestionPrompt({
      forked: false,
      history: [
        { content: 'A'.repeat(200), role: 'user' },
        { content: 'B'.repeat(40), role: 'assistant' },
      ],
      maxHistoryChars: 80,
      question: 'Status?',
    });

    expect(prompt).toContain('B'.repeat(40));
    expect(prompt).not.toContain('A'.repeat(200));
  });
});
