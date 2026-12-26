import { describe, expect, it } from 'vitest';

import { merge } from '@/utils/merge';

import type { GlobalState } from '../initialState';
import { initialState } from '../initialState';
import {
  applyChannelsHiddenByDefault,
  applyGenerationInMoreByDefault,
  applyMemoryInMoreByDefault,
  applySkillsInSidebarByDefault,
  CHANNELS_HIDDEN_BY_DEFAULT,
  GENERATION_IN_MORE_BY_DEFAULT,
  MEMORY_IN_MORE_BY_DEFAULT,
  setSidebarSectionHidden,
  SKILLS_IN_SIDEBAR_BY_DEFAULT,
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

  // Memory starts in "More"; a list saved before that moves it there once.
  describe('applyMemoryInMoreByDefault', () => {
    it('moves Memory into "More" once and keeps it pinned after that', () => {
      const hidden = applyMemoryInMoreByDefault([]);
      expect(hidden).toEqual(['memories', MEMORY_IN_MORE_BY_DEFAULT]);

      const pinned = setSidebarSectionHidden(hidden, 'memories', false);
      expect(applyMemoryInMoreByDefault(pinned)).toEqual([MEMORY_IN_MORE_BY_DEFAULT]);
    });
  });

  // Skills left "More" for a first-level link; lists saved while it started there show it once.
  describe('applySkillsInSidebarByDefault', () => {
    it('shows Skills in a list saved while it started in "More"', () => {
      expect(
        applySkillsInSidebarByDefault(['recents', 'skills', 'skills:in-more-by-default']),
      ).toEqual(['recents', SKILLS_IN_SIDEBAR_BY_DEFAULT]);
    });

    it('shows Skills for a new user and for a stored personal list', () => {
      const hiddenFor = (hiddenSidebarSections?: string[]) =>
        systemStatusSelectors.hiddenSidebarSections(null)(
          merge(initialState, { status: { hiddenSidebarSections } }),
        );
      expect(hiddenFor()).not.toContain('skills');
      expect(hiddenFor(['skills', 'skills:in-more-by-default'])).not.toContain('skills');
    });

    it('keeps Skills hidden once the user hides it again', () => {
      const shown = applySkillsInSidebarByDefault([]);
      const hidden = setSidebarSectionHidden(shown, 'skills', true);
      expect(applySkillsInSidebarByDefault(hidden)).toEqual([
        SKILLS_IN_SIDEBAR_BY_DEFAULT,
        'skills',
      ]);
    });
  });
});
