import { describe, expect, it } from 'vitest';

import { merge } from '@/utils/merge';

import type { GlobalState } from '../initialState';
import { initialState } from '../initialState';
import {
  applyChannelsHiddenByDefault,
  applyGenerationInMoreByDefault,
  applySkillsAndMemoryInMoreByDefault,
  CHANNELS_HIDDEN_BY_DEFAULT,
  GENERATION_IN_MORE_BY_DEFAULT,
  MEMORY_IN_MORE_BY_DEFAULT,
  setSidebarSectionHidden,
  SKILLS_IN_MORE_BY_DEFAULT,
  systemStatusSelectors,
} from './systemStatus';

// Sidebar entries that start hidden or in "More": each default moves a stored list once,
// and its marker keeps a later choice to show the entry from being undone.
describe('sidebar hidden-by-default migrations', () => {
  // Channels stay visible by default on wq; hiding and showing them goes through the toggle.
  describe('applyChannelsHiddenByDefault', () => {
    it('leaves existing hidden lists unchanged so Channels stay visible by default', () => {
      expect(applyChannelsHiddenByDefault([])).toEqual([]);
      expect(applyChannelsHiddenByDefault(['recents'])).toEqual(['recents']);
    });

    it('allows hiding and showing Channels explicitly through the sidebar toggle', () => {
      const hidden = setSidebarSectionHidden([], 'channels', true);
      expect(hidden).toEqual(['channels']);
      expect(setSidebarSectionHidden(hidden, 'channels', false)).toEqual([]);
    });
  });

  // Generation moved into the "More" menu, which lists the hidden nav links. Lists saved
  // before that move get it once; pinning Generation back must stick.
  describe('applyGenerationInMoreByDefault', () => {
    it('moves Generation into More in a list saved before the move', () => {
      expect(applyGenerationInMoreByDefault([CHANNELS_HIDDEN_BY_DEFAULT])).toEqual([
        CHANNELS_HIDDEN_BY_DEFAULT,
        'image',
        GENERATION_IN_MORE_BY_DEFAULT,
      ]);
    });

    it('moves Generation for a stored personal list that predates the move', () => {
      const s: GlobalState = merge(initialState, {
        status: { hiddenSidebarSections: ['recents', CHANNELS_HIDDEN_BY_DEFAULT] },
      });
      expect(systemStatusSelectors.hiddenSidebarSections(null)(s)).toContain('image');
    });

    it('keeps Generation in the sidebar once the user pinned it back', () => {
      const hidden = applyGenerationInMoreByDefault([]);
      const pinned = setSidebarSectionHidden(hidden, 'image', false);
      expect(applyGenerationInMoreByDefault(pinned)).toEqual([GENERATION_IN_MORE_BY_DEFAULT]);
    });
  });

  // Skills and Memory start in "More"; a list saved before that moves them there once.
  describe('applySkillsAndMemoryInMoreByDefault', () => {
    it('moves Skills and Memory into "More" in a list saved before the rule', () => {
      expect(applySkillsAndMemoryInMoreByDefault([CHANNELS_HIDDEN_BY_DEFAULT])).toEqual([
        CHANNELS_HIDDEN_BY_DEFAULT,
        'skills',
        SKILLS_IN_MORE_BY_DEFAULT,
        'memories',
        MEMORY_IN_MORE_BY_DEFAULT,
      ]);
    });

    it('keeps an entry the user pinned back to the sidebar', () => {
      const hidden = applySkillsAndMemoryInMoreByDefault([]);
      const pinned = setSidebarSectionHidden(hidden, 'memories', false);
      expect(applySkillsAndMemoryInMoreByDefault(pinned)).toEqual(pinned);
      expect(applySkillsAndMemoryInMoreByDefault(pinned)).not.toContain('memories');
    });
  });
});
