import { OFFICIAL_DEVICE_GATEWAY_URL, OFFICIAL_URL } from '@lobechat/const';

export { OFFICIAL_AGENT_GATEWAY_URL } from '@lobechat/const';

/** API origin of LobeHub Cloud: every request the CLI sends goes here. */
export const OFFICIAL_SERVER_URL = 'https://api.lobehub.com';
/** Web origin of LobeHub Cloud: links the CLI prints for people to open. */
export const OFFICIAL_WEB_URL = 'https://lobehub.com';
export const OFFICIAL_GATEWAY_URL = OFFICIAL_DEVICE_GATEWAY_URL;

/**
 * Default server and agent gateway URLs for this private (`wq`) distribution.
 * Overridable at runtime via `LOBEHUB_SERVER` / `AGENT_GATEWAY_URL` or `~/.lobehub/settings.json`.
 */
export const DEFAULT_SERVER_URL = 'https://lobe.85718571.xyz';
export const DEFAULT_AGENT_GATEWAY_URL = 'https://lobe.85718571.xyz/agent-gw';
export const IS_PRIVATE_CLI_DISTRIBUTION =
  (DEFAULT_SERVER_URL as string) !== (OFFICIAL_SERVER_URL as string);

/**
 * Rolling GitHub Release feed for cross-machine `lh update` on the `wq` distribution.
 * Overridable via `LOBEHUB_CLI_RELEASE_MANIFEST_URL` or `LOBEHUB_GITHUB_MIRROR`.
 */
export const DEFAULT_CLI_RELEASE_REPO = 'GoldenDecade/lobehub';
export const DEFAULT_CLI_RELEASE_TAG = 'wq-cli';
export const DEFAULT_CLI_RELEASE_MANIFEST_URL = `https://github.com/${DEFAULT_CLI_RELEASE_REPO}/releases/download/${DEFAULT_CLI_RELEASE_TAG}/latest.json`;
export const DEFAULT_CLI_RELEASE_TARBALL_URL = `https://github.com/${DEFAULT_CLI_RELEASE_REPO}/releases/download/${DEFAULT_CLI_RELEASE_TAG}/lobehub-cli-wq.tgz`;

/**
 * Earlier official API origins. Settings, saved workspace scopes and gateway
 * entries written by older versions (or `LOBEHUB_SERVER` injected by an older
 * server) still name them, and they keep serving the same backend.
 */
const LEGACY_OFFICIAL_SERVER_URLS = new Set([OFFICIAL_URL]);

/** `url` with a legacy official origin replaced by `OFFICIAL_SERVER_URL`. */
export const canonicalServerUrl = (url: string): string =>
  LEGACY_OFFICIAL_SERVER_URLS.has(url) ? OFFICIAL_SERVER_URL : url;

/**
 * Web origin for links into the app on `serverUrl`: the official API origin
 * maps to `OFFICIAL_WEB_URL`; a self-hosted server serves both from one origin.
 */
export const webUrlForServer = (serverUrl: string): string => {
  let origin: string;
  try {
    // `origin` drops credentials a server URL may embed.
    origin = new URL(serverUrl).origin;
  } catch {
    return serverUrl;
  }
  return canonicalServerUrl(origin) === OFFICIAL_SERVER_URL ? OFFICIAL_WEB_URL : serverUrl;
};
