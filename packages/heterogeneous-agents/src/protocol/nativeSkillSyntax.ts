import { hoistLeadingSlashInvocation } from './promptEngine';
import type { AgentContentBlock } from './types';

const SKILL_TAG_REGEX = /<(?:skill|projectskill)\b([^>]*?)\/>/gi;
const NAME_ATTR_REGEX = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const VALID_SKILL_NAME = /^[\w.-]+(?::[\w.-]+)?$/;
const CODEX_SLASH_SKILL_TOKEN = /(^|\s)\/([\w.-]+)(?=$|\s|[.,!?;:，。！？；：])/g;

export interface RewrittenSkillReference {
  name: string;
}

export interface RewriteHeteroSkillTagsOptions {
  /**
   * Used by `codex` to distinguish a leading `cliSkill` (`/imagegen ...`)
   * serialized by the editor from an ordinary path or prose token.
   */
  isCodexSkill?: (name: string) => boolean;
}

export interface RewriteHeteroSkillTagsResult {
  skills: RewrittenSkillReference[];
  text: string;
}

const extractSkillName = (attrs: string): string | undefined => {
  const match = NAME_ATTR_REGEX.exec(attrs);
  const raw = (match?.[1] ?? match?.[2] ?? '').trim();
  return VALID_SKILL_NAME.test(raw) ? raw : undefined;
};

/**
 * Rewrite editor-serialized `<skill ... />` / `<projectSkill ... />` tags (and
 * leading `/name` CLI-skill chips for Codex) into the target harness's native
 * invocation syntax at the heterogeneous transport boundary.
 */
export const rewriteHeteroSkillTags = (
  text: string,
  agentType: string,
  options: RewriteHeteroSkillTagsOptions = {},
): RewriteHeteroSkillTagsResult => {
  if (!text) return { skills: [], text };
  if (agentType !== 'antigravity' && agentType !== 'claude-code' && agentType !== 'codex') {
    return { skills: [], text };
  }

  const prefix = agentType === 'codex' ? '$' : '/';
  const seen = new Set<string>();
  const skills: RewrittenSkillReference[] = [];
  const pushSkill = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    skills.push({ name });
  };

  let rewritten = text;
  if (agentType === 'codex' && options.isCodexSkill) {
    const isCodexSkill = options.isCodexSkill;
    rewritten = rewritten.replaceAll(
      CODEX_SLASH_SKILL_TOKEN,
      (fullMatch, prefixWs: string, name: string) => {
        if (!isCodexSkill(name)) return fullMatch;
        pushSkill(name);
        return `${prefixWs}$${name}`;
      },
    );
  }

  rewritten = rewritten.replaceAll(SKILL_TAG_REGEX, (fullMatch, attrs: string) => {
    const name = extractSkillName(attrs);
    if (!name) return fullMatch;
    pushSkill(name);
    return `${prefix}${name}`;
  });

  return { skills, text: rewritten };
};

/**
 * Apply native skill syntax rewrites across text blocks of an `AgentPromptInput`,
 * re-hoisting a leading `/skill` invocation ahead of prepended context blocks
 * for slash-driven CLIs (`antigravity`, `claude-code`).
 */
export const rewritePromptBlocksForAgent = (
  blocks: AgentContentBlock[],
  agentType: string,
  options: RewriteHeteroSkillTagsOptions = {},
): AgentContentBlock[] => {
  const rewritten = blocks.map((block) =>
    block.type === 'text'
      ? { ...block, text: rewriteHeteroSkillTags(block.text, agentType, options).text }
      : block,
  );
  if (agentType === 'antigravity' || agentType === 'claude-code') {
    return hoistLeadingSlashInvocation(rewritten);
  }
  return rewritten;
};
