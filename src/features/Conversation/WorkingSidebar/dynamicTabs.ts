import type { IconProps } from '@lobehub/ui';
import type { ReactNode } from 'react';

import { BROWSER_MAIN_TAB_ID, browserTabSessionId } from '@/services/electron/browserTabs';
import {
  ARTBOARD_TAB_PREFIX,
  CANVAS_TAB_PREFIX,
  SIDE_QUESTION_TAB_PREFIX,
} from '@/store/global/initialState';

export interface SidebarTabDescriptor {
  icon: IconProps['icon'];
  iconNode?: ReactNode;
  key: string;
  label: ReactNode;
}

export interface BrowserTabMetadata {
  faviconUrl?: string;
  title: string;
  url: string;
}

export const BROWSER_TAB_KEY = 'browser';
export const BROWSER_TAB_PREFIX = 'browser:';

export const isBrowserTab = (tab: string) =>
  tab === BROWSER_TAB_KEY || tab.startsWith(BROWSER_TAB_PREFIX);

export const isCanvasTab = (tab: string) => tab.startsWith(CANVAS_TAB_PREFIX);

export const isArtboardTab = (tab: string) => tab.startsWith(ARTBOARD_TAB_PREFIX);

export const isWorkTab = (tab: string) => isCanvasTab(tab) || isArtboardTab(tab);

export const isMcpAppTab = (tab: string) =>
  tab.startsWith('mcp-app:') || tab.startsWith('mcp-entry:');

export const isSideQuestionTab = (tab: string) => tab.startsWith(SIDE_QUESTION_TAB_PREFIX);

// Browser pages, canvases, artboards and side questions belong to one conversation,
// so pinning them across every topic would reopen content that does not exist there.
export const isDynamicTab = (tab: string) =>
  isBrowserTab(tab) || isWorkTab(tab) || isMcpAppTab(tab) || isSideQuestionTab(tab);

export const browserSessionIdOfTab = (baseSessionId: string, tab: string) =>
  browserTabSessionId(
    baseSessionId,
    tab === BROWSER_TAB_KEY ? BROWSER_MAIN_TAB_ID : tab.slice(BROWSER_TAB_PREFIX.length),
  );
