import { describe, expect, it } from 'vitest';

import { rewriteHeteroSkillTags, rewritePromptBlocksForAgent } from './nativeSkillSyntax';

describe('rewriteHeteroSkillTags', () => {
  it('rewrites <skill> and <projectSkill> tags to /name for claude-code and antigravity', () => {
    expect(
      rewriteHeteroSkillTags('<skill name="tdd" label="tdd" /> fix tests', 'claude-code'),
    ).toEqual({
      skills: [{ name: 'tdd' }],
      text: '/tdd fix tests',
    });

    expect(
      rewriteHeteroSkillTags(
        '<projectSkill label="Code Review" name="code-review" /> check diff',
        'antigravity',
      ),
    ).toEqual({
      skills: [{ name: 'code-review' }],
      text: '/code-review check diff',
    });
  });

  it('rewrites <skill>, <projectSkill>, and matched leading or mid-line /skill to $name for codex', () => {
    expect(
      rewriteHeteroSkillTags('<skill name="imagegen" label="imagegen" /> draw a cat', 'codex'),
    ).toEqual({
      skills: [{ name: 'imagegen' }],
      text: '$imagegen draw a cat',
    });

    expect(
      rewriteHeteroSkillTags('/imagegen draw a cat', 'codex', {
        isCodexSkill: (name) => name === 'imagegen',
      }),
    ).toEqual({
      skills: [{ name: 'imagegen' }],
      text: '$imagegen draw a cat',
    });

    expect(
      rewriteHeteroSkillTags(
        '请使用 /imagegen，再跑 /tdd。顺便看 https://example.com/imagegen',
        'codex',
        {
          isCodexSkill: (name) => name === 'imagegen' || name === 'tdd',
        },
      ),
    ).toEqual({
      skills: [{ name: 'imagegen' }, { name: 'tdd' }],
      text: '请使用 $imagegen，再跑 $tdd。顺便看 https://example.com/imagegen',
    });
  });

  it('does not rewrite an unmatched leading slash path for codex', () => {
    expect(
      rewriteHeteroSkillTags('/Users/test/file.ts inspect this', 'codex', {
        isCodexSkill: () => false,
      }),
    ).toEqual({
      skills: [],
      text: '/Users/test/file.ts inspect this',
    });
  });

  it('leaves tags untouched for non-rewritten agent types or unsafe names', () => {
    const raw = '<skill name="bad name" /> <skill name="ok" />';
    expect(rewriteHeteroSkillTags(raw, 'pi')).toEqual({ skills: [], text: raw });
    expect(rewriteHeteroSkillTags('<skill name="bad name" />', 'claude-code')).toEqual({
      skills: [],
      text: '<skill name="bad name" />',
    });
  });
});

describe('rewritePromptBlocksForAgent', () => {
  it('hoists rewritten leading /skill ahead of prepended context blocks', () => {
    const blocks = rewritePromptBlocksForAgent(
      [
        { text: 'LobeHub CLI guide', type: 'text' },
        { text: '<skill name="swarm" label="swarm" /> split task', type: 'text' },
      ],
      'antigravity',
    );

    expect(blocks).toEqual([
      { text: '/swarm', type: 'text' },
      { text: 'LobeHub CLI guide', type: 'text' },
      { text: 'split task', type: 'text' },
    ]);
  });
});
