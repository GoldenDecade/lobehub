import { ChannelManifest } from '@lobechat/builtin-tool-channel';
import type { LobeBuiltinTool } from '@lobechat/types';

/** Builtin tools registered alongside the built-in ones. */
export const businessBuiltinTools: LobeBuiltinTool[] = [
  {
    discoverable: false,
    hidden: true,
    identifier: ChannelManifest.identifier,
    manifest: ChannelManifest,
    type: 'builtin',
  },
];
