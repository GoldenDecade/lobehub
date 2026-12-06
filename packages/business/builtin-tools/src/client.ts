import {
  ChannelInspectors,
  ChannelManifest,
  ChannelRenders,
} from '@lobechat/builtin-tool-channel/client';
import type { BuiltinInspector, BuiltinRender } from '@lobechat/types';

/** Renders of the tools in `businessBuiltinTools`, keyed by tool identifier then API name. */
export const businessBuiltinRenders: Record<string, Record<string, BuiltinRender>> = {
  [ChannelManifest.identifier]: ChannelRenders as Record<string, BuiltinRender>,
};

/** Inspectors of the tools in `businessBuiltinTools`, keyed by tool identifier then API name. */
export const businessBuiltinInspectors: Record<string, Record<string, BuiltinInspector>> = {
  [ChannelManifest.identifier]: ChannelInspectors as Record<string, BuiltinInspector>,
};
