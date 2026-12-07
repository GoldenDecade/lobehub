import type { ProjectSkillItem } from '@lobechat/electron-client-ipc';
import { describe, expect, it } from 'vitest';

import { mergeCliSlashCommands } from './mergeCliSlashCommands';

const skill = (name: string): ProjectSkillItem => ({
  name,
  path: `/skills/${name}/SKILL.md`,
  previewRoot: `/skills/${name}`,
  scope: 'device',
  skillDir: `/skills/${name}`,
  source: 'antigravity-plugin',
});

describe('mergeCliSlashCommands', () => {
  it('deduplicates plugin:skill vs bare skill names and drops client-only commands', () => {
    const merged = mergeCliSlashCommands(
      [skill('dbt-bigquery'), skill('sentry:sentry-debug-issue'), skill('swarm')],
      [
        { description: 'BigQuery dbt', name: 'dak:dbt-bigquery' },
        { description: 'Sentry debug', name: 'sentry-debug-issue' },
        { description: 'Swarm', name: 'swarm' },
        { description: 'Side question', name: 'btw' },
        { description: 'Interactive diff', name: 'diff' },
        { description: 'Boost reasoning', name: 'boost' },
        { description: 'Create implementation plan', name: 'plan' },
      ],
    );

    expect(merged).toEqual([
      { description: 'Boost reasoning', name: 'boost' },
      { description: 'Create implementation plan', name: 'plan' },
    ]);
  });
});
